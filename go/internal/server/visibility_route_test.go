package server

import (
	"encoding/csv"
	"encoding/json"
	"io"
	"net/http"
	"regexp"
	"strings"
	"testing"
)

// GET /api/visibility-counts hands back data.json as a file to save.
func TestVisibilityCountsRoute_Download(t *testing.T) {
	up := &countingUpstream{calls: map[string]int{}, respond: func(w http.ResponseWriter, r *http.Request) bool {
		w.Header().Set("Content-Type", "application/json")
		switch r.URL.Path {
		case "/api/cubejs/v1/query":
			_, _ = io.WriteString(w, `{"result":{"data":[]}}`)
		case "/api/ddi/v1/ipam/subnet":
			_, _ = io.WriteString(w, `{"results":[],"page":{"total_size":"0"}}`)
		default:
			_, _ = io.WriteString(w, `{"results":[]}`)
		}
		return true
	}}
	h, _ := newCachedChassis(t, up)
	rr := get(h, "/api/visibility-counts")
	if rr.Code != 200 {
		t.Fatalf("HTTP %d %s", rr.Code, rr.Body.String())
	}
	cd := rr.Header().Get("Content-Disposition")
	if !regexp.MustCompile(`^attachment; filename="visibility-\d{4}-\d{2}-\d{2}\.json"$`).MatchString(cd) {
		t.Fatalf("Content-Disposition = %q", cd)
	}
	if ct := rr.Header().Get("Content-Type"); ct != "application/json" {
		t.Fatalf("Content-Type = %q", ct)
	}
	var f struct {
		Counts []map[string]any `json:"counts"`
		Source map[string]any   `json:"source"`
	}
	if err := json.Unmarshal(rr.Body.Bytes(), &f); err != nil {
		t.Fatal(err)
	}
	if len(f.Counts) != 18 || f.Source["kind"] != "bloxsmith" {
		t.Fatalf("got %d counts, source %v", len(f.Counts), f.Source)
	}
}

// ?format=csv hands back the same counts as a CSV the Glean agent's
// spreadsheet reader takes: a Finding and a Count column, exact finding
// names, one row each, and a blank Count where the number couldn't be read.
func TestVisibilityCountsRoute_CSV(t *testing.T) {
	up := &countingUpstream{calls: map[string]int{}, respond: func(w http.ResponseWriter, r *http.Request) bool {
		w.Header().Set("Content-Type", "application/json")
		switch r.URL.Path {
		case "/api/cubejs/v1/query":
			_, _ = io.WriteString(w, `{"result":{"data":[]}}`)
		case "/api/ddi/v1/ipam/subnet":
			_, _ = io.WriteString(w, `{"results":[],"page":{"total_size":"0"}}`)
		default:
			_, _ = io.WriteString(w, `{"results":[]}`)
		}
		return true
	}}
	h, _ := newCachedChassis(t, up)
	rr := get(h, "/api/visibility-counts?format=csv")
	if rr.Code != 200 {
		t.Fatalf("HTTP %d %s", rr.Code, rr.Body.String())
	}
	cd := rr.Header().Get("Content-Disposition")
	if !regexp.MustCompile(`^attachment; filename="visibility-\d{4}-\d{2}-\d{2}\.csv"$`).MatchString(cd) {
		t.Fatalf("Content-Disposition = %q", cd)
	}
	if ct := rr.Header().Get("Content-Type"); ct != "text/csv; charset=utf-8" {
		t.Fatalf("Content-Type = %q", ct)
	}
	rows, err := csv.NewReader(strings.NewReader(rr.Body.String())).ReadAll()
	if err != nil {
		t.Fatal(err)
	}
	if len(rows) != 19 || rows[0][0] != "Finding" || rows[0][1] != "Count" {
		t.Fatalf("got %d rows, header %v", len(rows), rows[0])
	}
	if rows[1][0] != "Detached storage volumes" || rows[18][0] != "Stale DNS records" {
		t.Fatalf("names: %q ... %q", rows[1][0], rows[18][0])
	}
	blank := false
	for _, r := range rows[1:] {
		if r[1] == "" {
			blank = true
		} else if !regexp.MustCompile(`^\d+$`).MatchString(r[1]) {
			t.Fatalf("count %q is not a whole number", r[1])
		}
		if strings.Contains(strings.Join(r, ","), "$") {
			t.Fatalf("dollar sign in %v", r)
		}
	}
	if !blank {
		t.Fatal("expected at least one unread count left blank (CMDB rows have no source here)")
	}
}
