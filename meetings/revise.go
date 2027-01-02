package meetings

import (
	"context"
	"errors"
	"fmt"
	"log/slog"
	"slices"

	laravel "go.laravel.com"
	"go.laravel.com/ai"
	"go.laravel.com/date"
	"go.laravel.com/db"
	"go.laravel.com/model"
	"go.laravel.com/queue"

	"app/aiwork"
	"app/models"
	"app/prompts"
	"app/workspaces"
)

// Revised is what the maestro says of a change to an earlier answer.
type Revised struct {
	Speech       string        `json:"speech" ai:"max_len=160" description:"How you react to the change, in one or two short sentences. Never a question."`
	Question     string        `json:"question" ai:"min_len=1,max_len=90" description:"Asks them to confirm what they now chose."`
	Turns        []RevisedTurn `json:"turns" ai:"max_len=40" description:"One for each of later_turns that has an answer."`
	CurrentHolds bool          `json:"current_holds" description:"Whether the question they were at still makes sense."`

	Understanding
}

// RevisedTurn is what happens to a later answer.
type RevisedTurn struct {
	Turn  int    `json:"turn"`
	Keeps bool   `json:"keeps"`
	Note  string `json:"note" ai:"max_len=60" description:"Why, in a few words, such as 'Not needed anymore'."`
}

// Revise is the job that works out what a change would do. It is safe to run twice.
type Revise struct {
	WorkspaceID int64 `json:"workspace_id"`
	UserID      int64 `json:"user_id"`
	MeetingID   int64 `json:"meeting_id"`
	RevisionID  int64 `json:"revision_id"`
}

// JobOptions implements the job's retry policy, which is the one of [Think].
func (Revise) JobOptions() queue.Options { return Think{}.JobOptions() }

// Handle works the change out.
func (j Revise) Handle(ctx context.Context) error {
	return laravel.ServicesOf[host](ctx).MeetingService().revise(ctx, j)
}

// Failed lets the person try again, or leave it as it was.
func (j Revise) Failed(ctx context.Context, cause error) error {
	slog.ErrorContext(ctx, "the change was not worked out", "workspace_id", j.WorkspaceID, "meeting_id", j.MeetingID, "error", cause)

	return j.fail(ctx, aiwork.Unavailable)
}

func (j Revise) waiting() *model.Builder[models.MeetingRevision] {
	return revisions(j.WorkspaceID, j.MeetingID).Where("id", "=", j.RevisionID).Where("status", "=", models.RevisionThinking)
}

func (j Revise) fail(ctx context.Context, reason aiwork.Reason) error {
	_, err := j.waiting().Update(ctx, db.Values{"status": models.RevisionFailed, "failure": reason})
	if err != nil {
		return fmt.Errorf("mark the change as failed: %w", err)
	}
	notify(ctx, Ready{WorkspaceID: j.WorkspaceID, MeetingID: j.MeetingID})

	return nil
}

func revisions(workspaceID, meetingID int64) *model.Builder[models.MeetingRevision] {
	return model.Query[models.MeetingRevision]().Where("workspace_id", "=", workspaceID).Where("meeting_id", "=", meetingID)
}

// opened returns the change that is on the screen, or nil.
func opened(ctx context.Context, meeting models.Meeting) (*models.MeetingRevision, error) {
	revision, err := revisions(meeting.WorkspaceID, meeting.ID).WhereIn("status", models.OpenRevisions).First(ctx)
	if db.IsNotFound(err) {
		return nil, nil
	}
	if err != nil {
		return nil, fmt.Errorf("find the open change: %w", err)
	}

	return &revision, nil
}

// discard closes a change that was not made.
func discard(ctx context.Context, meeting models.Meeting) error {
	_, err := revisions(meeting.WorkspaceID, meeting.ID).WhereIn("status", models.OpenRevisions).
		Update(ctx, db.Values{"status": models.RevisionDiscarded})
	if err != nil {
		return fmt.Errorf("discard the open change: %w", err)
	}

	return nil
}

