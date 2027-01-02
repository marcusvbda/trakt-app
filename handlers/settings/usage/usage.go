// Package usage serves what the workspace used of the AI this month: in the bar
// of every page, and in the setting that shows it.
package usage

import (
	"context"
	"time"

	"go.laravel.com/head"
	"go.laravel.com/inertia"
	"go.laravel.com/lang"
	"go.laravel.com/web"

	"app/aiusage"
	"app/aiwork"
	"app/maestros"
	"app/services"
	"app/workspaces"
)

// month has no amount of money: what the AI costs is ours, and whatever is here
// can be read in the browser. Its days are in UTC, as the cap's.
type month struct {
	State   aiusage.State `json:"state"`
	Start   string        `json:"start"`
	Renews  string        `json:"renews"`
	Percent int64         `json:"percent"`
	// Kinds add up to Percent.
	Kinds []share `json:"kinds"`
}

type share struct {
	Kind    aiwork.Kind `json:"kind"`
	Percent int64       `json:"percent"`
}

// Share gives every page of whoever runs the workspace its usage, read again
// after each call that changes it. Nobody else gets it.
func Share(r *web.Request, next web.Next) *web.Response {
	if current := workspaces.Current(r.Context()); current != nil && current.Role.Manages() {
		workspaceID := current.WorkspaceID
		inertia.Share(r, "usage", inertia.Lazy(func(ctx context.Context) (month, error) {
			return of(ctx, workspaceID)
		}).Live(aiusage.Changed{WorkspaceID: workspaceID}))
	}

	return next(r)
}

// Show shows the month, which every page already receives.
func Show(r *web.Request) *web.Response {
	head.Merge(r, head.Head{Title: lang.Get(r, "title.settings")})
	maestro, err := maestros.Find(r, workspaces.Current(r.Context()).WorkspaceID)
	if err != nil {
		return web.Fail(err)
	}

	return inertia.Render("Settings/Usage", inertia.Props{"maestro": maestros.ProfileOf(maestro)})
}

func of(ctx context.Context, workspaceID int64) (month, error) {
	used, err := services.From(ctx).AIUsage.Month(ctx, workspaceID)
	if err != nil {
		return month{}, err
	}

	return month{
		State: used.State(), Start: used.Start.Format(time.DateOnly), Renews: used.Renews().Format(time.DateOnly),
		Percent: used.Percent(), Kinds: kinds(used),
	}, nil
}

// kinds always has the ones people know of, so that the list does not change its
// shape with the first use of one.
func kinds(used aiusage.Month) []share {
	spent := map[aiwork.Kind]int64{}
	for work, micros := range used.Works {
		spent[aiwork.KindOf(work)] += micros
	}
	shown := aiwork.Kinds
	if spent[aiwork.Others] > 0 {
		shown = append(shown[:len(shown):len(shown)], aiwork.Others)
	}
	parts := make([]int64, len(shown))
	for i, kind := range shown {
		parts[i] = spent[kind]
	}
	shares := make([]share, len(shown))
	for i, percent := range used.Split(parts) {
		shares[i] = share{Kind: shown[i], Percent: percent}
	}

	return shares
}
