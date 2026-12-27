package server

import (
	"encoding/json"
	"fmt"
	"net/http"
	"testing"
)

func TestOnlyCriticalHighKeepsMatchingEventsAndLeavesCacheAlone(t *testing.T) {
	events := []map[string]any{
		{"qname": "a", "severity": "CRITICAL"},
		{"qname": "b", "severity": "High"},
		{"qname": "c", "severity": "MEDIUM"},
		{"qname": "d", "severity": ""},
	}
	cached := map[string]any{
		"events": events, "returned": 4, "counted": 4,
		"counts":    map[string]int{"critical": 1, "high": 1, "medium": 1, "low": 0},
		"truncated": true, "complete": false, "availability": "ok",
	}

	got := onlyCriticalHigh(cached)

	kept := got["events"].([]map[string]any)
	if len(kept) != 2 || kept[0]["qname"] != "a" || kept[1]["qname"] != "b" {
		t.Fatalf("kept %v, want a and b", kept)
	}
	if got["returned"] != 2 {
		t.Errorf("returned = %v, want 2", got["returned"])
	}
	if got["truncated"] != true || got["complete"] != false || got["counted"] != 4 {
		t.Errorf("the capped-read flags did not carry over: %v", got)
	}
	if len(cached["events"].([]map[string]any)) != 4 || cached["returned"] != 4 {
		t.Errorf("the cached result was changed: %v", cached)
	}
}

func TestOnlyCriticalHighKeepsAFailedReadFailed(t *testing.T) {
	got := onlyCriticalHigh(map[string]any{
		"events": []map[string]any{}, "availability": "error", "reason": "Threat event information is unavailable",
	})
	if got["availability"] != "error" || got["reason"] != "Threat event information is unavailable" {
		t.Fatalf("a failed read lost its failure: %v", got)
	}
}

func TestHubSecurityListAllCoversTheCountCap(t *testing.T) {
	if hubSecurityListAll != 5000 {
		t.Fatalf("hubSecurityListAll = %d; it must equal the 5,000 events FetchHubSecurity counts", hubSecurityListAll)
	}
}

// The page lists the newest 50, and ?list=all lists every event counted, for
// the Requests filter (UX round 5). Both say the same counts.
func TestHubSecurityListAllRoute(t *testing.T) {
	rows := make([]map[string]any, 120)
	for i := range rows {
		rows[i] = map[string]any{"qname": fmt.Sprintf("n%d.example.", i), "severity": "LOW", "policy_action": "BLOCK"}
	}
	up := &countingUpstream{calls: map[string]int{}, respond: func(w http.ResponseWriter, r *http.Request) bool {
		if r.URL.Path != "/api/dnsdata/v2/dns_event" {
			return false
		}
		w.Header().Set("Content-Type", "application/json")
		_ = json.NewEncoder(w).Encode(map[string]any{"result": rows})
		return true
	}}
	h, _ := newCachedChassis(t, up)
	for path, want := range map[string]int{"/api/hub/security": 50, "/api/hub/security?list=all": 120, "/api/hub/security?severity=high": 0} {
		rr := get(h, path)
		var body struct {
			Events   []map[string]any `json:"events"`
			Returned int              `json:"returned"`
			Counted  int              `json:"counted"`
		}
		if err := json.Unmarshal(rr.Body.Bytes(), &body); err != nil {
			t.Fatal(err)
		}
		if rr.Code != 200 || len(body.Events) != want || body.Returned != want || body.Counted != 120 {
			t.Errorf("%s: HTTP %d, %d events, returned %d, counted %d; want %d of 120", path, rr.Code, len(body.Events), body.Returned, body.Counted, want)
		}
	}
	// One read behind all three, so a filter searches the events that were counted.
	if n := up.calls["/api/dnsdata/v2/dns_event"]; n != 1 {
		t.Errorf("dns_event was read %d times, want 1", n)
	}
}
