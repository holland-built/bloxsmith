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
// Device is not a person, and it must go before the 500 limit, not after.
func TestCSPAuditPeopleLeavesOutServiceAndDeviceSubjects(t *testing.T) {
	rows := []map[string]any{auditRow("nightly-runner", "Service", "UPDATE", 500)}
	for i := 0; i < 1400; i++ {
		rows = append(rows, auditRow("nightly-runner", []string{"Service", "Device"}[i%2], "UPDATE", 200))
	}
	rows = append(rows, auditRow("someone@example.com", "User", "DELETE", 200))
	// A second apart, as a real log's are: a page edge inside one second is a
	// read in doubt (TestAuditPeopleTieAtAPageEdgeIsNotWhole).
	spread(rows)
	rows[auditCountPage-1]["id"], rows[auditCountPage]["id"] = "before", "after"
	s, _ := auditLog(t, rows, -1)
	out := s.CSPAudit("", "people", "", "")
	got := auditRows(out)
	if len(got) != 1 || got[0]["user"] != "someone@example.com" || out["truncated"] != false || out["status"] != "ok" {
		t.Fatalf("want only the person's row, complete: %d rows, %v %v", len(got), out["truncated"], out["status"])
	}
}

// Stopping early says so: at 500 people, or at the last page it may read.
func TestCSPAuditPeopleSaysWhenItIsCutOff(t *testing.T) {
	var many, machines []map[string]any
	for i := 0; i < 501; i++ {
		many = append(many, auditRow("someone@example.com", "User", "UPDATE", 200))
		many[i]["id"] = strconv.Itoa(i)
	}
	for i := 0; i < auditPeoplePages*auditCountPage+1; i++ {
		machines = append(machines, auditRow("nightly-runner", "Service", "UPDATE", 200))
	}
	s, _ := auditLog(t, many, -1)
	if out := s.CSPAudit("", "people", "", ""); out["truncated"] != true || len(auditRows(out)) != 500 {
		t.Errorf("501 people: truncated=%v rows=%d, want true and 500", out["truncated"], len(auditRows(out)))
	}
	s, _ = auditLog(t, many[:500], -1)
	if out := s.CSPAudit("", "people", "", ""); out["truncated"] != false || len(auditRows(out)) != 500 {
		t.Errorf("500 people: truncated=%v rows=%d, want false and 500", out["truncated"], len(auditRows(out)))
	}
	s, calls := auditLog(t, machines, -1)
	if out := s.CSPAudit("", "people", "", ""); out["truncated"] != true || out["status"] != "ok" || atomic.LoadInt32(calls) != auditPeoplePages {
		t.Errorf("page limit: %v %v after %d pages", out["truncated"], out["status"], *calls)
	}
}

// Out of time after a first page is cut off; before one, it is a failed read.
func TestCSPAuditPeopleOutOfTime(t *testing.T) {
	old := auditCountBudget
	auditCountBudget = 250 * time.Millisecond
	defer func() { auditCountBudget = old }()
	for _, slowFrom := range []int{0, 1000} {
		done := make(chan struct{})
		srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
			if off, _ := strconv.Atoi(r.URL.Query().Get("_offset")); off >= slowFrom {
				select {
				case <-r.Context().Done():
				case <-done:
				}
				return
			}
			page := make([]any, 1000)
			for i := range page {
				page[i] = auditRow("nightly-runner", "Service", "UPDATE", 200)
			}
			_ = json.NewEncoder(w).Encode(map[string]any{"results": page})
		}))
		out := (&Service{Rest: rest.New(srv.URL, rest.NewAuth("k", nil))}).CSPAudit("", "people", "", "")
		close(done)
		srv.Close()
		if slowFrom == 0 && out["status"] != "error" {
			t.Errorf("no page arrived: %v, want error", out)
		}
		if slowFrom > 0 && (out["status"] != "ok" || out["truncated"] != true) {
			t.Errorf("out of time after a page: %v, want ok and truncated", out)
		}
	}
}

