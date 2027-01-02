package meetings

import (
	"context"
	"errors"

	"app/aiwork"
	"app/models"
	"app/workspaces"
)

// errDismissed reports a person who may no longer conduct the meeting.
var errDismissed = errors.New("the person no longer conducts meetings in this workspace")

// moment is what every job of the maestro reads before it asks anything.
type moment struct {
	talk      talk
	maestro   models.Maestro
	workspace models.Workspace
	// team is who can be given work.
	team []workspaces.Person
}

// gather reads the meeting again, and checks again that the person conducts it.
func gather(ctx context.Context, workspaceID, userID, meetingID int64) (moment, error) {
	t, err := find(ctx, workspaceID, userID, meetingID, false)
	if err != nil {
		return moment{}, err
	}
	allowed, err := conducts(ctx, workspaceID, userID)
	if err != nil {
		return moment{}, err
	}
	if !allowed {
		return moment{}, errDismissed
	}
	maestro, workspace, err := teller(ctx, workspaceID)
	if err != nil {
		return moment{}, err
	}
	team, err := workspaces.Assignable(ctx, workspaceID)
	if err != nil {
		return moment{}, err
	}

	return moment{talk: t, maestro: maestro, workspace: workspace, team: team}, nil
}

// conducts reports whether the person may still conduct a meeting. They may have
// lost the role, or the workspace, since they asked.
func conducts(ctx context.Context, workspaceID, userID int64) (bool, error) {
	memberships, err := workspaces.List(ctx, userID)
	if err != nil {
		return false, err
	}
	membership := workspaces.In(memberships, workspaceID)

	return membership != nil && membership.Role.Manages(), nil
}

// stop ends a job that cannot go on. What the person can act on is shown to them,
// a meeting that is gone needs nothing, and anything else is for the queue.
func stop(ctx context.Context, j interface {
	fail(context.Context, aiwork.Reason) error
}, err error) error {
	var refused *aiwork.Error
	switch {
	case errors.As(err, &refused):
		return j.fail(ctx, refused.Reason)
	case errors.Is(err, errDismissed):
		return j.fail(ctx, aiwork.Unavailable)
	case errors.Is(err, ErrNotFound):
		return nil
	default:
		return err
	}
}
