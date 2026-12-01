package server

import (
	"io"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	"bloxsmith/internal/ai"
	"bloxsmith/internal/config"
	"bloxsmith/internal/rest"
)

// POST /api/query carries the account its chat belongs to. When that is not the
// account this request is bound to, nothing goes to the AI provider.

type llmCreds struct{ base string }

func (c llmCreds) LLM() (key, base, model string) { return "k", c.base, "m" }

type noBudget struct{}

func (noBudget) AddTokens(int) (int, string)      { return 0, "" }
func (noBudget) RecordLimit(int)                  {}
func (noBudget) Status() (int, string, int, bool) { return 0, "", 0, false }

// onRead runs fn when the body is read, which is after the request was pinned.
type onRead struct {
	io.Reader
	fn func()
}

func (o *onRead) Read(p []byte) (int, error) {
	if o.fn != nil {
		o.fn()
		o.fn = nil
	}
	return o.Reader.Read(p)
}

func TestQueryRefusesAnotherAccountsChat(t *testing.T) {
	for _, tc := range []struct {
		name, body string
		during     func(*Deps)
		refused    bool
	}{
		{"same account", `{"question":"q","context":"A","account":"env/-"}`, nil, false},
		{"no field, as an older page sends", `{"question":"q","context":"A"}`, nil, false},
		{"another connection", `{"question":"q","context":"A","account":"t1/-"}`, nil, true},
		{"another account", `{"question":"q","context":"A","account":"env/acct-2"}`, nil, true},
		{"an empty account", `{"question":"q","context":"A","account":""}`, nil, true},
		{"not a string", `{"question":"q","context":"A","account":{"a":1}}`, nil, true},
		{"switched account that can't be named", `{"question":"q","context":"A","account":"env/-"}`,
			func(d *Deps) { d.Auth.SetOverride("Bearer B") }, true},
		// The id reads the same, but the lookups are pinned to the old key.
		{"key replaced after the request was pinned", `{"question":"q","context":"A","account":"env/-"}`,
			func(d *Deps) { d.Auth.SetFallback("Token other") }, true},
	} {
		t.Run(tc.name, func(t *testing.T) {
			calls := 0
			llm := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
				calls++
				w.Header().Set("Content-Type", "application/json")
				_, _ = w.Write([]byte(`{"choices":[{"finish_reason":"stop","message":{"content":"{\"answer\":\"ok\",\"suggestions\":[]}"}}]}`))
			}))
			defer llm.Close()
			auth := rest.NewAuth("Token A", nil)
			d := &Deps{Cfg: &config.Config{Port: "8080"}, Auth: auth, Rest: rest.New("http://127.0.0.1:0", auth)}
			d.AI = ai.New(llmCreds{llm.URL}, nil, noBudget{})

			req := httptest.NewRequest("POST", "/api/query", nil)
			var fn func()
			if tc.during != nil {
				fn = func() { tc.during(d) }
			}
			req.Body = io.NopCloser(&onRead{strings.NewReader(tc.body), fn})
			rr := httptest.NewRecorder()
			d.withPinnedTenant(d.body(d.apiQuery)).ServeHTTP(rr, req)

			out := decodeBody(t, rr)
			if refused := out["account_changed"] == true; refused != tc.refused {
				t.Fatalf("refused = %v, want %v (%d %v)", refused, tc.refused, rr.Code, out)
			}
			if want := map[bool]int{true: 0, false: 1}[tc.refused]; calls != want {
				t.Fatalf("%d provider calls, want %d", calls, want)
			}
			if tc.refused && rr.Code != http.StatusConflict {
				t.Fatalf("status %d, want 409", rr.Code)
			}
		})
	}
}

// The gap itself, through the real routed handler: a chat held in A, the server
// switched to B, and only then does A's history arrive. The request is pinned to
// B, so without the check A's answers would go to the provider on B.
func TestQueryAfterARealSwitchSendsNothing(t *testing.T) {
	for name, switchTo := range map[string]func(*testing.T, http.Handler, *Deps){
		"another connection": func(t *testing.T, _ http.Handler, d *Deps) {
			if res := d.Vault.AddTenant("Delta", "key-of-b-123456", nil); res["ok"] != true {
				t.Fatalf("add B: %v", res)
			}
			for _, tn := range d.Vault.Status("", true, nil)["tenants"].([]map[string]any) {
				if id := tn["id"].(string); id != d.Vault.ActiveTenantID() {
					if res := d.Vault.SetActive(id); res["ok"] != true {
						t.Fatalf("switch: %v", res)
					}
					return
				}
			}
			t.Fatal("no second connection to switch to")
		},
		"another account": func(t *testing.T, h http.Handler, _ *Deps) {
			r := lockReq("POST", "/api/switch-account")
			r.Body = io.NopCloser(strings.NewReader(`{"id":"acct-here"}`))
			rr := httptest.NewRecorder()
			h.ServeHTTP(rr, r)
			if rr.Code != 200 {
				t.Fatalf("switch: %d %s", rr.Code, rr.Body.String())
			}
		},
	} {
		t.Run(name, func(t *testing.T) {
			var sent []string
			llm := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
				b, _ := io.ReadAll(r.Body)
				sent = append(sent, string(b))
				w.Header().Set("Content-Type", "application/json")
				_, _ = w.Write([]byte(`{"choices":[{"finish_reason":"stop","message":{"content":"{\"answer\":\"ok\",\"suggestions\":[]}"}}]}`))
			}))
			defer llm.Close()
			h, d, _ := lockedTestServer(t)
			d.AI = ai.New(llmCreds{llm.URL}, nil, noBudget{})
			a, _ := d.writeIdentity()
			ask := func() *httptest.ResponseRecorder {
				r := lockReq("POST", "/api/query")
				body := `{"question":"which is fullest?","context":"Q: in A\nA: secret of A","account":"` + a + `"}`
				r.Body, r.ContentLength = io.NopCloser(strings.NewReader(body)), int64(len(body))
				rr := httptest.NewRecorder()
				h.ServeHTTP(rr, r)
				return rr
			}
			if rr := ask(); rr.Code != 200 || len(sent) != 1 {
				t.Fatalf("on A itself: %d, %d provider calls, want 200 and 1", rr.Code, len(sent))
			}
			switchTo(t, h, d)
			if b, _ := d.writeIdentity(); b == a {
				t.Fatalf("the switch did not change the account id (%s), so this proves nothing", a)
			}
			rr := ask()
			if len(sent) != 1 {
				t.Errorf("A's history reached the provider after the switch: %s", sent[1])
			}
			if rr.Code != http.StatusConflict || bodyOf(t, rr)["account_changed"] != true {
				t.Errorf("%d %s, want 409 account_changed", rr.Code, rr.Body.String())
			}
		})
	}
}