// Consider starts a change to the answer of an earlier turn, or to the goal when
// turnID is zero. Nothing of the meeting changes until [Service.Confirm].
func (s *Service) Consider(ctx context.Context, by workspaces.Membership, meetingID, turnID int64, answer Answer) error {
	return db.Transaction(ctx, func(ctx context.Context) error {
		t, err := find(ctx, by.WorkspaceID, by.UserID, meetingID, true)
		if err != nil {
			return err
		}
		if t.meeting.Status != models.MeetingAsking {
			return ErrStale
		}
		revision := models.MeetingRevision{
			WorkspaceID: by.WorkspaceID, MeetingID: meetingID, Round: t.meeting.Round, Status: models.RevisionThinking,
		}
		turn := models.MeetingTurn{Kind: models.TurnText}
		if turnID != 0 {
			found := t.answered(turnID)
			if found == nil {
				return ErrStale
			}
			turn, revision.TurnID = *found, &found.ID
		}
		if answer, err = t.settle(ctx, turn, answer); err != nil {
			return err
		}
		revision.Value, revision.Text, revision.Spoken = db.NewJSON(answer.Value), answer.Text, answer.Spoken
		if err := discard(ctx, t.meeting); err != nil {
			return err
		}
		if err := model.Create(ctx, &revision); err != nil {
			return fmt.Errorf("save the change: %w", err)
		}
		job := Revise{WorkspaceID: by.WorkspaceID, UserID: by.UserID, MeetingID: meetingID, RevisionID: revision.ID}
		if _, err := queue.Dispatch(ctx, job); err != nil {
			return fmt.Errorf("queue the change: %w", err)
		}
		notify(ctx, Started{WorkspaceID: by.WorkspaceID, MeetingID: meetingID})

		return nil
	})
}

// answered returns a live turn that has an answer, or nil.
func (t talk) answered(turnID int64) *models.MeetingTurn {
	for _, turn := range t.live() {
		if turn.ID == turnID && t.answers[turn.ID] != nil {
			return &turn
		}
	}

	return nil
}

// Leave gives a change up. The meeting is as it was.
func (s *Service) Leave(ctx context.Context, by workspaces.Membership, meetingID int64) error {
	return db.Transaction(ctx, func(ctx context.Context) error {
		t, err := find(ctx, by.WorkspaceID, by.UserID, meetingID, true)
		if err != nil {
			return err
		}

		return discard(ctx, t.meeting)
	})
}

var reviser = ai.AgentOf[Revised]("meetings.revise")

func (s *Service) revise(ctx context.Context, j Revise) error {
	revision, err := j.waiting().First(ctx)
	if db.IsNotFound(err) {
		return nil
	}
	if err != nil {
		return fmt.Errorf("find the change: %w", err)
	}
	now, err := gather(ctx, j.WorkspaceID, j.UserID, j.MeetingID)
	if err != nil {
		return stop(ctx, j, err)
	}
	t := now.talk

	change := t.changed(revision)
	room := change.after.room(now.team)
	input := append(change.after.input(now.maestro, now.workspace),
		prompts.Data("change", change.said), prompts.Data("later_turns", change.later))
	revised, err := s.runner.Ask(ctx, reviser, aiwork.Request[Revised]{
		Work: aiwork.Meeting, WorkspaceID: j.WorkspaceID, UserID: j.UserID, Prompt: promptOf(now.maestro, reconsider),
		Input: message(input...), Tools: t.tools(),
		Check: func(ctx context.Context, revised Revised) error {
			_, resultErr := change.result(ctx, revised)

			return errors.Join(room.checkUnderstanding(revised.Understanding),
				room.checkWords(revised.Speech, revised.Question), resultErr)
		},
	})
	if err != nil {
		return stop(ctx, j, err)
	}
	result, err := change.result(ctx, revised)
	if err != nil {
		return err
	}
	_, err = j.waiting().Update(ctx, db.Values{"status": models.RevisionReady, "result": db.NewJSON(result)})
	if err != nil {
		return fmt.Errorf("save what would change: %w", err)
	}
	notify(ctx, Ready{WorkspaceID: j.WorkspaceID, MeetingID: j.MeetingID})

	return nil
}

