package ai

import (
	"context"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"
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
	out := svc.HandleQuery(context.Background(), "which hosts are offline?", "")
	if out["retry"] != true {
		t.Errorf("retry = %v, want true on a provider failure", out["retry"])
	}
	if out["failed"] != true {
		t.Errorf("failed = %v, want true so the page uses its error box", out["failed"])
	}
	if s := out["suggestions"].([]string); len(s) != 0 {
		t.Errorf("suggestions = %q, want none beside a failure", s)
	}
}

// No key, and a model the provider does not know, are failures too.
func TestSetupFailuresAreMarkedFailed(t *testing.T) {
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.WriteHeader(404)
	}))
	defer srv.Close()
	for name, c := range map[string]Creds{"no key": noKeyCreds{}, "unknown model": fakeCreds{base: srv.URL}} {
		out := New(c, fakeToolRunner{}, newFakeBudget(func() string { return "2026-12-01" })).HandleQuery(context.Background(), "q", "")
		if out["failed"] != true || out["retry"] != true {
			t.Errorf("%s: failed = %v, retry = %v, want both", name, out["failed"], out["retry"])
		}
	}
}

// A daily limit that is used up: asking again cannot work yet, so no retry. A
// per-minute one clears, so it keeps it. Only a 429 counts, whatever a body says.
func TestUsedUpDailyLimitOffersNoTryAgain(t *testing.T) {
	for _, tc := range []struct {
		status int
		body   string
		retry  any
	}{
		{429, `on tokens per day (TPD): Limit 250000, Used 249000. Please try again in 9m48s.`, nil},
		{429, `on requests per day (RPD): Limit 1000.`, nil},
		{429, `on tokens per minute (TPM): Limit 6000.`, true},
		{400, `the text says tokens per day`, true},
	} {
		srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
			w.WriteHeader(tc.status)
			_, _ = w.Write([]byte(tc.body))
		}))
		out := New(fakeCreds{base: srv.URL}, fakeToolRunner{}, newFakeBudget(func() string { return "2026-12-01" })).HandleQuery(context.Background(), "q", "")
		srv.Close()
		if out["failed"] != true || out["retry"] != tc.retry {
			t.Errorf("%d %s: failed = %v, retry = %v, want true, %v", tc.status, tc.body, out["failed"], out["retry"], tc.retry)
		}
	}
}

// The model cannot set the field, and an ordinary answer does not carry it.
func TestAnAnswerNeverAsksForATryAgain(t *testing.T) {
	srv, _ := chatScript(t, `{"choices":[{"finish_reason":"stop","message":{"content":"{\"answer\":\"AI error: ok\",\"retry\":true,\"failed\":true,\"suggestions\":[]}"}}],"usage":{"total_tokens":1}}`)
	svc := New(fakeCreds{base: srv.URL}, fakeToolRunner{}, newFakeBudget(func() string { return "2026-12-01" }))
	if out := svc.HandleQuery(context.Background(), "q", ""); out["retry"] != nil || out["failed"] != nil {
		t.Errorf("retry = %v, failed = %v on a normal answer", out["retry"], out["failed"])
	}
}

// Both point at the place in the app where this is set, by its real labels.
func TestSetupFailuresPointToSettings(t *testing.T) {
	const place = "Settings, Integrations, AI provider"
	noKey := New(noKeyCreds{}, fakeToolRunner{}, newFakeBudget(func() string { return "2026-12-01" })).HandleQuery(context.Background(), "q", "")["answer"].(string)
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

// A question that runs out of time is a failure the same question can follow.
func TestTimeoutOffersTryAgain(t *testing.T) {
	old := queryTimeout
	queryTimeout = 50 * time.Millisecond
	defer func() { queryTimeout = old }()
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		time.Sleep(300 * time.Millisecond)
	}))
	defer srv.Close()
	out := New(fakeCreds{base: srv.URL}, fakeToolRunner{}, newFakeBudget(func() string { return "2026-12-01" })).HandleQuery(context.Background(), "q", "")
	if !strings.Contains(out["answer"].(string), "timed out") || out["failed"] != true || out["retry"] != true {
		t.Errorf("out = %v, want a timed-out failure with retry", out)
	}
}
