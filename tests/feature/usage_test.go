package feature_test

import (
	"net/http"
	"testing"
	"time"

	"go.laravel.com/ai"
	"go.laravel.com/broadcast"
	"go.laravel.com/broadcasttest"
	"go.laravel.com/date"
	"go.laravel.com/laraveltest"
	"go.laravel.com/model"
	"go.laravel.com/webtest"

	"app/aiusage"
	"app/aiwork"
	"app/models"
	"app/tests"
	"app/workspaces"
)

const dollar = int64(1_000_000)

// spend records a call of the workspace, at a cost that is unknown when nil.
func spend(t *testing.T, client *laraveltest.Client, workspaceID, userID int64, micros *int64, at time.Time) {
	t.Helper()
	spendOn(t, client, "plan", workspaceID, userID, micros, at)
}

func spendOn(
	t *testing.T, client *laraveltest.Client, work string, workspaceID, userID int64, micros *int64, at time.Time,
) {
	t.Helper()
	err := model.Create(client.Context(), &models.AIUsage{
		WorkspaceID: workspaceID, UserID: userID, Work: work, Result: models.AISucceeded,
		InputTokens: 10, CostMicros: micros, CreatedAt: at,
	})
	if err != nil {
		t.Fatal(err)
	}
}

func capped(dollars string) laraveltest.Option {
	return laraveltest.Env(map[string]string{"AI_WORKSPACE_MONTHLY_USD": dollars})
}

func TestTheUsageOfTheMonthIsShownAgainstItsCap(t *testing.T) {
	client := tests.New(t, capped("20"))
	client.TravelTo(monday)
	ana, workspace := member(t, client, models.RoleOwner)
	bia, other := member(t, client, models.RoleOwner)
	first := time.Date(2027, time.January, 1, 0, 0, 0, 0, time.UTC)
	spend(t, client, workspace.ID, ana.ID, new(9*dollar), first.Add(-time.Second))
	spend(t, client, workspace.ID, ana.ID, new(5*dollar), first)
	spend(t, client, workspace.ID, ana.ID, new(3*dollar), monday)
	spend(t, client, workspace.ID, ana.ID, nil, monday)
	spend(t, client, other.ID, bia.ID, new(19*dollar), monday)

	page := func() *webtest.Response { return client.ActingAs(&ana).Get("/settings/usage") }

	page().AssertOK().AssertInertia("Settings/Usage").
		AssertProp("usage.state", "within").
		AssertProp("usage.start", "2027-01-01").AssertProp("usage.renews", "2027-02-01").
		AssertProp("usage.percent", 40)

	spend(t, client, workspace.ID, ana.ID, new(8*dollar), monday)
	page().AssertProp("usage.state", "near").AssertProp("usage.percent", 80)
	spend(t, client, workspace.ID, ana.ID, new(6*dollar), monday)
	page().AssertProp("usage.state", "reached").AssertProp("usage.percent", 100)

	// The next month, in UTC, starts from nothing.
	client.TravelTo(time.Date(2027, time.February, 1, 0, 0, 0, 0, time.UTC))
	page().AssertProp("usage.state", "within").AssertProp("usage.percent", 0).
		AssertProp("usage.start", "2027-02-01")
}

// What the AI costs is ours: the page's data is open to whoever reads it in the
// browser, so an amount must not be there even when the screen does not show it.
func TestTheUsageNeverTellsWhatItCosts(t *testing.T) {
	client := tests.New(t, capped("20"))
	client.TravelTo(monday)
	ana, workspace := member(t, client, models.RoleOwner)
	spend(t, client, workspace.ID, ana.ID, new(8*dollar), monday)

	client.ActingAs(&ana).Get("/settings/usage").AssertOK().AssertProp("usage", map[string]any{
		"state": "within", "start": "2027-01-01", "renews": "2027-02-01", "percent": 40,
		"kinds": []map[string]any{
			{"kind": "meetings", "percent": 0}, {"kind": "plans", "percent": 40}, {"kind": "dictations", "percent": 0},
		},
	})
}

