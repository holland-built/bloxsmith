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
	if len(f.Counts) != 19 || f.Source["kind"] != "bloxsmith" {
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
	if len(rows) != 20 || rows[0][0] != "Finding" || rows[0][1] != "Count" {
		t.Fatalf("got %d rows, header %v", len(rows), rows[0])
	}
	if rows[1][0] != "Detached storage volumes" || rows[19][0] != "Overlapping cloud DNS zones" {
		t.Fatalf("names: %q ... %q", rows[1][0], rows[19][0])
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

// ?view=page is what the Visibility page reads: the same 19 counts, as JSON to
// show rather than a file to save, with which way each finding group's reads
// went. The download stays the Glean file and carries no "via".
func TestVisibilityCountsRoute_Page(t *testing.T) {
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
	rr := get(h, "/api/visibility-counts?view=page")
	if rr.Code != 200 {
		t.Fatalf("HTTP %d %s", rr.Code, rr.Body.String())
	}
	if cd := rr.Header().Get("Content-Disposition"); cd != "" {
		t.Fatalf("the page view is not a download: Content-Disposition = %q", cd)
	}
	var p map[string]any
	if err := json.Unmarshal(rr.Body.Bytes(), &p); err != nil {
		t.Fatal(err)
	}
	counts, _ := p["counts"].([]any)
	if len(counts) != 19 {
		t.Fatalf("got %d counts", len(counts))
	}
	if portal, _ := p["portal"].(string); !strings.HasPrefix(portal, "http") {
		t.Fatalf("portal = %v, want the Infoblox address", p["portal"])
	}
	if _, ok := p["via"].(map[string]any); !ok {
		t.Fatalf("no via object: %v", p["via"])
	}
	file := get(h, "/api/visibility-counts")
	if strings.Contains(file.Body.String(), `"via"`) || strings.Contains(file.Body.String(), "ReadVia") {
		t.Fatal("the Glean file must not carry the page's via record")
	}
}
