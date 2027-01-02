// Package aiusage records every call to an AI provider: who caused it, what it
// used, and what it cost. It listens to the SDK's own events, so that no call is
// left out. It never sees what was asked or answered.
package aiusage

import (
	"context"
	"errors"
	"fmt"
	"log/slog"
	"math"
	"strconv"
	"time"

	"go.laravel.com/ai"
	"go.laravel.com/config"
	"go.laravel.com/date"
	"go.laravel.com/db"
	"go.laravel.com/model"

	"app/models"
)

// ErrOverBudget reports a workspace that spent what its month allows.
var ErrOverBudget = errors.New("the workspace reached its monthly cost of AI")

// ErrUnattributed reports a call nobody answers for.
var ErrUnattributed = errors.New("a call to an AI provider has no workspace and person")

// Call says on whose behalf a provider is called, and for what.
type Call struct {
	WorkspaceID   int64
	UserID        int64
	Work          string
	Effort        string
	PromptVersion string
}

type callKey struct{}

// mark is a call on its way, and the row it became.
type mark struct {
	Call
	id int64
}

// Attribute returns a context whose calls are recorded as the given one. Use it
// for a single call.
func Attribute(ctx context.Context, call Call) context.Context {
	return context.WithValue(ctx, callKey{}, &mark{Call: call})
}

// Ledger writes the record and knows the prices.
type Ledger struct {
	prices Prices
	// cap is in millionths of a dollar, and 0 is none.
	cap int64
}

// NewLedger returns a ledger that allows each workspace so many dollars a month,
// or any amount when it is 0.
func NewLedger(prices Prices, monthlyDollars int) *Ledger {
	return &Ledger{prices: prices, cap: int64(monthlyDollars) * 1_000_000}
}

// FromEnv returns the ledger that AI_PRICES and AI_WORKSPACE_MONTHLY_USD describe.
func FromEnv(env *config.Env) *Ledger {
	monthly := env.Value("AI_WORKSPACE_MONTHLY_USD", 20, func(text string) (int, error) {
		dollars, err := strconv.Atoi(text)
		if err != nil || dollars < 0 || dollars > 1_000_000 {
			return 0, errors.New("must be a whole number of dollars, or 0 for no cap")
		}

		return dollars, nil
	})

	return NewLedger(ReadPrices(env), monthly)
}

// Prompted records an agent's answer.
func (l *Ledger) Prompted(ctx context.Context, event ai.Prompted) error {
	return l.text(ctx, event.Provider, event.Model, event.Usage, event.Duration, models.AISucceeded)
}

// PromptFailed records a call that ended in an error. The SDK does not know the
// tokens of an answer that broke off in the middle, so only what ended before it
// is counted.
func (l *Ledger) PromptFailed(ctx context.Context, event ai.PromptFailed) error {
	return l.text(ctx, event.Provider, event.Model, event.Usage, event.Duration, ResultOf(event.Err))
}

// Transcribed records a transcription.
func (l *Ledger) Transcribed(ctx context.Context, event ai.TranscriptionGenerated) error {
	row := models.AIUsage{
		Provider: event.Provider, Model: event.Model, Result: models.AISucceeded, DurationMS: event.Duration.Milliseconds(),
	}
	price, priced := l.prices.Of(event.Provider, event.Model)
	if seconds := event.Usage.AudioSeconds; seconds != nil {
		milliseconds := int64(math.Ceil(*seconds * 1000))
		row.AudioMS = &milliseconds
		if priced {
			row.CostMicros = new(price.audio(milliseconds))
		}
	}
	count(&row, event.Usage.Usage)
	if row.CostMicros == nil {
		warnUnpriced(ctx, event.Provider, event.Model)
	}

	return l.write(ctx, row)
}

// TranscriptionFailed records a transcription that ended in an error.
func (l *Ledger) TranscriptionFailed(ctx context.Context, event ai.TranscriptionFailed) error {
	return l.write(ctx, models.AIUsage{
		Provider: event.Provider, Model: event.Model, Result: ResultOf(event.Err), DurationMS: event.Duration.Milliseconds(),
	})
}

