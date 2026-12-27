package dashboard

import (
	"context"
	"net/http"
	"testing"
)

func TestThreatInsightSections(t *testing.T) {
	s, _ := newRestTestService(t, func(w http.ResponseWriter, r *http.Request) {
		switch r.URL.Path {
		case "/api/v2/insights":
			w.Write([]byte(`{"insight_list":[{"insight_id":"x-1","total_events":0}]}`))
		case "/api/v2/insights/x-1":
			w.WriteHeader(403)
		case "/api/v2/insights/x-1/assets":
			w.Write([]byte(`{"assets":[]}`))
		case "/api/v2/insights/x-1/indicators":
			w.Write([]byte(`{"indicators":[{"threat_indicator":"a.example"}]}`))
		case "/api/v2/insights/bad/assets":
			w.Write([]byte(`{"assets":[false]}`))
		default:
			t.Errorf("unexpected path %s", r.URL.Path)
		}
	})
	read := func(id, part string) map[string]any { return s.ThreatInsights(context.Background(), id, part) }
	row := asMap(asSlice(read("", "")["data"])[0])
	if row["total_events"] != float64(0) || row["total_assets"] != nil {
		t.Fatal(row)
	}
	if got := read("x-1", "description"); got["unavailable"] != "Infoblox denied access." {
		t.Fatal(got)
	}
	if got := read("x-1", "assets"); got["data"] == nil || len(asSlice(got["data"])) != 0 {
		t.Fatal(got)
	}
	if got := read("x-1", "indicators"); len(asSlice(got["data"])) != 1 {
		t.Fatal(got)
	}
	for _, id := range []string{"bad", "..", "a/b", "%2f", ""} {
		if got := read(id, "assets"); got["unavailable"] == nil {
			t.Fatal(got)
		}
	}
}

// One page of insights is not known to be all of them unless Infoblox says so.
func TestThreatInsightsTotalOnlyFromInfoblox(t *testing.T) {
	for body, want := range map[string]any{
		`{"insight_list":[{"insight_id":"a"}]}`:                             nil,
		`{"insight_list":[{"insight_id":"a"}],"page":{"total_size":"312"}}`: 312,
		`{"insight_list":[{"insight_id":"a"}],"page":{"total_size":"0"}}`:   nil,
	} {
		s, _ := newRestTestService(t, func(w http.ResponseWriter, r *http.Request) { w.Write([]byte(body)) })
		if got := s.ThreatInsights(context.Background(), "", "")["total"]; got != want {
			t.Errorf("%s: total = %v, want %v", body, got, want)
		}
	}
}

func TestIQChoicesAndUnknownWrite(t *testing.T) {
	ctx := context.Background()
	f := &fakeMCP{
		states: map[string]any{"states": []any{
			map[string]any{"key": "in_progress", "label": "In progress", "operator_settable": true},
			map[string]any{"key": "analyzing", "operator_settable": false},
			map[string]any{"key": "resolved", "operator_settable": true},
		}},
		transitions: map[string]any{"allowed_transitions": []any{map[string]any{"status_key": "in_progress"}, "analyzing"}},
		getBody:     map[string]any{"action": map[string]any{"status_key": "needs_review", "status": "active"}},
		updateBody:  map[string]any{"message": "maybe"},
	}
	s := newTestService(t, f)
	if got := s.ActionStates(ctx, "x"); got.Fallback || len(got.States) != 1 || got.States["in_progress"] != "In progress" {
		t.Fatal(got)
	}
	for _, k := range []string{"resolved", "expired", "analyzing"} {
		if _, err := s.UpdateAction(ctx, "x", k); err == nil {
			t.Fatal(k)
		}
	}
	res, err := s.UpdateAction(ctx, "x", "in_progress")
	if err != nil || res["old_status"] != "needs_review" || res["outcome"] != "unknown" || res["ok"] != false {
		t.Fatal(res, err)
	}
	assertUpdateWire(t, f, "x", "in_progress")
}
func TestIQTransitionsEmptyOrUnreadable(t *testing.T) {
	for _, rows := range [][]any{{}, {map[string]any{"label": "Resolved"}}, nil} {
		f := &fakeMCP{transitions: map[string]any{"transitions": rows}, states: map[string]any{"states": []any{map[string]any{"key": "resolved", "operator_settable": true}}}}
		got := newTestService(t, f).ActionStates(context.Background(), "x")
		if rows != nil && len(rows) == 0 {
			if got.Fallback || len(got.States) != 0 {
				t.Fatal(got)
			}
		} else if !got.Fallback || len(got.States) != 1 || got.States["resolved"] == "" {
			t.Fatal(got)
		}
	}
}

func TestInsightListFailureIsNotEmpty(t *testing.T) {
	if got := insightRow(t, map[string]any{})["totalEvents"]; got != nil {
		t.Fatal(got)
	}
	for _, tc := range []struct {
		status int
		body   string
		fail   bool
	}{
		{403, "{}", true}, {200, "{}", true}, {200, `{"insight_list":[]}`, false}, {200, `{"insight_list":null}`, true},
	} {
		s, _ := newRestTestService(t, func(w http.ResponseWriter, r *http.Request) {
			w.WriteHeader(tc.status)
			w.Write([]byte(tc.body))
		})
		got := s.ThreatInsights(context.Background(), "", "")
		if (got["unavailable"] != nil) != tc.fail {
			t.Fatal(tc, got)
		}
	}
}
