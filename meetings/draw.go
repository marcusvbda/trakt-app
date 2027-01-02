package meetings

import (
	"context"
	"errors"
	"fmt"
	"log/slog"
	"slices"
	"strings"

	laravel "go.laravel.com"
	"go.laravel.com/ai"
	"go.laravel.com/date"
	"go.laravel.com/db"
	"go.laravel.com/model"
	"go.laravel.com/queue"

	"app/aiwork"
	"app/deadlines"
	"app/models"
	"app/prompts"
	"app/workspaces"
)

// MaxTasks is the most a plan has: the limit the model is given below.
const MaxTasks = 30

// Draft is the plan as the maestro answers it. It proposes work, people, and
// durations. The dates are the server's.
type Draft struct {
	Speech   string         `json:"speech" ai:"max_len=160" description:"What you say with the plan, in one or two short sentences. For a request: how you solved it. Never a question."`
	Tasks    []DraftTask    `json:"tasks" ai:"min_len=1,max_len=30" description:"The whole plan, in the order things happen."`
	Absences []DraftAbsence `json:"absences" ai:"max_len=12" description:"When someone is away, only if the person said so."`
	Deadline string         `json:"deadline" ai:"max_len=10" description:"YYYY-MM-DD, only when the request itself names another day for the end. Empty otherwise."`
	Cut      *Cut           `json:"cut" description:"The smaller plan you would propose if time were short. Null if nothing can be left out."`
	// MoveConsequence is the other way out.
	MoveConsequence string `json:"move_consequence" ai:"max_len=140" description:"What it costs the person to end later, in one sentence."`
}

// DraftTask is a task the maestro proposes.
type DraftTask struct {
	Key          string   `json:"key" ai:"min_len=1,max_len=40" description:"Short, in English. The same task keeps its key when the plan changes."`
	Title        string   `json:"title" ai:"min_len=1,max_len=40" description:"What to do, starting with a verb, such as 'Close the list'."`
	Details      string   `json:"details" ai:"max_len=120" description:"What it takes for it to be over, or what waits for it. One or two short sentences."`
	Days         int      `json:"days" ai:"min=1,max=260" description:"Your estimate, in workdays."`
	After        []string `json:"after" ai:"max_len=12" description:"The keys of the tasks it has to wait for."`
	Person       int64    `json:"person" description:"The member_id of who does it. 0 only when the team is empty."`
	NotBefore    string   `json:"not_before" ai:"max_len=10" description:"YYYY-MM-DD, only when the person said it cannot start before that day. Empty otherwise."`
	ReducedDays  *int     `json:"reduced_days" description:"Its workdays in the smaller plan of cut: 0 when it is left out, null when it does not change."`
	ReducedTitle string   `json:"reduced_title" ai:"max_len=40" description:"Its title in the smaller plan, only when it would be another."`
	Milestone    string   `json:"milestone" ai:"max_len=40" description:"The key of the stage in 'known' whose milestone is reached with this task. Empty if it is part of none."`
}

// DraftAbsence is a stretch in which someone is away.
type DraftAbsence struct {
	Person int64  `json:"person" description:"The member_id."`
	From   string `json:"from" ai:"max_len=10" description:"YYYY-MM-DD, the first day away."`
	To     string `json:"to" ai:"max_len=10" description:"YYYY-MM-DD, the last day away."`
	Reason string `json:"reason" ai:"min_len=1,max_len=24" description:"How it is shown, such as 'Ana's holiday'."`
}

// Draw is the job that works out a version of the plan. It is safe to run twice.
type Draw struct {
	WorkspaceID int64 `json:"workspace_id"`
	UserID      int64 `json:"user_id"`
	MeetingID   int64 `json:"meeting_id"`
	PlanID      int64 `json:"plan_id"`
}

// JobOptions implements the job's retry policy, which is the one of [Think].
func (Draw) JobOptions() queue.Options { return Think{}.JobOptions() }

