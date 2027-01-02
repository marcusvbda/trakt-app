package aiusage

import (
	"context"
	"log/slog"

	"go.laravel.com/broadcast"
	"go.laravel.com/event"

	"app/workspaces"
)

// Changed tells the browsers of who runs the workspace to read its usage again.
// It says nothing of the call: what it cost never leaves the server.
type Changed struct {
	WorkspaceID int64 `json:"-"`
}

// BroadcastOn implements [broadcast.ShouldBroadcast].
func (e Changed) BroadcastOn() []broadcast.Channel {
	return []broadcast.Channel{broadcast.Private(workspaces.SetupChannel(e.WorkspaceID))}
}

// BroadcastAs names the event for the browser.
func (Changed) BroadcastAs() string { return "UsageChanged" }

// BroadcastQueue puts these ahead of the emails in the worker's order.
func (Changed) BroadcastQueue() (connection, queue string) { return "", "broadcasts" }

// notify only logs a failure: the call is recorded, and its answer is on its way
// to the person.
func notify(ctx context.Context, workspaceID int64) {
	if err := event.Dispatch(ctx, Changed{WorkspaceID: workspaceID}); err != nil {
		slog.WarnContext(ctx, "usage change not broadcast", "workspace_id", workspaceID, "error", err)
	}
}
