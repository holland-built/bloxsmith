package ai

import (
	"context"
	"reflect"
	"strings"
	"testing"
)

// fill_job is offered to the model, and only fills a form: the description says
// nothing changes until the person presses Run.
func TestFillJobToolIsOffered(t *testing.T) {
	for _, raw := range aiTools {
		fn := raw.(map[string]any)["function"].(map[string]any)
		if fn["name"] == "fill_job" {
			if !strings.Contains(fn["description"].(string), "changes nothing") {
				t.Fatalf("fill_job description = %q", fn["description"])
			}
			props := fn["parameters"].(map[string]any)["properties"].(map[string]any)
			jobs := props["job"].(map[string]any)["enum"]
			if !reflect.DeepEqual(jobs, []any{"ip", "dns"}) || strings.Contains(fn["description"].(string), "network:") {
				t.Fatalf("fill_job must offer only IP and DNS forms: %v", fn)
			}
			return
		}
	}
	t.Fatal("fill_job is not in the tool list")
}

// jobTools records every call that reaches the data tools.
type jobTools struct{ names []string }

func (c *jobTools) RunAITool(_ context.Context, name string, _ map[string]any) string {
	c.names = append(c.names, name)
	return "No data."
}

const fillJobRound = `{"choices":[{"finish_reason":"tool_calls","message":{"content":"","tool_calls":[{"id":"c1","function":{"name":"fill_job","arguments":"{\"job\":\"dns\",\"answers\":{\"name_in_zone\":\"www\",\"type\":\"A\",\"value\":\"10.250.1.20\"}}"}}]}}],"usage":{"total_tokens":1}}`
const doneRound = `{"choices":[{"finish_reason":"stop","message":{"content":"{\"answer\":\"**Here is the form.**\",\"suggestions\":[]}"}}],"usage":{"total_tokens":1}}`

// A checked job comes back to the page beside the answer, and the data tools
// never see the call: filling a form reads and writes nothing.
func TestFillJobReturnsTheCheckedJob(t *testing.T) {
	srv, _ := chatScript(t, fillJobRound, doneRound)
	tools := &jobTools{}
	svc := New(fakeCreds{base: srv.URL}, tools, newFakeBudget(func() string { return "2026-12-02" })).
		WithJobs(func(job string, answers map[string]any) (map[string]any, string) {
			return map[string]any{"job": job, "answers": answers, "says": "checked"}, ""
		})
	out := svc.HandleQuery(context.Background(), "Add www pointing to 10.250.1.20", "")
	job, ok := out["job"].(map[string]any)
	if !ok || job["job"] != "dns" || job["says"] != "checked" {
		t.Fatalf("job = %#v (out %v)", out["job"], out)
	}
	if job["answers"].(map[string]any)["name_in_zone"] != "www" {
		t.Fatalf("answers = %v", job["answers"])
	}
	if len(tools.names) != 0 {
		t.Fatalf("fill_job reached the data tools: %v", tools.names)
	}
}

// A refused job is said in Bloxsmith's own words, and no form comes back.
func TestFillJobRefusalIsPlain(t *testing.T) {
	srv, _ := chatScript(t, fillJobRound, doneRound)
	svc := New(fakeCreds{base: srv.URL}, &jobTools{}, newFakeBudget(func() string { return "2026-12-02" })).
		WithJobs(func(string, map[string]any) (map[string]any, string) {
			return nil, "Add a DNS name takes no Colour, so the form was not filled in."
		})
	out := svc.HandleQuery(context.Background(), "q", "")
	if out["job"] != nil {
		t.Fatalf("a refused job still came back: %v", out["job"])
	}
	if out["job_refused"] != "Add a DNS name takes no Colour, so the form was not filled in." {
		t.Fatalf("job_refused = %v", out["job_refused"])
	}
}

// With no checker the tool fills nothing.
func TestFillJobWithoutCheckerFillsNothing(t *testing.T) {
	srv, _ := chatScript(t, fillJobRound, doneRound)
	svc := New(fakeCreds{base: srv.URL}, &jobTools{}, newFakeBudget(func() string { return "2026-12-02" }))
	out := svc.HandleQuery(context.Background(), "q", "")
	if out["job"] != nil {
		t.Fatalf("job = %v", out["job"])
	}
}