// Handle works the plan out.
func (j Draw) Handle(ctx context.Context) error {
	return laravel.ServicesOf[host](ctx).MeetingService().draw(ctx, j)
}

// Failed lets the person try again.
func (j Draw) Failed(ctx context.Context, cause error) error {
	slog.ErrorContext(ctx, "the plan was not worked out", "workspace_id", j.WorkspaceID, "meeting_id", j.MeetingID, "error", cause)

	return j.fail(ctx, aiwork.Unavailable)
}

func (j Draw) waiting() *model.Builder[models.MeetingPlan] {
	return plansOf(j.WorkspaceID, j.MeetingID).Where("id", "=", j.PlanID).Where("status", "=", models.PlanThinking)
}

func (j Draw) fail(ctx context.Context, reason aiwork.Reason) error {
	err := db.Transaction(ctx, func(ctx context.Context) error {
		failed, err := j.waiting().Update(ctx, db.Values{"status": models.PlanFailed, "failure": reason})
		if err != nil || failed == 0 {
			return err
		}
		// Without a plan before it, the meeting is what failed.
		_, err = mine(j.WorkspaceID, j.UserID, j.MeetingID).Where("status", "=", models.MeetingThinking).
			Update(ctx, db.Values{"status": models.MeetingFailed, "failure": reason})

		return err
	})
	if err != nil {
		return fmt.Errorf("mark the plan as failed: %w", err)
	}
	notify(ctx, Ready{WorkspaceID: j.WorkspaceID, MeetingID: j.MeetingID})

	return nil
}

var planner = ai.AgentOf[Draft]("meetings.plan")

func (s *Service) draw(ctx context.Context, j Draw) error {
	plan, err := j.waiting().First(ctx)
	if db.IsNotFound(err) {
		return nil
	}
	if err != nil {
		return fmt.Errorf("find the plan: %w", err)
	}
	now, err := gather(ctx, j.WorkspaceID, j.UserID, j.MeetingID)
	if err != nil {
		return stop(ctx, j, err)
	}
	t := now.talk
	people, err := teammates(ctx, j.WorkspaceID, now.team)
	if err != nil {
		return err
	}
	plans, err := t.plans(ctx)
	if err != nil {
		return err
	}

	desk := t.desk(plan, plans, now.team)
	input := append(t.input(now.maestro, now.workspace), prompts.Data("team", people))
	if desk.base != nil {
		input = append(input, prompts.Data("plan", desk.inTime()), prompts.Data("request", plan.Request))
	}
	// The provider is called outside any transaction.
	draft, err := s.runner.Ask(ctx, planner, aiwork.Request[Draft]{
		Work: aiwork.Plan, WorkspaceID: j.WorkspaceID, UserID: j.UserID, Prompt: promptOf(now.maestro, draw),
		Input: message(input...), Tools: t.counting(),
		Check: func(ctx context.Context, draft Draft) error {
			if err := desk.check(draft); err != nil {
				return err
			}
			_, err := desk.content(ctx, draft)

			return err
		},
	})
	if err != nil {
		return stop(ctx, j, err)
	}

	return j.finish(ctx, draft, now.team)
}

// finish saves the version, if it is still the one waited for.
func (j Draw) finish(ctx context.Context, draft Draft, team []workspaces.Person) error {
	err := db.Transaction(ctx, func(ctx context.Context) error {
		t, err := find(ctx, j.WorkspaceID, j.UserID, j.MeetingID, true)
		if err != nil {
			return err
		}
		plans, err := t.plans(ctx)
		if err != nil {
			return err
		}
		open := plans.open()
		if open == nil || open.ID != j.PlanID || open.Status != models.PlanThinking {
			return ErrStale
		}
		content, err := t.desk(*open, plans, team).content(ctx, draft)
		if err != nil {
			return err
		}
		_, err = j.waiting().Update(ctx, db.Values{
			"status": plans.settled(t.today, *open, content), "content": db.NewJSON(content),
		})
		if err != nil {
			return fmt.Errorf("save the plan: %w", err)
		}
		t.meeting.Status, t.meeting.Failure = models.MeetingPlanned, nil

		return save(ctx, t.meeting)
	})
	if errors.Is(err, ErrStale) || errors.Is(err, ErrNotFound) {
		return nil
	}
	if err != nil {
		return err
	}
	notify(ctx, Ready{WorkspaceID: j.WorkspaceID, MeetingID: j.MeetingID})

	return nil
}