func (l *Ledger) text(ctx context.Context, provider, model string, usage ai.Usage, took time.Duration, result models.AIResult) error {
	row := models.AIUsage{Provider: provider, Model: model, Result: result, DurationMS: took.Milliseconds()}
	count(&row, usage)
	// A failure that used nothing anyone knows of has an unknown cost.
	if usage != (ai.Usage{}) {
		if price, priced := l.prices.Of(provider, model); priced {
			row.CostMicros = new(price.tokens(usage))
		} else {
			warnUnpriced(ctx, provider, model)
		}
	}

	return l.write(ctx, row)
}

func count(row *models.AIUsage, usage ai.Usage) {
	row.InputTokens = int64(usage.InputTokens)
	row.OutputTokens = int64(usage.OutputTokens)
	row.CacheReadTokens = int64(usage.CacheReadTokens)
	row.CacheWriteTokens = int64(usage.CacheWriteTokens)
	row.ReasoningTokens = int64(usage.ReasoningTokens)
}

func warnUnpriced(ctx context.Context, provider, model string) {
	slog.WarnContext(ctx, "ai call without a known cost", "provider", provider, "model", model)
}

// write saves the row even when the call's own time is over.
func (l *Ledger) write(ctx context.Context, row models.AIUsage) error {
	call, attributed := ctx.Value(callKey{}).(*mark)
	if !attributed {
		slog.ErrorContext(ctx, "ai call not recorded", "provider", row.Provider, "model", row.Model, "error", ErrUnattributed)

		return ErrUnattributed
	}
	ctx = context.WithoutCancel(ctx)
	row.WorkspaceID, row.UserID = call.WorkspaceID, call.UserID
	row.Work, row.Effort, row.PromptVersion = call.Work, call.Effort, call.PromptVersion
	row.CreatedAt = date.Now(ctx)
	if err := model.Create(ctx, &row); err != nil {
		slog.ErrorContext(ctx, "ai call not recorded", "workspace_id", row.WorkspaceID, "work", row.Work, "error", err)

		return fmt.Errorf("record the ai call: %w", err)
	}
	call.id = row.ID
	// A call at no known cost changes nothing that anyone sees.
	if l.cap > 0 && row.CostMicros != nil && *row.CostMicros > 0 {
		notify(ctx, row.WorkspaceID)
	}

	return nil
}

// Reject marks the call of this context as one whose answer broke a rule of the
// domain.
func Reject(ctx context.Context) error {
	call, attributed := ctx.Value(callKey{}).(*mark)
	if !attributed || call.id == 0 {
		return ErrUnattributed
	}
	_, err := model.Query[models.AIUsage]().
		Where("workspace_id", "=", call.WorkspaceID).
		Where("id", "=", call.id).
		Update(context.WithoutCancel(ctx), db.Values{"result": models.AIRejected})
	if err != nil {
		return fmt.Errorf("mark the ai call as rejected: %w", err)
	}

	return nil
}

// ResultOf says how a call that returned this error ended.
func ResultOf(err error) models.AIResult {
	var invalid *ai.InvalidOutputError
	switch {
	case err == nil:
		return models.AISucceeded
	case errors.As(err, &invalid):
		return models.AIInvalid
	case errors.Is(err, context.DeadlineExceeded):
		return models.AITimedOut
	default:
		return models.AIFailed
	}
}

// Allow refuses a workspace that spent what its month allows. Calls that run
// together may pass the cap by what they cost, because a cost is known only at
// the end.
func (l *Ledger) Allow(ctx context.Context, workspaceID int64) error {
	if l.cap == 0 {
		return nil
	}
	month, err := l.Month(ctx, workspaceID)
	if err != nil {
		return err
	}
	if month.State() == Reached {
		return ErrOverBudget
	}

	return nil
}
