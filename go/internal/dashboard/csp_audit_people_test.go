package dashboard

import (
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"strconv"
	"strings"
	"sync/atomic"
	"testing"
	"time"

	"bloxsmith/internal/rest"
)

// auditLog is a fake audit log holding rows newest first. It answers the way
// the live one did when probed: the username filter is honoured, _offset and
// _limit page it, and a _limit over 1000 is refused. Like the live one as far
// as anyone has checked, it does not filter on subject_type.
func auditLog(t *testing.T, rows []map[string]any, failFrom int) (*Service, *int32) {
	t.Helper()
	var calls int32
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		atomic.AddInt32(&calls, 1)
		q := r.URL.Query()
		limit, _ := strconv.Atoi(q.Get("_limit"))
		off, _ := strconv.Atoi(q.Get("_offset"))
		if limit > 1000 || (failFrom >= 0 && off >= failFrom) {
			w.WriteHeader(http.StatusBadGateway)
			return
		}
		people := strings.Contains(q.Get("_filter"), "not user_name~")
		kept := []map[string]any{}
		for _, row := range rows {
			machine := false
			for _, p := range cspAuditMachine {
				machine = machine || strings.Contains(getStr(row["user_name"]), p)
			}
			if !people || !machine {
				kept = append(kept, row)
			}
		}
		kept = kept[min(off, len(kept)):]
		page := kept[:min(limit, len(kept))]
		// Like the Portal, send back only the fields asked for.
		if f := q.Get("_fields"); f != "" {
			want := map[string]bool{"created_at": true}
			for _, k := range strings.Split(f, ",") {
				want[k] = true
			}
			trimmed := make([]map[string]any, 0, len(page))
			for _, row := range page {
				out := map[string]any{}
				for k, v := range row {
					if want[k] {
						out[k] = v
					}
				}
				trimmed = append(trimmed, out)
			}
			page = trimmed
		}
		_ = json.NewEncoder(w).Encode(map[string]any{"results": page})
	}))
	t.Cleanup(srv.Close)
	return &Service{Rest: rest.New(srv.URL, rest.NewAuth("k", nil))}, &calls
}

func auditRow(user, subject, action string, code int) map[string]any {
	return map[string]any{"user_name": user, "subject_type": subject, "action": action, "http_code": code,
		"created_at": "2026-12-01T10:00:00Z", "resource_type": "subnet"}
}

// spread gives rows, newest first, times a second apart.
func spread(rows []map[string]any) {
	for i, r := range rows {
		r["created_at"] = time.Date(2026, 12, 1, 10, 0, 0, 0, time.UTC).Add(-time.Duration(i) * time.Second).Format(time.RFC3339)
	}
}

func auditRows(out map[string]any) []map[string]any {
	rows, _ := out["rows"].([]map[string]any)
	return rows
}

// 434 of the newest 500 rows are one automated account, and the only deletion
// by a person is row 501: the list cannot see it, the people read must.
func TestCSPAuditPeopleReachesPastTheNewest500(t *testing.T) {
	var rows []map[string]any
	for i := 0; i < 500; i++ {
		if i < 434 {
			rows = append(rows, auditRow("provider_id.abc", "Service", "CREATE", 200))
		} else {
			rows = append(rows, auditRow("someone@example.com", "User", "UPDATE", 200))
		}
	}
	rows = append(rows, auditRow("someone@example.com", "User", "DELETE", 200))
	s, _ := auditLog(t, rows, -1)

	automated := 0
	for _, r := range auditRows(s.CSPAudit("", "", "", "")) {
		if r["who_kind"] == "service" || r["who_kind"] == "device" {
			automated++
		}
	}
	if automated != 434 {
		t.Fatalf("automated rows in the list = %d, want 434", automated)
	}
	out := s.CSPAudit("", "people", "", "")
	deletes := 0
	for _, r := range auditRows(out) {
		if r["action"] == "DELETE" {
			deletes++
		}
	}
	if deletes != 1 || len(auditRows(out)) != 67 || out["truncated"] != false {
		t.Fatalf("deletes=%d rows=%d truncated=%v, want 1, 67, false", deletes, len(auditRows(out)), out["truncated"])
	}
}

// An account whose name looks like a person's but whose subject is Service or
// Device is not a person.
func TestCSPAuditPeopleLeavesOutServiceAndDeviceSubjects(t *testing.T) {
	rows := []map[string]any{auditRow("nightly-runner", "Service", "UPDATE", 500)}
	for i := 0; i < 900; i++ {
		rows = append(rows, auditRow("nightly-runner", []string{"Service", "Device"}[i%2], "UPDATE", 200))
	}
	rows = append(rows, auditRow("someone@example.com", "User", "DELETE", 200))
	spread(rows)
	s, _ := auditLog(t, rows, -1)
	out := s.CSPAudit("", "people", "", "")
	got := auditRows(out)
	if len(got) != 1 || got[0]["user"] != "someone@example.com" || out["truncated"] != false || out["status"] != "ok" {
		t.Fatalf("want only the person's row, complete: %d rows, %v %v", len(got), out["truncated"], out["status"])
	}
}

