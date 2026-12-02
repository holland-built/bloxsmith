package ai

import (
	"context"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
)

// The call that asks for an answer after every lookup round is used can fail
// like any other. Its error was discarded, and the run-out answer went out with
// Try again even when the day's limit was gone.
func TestFinalCallFailureIsHandledLikeAnyOther(t *testing.T) {
	for _, tc := range []struct {
		name   string
		status int
		body   string
		says   string
		retry  any
		limit  int
	}{
		{"daily limit", 429, `on tokens per day (TPD): Limit 250000, Used 249000. Please try again in 9m48s.`, "daily token limit", nil, 250000},
		{"server error", 503, ``, "server error", true, 0},
		{"key refused", 401, ``, "refused the key", true, 0},
	} {
		calls := 0
		srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
			if calls++; calls <= 6 {
				w.Header().Set("Content-Type", "application/json")
				_, _ = w.Write([]byte(toolCallRound))
				return
			}
			w.WriteHeader(tc.status)
			_, _ = w.Write([]byte(tc.body))
		}))
		fb := newFakeBudget(func() string { return "2026-12-01" })
		out := New(fakeCreds{base: srv.URL}, fakeToolRunner{}, fb).HandleQuery(context.Background(), "q", "")
		srv.Close()
		if a := out["answer"].(string); !strings.Contains(a, tc.says) || strings.Contains(a, "couldn't put an answer together") {
			t.Errorf("%s: answer = %q, want it to say %q", tc.name, a, tc.says)
		}
		if out["failed"] != true || out["retry"] != tc.retry {
			t.Errorf("%s: failed = %v, retry = %v, want true, %v", tc.name, out["failed"], out["retry"], tc.retry)
		}
		if _, _, limit, _ := fb.Status(); limit != tc.limit {
			t.Errorf("%s: recorded limit %d, want %d", tc.name, limit, tc.limit)
		}
	}
}

// A per-minute limit on that call is waited out once, as on any other.
func TestFinalCallWaitsOutAPerMinuteLimit(t *testing.T) {
	calls := 0
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		calls++
		switch {
		case calls <= 6:
			_, _ = w.Write([]byte(toolCallRound))
		case calls == 7:
			w.WriteHeader(429)
			_, _ = w.Write([]byte(`on tokens per minute (TPM): Limit 7000. Please try again in 0.05s.`))
		default:
			_, _ = w.Write([]byte(`{"choices":[{"finish_reason":"stop","message":{"content":"{\"answer\":\"Two subnets.\",\"suggestions\":[]}"}}]}`))
		}
	}))
	defer srv.Close()
	out := New(fakeCreds{base: srv.URL}, fakeToolRunner{}, newFakeBudget(func() string { return "2026-12-01" })).HandleQuery(context.Background(), "q", "")
	if out["answer"] != "Two subnets." {
		t.Errorf("answer = %q after %d calls, want the one after the wait", out["answer"], calls)
	}
}
