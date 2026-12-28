package server

import (
	"encoding/json"
	"fmt"
	"net/http"
	"net/http/httptest"
	"slices"
	"strings"
	"testing"
)

const auditZone = "/api/csp-audit-names?type=auth_zone&ids="
const auditID = "00000000-0000-4000-8000-000000000001"

func TestAuditNamesGetOnly(t *testing.T) {
	const path = "/api/csp-audit-names"
	if !slices.Contains(allRoutes(t), "GET "+path) || groupByPath[path] != groupByPath["/api/csp-audit"] {
		t.Fatal("History must register the name lookup alongside the audit read")
	}
	mux := http.NewServeMux()
	(&Deps{}).registerCSPRoutes(mux)
	for _, method := range []string{"POST", "PUT", "PATCH", "DELETE"} {
		rr := httptest.NewRecorder()
		mux.ServeHTTP(rr, httptest.NewRequest(method, path, nil))
		if rr.Code != 405 {
			t.Errorf("%s: HTTP %d", method, rr.Code)
		}
	}
}

func TestAuditNamesBatch(t *testing.T) {
	const other = "00000000-0000-4000-8000-000000000002"
	up := &countingUpstream{calls: map[string]int{}, respond: func(w http.ResponseWriter, r *http.Request) bool {
		q := r.URL.Query()
		if r.Method != "GET" || r.URL.Path != "/api/ddi/v1/dns/auth_zone" || q.Get("_limit") != "2" ||
			q.Get("_fields") != "id,fqdn,view" || q.Get("_filter") != `id=="dns/auth_zone/`+auditID+`" or id=="dns/auth_zone/`+other+`"` {
			t.Errorf("unexpected read: %s %s", r.Method, r.URL)
		}
		fmt.Fprintf(w, `{"results":[{"id":"dns/auth_zone/%s","fqdn":"demo.example.","view":"dns/view/example"}]}`, auditID)
		return true
	}}
	h, auth := newCachedChassis(t, up)
	for _, query := range []string{
		auditZone, auditZone + "bad", auditZone + "dns/auth_zone/" + auditID,
		auditZone + auditID + ",", auditZone + auditID + "%22", auditZone + auditID + "&ids=bad",
		auditZone + strings.Repeat(auditID+",", 50) + auditID, "/api/csp-audit-names?type=unknown&ids=" + auditID,
	} {
		if rr := get(h, query); rr.Code != 400 {
			t.Errorf("accepted %s: %d", query, rr.Code)
		}
	}
	if up.total("/api/") != 0 {
		t.Fatal("invalid requests went upstream")
	}
	for _, ids := range []string{auditID + "," + other, other + "," + auditID} {
		rr := get(h, auditZone+ids)
		var reply struct {
			Status string
			Items  map[string]map[string]string
		}
		if err := json.Unmarshal(rr.Body.Bytes(), &reply); err != nil || reply.Status != "ok" || len(reply.Items) != 1 {
			t.Fatalf("reply: %s", rr.Body.String())
		}
		id := "dns/auth_zone/" + auditID
		if item := reply.Items[id]; item["name"] != "demo.example" || item["view"] != "dns/view/example" || item["id"] != id {
			t.Fatalf("wrong item: %v", item)
		}
	}
	if up.total("/api/") != 1 {
		t.Fatal("expected one shared read")
	}
	auth.SetOverride("Bearer example-B")
	get(h, auditZone+auditID+","+other)
	if up.total("/api/") != 2 {
		t.Fatal("the second account reused the first account's names")
	}
}

func TestAuditNamesFailuresAreNotMissingOrCached(t *testing.T) {
	answers := []string{`{"error":"denied"}`, `{}`, `{"results":[{}]}`, `{"results":[],"page":{"total_size":1}}`, `{"results":[]}`}
	up := &countingUpstream{calls: map[string]int{}, respond: func(w http.ResponseWriter, r *http.Request) bool {
		if len(answers) == 5 {
			w.WriteHeader(403)
		}
		fmt.Fprint(w, answers[0])
		answers = answers[1:]
		return true
	}}
	h, _ := newCachedChassis(t, up)
	for _, status := range []string{"error", "error", "error", "error", "ok"} {
		rr := get(h, auditZone+auditID)
		var reply map[string]any
		if err := json.Unmarshal(rr.Body.Bytes(), &reply); err != nil || reply["status"] != status {
			t.Fatalf("expected %s, got %s", status, rr.Body.String())
		}
	}
}

func TestAuditNamesKeepsTheRestWhenOneItemHasNoName(t *testing.T) {
	const other = "00000000-0000-4000-8000-000000000002"
	up := &countingUpstream{calls: map[string]int{}, respond: func(w http.ResponseWriter, r *http.Request) bool {
		fmt.Fprintf(w, `{"results":[{"id":"dns/auth_zone/%s","fqdn":"demo.example."},{"id":"dns/auth_zone/%s"}]}`, auditID, other)
		return true
	}}
	h, _ := newCachedChassis(t, up)
	rr := get(h, auditZone+auditID+","+other)
	var reply struct {
		Status string
		Items  map[string]map[string]string
	}
	if err := json.Unmarshal(rr.Body.Bytes(), &reply); err != nil || reply.Status != "ok" ||
		reply.Items["dns/auth_zone/"+auditID]["name"] != "demo.example" || reply.Items["dns/auth_zone/"+other]["name"] != "" || len(reply.Items) != 2 {
		t.Fatalf("reply: %s", rr.Body.String())
	}
}