// desk is what a draft is checked against and finished with.
type desk struct {
	room
	// base is the plan to change, or nil to make the first one.
	base     *models.PlanContent
	stages   []models.MeetingStage
	deadline date.Date
	label    string
}

func (t talk) desk(plan models.MeetingPlan, plans versions, team []workspaces.Person) desk {
	d := desk{room: t.room(team), stages: t.meeting.State.V.Stages}
	if deadline := t.meeting.State.V.Deadline; deadline != nil {
		d.deadline, d.label = deadline.Date, deadline.Label
	}
	for _, version := range plans {
		d.words += "\n" + strings.ToLower(version.Request)
		if plan.BasedOn != nil && version.ID == *plan.BasedOn {
			base := standing(version.Content.V, team)
			d.base, d.deadline, d.label = &base, base.Deadline, base.Label
		}
	}

	return d
}

// planned is a task of the plan as the model reads it: with its dates, so that it
// knows what a request about a week is about.
type planned struct {
	models.PlanTask
	Start date.Date `json:"start"`
	End   date.Date `json:"end"`
	Slack int       `json:"workdays_to_spare"`
}

type plannedWork struct {
	Tasks    []planned            `json:"tasks"`
	Deadline date.Date            `json:"deadline"`
	Absences []models.PlanAbsence `json:"absences"`
	Cut      *models.MeetingCut   `json:"cut"`
}

func (d desk) inTime() plannedWork {
	work := plannedWork{Deadline: d.base.Deadline, Absences: d.base.Absences, Cut: d.base.Cut}
	for i, slot := range timed(d.today, *d.base).Slots {
		work.Tasks = append(work.Tasks, planned{PlanTask: d.base.Tasks[i], Start: slot.Start, End: slot.End, Slack: slot.Slack})
	}

	return work
}

// check says what a draft asks for that does not exist. It goes back to the
// model, so it names the field.
func (d desk) check(draft Draft) error {
	var problems []error
	add := func(format string, arguments ...any) { problems = append(problems, fmt.Errorf(format, arguments...)) }

	steps, left := make([]deadlines.Step, len(draft.Tasks)), 0
	for i, task := range draft.Tasks {
		steps[i] = deadlines.Step{Key: task.Key, Days: task.Days, After: task.After}
		if task.Person != 0 && !d.knows(task.Person) {
			add("person of task %q is not the member_id of anyone in the team", task.Key)
		}
		if task.Person == 0 && len(d.team) > 0 {
			add("task %q has nobody: choose someone of the team", task.Key)
		}
		if task.ReducedDays != nil && (*task.ReducedDays < 0 || *task.ReducedDays > task.Days) {
			add("reduced_days of task %q is not between 0 and its days", task.Key)
		}
		if task.ReducedDays == nil || *task.ReducedDays > 0 {
			left++
		}
		stage := func(stage models.MeetingStage) bool { return stage.Key == task.Milestone }
		if task.Milestone != "" && !slices.ContainsFunc(d.stages, stage) {
			add("milestone of task %q is not the key of a stage in known", task.Key)
		}
		if task.NotBefore != "" {
			if _, err := d.day(task.NotBefore); err != nil {
				add("not_before of task %q %w", task.Key, err)
			}
		}
		for _, text := range []string{task.Title, task.ReducedTitle, task.Details} {
			if strings.ContainsAny(text, "{}") {
				add("task %q has a placeholder, which only speech, cut, and move_consequence may have", task.Key)
			}
		}
		problems = append(problems, d.checkWords(task.Title, task.ReducedTitle, task.Details))
	}
	if _, err := deadlines.Plan(d.today, steps); err != nil {
		add("tasks: %w", err)
	}
	if draft.Cut != nil && left == 0 {
		add("cut leaves no task")
	}
	for i, absence := range draft.Absences {
		if !d.knows(absence.Person) {
			add("absences[%d].person is not the member_id of anyone in the team", i)
		}
		from, fromErr := date.Parse(absence.From)
		to, toErr := date.Parse(absence.To)
		if fromErr != nil || toErr != nil || to.Before(from) || to.Before(d.today) || to.After(d.today.AddYears(maxYears)) {
			add("absences[%d] needs from and to as YYYY-MM-DD, in order, and not over yet", i)
		}
	}
	if draft.Deadline != "" && d.base != nil {
		if _, err := d.day(draft.Deadline); err != nil {
			add("deadline %w", err)
		}
	}
	texts := []string{draft.Speech, draft.MoveConsequence}
	if draft.Cut != nil {
		texts = append(texts, draft.Cut.Title, draft.Cut.Consequence, draft.Cut.Submit)
	}

	return errors.Join(append(problems, d.checkWords(texts...))...)
}