// The people read is one read. A full one says it was cut off, so the screen
// says "at least"; it never asks for a second page to join on.
func TestCSPAuditPeopleIsOneReadAndSaysWhenItIsCutOff(t *testing.T) {
	var many []map[string]any
	for i := 0; i < auditCountPage+1; i++ {
		many = append(many, auditRow("someone@example.com", "User", "UPDATE", 200))
		many[i]["id"] = strconv.Itoa(i)
	}
	spread(many)
	s, calls := auditLog(t, many, -1)
	// Only full, not damaged: it is whole back to its oldest entry, so no "partial".
	if out := s.CSPAudit("", "people", "", ""); out["truncated"] != true || out["partial"] != nil || out["status"] != "ok" || len(auditRows(out)) != auditCountPage || atomic.LoadInt32(calls) != 1 {
		t.Errorf("a full read: truncated=%v rows=%d after %d reads, want true, %d and 1", out["truncated"], len(auditRows(out)), *calls, auditCountPage)
	}
	s, calls = auditLog(t, many[:auditCountPage-1], -1)
	if out := s.CSPAudit("", "people", "", ""); out["truncated"] != false || len(auditRows(out)) != auditCountPage-1 || atomic.LoadInt32(calls) != 1 {
		t.Errorf("a short read: truncated=%v rows=%d after %d reads, want false, %d and 1", out["truncated"], len(auditRows(out)), *calls, auditCountPage-1)
	}
}

// Astra's review: joining pages by offset can hand back the same change on
// both sides of a tie. With no ID it cannot be told apart, so it was counted
// twice. One read counts each change it returned once.
func TestCSPAuditPeopleNeverRepeatsAChangeWithNoID(t *testing.T) {
	var calls int32
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		atomic.AddInt32(&calls, 1)
		tied := auditRow("pat@example.com", "User", "DELETE", 200) // no ID
		if r.URL.Query().Get("_offset") != "" && r.URL.Query().Get("_offset") != "0" {
			// The page after: the tied change comes back again.
			_ = json.NewEncoder(w).Encode(map[string]any{"results": []any{tied}})
			return
		}
		page := make([]any, 0, auditCountPage)
		for i := 0; i < auditCountPage-1; i++ {
			page = append(page, auditRow("nightly-runner", "Service", "UPDATE", 200))
		}
		_ = json.NewEncoder(w).Encode(map[string]any{"results": append(page, tied)})
	}))
	defer srv.Close()
	out := (&Service{Rest: rest.New(srv.URL, rest.NewAuth("k", nil))}).CSPAudit("", "people", "", "")
	if got := auditRows(out); len(got) != 1 || out["count"] != 1 || out["truncated"] != true || atomic.LoadInt32(&calls) != 1 {
		t.Fatalf("%d rows, count %v, truncated %v after %d reads; want the change once, cut off, from one read", len(got), out["count"], out["truncated"], calls)
	}
}

// No answer inside the time budget is a failed read.
func TestCSPAuditPeopleOutOfTime(t *testing.T) {
	old := auditCountBudget
	auditCountBudget = 250 * time.Millisecond
	defer func() { auditCountBudget = old }()
	done := make(chan struct{})
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		select {
		case <-r.Context().Done():
		case <-done:
		}
	}))
	out := (&Service{Rest: rest.New(srv.URL, rest.NewAuth("k", nil))}).CSPAudit("", "people", "", "")
	close(done)
	srv.Close()
	if out["status"] != "error" {
		t.Errorf("no answer arrived: %v, want error", out)
	}
}

