package feature_test

import (
	"context"
	"errors"
	"log/slog"
	"maps"
	"slices"
	"strings"
	"testing"
	"time"

	laravel "go.laravel.com"
	"go.laravel.com/ai"
	"go.laravel.com/aitest"
	"go.laravel.com/config"
	"go.laravel.com/crypt"
	"go.laravel.com/date"
	"go.laravel.com/db"
	"go.laravel.com/laraveltest"
	"go.laravel.com/model"

	"app/aiusage"
	"app/aiwork"
	"app/bootstrap"
	"app/database/factories"
	"app/models"
	"app/prompts"
	"app/services"
	"app/tests"
	"app/workspaces"
)

// remark is an answer with the shape every use case has: speech first.
type remark struct {
	Speech string `json:"speech" ai:"max_len=160"`
	Member int64  `json:"member_id"`
}

var commentator = ai.AgentOf[remark]("test.comment")

func comment(workspaceID, userID int64) aiwork.Request[remark] {
	return aiwork.Request[remark]{
		Work: aiwork.Meeting, WorkspaceID: workspaceID, UserID: userID,
		Prompt: prompts.Compose(prompts.Maestro("light", "low"), prompts.Layer{Name: "comment", Version: 2, Text: "Comment."}),
		Input:  prompts.Data("goal", "Sell more"),
	}
}

// reasonOf returns why there was no answer, and nothing for any other error.
func reasonOf(err error) aiwork.Reason {
	var failure *aiwork.Error
	if errors.As(err, &failure) {
		return failure.Reason
	}

	return ""
}

func usages(t *testing.T, client *laraveltest.Client) []models.AIUsage {
	t.Helper()

	rows, err := model.Query[models.AIUsage]().OrderBy("id").Get(client.Context())
	if err != nil {
		t.Fatal(err)
	}

	return rows
}

func TestAnAnswerIsCheckedAndRecorded(t *testing.T) {
	client := tests.New(t, laraveltest.Env(map[string]string{
		"AI_PROVIDER": "anthropic", "AI_MEETING_MODEL": "claude-sonnet-5-5", "AI_MEETING_EFFORT": "medium",
	}))
	ana, workspace := member(t, client, models.RoleOwner)
	fake := aitest.New(client).PreventStrayPrompts().Respond(
		aitest.Structured(remark{Speech: "Vamos lá", Member: 7}).
			WithUsage(ai.Usage{InputTokens: 1_000, CacheReadTokens: 400, CacheWriteTokens: 100, OutputTokens: 50, ReasoningTokens: 20}).
			WithChunkSize(3),
	)

	request := comment(workspace.ID, ana.ID)
	var heard []string
	request.Said = func(_ context.Context, text string) { heard = append(heard, text) }
	answer, err := services.From(client.Context()).AI.Ask(client.Context(), commentator, request)
	if err != nil {
		t.Fatal(err)
	}

	if answer.Speech != "Vamos lá" || answer.Member != 7 || heard[len(heard)-1] != "Vamos lá" {
		t.Errorf("answer = %+v, heard %q", answer, heard)
	}
	sent := fake.Requests()[0].Request
	if !sent.CacheInstructions || sent.Reasoning != ai.ReasoningMedium || sent.Model != "claude-sonnet-5-5" ||
		*sent.MaxOutputTokens != 6_000 || sent.Timeout != 90*time.Second {
		t.Errorf("request = %+v", sent)
	}
	// What people wrote is in the message, and never among the instructions.
	if strings.Contains(sent.Instructions, "Sell more") || !strings.Contains(sent.Instructions, "# comment") {
		t.Errorf("instructions = %s", sent.Instructions)
	}

	rows := usages(t, client)
	if len(rows) != 1 {
		t.Fatalf("rows = %+v", rows)
	}
	row := rows[0]
	// 500 plain, 400 read, 100 written, 50 out, at the price of the model.
	if row.CostMicros == nil || *row.CostMicros != 1_000+40+250+500 {
		t.Errorf("cost = %v", row.CostMicros)
	}
	if row.WorkspaceID != workspace.ID || row.UserID != ana.ID || row.Work != "meeting" || row.Provider != "anthropic" ||
		row.Model != "claude-sonnet-5-5" || row.Effort != "medium" || row.PromptVersion != "base.1+maestro.1+comment.2" ||
		row.InputTokens != 1_000 || row.OutputTokens != 50 || row.CacheReadTokens != 400 || row.CacheWriteTokens != 100 ||
		row.ReasoningTokens != 20 || row.AudioMS != nil || row.Result != models.AISucceeded {
		t.Errorf("row = %+v", row)
	}
}

