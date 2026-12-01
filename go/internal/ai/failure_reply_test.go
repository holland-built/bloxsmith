package ai

import (
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
)

type noKeyCreds struct{}

func (noKeyCreds) LLM() (key, base, model string) { return "", "", "" }

// A failed provider call says so in its own field, so the page can offer Try
// again with the original question. The old "try again in a moment" chip was
// sent to the model as a question.
func TestProviderFailureAsksForATryAgain(t *testing.T) {
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.WriteHeader(503)
	}))
	defer srv.Close()
	svc := New(fakeCreds{base: srv.URL}, fakeToolRunner{}, newFakeBudget(func() string { return "2026-12-01" }))
	out := svc.HandleQuery("which hosts are offline?", "")
	if out["retry"] != true {
		t.Errorf("retry = %v, want true on a provider failure", out["retry"])
	}
	for _, s := range out["suggestions"].([]string) {
		if strings.Contains(strings.ToLower(s), "try again") {
			t.Errorf("suggestion %q would be sent to the model as a question", s)
		}
	}
}

// The model cannot set the field, and an ordinary answer does not carry it.
func TestAnAnswerNeverAsksForATryAgain(t *testing.T) {
	srv, _ := chatScript(t, `{"choices":[{"finish_reason":"stop","message":{"content":"{\"answer\":\"AI error: ok\",\"retry\":true,\"suggestions\":[]}"}}],"usage":{"total_tokens":1}}`)
	svc := New(fakeCreds{base: srv.URL}, fakeToolRunner{}, newFakeBudget(func() string { return "2026-12-01" }))
	if out := svc.HandleQuery("q", ""); out["retry"] != nil {
		t.Errorf("retry = %v on a normal answer", out["retry"])
	}
}

// Both point at the place in the app where this is set, by its real labels.
func TestSetupFailuresPointToSettings(t *testing.T) {
	const place = "Settings, Integrations, AI provider"
	noKey := New(noKeyCreds{}, fakeToolRunner{}, newFakeBudget(func() string { return "2026-12-01" })).HandleQuery("q", "")["answer"].(string)
	for name, got := range map[string]string{"no key": noKey, "unknown model": providerFailure(&providerError{Status: 404})} {
		if !strings.Contains(got, place) {
			t.Errorf("%s: %q does not name %q", name, got, place)
		}
		if strings.Contains(got, ".env") || strings.Contains(got, "LLM_") {
			t.Errorf("%s: %q still names a server setting", name, got)
		}
	}
}

// The limit is the provider's own number, or none is given. The old sentence
// said "free tier" and "about 100,000 tokens" whoever the provider was.
func TestDailyLimitQuotesOnlyTheProvidersNumber(t *testing.T) {
	got := rateLimitDetail(`on tokens per day (TPD): Limit 250000, Used 249000. Please try again in 9m48s.`)
	if !strings.Contains(got, "250,000 tokens") {
		t.Errorf("%q does not quote the provider's limit", got)
	}
	for _, body := range []string{
		`on tokens per day (TPD): Limit 250000, Used 249000. Please try again in 9m48s.`,
		`on tokens per day (TPD). Please try again in 9m48s.`,
		`on tokens per day (TPD).`,
		`on requests per day (RPD): Limit 1000. Please try again in 2h1m0s.`,
		`tool call failed`,
	} {
		got := rateLimitDetail(body)
		for _, invented := range []string{"100,000", "50 questions", "free tier"} {
			if strings.Contains(got, invented) {
				t.Errorf("%q -> %q, which invents %q", body, got, invented)
			}
		}
	}
	if strings.Contains(providerFailure400, "free tier") {
		t.Errorf("%q names a plan the provider never stated", providerFailure400)
	}
}