// change is the meeting as it would be with the new answer.
type change struct {
	after talk
	// said is the exchange with the new answer, and later the ones that came after.
	said  any
	later []past
	// turns is the later ones with an answer, by position.
	turns []models.MeetingTurn
	// redecides is a change to the day, after which what was decided over the old
	// one does not stand.
	redecides bool
}

// changed puts the new answer in the place of the old one, in memory.
func (t talk) changed(revision models.MeetingRevision) change {
	after := t
	after.answers = map[int64]*models.MeetingAnswer{}
	for id, answer := range t.answers {
		after.answers[id] = answer
	}
	position := 0
	c := change{said: map[string]string{"about": "goal", "correction": revision.Text}}
	if revision.TurnID == nil {
		after.corrections = append(slices.Clone(t.corrections), revision.Text)
	} else {
		at := slices.IndexFunc(t.turns, func(turn models.MeetingTurn) bool { return turn.ID == *revision.TurnID })
		turn := t.turns[at]
		position = turn.Position
		answer := models.MeetingAnswer{TurnID: revision.TurnID, Value: revision.Value, Text: revision.Text, Spoken: revision.Spoken}
		after.answers[turn.ID] = &answer
		c.said = recall(turn, &answer)
		state := t.meeting.State.V
		if c.redecides = turn.Kind == models.TurnDate || turn.Kind == models.TurnDeadline; c.redecides {
			state = undo(state, position)
		}
		after.meeting.State.V = after.apply(state, turn, Answer{Value: revision.Value.V})
	}
	for _, turn := range t.live() {
		if turn.Position <= position {
			continue
		}
		if t.answers[turn.ID] != nil {
			c.turns = append(c.turns, turn)
		}
		if !c.redecides || turn.Kind != models.TurnDeadline {
			c.later = append(c.later, recall(turn, t.answers[turn.ID]))
		}
	}
	c.after = after

	return c
}

// result checks what the maestro said of each later answer, and works out the
// meeting that would be.
func (c change) result(ctx context.Context, revised Revised) (models.RevisionResult, error) {
	state := learn(c.after.meeting.State.V, revised.Understanding)
	numbers := countdown(ctx, c.after.today, state)
	result := models.RevisionResult{
		Speech: prompts.Clean(revised.Speech), Question: prompts.Clean(revised.Question),
		Title: prompts.Clean(revised.Title), CurrentHolds: revised.CurrentHolds,
	}
	if err := errors.Join(numbers.fillState(&state), numbers.fill(&result.Speech, &result.Question)); err != nil {
		return result, err
	}
	result.State = state

	fallen := []int{}
	for _, turn := range c.turns {
		if c.redecides && turn.Kind == models.TurnDeadline {
			fallen = append(fallen, turn.Position)
			result.Turns = append(result.Turns, models.RevisionVerdict{TurnID: turn.ID})

			continue
		}
		at := slices.IndexFunc(revised.Turns, func(said RevisedTurn) bool { return said.Turn == turn.Position })
		if at < 0 {
			return result, fmt.Errorf("turns says nothing of turn %d", turn.Position)
		}
		said := revised.Turns[at]
		result.Turns = append(result.Turns, models.RevisionVerdict{TurnID: turn.ID, Keeps: said.Keeps, Note: prompts.Clean(said.Note)})
		if !said.Keeps {
			fallen = append(fallen, turn.Position)
		}
	}
	for _, fact := range state.Facts {
		if fact.State == models.FactConfirmed && slices.Contains(fallen, fact.Turn) {
			return result, fmt.Errorf("fact %q is confirmed by turn %d, which falls", fact.Key, fact.Turn)
		}
	}

	return result, nil
}

