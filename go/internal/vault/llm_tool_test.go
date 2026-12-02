package vault

import (
	"encoding/json"
	"io"
	"net/http"
	"path/filepath"
	"strings"
	"testing"
)

// fakeProvider stands in for every provider this package's clients would call:
// it replaces the default transport for one test, so nothing leaves the machine.
type fakeProvider struct {
	reply string
	host  string
	body  map[string]any
}

func (f *fakeProvider) RoundTrip(r *http.Request) (*http.Response, error) {
	f.host, f.body = r.URL.Hostname(), nil
	_ = json.NewDecoder(r.Body).Decode(&f.body)
	return &http.Response{StatusCode: 200, Header: http.Header{}, Body: io.NopCloser(strings.NewReader(f.reply))}, nil
}

func testAgainst(t *testing.T, base, model, effort, reply string) (map[string]any, *fakeProvider) {
	t.Helper()
	f := &fakeProvider{reply: reply}
	old := http.DefaultTransport
	http.DefaultTransport = f
	defer func() { http.DefaultTransport = old }()
	v := New(filepath.Join(t.TempDir(), "vault.json"))
	v.groq, v.llmBase = "stored-key", base
	return v.LLMTestEffort("", nil, strp(model), effort, "default-model", ""), f
}

func calling(name string) string {
	return `{"choices":[{"finish_reason":"tool_calls","message":{"content":null,"tool_calls":[{"id":"c","type":"function","function":{"name":"` + name + `","arguments":"{}"}}]}}]}`
}

// Test sends what Ask sends: the same model and effort, the token field the
// host takes, and a tool, with room to call it.
func TestLLMTestSendsAToolAndTheTokenFieldTheHostTakes(t *testing.T) {
	for _, tc := range []struct{ base, host, want, not string }{
		{"https://api.openai.com/v1", "api.openai.com", "max_completion_tokens", "max_tokens"},
		{"", "api.groq.com", "max_tokens", "max_completion_tokens"},
		{"https://api.anthropic.com/v1", "api.anthropic.com", "max_tokens", "max_completion_tokens"},
		{"https://api.openai.com.example/v1", "api.openai.com.example", "max_tokens", "max_completion_tokens"},
	} {
		res, f := testAgainst(t, tc.base, "gpt-6-luna", "none", calling(testToolName))
		if res["ok"] != true || res["model"] != "gpt-6-luna" {
			t.Errorf("%s: a call to the tool must pass: %v", tc.host, res)
		}
		if f.host != tc.host {
			t.Fatalf("went to %q, want %q", f.host, tc.host)
		}
		if n, _ := f.body[tc.want].(float64); n < 256 {
			t.Errorf("%s: %s = %v, want at least 256", tc.host, tc.want, f.body[tc.want])
		}
		if _, sent := f.body[tc.not]; sent {
			t.Errorf("%s: %s was sent", tc.host, tc.not)
		}
		if f.body["model"] != "gpt-6-luna" || f.body["reasoning_effort"] != "none" {
			t.Errorf("%s: model %v, effort %v", tc.host, f.body["model"], f.body["reasoning_effort"])
		}
		tools, _ := f.body["tools"].([]any)
		if len(tools) != 1 || tools[0].(map[string]any)["function"].(map[string]any)["name"] != testToolName {
			t.Errorf("%s: tools = %v, want the one test tool", tc.host, f.body["tools"])
		}
		if m, _ := json.Marshal(f.body["messages"]); !strings.Contains(string(m), testToolName) {
			t.Errorf("%s: the model was not told to call it: %s", tc.host, m)
		}
	}
}

// A model that only talks would fail at the first real question, so Test says
// so now. Nothing but a call to the test tool passes.
func TestLLMTestPassesOnlyOnACallToTheTool(t *testing.T) {
	for _, tc := range []struct{ name, reply, want string }{
		{"text only", `{"choices":[{"finish_reason":"stop","message":{"content":"pong"}}]}`, "can't do lookups"},
		{"names the tool in text", `{"choices":[{"finish_reason":"stop","message":{"content":"` + testToolName + `()"}}]}`, "can't do lookups"},
		{"another tool", calling("something_else"), "can't do lookups"},
		{"ran out of room first", `{"choices":[{"finish_reason":"length","message":{"content":""}}]}`, "ran out of room"},
		{"no choices", `{"choices":[]}`, "LLM test failed"},
		{"not JSON", `<html>a sign-in page</html>`, "LLM test failed"},
	} {
		res, _ := testAgainst(t, "https://api.groq.com/openai/v1", "m", "", tc.reply)
		if msg, _ := res["error"].(string); res["ok"] == true || !strings.Contains(msg, tc.want) {
			t.Errorf("%s: %v, want a failure saying %q", tc.name, res, tc.want)
		}
	}
}