func TestAnAnswerTheDomainRefusesIsAskedAgainOnce(t *testing.T) {
	client := tests.New(t)
	ana, workspace := member(t, client, models.RoleOwner)
	ctx := client.Context()
	request := comment(workspace.ID, ana.ID)
	request.Check = func(_ context.Context, answer remark) error {
		if answer.Member != 7 {
			return errors.New("member_id is not in the team")
		}

		return nil
	}
	wrong, right := aitest.Structured(remark{Speech: "a", Member: 8}), aitest.Structured(remark{Speech: "b", Member: 7})
	fake := aitest.New(client).PreventStrayPrompts().Respond(wrong, right, wrong, wrong)

	answer, err := services.From(ctx).AI.Ask(ctx, commentator, request)
	if err != nil || answer.Speech != "b" {
		t.Fatalf("answer = %+v, %v", answer, err)
	}
	if last := fake.Requests()[1].LastUserText(); !strings.Contains(last, "member_id is not in the team") {
		t.Errorf("the model was told %q", last)
	}

	_, err = services.From(ctx).AI.Ask(ctx, commentator, request)
	if reasonOf(err) != aiwork.Invalid {
		t.Errorf("err = %v", err)
	}
	var results []models.AIResult
	for _, row := range usages(t, client) {
		results = append(results, row.Result)
	}
	want := []models.AIResult{models.AIRejected, models.AISucceeded, models.AIRejected, models.AIRejected}
	if !slices.Equal(results, want) {
		t.Errorf("results = %v", results)
	}
}

func TestAFailureIsRecordedAndSaysNothingOfTheExchange(t *testing.T) {
	for name, test := range map[string]struct {
		replies []aitest.Reply
		reason  aiwork.Reason
		result  models.AIResult
	}{
		"provider": {
			[]aitest.Reply{aitest.Fail(&ai.ProviderError{Status: 503, Message: "secret detail"})}, aiwork.Unavailable, models.AIFailed,
		},
		"time": {[]aitest.Reply{aitest.Fail(context.DeadlineExceeded)}, aiwork.TimedOut, models.AITimedOut},
		"structure": {
			[]aitest.Reply{aitest.Text("secret detail"), aitest.Text("secret detail")}, aiwork.Invalid, models.AIInvalid,
		},
	} {
		t.Run(name, func(t *testing.T) {
			client := tests.New(t)
			ana, workspace := member(t, client, models.RoleOwner)
			aitest.New(client).PreventStrayPrompts().Respond(test.replies...)

			_, err := services.From(client.Context()).AI.Ask(client.Context(), commentator, comment(workspace.ID, ana.ID))

			if reasonOf(err) != test.reason || strings.Contains(err.Error(), "secret") {
				t.Errorf("err = %v", err)
			}
			rows := usages(t, client)
			if len(rows) != 1 || rows[0].Result != test.result || rows[0].WorkspaceID != workspace.ID {
				t.Errorf("rows = %+v", rows)
			}
		})
	}
}

func TestAnUnpricedModelHasNoCost(t *testing.T) {
	client := tests.New(t, laraveltest.Env(map[string]string{"AI_PROVIDER": "anthropic", "AI_MEETING_MODEL": "claude-next-9"}))
	ana, workspace := member(t, client, models.RoleOwner)
	aitest.New(client).PreventStrayPrompts().
		Respond(aitest.Structured(remark{Speech: "a"}).WithUsage(ai.Usage{InputTokens: 10, OutputTokens: 10}))

	if _, err := services.From(client.Context()).AI.Ask(client.Context(), commentator, comment(workspace.ID, ana.ID)); err != nil {
		t.Fatal(err)
	}

	if rows := usages(t, client); len(rows) != 1 || rows[0].CostMicros != nil || rows[0].InputTokens != 10 {
		t.Errorf("rows = %+v", rows)
	}
}