// A page that fails, or an answer with no results list, is an error, never a 0.
func TestCSPAuditPeopleNeverTurnsAFailureIntoZero(t *testing.T) {
	var rows []map[string]any
	for i := 0; i < 1500; i++ {
		rows = append(rows, auditRow("nightly-runner", "Service", "UPDATE", 200))
	}
	s, _ := auditLog(t, rows, 0)
	if out := s.CSPAudit("", "people", "", ""); out["status"] != "error" {
		t.Errorf("the read failed: %v, want error", out["status"])
	}
	for _, body := range []string{`{}`, `{"results":null}`, ``} {
		srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) { _, _ = w.Write([]byte(body)) }))
		out := (&Service{Rest: rest.New(srv.URL, rest.NewAuth("k", nil))}).CSPAudit("", "people", "", "")
		srv.Close()
		if out["status"] != "error" {
			t.Errorf("body %q: %v, want error", body, out["status"])
		}
	}
	for _, code := range []int{401, 403} {
		srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) { w.WriteHeader(code) }))
		out := (&Service{Rest: rest.New(srv.URL, rest.NewAuth("k", nil))}).CSPAudit("", "people", "", "")
		srv.Close()
		if out["status"] != "error" || out["permission_denied"] != true {
			t.Errorf("%d: %v, want a refusal", code, out)
		}
	}
}

// UX round 3: the Portal deletes old roaming devices itself and logs it under
// the user name "Auto deleted" with a User subject. It is automatic: the list
// calls it a service account, and neither the people read nor the Overview's
// count of changes by people counts it.
func TestAuditAutoDeletedIsNotAPerson(t *testing.T) {
	rows := []map[string]any{
		auditRow("Auto deleted", "User", "DELETE", 200),
		auditRow("Auto deleted", "User", "DELETE", 200),
		auditRow("someone@example.com", "User", "UPDATE", 200),
	}
	s, _ := auditLog(t, rows, -1)
	got := auditRows(s.CSPAudit("", "people", "", ""))
	if len(got) != 1 || got[0]["user"] != "someone@example.com" {
		t.Fatalf("people read kept %d rows, want only the person's", len(got))
	}
	count := s.CSPAuditCount(context.Background(), time.Now())
	if count["people"] != 1 || count["total"] != 3 {
		t.Fatalf("count people=%v total=%v, want 1 and 3", count["people"], count["total"])
	}
}

// Review round: only the cleanup itself is the Portal's job. The name must be
// exactly "Auto deleted" (spacing and case aside) and the change a delete; a
// person called "auto-deleted2", or an update under that name, is not it.
func TestPortalJobMatchesTheCleanupExactly(t *testing.T) {
	for _, tc := range []struct {
		user, action string
		want         bool
	}{
		{"Auto deleted", "DELETE", true},
		{"  auto   DELETED ", "DeleteRoamingDevice", true},
		{"auto-deleted2", "DELETE", false},
		{"Auto deleted", "UPDATE", false},
		{"autodeleted", "DELETE", false},
	} {
		if got := portalJob(tc.user, tc.action); got != tc.want {
			t.Errorf("portalJob(%q, %q) = %v, want %v", tc.user, tc.action, got, tc.want)
		}
	}
	rows := normAudit([]any{
		map[string]any{"user_name": "Auto deleted", "subject_type": "User", "action": "DELETE", "http_code": 200.0},
		map[string]any{"user_name": "Auto deleted", "subject_type": "User", "action": "UPDATE", "http_code": 200.0},
	})
	if rows[0]["who_kind"] != "service" || rows[1]["who_kind"] == "service" {
		t.Fatalf("who_kind = %v, %v; want service for the delete only", rows[0]["who_kind"], rows[1]["who_kind"])
	}
}

// Astra's review: the read asked for changes up to the last whole second, so
// one made later in that second was left out and the list could say nothing
// changed. The newest changes are asked for with no end. Only a caller that
// names an end (Yesterday) gets one. A read with nothing in it is a quiet
// account: whole, never cut off.
func TestCSPAuditAsksForTheNewestWithNoEnd(t *testing.T) {
	var filters []string
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		filters = append(filters, r.URL.Query().Get("_filter"))
		_, _ = w.Write([]byte(`{"results":[]}`))
	}))
	defer srv.Close()
	s := &Service{Rest: rest.New(srv.URL, rest.NewAuth("k", nil))}
	for _, kind := range []string{"", "people"} {
		filters = nil
		got := s.CSPAudit("", kind, "2026-12-25T10:00:00Z", "")
		if len(filters) != 1 || !strings.Contains(filters[0], "created_at>=") || strings.Contains(filters[0], "created_at<=") {
			t.Errorf("%q asked %q, want a start and no end", kind, filters)
		}
		if got["status"] != "ok" || got["count"] != 0 || got["truncated"] != false {
			t.Errorf("%q empty read = %v, want ok, 0 and not cut off", kind, got)
		}
		filters = nil
		s.CSPAudit("", kind, "2026-12-25T10:00:00Z", "2026-12-26T10:00:00Z")
		if len(filters) != 1 || !strings.Contains(filters[0], "created_at<=") || !strings.Contains(filters[0], "2026-12-26T10:00:00Z") {
			t.Errorf("%q with an end asked %q, want that end", kind, filters)
		}
	}
	filters = nil
	if got := s.CSPAudit("", "", "", ""); len(filters) != 1 || filters[0] != "" || got["status"] != "ok" {
		t.Errorf("no window asked %q (%v), want no filter", filters, got["status"])
	}
}

