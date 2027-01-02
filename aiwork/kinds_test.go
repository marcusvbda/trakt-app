package aiwork

import (
	"maps"
	"slices"
	"testing"
)

func TestEveryWorkIsOfAKindPeopleKnow(t *testing.T) {
	works := append(slices.Collect(maps.Keys(defaults)), Dictation)
	for _, work := range works {
		if !slices.Contains(Kinds, KindOf(string(work))) {
			t.Errorf("work %q is of kind %q", work, KindOf(string(work)))
		}
	}
	if kind := KindOf("retired"); kind != Others {
		t.Errorf("an unknown work is of kind %q", kind)
	}
}
