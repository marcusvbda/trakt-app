package aiwork

import (
	"context"
	"encoding/json/v2"
	"errors"
	"fmt"
	"log/slog"
	"strconv"
	"strings"
	"time"

	"go.laravel.com/ai"
	"go.laravel.com/date"
	"go.laravel.com/rate"

	"app/aiusage"
	"app/models"
	"app/prompts"
)

// Reason says, for the screen, why there is no answer. What the person wrote is
// kept whatever the reason.
type Reason string

const (
	// TooMany is a person or a workspace asking too often. It passes by itself.
	TooMany Reason = "too_many"
	// OverBudget is a workspace that spent what its month allows.
	OverBudget Reason = "over_budget"
	// Invalid is an answer that was wrong twice.
	Invalid Reason = "invalid"
	// TimedOut is a provider that took too long.
	TimedOut Reason = "timed_out"
	// Unavailable is any other failure of the provider.
	Unavailable Reason = "unavailable"
)

// Error is a call without an answer. Its text has nothing of what was asked or
// answered, so it can be logged.
type Error struct {
	Reason Reason
	// Status is the provider's HTTP status, when it gave one.
	Status int
	err    error
}

func (e *Error) Error() string {
	if e.Status != 0 {
		return fmt.Sprintf("no answer from the ai: %s (status %d)", e.Reason, e.Status)
	}

	return fmt.Sprintf("no answer from the ai: %s", e.Reason)
}

// Is matches a cause without showing it.
func (e *Error) Is(target error) bool { return errors.Is(e.err, target) }

// Runner calls the providers.
type Runner struct {
	cfg    Config
	ledger *aiusage.Ledger
}

// NewRunner returns a runner that records in the ledger.
func NewRunner(cfg Config, ledger *aiusage.Ledger) *Runner { return &Runner{cfg: cfg, ledger: ledger} }

// Request is one thing asked of a provider, on behalf of a person in a workspace.
// Both must have been authorized already.
type Request[T any] struct {
	Work        Work
	WorkspaceID int64
	UserID      int64
	Prompt      prompts.Prompt
	// Input is the message: what people wrote, each value inside [prompts.Data].
	Input string
	// Tools only read and compute, and are bound to the workspace and the person.
	Tools []ai.Tool
	// Check is the domain's say over an answer that has the right structure. What
	// it returns is sent back to the model, once, in the words of the error.
	Check func(ctx context.Context, answer T) error
	// Said receives what the maestro has said so far, at most every
	// [SpeechInterval]. It starts over when the model does.
	Said func(ctx context.Context, text string)
}

// SpeechInterval is the least time between two pieces of speech.
const SpeechInterval = 150 * time.Millisecond

// Ask returns the answer of an agent once it passed the schema and the check. The
// agent brings its name and its structure; everything else is decided here.
func (r *Runner) Ask[T any](ctx context.Context, agent ai.Definition[T], request Request[T]) (T, error) {
	var none T
	settings, known := r.cfg.Works[request.Work]
	if !known {
		return none, fmt.Errorf("ai work %q has no settings", request.Work)
	}
	if err := r.Allow(ctx, request.WorkspaceID, request.UserID); err != nil {
		return none, err
	}

	agent = agent.
		Instructions(request.Prompt.Instructions()).
		CacheInstructions(true).
		Model(settings.Model).
		Reasoning(settings.Effort).
		MaxOutputTokens(settings.MaxOutputTokens).
		MaxSteps(settings.MaxSteps).
		Timeout(settings.Timeout).
		Tools(request.Tools...)
	if settings.Effort == ai.ReasoningNone {
		agent = withoutReasoning(ctx, agent, settings.Model)
	}

	messages := []ai.Message{ai.UserMessage(request.Input)}
	for range 2 {
		answer, raw, refused, err := r.try(ctx, agent, settings, request, messages)
		if err != nil {
			return none, err
		}
		if refused == nil {
			return answer, nil
		}
		messages = append(messages, ai.AssistantMessage(raw), ai.UserMessage(
			"The application refused that answer. Answer again, whole, with this corrected:\n"+
				prompts.Data("refusal", refused.Error())))
	}

	return none, &Error{Reason: Invalid}
}