// A change with no time, or one out of order, means the read cannot say it is
// whole. A change with no ID is kept, once, like any other.
func TestCSPAuditPeopleDoubtfulReadIsNotWhole(t *testing.T) {
	fresh := func() []map[string]any {
		rows := make([]map[string]any, 6)
		for i := range rows {
			rows[i] = auditRow("pat@example.com", "User", "UPDATE", 200)
			rows[i]["id"] = strconv.Itoa(i)
		}
		spread(rows)
		return rows
	}
	read := func(rows []map[string]any) map[string]any {
		s, _ := auditLog(t, rows, -1)
		return s.CSPAudit("", "people", "", "")
	}
	if got := read(fresh()); got["truncated"] != false || got["count"] != 6 {
		t.Fatalf("a clean read: %v, want whole with 6", got)
	}
	rows := fresh()
	delete(rows[3], "created_at")
	if got := read(rows); got["truncated"] != true || got["partial"] != true || got["count"] != 6 {
		t.Errorf("a change with no time: truncated=%v partial=%v count=%v, want true, true and 6", got["truncated"], got["partial"], got["count"])
	}
	rows = fresh()
	rows[1], rows[2] = rows[2], rows[1]
	if got := read(rows); got["truncated"] != true || got["partial"] != true {
		t.Errorf("out of order reported whole")
	}
	rows = fresh()
	delete(rows[2], "id")
	rows[4]["id"] = "  "
	got := read(rows)
	if list := auditRows(got); len(list) != 6 || list[2]["id"] != "" || list[4]["id"] != "  " || got["truncated"] != false {
		t.Errorf("changes with no ID: %d rows, truncated=%v; want all 6 kept, whole", len(list), got["truncated"])
	}
}

func TestHistoryRejectsMalformedResults(t *testing.T) {
	for _, body := range []string{`{}`, `{"results":null}`, `{"results":{}}`, `{"results":[null]}`, `{"results":["bad"]}`, `[]`, `not-json`} {
		srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) { _, _ = w.Write([]byte(body)) }))
		s := &Service{Rest: rest.New(srv.URL, rest.NewAuth("k", nil))}
		for name, out := range map[string]map[string]any{
			"first":  s.CSPAudit("", "", "", ""),
			"people": s.CSPAudit("", "people", "", ""),
		} {
			if out["status"] != "error" {
				t.Errorf("%s accepted %s", name, body)
			}
		}
		srv.Close()
	}
}

func TestHistoryMixedResultsKeepUnidentifiedChanges(t *testing.T) {
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
		_ = json.NewEncoder(w).Encode(map[string]any{"results": []any{nil, auditRow("pat@example.com", "User", "UPDATE", 200)}})
	}))
	defer srv.Close()
	s := &Service{Rest: rest.New(srv.URL, rest.NewAuth("k", nil))}
	for _, kind := range []string{"", "people"} {
		out := s.CSPAudit("", kind, "", "")
		if got := auditRows(out); len(got) != 1 || got[0]["user"] != "pat@example.com" || out["truncated"] != true {
			t.Errorf("%q lost an unidentified change or reported complete: %v", kind, out)
		}
	}
}

// UX round 4: a roaming-device change came with no resource ID, so History
// said only "Name not recorded". The address the change was sent to is passed
// on, without its query, so the screen can offer the ID at its end.
func TestAuditKeepsTheAddressAChangeWasSentTo(t *testing.T) {
	rows := normAudit([]any{
		map[string]any{"user_name": "pat@example.com", "subject_type": "User", "action": "UPDATE", "http_code": 200.0,
			"http_url": "https://csp.example.com/api/atcep/v1/roaming_devices/2f34e1ed-e8cb-4a1b-9c2d-0123456789ab?_fields=name"},
		map[string]any{"user_name": "pat@example.com", "subject_type": "User", "action": "UPDATE", "http_code": 200.0,
			"http_url": "/api/atcep/v1/roaming_devices/abc"},
		map[string]any{"user_name": "pat@example.com", "subject_type": "User", "action": "UPDATE", "http_code": 200.0},
	})
	for i, want := range []string{"/api/atcep/v1/roaming_devices/2f34e1ed-e8cb-4a1b-9c2d-0123456789ab", "/api/atcep/v1/roaming_devices/abc", ""} {
		if got := rows[i]["resource_path"]; got != want {
			t.Errorf("row %d resource_path = %q, want %q", i, got, want)
		}
	}
}
