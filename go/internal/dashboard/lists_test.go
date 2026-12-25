package dashboard

import (
	"bytes"
	"fmt"
	"log"
	"net/http"
	"strings"
	"testing"
)

func itemsOf(v any) []any {
	var out []any
	for _, x := range asSlice(v) {
		out = append(out, asMap(x)["item"])
	}
	return out
}

func TestLostRulesKeepsOrder(t *testing.T) {
	r := func(d string) any { return map[string]any{"type": "custom_list", "data": d, "action": "action_block"} }
	if got := lostRules([]any{r("a"), r("b")}, []any{r("new"), r("a"), r("b")}); len(got) != 0 {
		t.Fatalf("nothing was lost: %v", got)
	}
	if got := lostRules([]any{r("a"), r("b")}, []any{r("b"), r("a")}); len(got) != 1 {
		t.Fatalf("a reordered rule counts as lost: %v", got)
	}
	if got := lostRules([]any{r("a"), r("b"), r("c")}, []any{r("a"), r("c")}); len(got) != 1 || asMap(got[0])["data"] != "b" {
		t.Fatalf("b was lost: %v", got)
	}
}

func TestListTargetsRedirectFailureKeepsListsAndPolicies(t *testing.T) {
	for _, status := range []int{http.StatusForbidden, http.StatusServiceUnavailable} {
		t.Run(fmt.Sprint(status), func(t *testing.T) {
			var logs bytes.Buffer
			oldOutput := log.Writer()
			log.SetOutput(&logs)
			t.Cleanup(func() { log.SetOutput(oldOutput) })
			s := newDashboardTestService(t, func(w http.ResponseWriter, r *http.Request) {
				if r.URL.Path == atcfw+"/custom_redirects" {
					w.WriteHeader(status)
					return
				}
				writeResults(w, []map[string]any{{"id": 7, "name": r.URL.Path}})
			})
			got, err := s.ListTargets()
			if got["redirects_unavailable"] != true {
				t.Errorf("redirects_unavailable = %v, want true", got["redirects_unavailable"])
			}
			if !strings.Contains(logs.String(), "custom_redirects") || !strings.Contains(logs.String(), fmt.Sprint(status)) {
				t.Errorf("redirect error not logged: %q", logs.String())
			}
			if err != nil {
				t.Fatalf("ListTargets failed despite available lists and policies: %v", err)
			}
			for _, field := range []string{"lists", "policies"} {
				rows := got[field].([]any)
				if len(rows) != 1 || asMap(rows[0])["id"] != float64(7) {
					t.Errorf("%s = %v, want the available row", field, rows)
				}
			}
			if names, ok := got["redirects"].([]string); !ok || names == nil || len(names) != 0 {
				t.Errorf("redirects = %#v, want empty array", got["redirects"])
			}
		})
	}
}

func TestListTargetsAvailableRedirectsHaveNoWarning(t *testing.T) {
	s := newDashboardTestService(t, func(w http.ResponseWriter, r *http.Request) { writeResults(w, []map[string]any{{"name": "Landing"}}) })
	got, err := s.ListTargets()
	if err != nil {
		t.Fatal(err)
	}
	if _, ok := got["redirects_unavailable"]; ok {
		t.Errorf("successful redirects marked unavailable: %v", got)
	}
	if names := got["redirects"].([]string); len(names) != 1 || names[0] != "Landing" {
		t.Errorf("redirects = %v", names)
	}
}
