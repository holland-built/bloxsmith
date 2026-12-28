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
	// The shape a real account sends: the action names the check, the
	// resource is only "apiservice".
	real := func(user string) map[string]any {
		r := auditRow(user, "user", "VALIDATEACCOUNT", 200)
		r["resource_type"], r["created_at"] = "apiservice", now
		return r
	}
	mk := func(user, resource string) map[string]any {
		r := auditRow(user, "user", "POST", 200)
		r["resource_type"], r["created_at"] = resource, now
		return r
	}
	act := func(action, resource string) map[string]any {
		r := mk("someone@example.com", resource)
		r["action"] = action
		return r
	}
	return []map[string]any{
		mk("someone@example.com", "Validateaccount API"),
		mk("someone@example.com", "subnet"),
		mk("someone@example.com", "validateaccount"),
		real("someone@example.com"),
		act("IMPERSONATE", "sessions"),
		act("READAPPLIANCEINVENTORY", "dnsfirewallapi"),
		act("DELETE", "sessions"),
		mk("service.dhcp", "Validateaccount API"),
		mk("service.dhcp", "subnet"),
	}
}

func TestAuditPeopleLeavesOutAccountChecks(t *testing.T) {
	s, _ := auditLog(t, accountCheckRows(), -1)
	rows := auditRows(s.CSPAudit("", "people", "", ""))
	if len(rows) != 2 || rows[0]["resource"] != "subnet" || rows[1]["action"] != "DELETE" {
		t.Fatalf("people rows = %v, want the subnet change and the deleted session", rows)
	}
	// The raw Portal audit keeps them.
	if all := auditRows(s.CSPAudit("", "", "", "")); len(all) != 9 {
		t.Fatalf("raw audit rows = %d, want 9", len(all))
	}
}

func TestCSPAuditCountLeavesOutAccountChecks(t *testing.T) {
	s, _ := auditLog(t, accountCheckRows(), -1)
	out := s.CSPAuditCount(context.Background(), time.Now())
	if out["status"] != "ok" || out["total"] != 3 || out["people"] != 2 || out["complete"] != true {
		t.Fatalf("got %v, want total 3 and people 2", out)
	}
}

func TestIsAccountCheck(t *testing.T) {
	for in, want := range map[string]bool{"Validateaccount API": true, "validateaccount": true, "ValidateAccountAPI": true, "subnet": false, "": false, "account": false, "ValidateAccountPolicy": false} {
		if got := isAccountCheck("POST", in); got != want {
			t.Errorf("isAccountCheck(%q) = %v, want %v", in, got, want)
		}
	}
}

func TestIsAccountCheckRealShape(t *testing.T) {
	if !isAccountCheck("VALIDATEACCOUNT", "apiservice") {
		t.Fatal("a real account check (action VALIDATEACCOUNT on apiservice) was not recognised")
	}
	// Switching into the account and reading the appliance list change nothing.
	for _, c := range []struct {
		action, resource string
		want             bool
	}{{"IMPERSONATE", "sessions", true}, {"READAPPLIANCEINVENTORY", "dnsfirewallapi", true},
		{"IMPERSONATE", "user", false}, {"DELETE", "sessions", false}} {
		if got := isAccountCheck(c.action, c.resource); got != c.want {
			t.Errorf("isAccountCheck(%q, %q) = %v", c.action, c.resource, got)
		}
	}
	if isAccountCheck("CREATE", "apiservice") {
		t.Fatal("another apiservice action was taken for an account check")
	}
}
