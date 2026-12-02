package server

import "testing"

// The AI page names where questions go. A base URL set only in LLM_BASE_URL
// used to read as api.groq.com, because the page looked at the vault alone.
func TestLLMSendsTo(t *testing.T) {
	cases := []struct {
		vault, env, want string
	}{
		{"", "", "api.groq.com"},
		{"", "http://10.0.0.5:11434/v1", "10.0.0.5:11434"},
		{"https://api.openai.com/v1", "http://10.0.0.5:11434/v1", "api.openai.com"},
	}
	for _, c := range cases {
		st := map[string]any{"llm": map[string]any{"base_url": c.vault}}
		if got := llmSendsTo(st, c.env); got != c.want {
			t.Errorf("vault %q env %q: got %q, want %q", c.vault, c.env, got, c.want)
		}
	}
}

// Ask AI says plainly when typed asks cannot work. A key set only in
// LLM_API_KEY counts, as it does for the questions themselves.
func TestLLMHasKey(t *testing.T) {
	cases := []struct {
		vault bool
		env   string
		want  bool
	}{
		{false, "", false},
		{true, "", true},
		{false, "gsk_x", true},
	}
	for _, c := range cases {
		st := map[string]any{"llm": map[string]any{"hasKey": c.vault}}
		if got := llmHasKey(st, c.env); got != c.want {
			t.Errorf("vault %v env %q: got %v, want %v", c.vault, c.env, got, c.want)
		}
	}
}
