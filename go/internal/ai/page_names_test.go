package ai

import (
	"strings"
	"testing"
)

// Direct people to the tool that can answer each question.
func TestPromptNamesThePagesForMadeAndTemplate(t *testing.T) {
	for _, want := range []string{"Made in Bloxsmith", "Proxblox"} {
		if !strings.Contains(aiSystem, want) {
			t.Errorf("the prompt never names %q", want)
		}
	}
}