// A page that fails, or an answer with no results list, is an error, never a 0.
func TestCSPAuditPeopleNeverTurnsAFailureIntoZero(t *testing.T) {
	var rows []map[string]any
	for i := 0; i < 1500; i++ {
		rows = append(rows, auditRow("nightly-runner", "Service", "UPDATE", 200))
	}
	for _, from := range []int{0, 1000} {
		s, _ := auditLog(t, rows, from)
		if out := s.CSPAudit("", "people", "", ""); out["status"] != "error" {
			t.Errorf("page at %d failed: %v, want error", from, out["status"])
		}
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

// Review round: "Load earlier" pages by offset under a fixed window end, so a
// page full of changes made in the same second cannot come back again, and
// changes written meanwhile cannot shift the pages. Each answer says the end
// it used, and the next page asks for that end again.
func TestCSPAuditPagesByOffsetUnderAFixedEnd(t *testing.T) {
	same := "2026-12-26T10:00:00Z"
	rows := []map[string]any{}
	for i := 0; i < 1200; i++ {
		r := auditRow("someone@example.com", "User", "UPDATE", 200)
		r["id"] = "row-" + strconv.Itoa(i)
		r["created_at"] = same
		rows = append(rows, r)
	}
	s, _ := auditLog(t, rows, -1)
	first := s.CSPAudit("", "", "2026-12-25T10:00:00Z", "")
	end, _ := first["until"].(string)
	if end == "" {
		t.Fatalf("the first page names no window end: %v", first["until"])
	}
	seen := map[string]bool{}
	page, offset := first, 0
	for n := 0; n < 5; n++ {
		got := auditRows(page)
		for _, r := range got {
			id := getStr(r["id"])
			if seen[id] {
				t.Fatalf("page %d repeats %s", n, id)
			}
			seen[id] = true
		}
		offset += len(got)
		if page["truncated"] != true {
			break
		}
		page = s.CSPAuditPage("", "2026-12-25T10:00:00Z", end, offset)
		if page["until"] != end {
			t.Fatalf("page %d moved the window end to %v", n, page["until"])
		}
	}
	if len(seen) != 1200 {
		t.Fatalf("read %d different changes, want all 1200", len(seen))
	}
}

// Review round 2: the people read pages by offset too. When the edge between
// two pages falls inside one second, a change there may repeat or be missed,
// so the read cannot say it is whole; nor can it when a change has no time.
func TestAuditPeopleTieAtAPageEdgeIsNotWhole(t *testing.T) {
	rows := []map[string]any{}
	for i := 0; i < auditCountPage+10; i++ {
		// Few people among many service accounts, so the read stays under 500.
		r := auditRow("svc@example.com", "Service", "UPDATE", 200)
		if i%100 == 0 || i == auditCountPage-1 || i == auditCountPage {
			r = auditRow("someone@example.com", "User", "UPDATE", 200)
		}
		r["id"] = "row-" + strconv.Itoa(i)
		r["created_at"] = time.Date(2026, 12, 26, 10, 0, 0, 0, time.UTC).Add(-time.Duration(i) * time.Minute).Format(time.RFC3339)
		rows = append(rows, r)
	}
	s, _ := auditLog(t, rows, -1)
	if got := s.CSPAudit("", "people", "", ""); got["truncated"] != false {
		t.Fatalf("clean edge: truncated = %v, want false", got["truncated"])
	}
	rows[auditCountPage]["created_at"] = rows[auditCountPage-1]["created_at"]
	if got := s.CSPAudit("", "people", "", ""); got["truncated"] != true {
		t.Fatalf("tie at the page edge: truncated = %v, want true", got["truncated"])
	}
	rows[auditCountPage]["created_at"] = rows[auditCountPage+1]["created_at"]
	delete(rows[3], "created_at")
	if got := s.CSPAudit("", "people", "", ""); got["truncated"] != true {
		t.Fatalf("a change with no time: truncated = %v, want true", got["truncated"])
	}
}

func TestHistoryRejectsMalformedResults(t *testing.T) {
	for _, body := range []string{`{}`, `{"results":null}`, `{"results":{}}`, `{"results":[null]}`, `{"results":["bad"]}`, `[]`, `not-json`} {
		srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) { _, _ = w.Write([]byte(body)) }))
		s := &Service{Rest: rest.New(srv.URL, rest.NewAuth("k", nil))}
		for name, out := range map[string]map[string]any{
			"first":   s.CSPAudit("", "", "", ""),
			"earlier": s.CSPAuditPage("", "", "2026-12-26T10:00:00Z", 500),
			"people":  s.CSPAudit("", "people", "", ""),
		} {
			if out["status"] != "error" {
				t.Errorf("%s accepted %s", name, body)
			}
		}
		srv.Close()
	}
}

func TestHistoryPeopleKeepsBlankIDsPastCutoff(t *testing.T) {
	var rows []map[string]any
	for i := 0; i < 503; i++ {
		r := auditRow("pat@example.com", "User", "UPDATE", 200)
		r["id"] = strconv.Itoa(i)
		rows = append(rows, r)
	}
	delete(rows[500], "id")
	rows[502]["id"] = "  "
	s, _ := auditLog(t, rows, -1)
	out := s.CSPAudit("", "people", "", "")
	if got := auditRows(out); len(got) != 502 || out["count"] != 502 || out["truncated"] != true || got[500]["id"] != "" || got[501]["id"] != "  " {
		t.Fatalf("got %d rows, want the first 500 and both unidentified changes", len(got))
	}
}

func TestHistoryPeopleUncertainPages(t *testing.T) {
	for _, tc := range []string{"fractions", "unordered", "blank before", "blank after", "empty last"} {
		t.Run(tc, func(t *testing.T) {
			rows := make([]map[string]any, auditCountPage+1)
			for i := range rows {
				rows[i] = auditRow("runner", "Service", "UPDATE", 200)
				rows[i]["id"] = strconv.Itoa(i)
			}
			spread(rows)
			switch tc {
			case "fractions":
				rows[auditCountPage-1]["created_at"] = "2026-12-01T09:40:00.900Z"
				rows[auditCountPage]["created_at"] = "2026-12-01T09:40:00.100Z"
			case "unordered":
				rows[1], rows[2] = rows[2], rows[1]
			case "blank before":
				delete(rows[auditCountPage-1], "id")
			case "blank after":
				rows[auditCountPage]["id"] = " "
			case "empty last":
				rows = rows[:auditCountPage]
			}
			s, _ := auditLog(t, rows, -1)
			if got := s.CSPAudit("", "people", "", ""); got["truncated"] != true {
				t.Errorf("%s reported whole", tc)
			}
		})
	}
}

func TestHistoryPeopleKeepsReadChangesAfterPageFailure(t *testing.T) {
	rows := make([]map[string]any, auditCountPage)
	for i := range rows {
		rows[i] = auditRow("runner", "Service", "UPDATE", 200)
	}
	rows[0] = auditRow("pat@example.com", "User", "UPDATE", 200)
	s, _ := auditLog(t, rows, auditCountPage)
	out := s.CSPAudit("", "people", "", "")
	if got := auditRows(out); len(got) != 1 || got[0]["user"] != "pat@example.com" || out["truncated"] != true {
		t.Fatalf("failed second page lost the first change: %v", out)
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