func TestTranscriptionsAreRecordedWithTheirSeconds(t *testing.T) {
	client := tests.New(t, laraveltest.Env(map[string]string{"AI_TRANSCRIPTION_PROVIDER": "openai"}))
	ana, workspace := member(t, client, models.RoleOwner)
	call := aiusage.Call{WorkspaceID: workspace.ID, UserID: ana.ID, Work: string(aiwork.Dictation)}
	seconds := 80.0
	ledger := services.From(client.Context()).AIUsage

	for _, event := range []func(context.Context) error{
		func(ctx context.Context) error {
			return ledger.Transcribed(ctx, ai.TranscriptionGenerated{
				Provider: "openai", Model: "gpt-transcribe", Usage: ai.TranscriptionUsage{AudioSeconds: &seconds},
			})
		},
		func(ctx context.Context) error {
			return ledger.TranscriptionFailed(ctx, ai.TranscriptionFailed{Provider: "openai", Model: "gpt-transcribe", Err: errors.New("no")})
		},
		func(ctx context.Context) error {
			return ledger.Transcribed(ctx, ai.TranscriptionGenerated{Provider: "openai", Model: "gpt-transcribe"})
		},
	} {
		if err := event(aiusage.Attribute(client.Context(), call)); err != nil {
			t.Fatal(err)
		}
	}

	rows := usages(t, client)
	if len(rows) != 3 || *rows[0].AudioMS != 80_000 || *rows[0].CostMicros != 6_000 {
		t.Fatalf("rows = %+v", rows)
	}
	if rows[1].Result != models.AIFailed || rows[1].CostMicros != nil || rows[2].CostMicros != nil {
		t.Errorf("rows = %+v", rows)
	}
}

func TestACallNobodyAnswersForIsReported(t *testing.T) {
	client := tests.New(t)
	ctx := client.Context()
	ledger := services.From(ctx).AIUsage

	if err := ledger.Prompted(ctx, ai.Prompted{Provider: "a", Model: "b"}); !errors.Is(err, aiusage.ErrUnattributed) {
		t.Errorf("err = %v", err)
	}
	if err := aiusage.Reject(ctx); !errors.Is(err, aiusage.ErrUnattributed) {
		t.Errorf("err = %v", err)
	}
}

func TestAWorkspaceStopsAtItsMonthlyCost(t *testing.T) {
	client := tests.New(t, laraveltest.Env(map[string]string{"AI_WORKSPACE_MONTHLY_USD": "1"}))
	ana, workspace := member(t, client, models.RoleOwner)
	bia, other := member(t, client, models.RoleOwner)
	ctx := client.Context()
	aitest.New(client).PreventStrayPrompts().RespondFunc(func(aitest.RecordedRequest) (aitest.Reply, error) {
		return aitest.Structured(remark{Speech: "a"}), nil
	})
	spend := func(micros int64, at time.Time) {
		t.Helper()
		err := model.Create(ctx, &models.AIUsage{
			WorkspaceID: workspace.ID, UserID: ana.ID, Work: "plan", Result: models.AISucceeded, CostMicros: &micros, CreatedAt: at,
		})
		if err != nil {
			t.Fatal(err)
		}
	}
	now := date.Now(ctx).UTC()
	month := time.Date(now.Year(), now.Month(), 1, 0, 0, 0, 0, time.UTC)
	spend(5_000_000, month.Add(-time.Second))
	spend(999_999, month)
	runner := services.From(ctx).AI

	if _, err := runner.Ask(ctx, commentator, comment(workspace.ID, ana.ID)); err != nil {
		t.Fatalf("refused below the cap: %v", err)
	}
	spend(1, month)
	if _, err := runner.Ask(ctx, commentator, comment(workspace.ID, ana.ID)); reasonOf(err) != aiwork.OverBudget {
		t.Errorf("err = %v", err)
	}
	if _, err := runner.Ask(ctx, commentator, comment(other.ID, bia.ID)); err != nil {
		t.Errorf("another workspace pays for it: %v", err)
	}
}

func TestAPersonAndAWorkspaceHaveALimitOfRequests(t *testing.T) {
	client := tests.New(t, laraveltest.Env(map[string]string{"AI_PERSON_PER_MINUTE": "2", "AI_WORKSPACE_PER_HOUR": "3"}))
	ana, workspace := member(t, client, models.RoleOwner)
	bia, _ := member(t, client, models.RoleOperator, workspace)
	ctx := client.Context()
	runner := services.From(ctx).AI

	for _, step := range []struct {
		user    int64
		refused bool
	}{{ana.ID, false}, {ana.ID, false}, {bia.ID, false}, {bia.ID, true}} {
		err := runner.Allow(ctx, workspace.ID, step.user)
		if step.refused != (err != nil) || (err != nil && reasonOf(err) != aiwork.TooMany) {
			t.Errorf("user %d: %v", step.user, err)
		}
	}
}

