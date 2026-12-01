package server

import (
	"context"
	"io"
	"net/http"
	"net/http/httptest"
	"strings"
	"sync/atomic"
	"testing"
	"time"

	"bloxsmith/internal/ai"
	"bloxsmith/internal/config"
)

type stopTools struct {
	started chan string
	release chan struct{}
	n       atomic.Int32
}

func (s *stopTools) RunAITool(_ context.Context, name string, _ map[string]any) string {
	s.n.Add(1)
	s.started <- name
	<-s.release
	return `{"summary":"1 host"}`
}

// askAndStop sends a question through the real handler and returns the cancel
// that does what the page's Stop does: close the request.
func askAndStop(t *testing.T, provider string, tools ai.ToolRunner) (cancel func(), handlerDone <-chan struct{}) {
	t.Helper()
	d := &Deps{Cfg: &config.Config{Port: "8080"}, AI: ai.New(llmCreds{provider}, tools, noBudget{})}
	done := make(chan struct{})
	h := d.body(d.apiQuery)
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		defer close(done)
		h(w, r)
	}))
	t.Cleanup(srv.Close)
	ctx, stop := context.WithCancel(context.Background())
	t.Cleanup(stop)
	req, _ := http.NewRequestWithContext(ctx, "POST", srv.URL, strings.NewReader(`{"question":"q"}`))
	go func() {
		if resp, err := http.DefaultClient.Do(req); err == nil {
			resp.Body.Close()
		}
	}()
	return stop, done
}

func waitFor(t *testing.T, what string, ch <-chan struct{}) {
	t.Helper()
	select {
	case <-ch:
	case <-time.After(5 * time.Second):
		t.Fatalf("%s did not happen within 5 s", what)
	}
}

// Stop reaches the provider: it sees its call cancelled at once, not when the
// server's own 55 s runs out.
func TestStopEndsTheProviderCall(t *testing.T) {
	called, cancelled, release := make(chan struct{}), make(chan struct{}), make(chan struct{})
	var calls atomic.Int32
	provider := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		_, _ = io.Copy(io.Discard, r.Body)
		if calls.Add(1) > 1 {
			return
		}
		close(called)
		select {
		case <-r.Context().Done():
			close(cancelled)
		case <-release:
		}
	}))
	t.Cleanup(provider.Close)
	t.Cleanup(func() { close(release) })
	tools := &stopTools{started: make(chan string, 9), release: make(chan struct{})}
	stop, done := askAndStop(t, provider.URL, tools)
	waitFor(t, "the provider call", called)
	stop()
	waitFor(t, "the provider seeing the cancel", cancelled)
	waitFor(t, "the handler returning", done)
	if n := calls.Load(); n != 1 {
		t.Errorf("%d provider calls, want 1: nothing is asked again after Stop", n)
	}
	if n := tools.n.Load(); n != 0 {
		t.Errorf("%d lookups started, want 0", n)
	}
}

// Stop while a lookup runs: the next lookup of the same round never starts, and
// the provider is not called again.
func TestStopStartsNoFurtherLookup(t *testing.T) {
	var calls atomic.Int32
	provider := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		calls.Add(1)
		_, _ = io.WriteString(w, `{"choices":[{"finish_reason":"tool_calls","message":{"role":"assistant","tool_calls":[
			{"id":"1","function":{"name":"get_hosts","arguments":"{}"}},
			{"id":"2","function":{"name":"get_dns","arguments":"{}"}}]}}]}`)
	}))
	t.Cleanup(provider.Close)
	tools := &stopTools{started: make(chan string, 9), release: make(chan struct{})}
	stop, done := askAndStop(t, provider.URL, tools)
	select {
	case <-tools.started:
	case <-time.After(5 * time.Second):
		t.Fatal("the first lookup did not start")
	}
	stop()
	// The server notices a closed request a moment after the page closes it.
	time.Sleep(300 * time.Millisecond)
	close(tools.release)
	waitFor(t, "the handler returning", done)
	if n := tools.n.Load(); n != 1 {
		t.Errorf("%d lookups started, want only the one already running", n)
	}
	if n := calls.Load(); n != 1 {
		t.Errorf("%d provider calls, want 1", n)
	}
}

// Stop while the server waits out a per-minute limit ends the wait.
func TestStopEndsThePerMinuteWait(t *testing.T) {
	called := make(chan struct{}, 9)
	provider := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.WriteHeader(http.StatusTooManyRequests)
		_, _ = io.WriteString(w, `{"error":{"message":"on tokens per minute (TPM): Limit 7000. Please try again in 20s."}}`)
		called <- struct{}{}
	}))
	t.Cleanup(provider.Close)
	stop, done := askAndStop(t, provider.URL, &stopTools{})
	waitFor(t, "the provider call", called)
	time.Sleep(200 * time.Millisecond)
	stop()
	waitFor(t, "the handler returning", done)
	if len(called) != 0 {
		t.Errorf("the provider was called again after Stop")
	}
}
