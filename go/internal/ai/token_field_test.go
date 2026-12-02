package ai

import (
	"context"
	"encoding/json"
	"io"
	"net/http"
	"strings"
	"testing"
)

// capture answers every request itself, so no provider is reached, and keeps
// the body that would have gone out.
type capture struct {
	host string
	body map[string]any
}

func (c *capture) RoundTrip(r *http.Request) (*http.Response, error) {
	c.host, c.body = r.URL.Hostname(), nil
	_ = json.NewDecoder(r.Body).Decode(&c.body)
	return &http.Response{StatusCode: 200, Header: http.Header{}, Body: io.NopCloser(strings.NewReader(
		`{"choices":[{"finish_reason":"stop","message":{"content":"{\"answer\":\"ok\",\"suggestions\":[]}"}}]}`))}, nil
}

type modelCreds struct{ base, model, effort string }

func (c modelCreds) LLM() (key, base, model string) { return "k", c.base, c.model }
func (c modelCreds) LLMEffort() string              { return c.effort }

// OpenAI's newer models refuse max_tokens, so its own host gets
// max_completion_tokens. Every other provider keeps max_tokens.
func TestAskSendsTheTokenFieldTheHostTakes(t *testing.T) {
	for _, tc := range []struct{ base, host, want, not string }{
		{"https://api.openai.com/v1", "api.openai.com", "max_completion_tokens", "max_tokens"},
		{"https://API.OpenAI.com/v1", "API.OpenAI.com", "max_completion_tokens", "max_tokens"},
		{"", "api.groq.com", "max_tokens", "max_completion_tokens"},
		{"https://api.anthropic.com/v1", "api.anthropic.com", "max_tokens", "max_completion_tokens"},
		{"https://api.openai.com.example/v1", "api.openai.com.example", "max_tokens", "max_completion_tokens"},
		{"https://gw.example/api.openai.com/v1", "gw.example", "max_tokens", "max_completion_tokens"},
	} {
		c := &capture{}
		svc := New(modelCreds{tc.base, "gpt-6-luna", "none"}, fakeToolRunner{}, newFakeBudget(func() string { return "2026-12-01" }))
		svc.http = &http.Client{Transport: c}
		svc.HandleQuery(context.Background(), "q", "")
		if c.host != tc.host {
			t.Fatalf("%q went to %q, want %q", tc.base, c.host, tc.host)
		}
		if c.body[tc.want] != float64(answerTokens) {
			t.Errorf("%s: %s = %v, want %d", tc.host, tc.want, c.body[tc.want], answerTokens)
		}
		if _, sent := c.body[tc.not]; sent {
			t.Errorf("%s: %s was sent", tc.host, tc.not)
		}
		if c.body["model"] != "gpt-6-luna" || c.body["reasoning_effort"] != "none" {
			t.Errorf("%s: model %v, effort %v", tc.host, c.body["model"], c.body["reasoning_effort"])
		}
	}
}

// A model a provider has shut down answers 404, so the reader is told that is
// what it usually means and where to pick another.
func TestMissingModelSaysItMayHaveBeenShutDown(t *testing.T) {
	got := providerFailure(&providerError{Status: 404})
	for _, want := range []string{"may have been shut down", "Settings, Integrations, AI provider"} {
		if !strings.Contains(got, want) {
			t.Errorf("%q does not say %q", got, want)
		}
	}
}