func TestTheCheapestModelDoesNotReason(t *testing.T) {
	client := tests.New(t, laraveltest.Env(map[string]string{"AI_PROVIDER": "anthropic"}))
	ana, workspace := member(t, client, models.RoleOwner)
	fake := aitest.New(client).PreventStrayPrompts().Respond(aitest.Structured(remark{Speech: "a"}))

	request := comment(workspace.ID, ana.ID)
	request.Work = aiwork.Understand
	if _, err := services.From(client.Context()).AI.Ask(client.Context(), commentator, request); err != nil {
		t.Fatal(err)
	}

	sent := fake.Requests()[0].Request
	if sent.Model != "claude-haiku-5-5" || sent.ProviderOptions["anthropic"] == nil {
		t.Errorf("request = %+v", sent)
	}
}

func TestTheApplicationRefusesToStartWithAnAIThatMakesNoSense(t *testing.T) {
	for want, env := range map[string]map[string]string{
		"AI_PLAN_MODEL":              {"AI_PLAN_MODEL": "balancd"},
		"AI_MEETING_EFFORT":          {"AI_MEETING_EFFORT": "hard"},
		"AI_MEETING_MAX_STEPS":       {"AI_MEETING_MAX_STEPS": "0"},
		"AI_PLAN_TIMEOUT_SECONDS":    {"AI_PLAN_TIMEOUT_SECONDS": "4m"},
		"AI_PERSON_PER_MINUTE":       {"AI_PERSON_PER_MINUTE": "-1"},
		"AI_PRICES":                  {"AI_PRICES": "cheap"},
		"AI_WORKSPACE_MONTHLY_USD":   {"AI_WORKSPACE_MONTHLY_USD": "-5"},
		`"script" AI provider`:       {"APP_ENV": "production", "MAIL_MAILER": "resend", "AI_PROVIDER": "script"},
		"AI_TRANSCRIPTION_PROVIDER ": {"APP_ENV": "production", "MAIL_MAILER": "resend", "AI_TRANSCRIPTION_PROVIDER": "script"},
	} {
		t.Run(want, func(t *testing.T) {
			all := map[string]string{"APP_ENV": "testing", "MAIL_MAILER": "log", "APP_KEY": crypt.GenerateKey(crypt.AES256CBC)}
			maps.Copy(all, env)
			options := bootstrap.Options()
			options.Env = config.NewEnv(all)
			options.Logger = slog.New(slog.DiscardHandler)

			app, err := laravel.New(options)
			if err == nil {
				_ = app.Close()
				t.Fatal("the application started")
			}
			if !strings.Contains(err.Error(), want) {
				t.Errorf("error = %v, want it to mention %s", err, want)
			}
		})
	}
}

func TestTheDatabaseKeepsTheUsageHonest(t *testing.T) {
	client := tests.New(t)
	ctx, place := client.Context(), found(t, client)
	add := func(workspaceID int64, result models.AIResult, cost *int64) func(context.Context) error {
		return func(ctx context.Context) error {
			return model.Create(ctx, &models.AIUsage{
				WorkspaceID: workspaceID, UserID: place.owner.ID, Work: "meeting", Provider: "script", Model: "script",
				Result: result, CostMicros: cost, CreatedAt: date.Now(ctx),
			})
		}
	}

	rejects(t, ctx, "ai_usage_result_check", add(place.id, "fine", nil))
	rejects(t, ctx, "ai_usage_cost_micros_check", add(place.id, models.AISucceeded, new(int64(-1))))
	rejects(t, ctx, "ai_usage_workspace_id_foreign", add(place.id+1_000, models.AISucceeded, nil))
}

func TestTodayIsTheWorkspaces(t *testing.T) {
	client := tests.New(t)
	ctx := client.Context()
	workspace := client.Create(factories.Workspace)
	// One in the morning of the 5th in London is still the 4th in São Paulo.
	client.TravelTo(time.Date(2027, 1, 5, 1, 0, 0, 0, time.UTC))

	today := func() string {
		t.Helper()
		day, err := workspaces.Today(ctx, workspace.ID)
		if err != nil {
			t.Fatal(err)
		}

		return day.String()
	}
	if got := today(); got != "2027-01-04" {
		t.Errorf("today = %s", got)
	}
	_, err := model.Query[models.Workspace]().Where("id", "=", workspace.ID).Update(ctx, db.Values{"timezone": "Europe/London"})
	if err != nil {
		t.Fatal(err)
	}
	if got := today(); got != "2027-01-05" {
		t.Errorf("today = %s", got)
	}
	if _, err := workspaces.Today(ctx, workspace.ID+1000); !errors.Is(err, workspaces.ErrNotFound) {
		t.Errorf("err = %v", err)
	}
}