func TestTheUsageSaysWhatItWasForAndAddsUp(t *testing.T) {
	client := tests.New(t, capped("20"))
	client.TravelTo(monday)
	ana, workspace := member(t, client, models.RoleOwner)
	for work, micros := range map[string]int64{
		"understand": dollar / 3, "meeting": 2 * dollar, "plan": dollar, "dictation": dollar / 3, "retired": dollar,
	} {
		spendOn(t, client, work, workspace.ID, ana.ID, &micros, monday)
	}

	// 11.66%, 5%, 1.66%, and 5% of the cap, which is 23% in all.
	client.ActingAs(&ana).Get("/").AssertOK().AssertProp("usage.percent", 23).AssertProp("usage.kinds", []map[string]any{
		{"kind": "meetings", "percent": 11}, {"kind": "plans", "percent": 5},
		{"kind": "dictations", "percent": 2}, {"kind": "others", "percent": 5},
	})
}

// The bar of every page shows it, so a call changes the open ones without a visit.
func TestACallTellsWhoRunsTheWorkspaceToReadTheUsageAgain(t *testing.T) {
	client := tests.New(t, capped("20"))
	sent := broadcasttest.New(client)
	ana, workspace := member(t, client, models.RoleOwner)
	ledger := aiusage.NewLedger(aiusage.Prices{"test/model": {Input: 1_000_000, Output: 1_000_000}}, 20)
	call := func(model string) {
		t.Helper()
		ctx := aiusage.Attribute(client.Context(), aiusage.Call{WorkspaceID: workspace.ID, UserID: ana.ID, Work: "plan"})
		if err := ledger.Prompted(ctx, ai.Prompted{Provider: "test", Model: model, Usage: ai.Usage{InputTokens: 5}}); err != nil {
			t.Fatal(err)
		}
	}

	call("unpriced")
	sent.AssertNothingBroadcasted()
	call("model")
	sent.AssertBroadcasted(func(_ aiusage.Changed, b broadcasttest.Broadcast) bool {
		return len(b.Channels) == 1 && b.Channels[0] == broadcast.Private(workspaces.SetupChannel(workspace.ID)) &&
			len(b.Payload()) == 0
	})
}

func TestAWorkspaceWithoutACapHasNoShareOfIt(t *testing.T) {
	client := tests.New(t, capped("0"))
	ana, workspace := member(t, client, models.RoleOwner)
	spend(t, client, workspace.ID, ana.ID, new(3*dollar), date.Now(client.Context()))

	client.ActingAs(&ana).Get("/settings/usage").AssertOK().
		AssertProp("usage.state", "uncapped").AssertProp("usage.percent", 0)
}

func TestOnlyWhoRunsTheWorkspaceSeesItsUsage(t *testing.T) {
	client := tests.New(t)
	_, workspace := member(t, client, models.RoleOwner)
	admin, _ := member(t, client, models.RoleAdmin, workspace)
	operator, _ := member(t, client, models.RoleOperator, workspace)

	client.Get("/settings/usage").AssertRedirect("/login")
	client.ActingAs(&admin).Get("/settings/usage").AssertOK()
	client.ActingAs(&operator).Get("/settings/usage").AssertForbidden()
	client.ActingAs(&operator).Get("/settings/account").AssertOK().AssertPropMissing("summary").AssertPropMissing("usage")
	client.ActingAs(&operator).Get("/").AssertOK().AssertPropMissing("usage")
}

// Wherever the maestro stops for the cap, the page hears that it was the cap.
func TestTheMaestroSaysItStoppedForTheCap(t *testing.T) {
	s := scenery(t, capped("1"))
	spend(t, s.client, s.workspace.ID, s.person.ID, new(dollar), monday)

	s.client.PostJSON("/maestro/messages", map[string]any{"message": goal, "creation_key": anotherKey}).
		AssertStatus(http.StatusServiceUnavailable).
		AssertJSONPath("code", "maestro_unavailable").AssertJSONPath("reason", string(aiwork.OverBudget))
	dictate(s.client, "speech.webm", webm).AssertStatus(http.StatusServiceUnavailable).
		AssertJSONPath("code", "maestro_unavailable").AssertJSONPath("reason", string(aiwork.OverBudget))

	s.start()
	if view := s.view(); view.Status != models.MeetingFailed || view.Failure != string(aiwork.OverBudget) || view.Goal.Text != goal {
		t.Errorf("view = %+v", view)
	}
	s.fake.AssertPromptedCount(0)
}

func TestThePlanSaysItStoppedForTheCap(t *testing.T) {
	s, _ := ready(t)
	spend(t, s.client, s.workspace.ID, s.person.ID, new(1_000*dollar), monday)

	s.adjust("A Bia sai de férias.")
	plan := s.plan()
	if plan.Change == nil || plan.Change.Failure != string(aiwork.OverBudget) {
		t.Errorf("change = %+v", plan.Change)
	}
}