// content is the plan of a draft that was checked, with the server's numbers in
// what it says.
func (d desk) content(ctx context.Context, draft Draft) (models.PlanContent, error) {
	content := models.PlanContent{
		Speech: prompts.Clean(draft.Speech), Deadline: d.deadline, Label: d.label,
		Tasks: make([]models.PlanTask, len(draft.Tasks)), Absences: []models.PlanAbsence{},
		MoveConsequence: prompts.Clean(draft.MoveConsequence),
	}
	if draft.Deadline != "" && d.base != nil {
		content.Deadline, _ = date.Parse(draft.Deadline)
	}
	for i, task := range draft.Tasks {
		made := models.PlanTask{
			Key: task.Key, Title: short40(task.Title), Details: prompts.Clean(task.Details), Days: task.Days,
			After: slices.Compact(slices.Sorted(slices.Values(task.After))), Person: task.Person,
			Reduced: task.ReducedDays, ReducedTitle: short40(task.ReducedTitle), Fixed: d.fixed(task),
			Milestone: task.Milestone,
		}
		made.NotBefore, _ = date.Parse(task.NotBefore)
		content.Tasks[i] = made
	}
	for _, absence := range draft.Absences {
		from, _ := date.Parse(absence.From)
		to, _ := date.Parse(absence.To)
		content.Absences = append(content.Absences, models.PlanAbsence{
			Person: absence.Person, From: from, To: to, Reason: prompts.Clean(absence.Reason),
		})
	}
	if cut := draft.Cut; cut != nil {
		content.Cut = &models.MeetingCut{
			Title: prompts.Clean(cut.Title), Consequence: prompts.Clean(cut.Consequence), Submit: prompts.Clean(cut.Submit),
		}
	}

	texts := []*string{&content.Speech, &content.MoveConsequence}
	if content.Cut != nil {
		texts = append(texts, &content.Cut.Title, &content.Cut.Consequence, &content.Cut.Submit)
	}

	return content, countUntil(ctx, d.today, timed(d.today, content), content.Deadline).fill(texts...)
}

// fixed reports a duration that is still the one a person decided.
func (d desk) fixed(task DraftTask) bool {
	return d.base != nil && slices.ContainsFunc(d.base.Tasks, func(old models.PlanTask) bool {
		return old.Key == task.Key && old.Fixed && old.Days == task.Days
	})
}

// short40 is a title that a card has room for. Cleaning one may make it longer.
func short40(title string) string {
	runes := []rune(prompts.Clean(title))

	return strings.TrimSpace(string(runes[:min(len(runes), prompts.MaxTaskName)]))
}
