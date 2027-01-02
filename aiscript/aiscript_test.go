package aiscript_test

import (
	"context"
	"errors"
	"strings"
	"testing"

	"go.laravel.com/ai"
	"go.laravel.com/config"

	"app/aiscript"
)

func TestTheScriptIsRefusedWhereRealPeopleAre(t *testing.T) {
	for _, environment := range []config.Environment{config.Production, config.Staging, "preview"} {
		if err := aiscript.Check(environment, "anthropic", aiscript.Name); !errors.Is(err, aiscript.ErrEnvironment) {
			t.Errorf("%s: %v", environment, err)
		}
		if err := aiscript.Check(environment, "anthropic", "openai"); err != nil {
			t.Errorf("%s refuses real providers: %v", environment, err)
		}
	}
	for _, environment := range []config.Environment{config.Local, config.Testing} {
		if err := aiscript.Check(environment, aiscript.Name, aiscript.Name); err != nil {
			t.Errorf("%s: %v", environment, err)
		}
	}
}

func TestTheFirstScriptThatKnowsAnswers(t *testing.T) {
	broken := errors.New("broken")
	provider := aiscript.New(
		func(request ai.TextRequest) (any, bool) { return broken, request.Instructions == "fail" },
		func(request ai.TextRequest) (any, bool) {
			return map[string]string{"speech": "two words"}, request.Instructions == "talk"
		},
	)

	step, err := provider.GenerateText(t.Context(), ai.TextRequest{Instructions: "talk"})
	if err != nil || step.Text != `{"speech":"two words"}` || step.Usage.OutputTokens == 0 {
		t.Errorf("step = %+v, %v", step, err)
	}

	var streamed strings.Builder
	var (
		last ai.StreamChunk
		used ai.Usage
	)
	for chunk, err := range provider.StreamText(t.Context(), ai.TextRequest{Instructions: "talk"}) {
		if err != nil {
			t.Fatal(err)
		}
		streamed.WriteString(chunk.Delta)
		last = chunk
		if chunk.Kind == ai.ChunkUsage {
			used = *chunk.Usage
		}
	}
	if streamed.String() != step.Text || last.Kind != ai.ChunkFinish || used != step.Usage {
		t.Errorf("streamed %q, ended with %q, and used %+v", streamed.String(), last.Kind, used)
	}

	for _, instructions := range []string{"fail", "nobody knows"} {
		if _, err := provider.GenerateText(t.Context(), ai.TextRequest{Instructions: instructions}); err == nil {
			t.Errorf("%q was answered", instructions)
		}
	}
	stopped, cancel := context.WithCancel(t.Context())
	cancel()
	provider.Pause = 1 << 40
	for _, err := range provider.StreamText(stopped, ai.TextRequest{Instructions: "talk"}) {
		if err != nil && !errors.Is(err, context.Canceled) {
			t.Error(err)
		}
	}
}
