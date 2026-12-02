package ai

import (
	"context"
	"strings"
	"testing"
)

// The page shows the Download link itself, so the model is told not to write one.
func TestVisibilityToolSaysThePageShowsTheLink(t *testing.T) {
	for _, raw := range aiTools {
		fn := raw.(map[string]any)["function"].(map[string]any)
		if fn["name"] == "visibility_counts" && !strings.Contains(fn["description"].(string), "never write a link") {
			t.Errorf("visibility_counts description still lets the model write a link: %q", fn["description"])
		}
	}
}

// The trace is what the page decides on, so a lookup that failed has no fact.
type failingVisTool struct{}

func (failingVisTool) RunAITool(context.Context, string, map[string]any) string {
	return "Could not reach Infoblox."
}

func TestFailedToolLeavesNoFactInTheTrace(t *testing.T) {
	srv, _ := chatScript(t,
		strings.Replace(toolCallRound, "get_subnets", "visibility_counts", 1),
		`{"choices":[{"finish_reason":"stop","message":{"content":"{\"answer\":\"No.\",\"suggestions\":[]}"}}],"usage":{"total_tokens":1}}`)
	svc := New(fakeCreds{base: srv.URL}, failingVisTool{}, newFakeBudget(func() string { return "2026-12-01" }))
	tr := svc.HandleQuery(context.Background(), "q", "")["trace"].([]map[string]any)
	if tr[0]["tool"] != "visibility_counts" || tr[0]["fact"] != "" {
		t.Fatalf("trace = %v", tr)
	}
}
