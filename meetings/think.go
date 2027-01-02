package meetings

import (
	"context"
	"errors"
	"fmt"
	"log/slog"
	"strings"
	"time"

	laravel "go.laravel.com"
	"go.laravel.com/ai"
	"go.laravel.com/date"
	"go.laravel.com/db"
	"go.laravel.com/lang"
	"go.laravel.com/model"
	"go.laravel.com/queue"

	"app/aiwork"
	"app/deadlines"
	"app/models"
	"app/prompts"
)

// Queue is where the maestro thinks. It has a worker of its own, so that a slow
// provider does not hold emails back.
const Queue = "ai"

// longestJob leaves time for an answer and its second try, whatever the timeout
// the environment gives the work.
const longestJob = 2*aiwork.LongestTimeout + 30*time.Second

// host is what the jobs need of the application's services. This package cannot
// import the one that builds it.
type host interface{ MeetingService() *Service }

// Think is the job that gets the maestro's next turn. It is safe to run twice.
type Think struct {
	WorkspaceID int64 `json:"workspace_id"`
	UserID      int64 `json:"user_id"`
	MeetingID   int64 `json:"meeting_id"`
	Round       int   `json:"round"`
}

// JobOptions implements the job's retry policy. A provider that fails is not
// tried again here: the person sees it, and decides.
func (Think) JobOptions() queue.Options {
	return queue.Options{Queue: Queue, Tries: 2, Backoff: []time.Duration{5 * time.Second}, Timeout: longestJob}
}

// Handle runs the turn.
func (j Think) Handle(ctx context.Context) error {
	return laravel.ServicesOf[host](ctx).MeetingService().think(ctx, j)
}

// Failed lets the person ask again.
func (j Think) Failed(ctx context.Context, cause error) error {
	slog.ErrorContext(ctx, "the maestro's turn was lost", "workspace_id", j.WorkspaceID, "meeting_id", j.MeetingID, "error", cause)

	return j.fail(ctx, aiwork.Unavailable)
}

// waiting is the meeting of the job while it still waits for it.
func (j Think) waiting() *model.Builder[models.Meeting] {
	return mine(j.WorkspaceID, j.UserID, j.MeetingID).
		Where("status", "=", models.MeetingThinking).Where("round", "=", j.Round)
}

func (j Think) fail(ctx context.Context, reason aiwork.Reason) error {
	_, err := j.waiting().Update(ctx, db.Values{"status": models.MeetingFailed, "failure": reason})
	if err != nil {
		return fmt.Errorf("mark the meeting as failed: %w", err)
	}
	notify(ctx, Ready{WorkspaceID: j.WorkspaceID, MeetingID: j.MeetingID})

	return nil
}

var conductor = ai.AgentOf[Reply]("meetings.conduct")