// try makes one call. refused is what the domain has against the answer.
func (r *Runner) try[T any](
	ctx context.Context, agent ai.Definition[T], settings Settings, request Request[T], messages []ai.Message,
) (answer T, raw string, refused, err error) {
	ctx = aiusage.Attribute(ctx, aiusage.Call{
		WorkspaceID: request.WorkspaceID, UserID: request.UserID,
		Work: string(request.Work), Effort: string(settings.Effort), PromptVersion: request.Prompt.Version(),
	})
	limited, cancel := context.WithTimeout(ctx, settings.Timeout)
	defer cancel()

	response, err := listen(limited, agent.Messages(messages...).Stream(limited), request.Said)
	if err != nil {
		// The SDK may report the end of the time as a failed request.
		if limited.Err() != nil && ctx.Err() == nil {
			err = errors.Join(context.DeadlineExceeded, err)
		}

		return answer, "", nil, r.failure(ctx, request.Work, err)
	}
	if request.Check != nil {
		refused = request.Check(ctx, response.Output)
	}
	if refused == nil {
		return response.Output, "", nil, nil
	}
	if err := aiusage.Reject(ctx); err != nil {
		slog.WarnContext(ctx, "ai call not marked as rejected", "work", request.Work, "error", err)
	}
	encoded, err := json.Marshal(response.Output)
	if err != nil {
		return answer, "", nil, fmt.Errorf("encode the refused answer: %w", err)
	}

	return answer, string(encoded), refused, nil
}

// listen consumes the answer as it arrives.
func listen[T any](ctx context.Context, stream *ai.Stream[T], said func(context.Context, string)) (*ai.Response[T], error) {
	var (
		voice speech
		sent  string
		last  time.Time
		text  string
	)
	send := func() {
		if said != nil && text != sent {
			said(ctx, text)
			sent, last = text, date.Now(ctx)
		}
	}
	for event, err := range stream.Events() {
		if err != nil {
			return nil, err
		}
		switch event.Kind {
		case ai.StreamEventStepStart:
			// A new step writes the answer from the beginning.
			voice.reset()
		case ai.StreamEventTextDelta:
			if text = voice.add(event.Delta); date.Now(ctx).Sub(last) >= SpeechInterval {
				send()
			}
		case ai.StreamEventFinish:
			send()

			return event.Response, nil
		}
	}

	return nil, errors.New("the answer ended without a result")
}

// failure logs what happened, without a word of the exchange, and returns what
// the screen needs.
func (r *Runner) failure(ctx context.Context, work Work, cause error) error {
	failure := &Error{Reason: Unavailable, err: cause}
	switch aiusage.ResultOf(cause) {
	case models.AIInvalid:
		failure.Reason = Invalid
	case models.AITimedOut:
		failure.Reason = TimedOut
	}
	var provider *ai.ProviderError
	if errors.As(cause, &provider) {
		failure.Status = provider.Status
	}
	slog.ErrorContext(ctx, "ai call failed", "work", work, "reason", failure.Reason, "provider_status", failure.Status,
		"cause", fmt.Sprintf("%T", cause))

	return failure
}

// Allow refuses a person or a workspace that asked too much. Each call counts.
func (r *Runner) Allow(ctx context.Context, workspaceID, userID int64) error {
	if err := r.ledger.Allow(ctx, workspaceID); err != nil {
		if errors.Is(err, aiusage.ErrOverBudget) {
			return &Error{Reason: OverBudget, err: err}
		}

		return err
	}
	workspace := strconv.FormatInt(workspaceID, 10)
	for key, limit := range map[string]rate.Limit{
		"ai:workspaces." + workspace: rate.PerHour(r.cfg.Limits.WorkspacePerHour),
		"ai:workspaces." + workspace + ".users." + strconv.FormatInt(userID, 10): rate.PerMinute(r.cfg.Limits.PersonPerMinute),
	} {
		_, err := rate.Attempt(ctx, key, limit)
		var tooMany *rate.TooManyAttemptsError
		if errors.As(err, &tooMany) {
			return &Error{Reason: TooMany, err: err}
		}
		if err != nil {
			return fmt.Errorf("count the ai calls: %w", err)
		}
	}

	return nil
}

// withoutReasoning turns off what Claude Haiku does when nothing is said about
// it. Other models either do not reason unless asked, or refuse the setting.
func withoutReasoning[T any](ctx context.Context, agent ai.Definition[T], model ai.Model) ai.Definition[T] {
	if !strings.Contains(ModelName(ctx, model), "claude-haiku-5") {
		return agent
	}
	off := map[string]any{"thinking": map[string]any{"type": "disabled"}}

	return agent.Option("anthropic", off).Option("laravel-cloud", off)
}

// ModelName returns the name of the model that a tier is at the default provider.
func ModelName(ctx context.Context, model ai.Model) string {
	registry := ai.From(ctx)
	provider, found := registry.Provider(registry.Default())
	if !found {
		return model.String()
	}
	for _, tier := range tiers {
		if model == tier {
			return provider.DefaultModel(model)
		}
	}

	return model.String()
}
