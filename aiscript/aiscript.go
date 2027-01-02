// Package aiscript is an AI provider that reads its answers from a script, for a
// developer without a key and for the end-to-end tests. It reaches nothing.
package aiscript

import (
	"context"
	"encoding/json/v2"
	"errors"
	"iter"
	"strings"
	"time"

	"go.laravel.com/ai"
	"go.laravel.com/config"
)

// Name selects the provider, in AI_PROVIDER and AI_TRANSCRIPTION_PROVIDER.
const Name = "script"

// ErrEnvironment reports the script selected where real people are.
var ErrEnvironment = errors.New(`the "script" AI provider is only for APP_ENV=local or testing; set AI_PROVIDER and AI_TRANSCRIPTION_PROVIDER to real ones`)

// Check refuses the script outside a developer's machine and the tests.
func Check(environment config.Environment, providers ...string) error {
	for _, provider := range providers {
		if provider == Name && environment != config.Local && environment != config.Testing {
			return ErrEnvironment
		}
	}

	return nil
}

// Script answers the requests it knows. The answer is encoded as JSON, and an
// error is the provider's failure.
type Script func(request ai.TextRequest) (answer any, known bool)

// Dictated is what every recording says.
const Dictated = "Texto ditado de exemplo"

// Provider implements [ai.TextProvider] and [ai.TranscriptionProvider].
type Provider struct {
	scripts []Script
	// Pause is between two pieces of an answer, so that it is seen arriving.
	Pause time.Duration
}

// New returns a provider that answers with the first script that knows how.
func New(scripts ...Script) *Provider { return &Provider{scripts: scripts} }

// Name implements [ai.TextProvider].
func (p *Provider) Name() string { return Name }

// DefaultModel implements [ai.TextProvider].
func (p *Provider) DefaultModel(ai.Model) string { return "script-1" }

// DefaultTranscriptionModel implements [ai.TranscriptionProvider].
func (p *Provider) DefaultTranscriptionModel() string { return "script-1" }

// Transcribe implements [ai.TranscriptionProvider].
func (p *Provider) Transcribe(_ context.Context, request ai.TranscriptionRequest) (*ai.TranscriptionProviderResponse, error) {
	return &ai.TranscriptionProviderResponse{
		Text: Dictated, Model: request.Model, Usage: ai.TranscriptionUsage{AudioSeconds: new(1.5)},
	}, nil
}

func (p *Provider) answer(request ai.TextRequest) (string, error) {
	for _, script := range p.scripts {
		answer, known := script(request)
		if !known {
			continue
		}
		if err, failed := answer.(error); failed {
			return "", err
		}
		encoded, err := json.Marshal(answer)

		return string(encoded), err
	}

	return "", &ai.ProviderError{Provider: Name, Message: "no script knows this request"}
}

// GenerateText implements [ai.TextProvider].
func (p *Provider) GenerateText(_ context.Context, request ai.TextRequest) (ai.TextStep, error) {
	text, err := p.answer(request)
	if err != nil {
		return ai.TextStep{}, err
	}

	return ai.TextStep{
		Text: text, Usage: usage(request, text), FinishReason: ai.FinishStop, Model: request.Model, Provider: Name,
	}, nil
}

// StreamText implements [ai.TextProvider].
func (p *Provider) StreamText(ctx context.Context, request ai.TextRequest) iter.Seq2[ai.StreamChunk, error] {
	return func(yield func(ai.StreamChunk, error) bool) {
		text, err := p.answer(request)
		if err != nil {
			yield(ai.StreamChunk{}, err)

			return
		}
		for piece := range pieces(text) {
			if !yield(ai.StreamChunk{Kind: ai.ChunkTextDelta, Delta: piece}, nil) {
				return
			}
			select {
			case <-ctx.Done():
				yield(ai.StreamChunk{}, ctx.Err())

				return
			case <-time.After(p.Pause):
			}
		}
		used := usage(request, text)
		// The SDK reads the usage from a chunk of its own.
		if !yield(ai.StreamChunk{Kind: ai.ChunkUsage, Usage: &used}, nil) {
			return
		}
		yield(ai.StreamChunk{Kind: ai.ChunkFinish, FinishReason: ai.FinishStop, Model: request.Model}, nil)
	}
}

// pieces breaks the text after each space, as a model writes words.
func pieces(text string) iter.Seq[string] { return strings.SplitAfterSeq(text, " ") }

// usage makes up token counts from the sizes, so that the record has some.
func usage(request ai.TextRequest, text string) ai.Usage {
	return ai.Usage{InputTokens: uint64(len(request.Instructions) / 4), OutputTokens: uint64(len(text)/4 + 1)}
}