func (s *Service) think(ctx context.Context, j Think) error {
	now, err := gather(ctx, j.WorkspaceID, j.UserID, j.MeetingID)
	if err != nil {
		return stop(ctx, j, err)
	}
	t := now.talk
	if t.meeting.Status != models.MeetingThinking || t.meeting.Round != j.Round {
		return nil
	}

	room := t.room(now.team)
	// The provider is called outside any transaction.
	reply, err := s.runner.Ask(ctx, conductor, aiwork.Request[Reply]{
		Work: aiwork.Meeting, WorkspaceID: j.WorkspaceID, UserID: j.UserID, Prompt: promptOf(now.maestro, conduct),
		Input: message(append(t.input(now.maestro, now.workspace), prompts.Data("questions_left", t.left()))...),
		Tools: t.tools(),
		Check: func(_ context.Context, reply Reply) error {
			if err := room.check(reply); err != nil {
				return err
			}
			_, _, err := t.next(ctx, reply)

			return err
		},
		Said: func(ctx context.Context, speech string) {
			// What comes after a placeholder waits for its number.
			speech, _, _ = strings.Cut(speech, "{")
			notify(ctx, Spoke{WorkspaceID: j.WorkspaceID, MeetingID: j.MeetingID, Round: j.Round, Speech: strings.TrimSpace(speech)})
		},
	})
	if err != nil {
		return stop(ctx, j, err)
	}

	err = db.Transaction(ctx, func(ctx context.Context) error {
		t, err := find(ctx, j.WorkspaceID, j.UserID, j.MeetingID, true)
		if err != nil {
			return err
		}
		if t.meeting.Status != models.MeetingThinking || t.meeting.Round != j.Round {
			return ErrStale
		}
		state, turn, err := t.next(ctx, reply)
		if err != nil {
			return err
		}
		t.meeting.State.V = state
		if title := prompts.Clean(reply.Title); title != "" {
			t.meeting.Title = title
		}

		return t.ask(ctx, turn)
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

// next decides what the meeting asks, given what the maestro answered. The server
// has the last word: a day that does not fit comes before any question, and with
// no questions left the meeting closes.
func (t talk) next(ctx context.Context, reply Reply) (models.MeetingState, models.MeetingTurn, error) {
	state := learn(t.meeting.State.V, reply.Understanding)
	turn := models.MeetingTurn{
		Kind: models.TurnKind(reply.Kind), Topic: prompts.Clean(reply.Topic),
	}
	closing := t.left() == 0
	if closing {
		state = ending(t.today, state)
	}
	numbers := countdown(ctx, t.today, state)
	if err := numbers.fillState(&state); err != nil {
		return state, turn, err
	}

	switch {
	case short(t.today, state):
		return state, outOfTime(ctx, t.today, state), nil
	case closing && turn.Kind != models.TurnClose:
		return state, closingTurn(ctx), nil
	}
	turn.Content.V = reply.content()
	turn.Counted = turn.Kind != models.TurnClose
	if turn.Kind == models.TurnClose {
		turn.Topic = ""
	}

	return state, turn, numbers.fill(&turn.Content.V.Speech, &turn.Content.V.Question, &turn.Content.V.OpenQuestion)
}

// ask adds the turn and waits for the person. The caller holds the meeting.
func (t *talk) ask(ctx context.Context, turn models.MeetingTurn) error {
	turn.WorkspaceID, turn.MeetingID, turn.Round = t.meeting.WorkspaceID, t.meeting.ID, t.meeting.Round
	turn.Position = 1
	if len(t.turns) > 0 {
		turn.Position = t.turns[len(t.turns)-1].Position + 1
	}
	if err := model.Create(ctx, &turn); err != nil {
		return fmt.Errorf("add turn: %w", err)
	}
	t.turns = append(t.turns, turn)
	t.meeting.Status, t.meeting.Failure = models.MeetingAsking, nil

	return save(ctx, t.meeting)
}

// ending gives a day to a meeting that ran out of questions without one: the
// vague one the person gave, or the first that fits.
func ending(today date.Date, state models.MeetingState) models.MeetingState {
	if state.Deadline != nil && state.Deadline.Firm {
		return state
	}
	plan := schedule(today, state.Stages)
	known := models.MeetingDeadline{Date: plan.End}
	if state.Deadline != nil {
		known = *state.Deadline
		if known.Date.IsZero() || !plan.Fits(known.Date) {
			known.Date = plan.End
		}
	}
	known.Firm = true
	state.Deadline = &known

	return state
}

// outOfTime is the turn over a day that does not fit.
func outOfTime(ctx context.Context, today date.Date, state models.MeetingState) models.MeetingTurn {
	question := "meeting.deadline.question"
	if _, possible := ways(today, state)[models.WayCut]; !possible {
		question = "meeting.deadline.only_move"
	}
	turn := models.MeetingTurn{Kind: models.TurnDeadline, Topic: lang.Get(ctx, "meeting.deadline.topic")}
	turn.Content.V = models.TurnContent{
		Speech:   lang.Get(ctx, "meeting.deadline.speech", "day", dayText(ctx, today, state.Deadline.Date)),
		Question: lang.Get(ctx, question),
	}

	return turn
}

// closingTurn closes in the place of a maestro that would go on asking.
func closingTurn(ctx context.Context) models.MeetingTurn {
	turn := models.MeetingTurn{Kind: models.TurnClose}
	turn.Content.V = models.TurnContent{
		Speech: lang.Get(ctx, "meeting.close.speech"), Question: lang.Get(ctx, "meeting.close.question"),
	}

	return turn
}

// counts is what the placeholders stand for.
type counts map[string]string

func countdown(ctx context.Context, today date.Date, state models.MeetingState) counts {
	var deadline date.Date
	if state.Deadline != nil {
		deadline = state.Deadline.Date
	}

	return countUntil(ctx, today, schedule(today, state.Stages), deadline)
}

// countUntil counts a schedule against a day. The day is zero when there is none.
func countUntil(ctx context.Context, today date.Date, plan deadlines.Schedule, deadline date.Date) counts {
	known := counts{}
	days := func(count int) string { return lang.Choice(ctx, count, "meeting.workdays", "meeting.workdays") }
	if len(plan.Slots) > 0 {
		known["{first_date}"] = dayText(ctx, today, plan.End)
	}
	if !deadline.IsZero() {
		known["{deadline}"] = dayText(ctx, today, deadline)
		available := deadlines.Workdays(today, deadline)
		known["{workdays}"] = days(available)
		if len(plan.Slots) > 0 {
			known["{missing}"] = days(plan.Missing(deadline))
			known["{slack}"] = days(max(available-plan.Days, 0))
		}
	}

	return known
}

// fill puts the numbers in place. One that there is no way to know yet is the
// model's mistake.
func (c counts) fill(texts ...*string) error {
	for _, text := range texts {
		for _, name := range placeholders {
			if !strings.Contains(*text, name) {
				continue
			}
			number, known := c[name]
			if !known {
				return fmt.Errorf("%s has no value yet: it needs a deadline with a date, and stages", name)
			}
			*text = strings.ReplaceAll(*text, name, number)
		}
	}

	return nil
}

func (c counts) fillState(state *models.MeetingState) error {
	texts := []*string{&state.MoveConsequence}
	if state.Cut != nil {
		texts = append(texts, &state.Cut.Title, &state.Cut.Consequence, &state.Cut.Submit)
	}

	return c.fill(texts...)
}
