package dashboard

import (
	"context"
	"testing"
	"time"
)

// UX round 1, item 2: the Portal logs each account check ("Validateaccount
// API") under the person signed in, so History and Overview listed them as
// that person's changes and counted them. They change nothing.
func accountCheckRows() []map[string]any {
	now := time.Now().UTC().Add(-time.Hour).Format(time.RFC3339)
	mk := func(user, resource string) map[string]any {
		r := auditRow(user, "user", "POST", 200)
		r["resource_type"], r["created_at"] = resource, now
		return r
	}
	return []map[string]any{
		mk("someone@example.com", "Validateaccount API"),
		mk("someone@example.com", "subnet"),
		mk("someone@example.com", "validateaccount"),
		mk("service.dhcp", "Validateaccount API"),
		mk("service.dhcp", "subnet"),
	}
}

func TestAuditPeopleLeavesOutAccountChecks(t *testing.T) {
	s, _ := auditLog(t, accountCheckRows(), -1)
	rows := auditRows(s.CSPAudit("", "people", "", ""))
	if len(rows) != 1 || rows[0]["resource"] != "subnet" {
		t.Fatalf("people rows = %v, want only the subnet change", rows)
	}
	// The raw Portal audit keeps them.
	if all := auditRows(s.CSPAudit("", "", "", "")); len(all) != 5 {
		t.Fatalf("raw audit rows = %d, want 5", len(all))
	}
}

func TestCSPAuditCountLeavesOutAccountChecks(t *testing.T) {
	s, _ := auditLog(t, accountCheckRows(), -1)
	out := s.CSPAuditCount(context.Background(), time.Now())
	if out["status"] != "ok" || out["total"] != 2 || out["people"] != 1 || out["complete"] != true {
		t.Fatalf("got %v, want total 2 and people 1", out)
	}
}

func TestIsAccountCheck(t *testing.T) {
	for in, want := range map[string]bool{"Validateaccount API": true, "validateaccount": true, "ValidateAccountAPI": true, "subnet": false, "": false, "account": false} {
		if got := isAccountCheck(in); got != want {
			t.Errorf("isAccountCheck(%q) = %v, want %v", in, got, want)
		}
	}
}