// Confirm makes the change the person saw, and only that one. The meeting goes
// back to the question it was at.
func (s *Service) Confirm(ctx context.Context, by workspaces.Membership, meetingID, revisionID int64) error {
	return db.Transaction(ctx, func(ctx context.Context) error {
		t, err := find(ctx, by.WorkspaceID, by.UserID, meetingID, true)
		if err != nil {
			return err
		}
		revision, err := opened(ctx, t.meeting)
		if err != nil {
			return err
		}
		if revision == nil || revision.ID != revisionID || revision.Status != models.RevisionReady ||
			t.meeting.Status != models.MeetingAsking || t.meeting.Round != revision.Round {
			return ErrStale
		}

		if revision.TurnID != nil {
			_, err := model.Query[models.MeetingAnswer]().Where("workspace_id", "=", by.WorkspaceID).
				Where("turn_id", "=", *revision.TurnID).WhereNull("superseded_at").
				Update(ctx, db.Values{"superseded_at": date.Now(ctx)})
			if err != nil {
				return fmt.Errorf("supersede the answer: %w", err)
			}
		}
		answer := Answer{Value: revision.Value.V, Text: revision.Text, Spoken: revision.Spoken}
		if err := t.record(ctx, revision.TurnID, answer); err != nil {
			return err
		}
		_, err = revisions(by.WorkspaceID, meetingID).Where("id", "=", revision.ID).
			Update(ctx, db.Values{"status": models.RevisionApplied})
		if err != nil {
			return fmt.Errorf("close the change: %w", err)
		}

		result := revision.Result.V
		fallen := []int64{}
		for _, verdict := range result.Turns {
			if !verdict.Keeps {
				fallen = append(fallen, verdict.TurnID)
			}
		}
		late, current := short(t.today, result.State), t.current()
		undecided := current != nil && current.Kind == models.TurnDeadline && !late
		if current != nil && (!result.CurrentHolds || late || undecided) && current.Kind != models.TurnClose {
			fallen = append(fallen, current.ID)
		} else if current != nil && current.Kind == models.TurnClose && late {
			fallen = append(fallen, current.ID)
		}
		if err := t.supersede(ctx, fallen...); err != nil {
			return err
		}
		t.meeting.State.V = result.State
		if result.Title != "" {
			t.meeting.Title = result.Title
		}
		switch {
		case late:
			t.meeting.Round++

			return t.ask(ctx, outOfTime(ctx, t.today, result.State))
		case t.current() == nil:
			return t.goOn(ctx)
		default:
			// Another round, so that a change seen in another tab is not made over this.
			t.meeting.Round++

			return save(ctx, t.meeting)
		}
	})
}

// Reconsider asks again for a change that failed to be worked out.
func (s *Service) Reconsider(ctx context.Context, by workspaces.Membership, meetingID, revisionID int64) error {
	return db.Transaction(ctx, func(ctx context.Context) error {
		t, err := find(ctx, by.WorkspaceID, by.UserID, meetingID, true)
		if err != nil {
			return err
		}
		revision, err := opened(ctx, t.meeting)
		if err != nil {
			return err
		}
		if revision == nil || revision.ID != revisionID || revision.Status != models.RevisionFailed && !lostChange(ctx, *revision) {
			return ErrStale
		}
		_, err = revisions(by.WorkspaceID, meetingID).Where("id", "=", revisionID).
			Update(ctx, db.Values{"status": models.RevisionThinking, "failure": nil})
		if err != nil {
			return fmt.Errorf("try the change again: %w", err)
		}
		job := Revise{WorkspaceID: by.WorkspaceID, UserID: by.UserID, MeetingID: meetingID, RevisionID: revisionID}
		if _, err := queue.Dispatch(ctx, job); err != nil {
			return fmt.Errorf("queue the change: %w", err)
		}

		return nil
	})
}

// lostChange reports a change that will not be worked out anymore.
func lostChange(ctx context.Context, revision models.MeetingRevision) bool {
	return revision.Status == models.RevisionThinking && date.Now(ctx).Sub(revision.UpdatedAt) > stalled
}
