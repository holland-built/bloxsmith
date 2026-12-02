package ai

import (
	"strings"
	"testing"
)

// Two questions Ask AI cannot look up, so it names the page that answers them.
// The page names are the ones in the menu.
func TestPromptNamesThePagesForMadeAndTemplate(t *testing.T) {
	for _, want := range []string{"Made with Bloxsmith", "Compare to template"} {
		if !strings.Contains(aiSystem, want) {
			t.Errorf("the prompt never names the page %q", want)
		}
	}
}
