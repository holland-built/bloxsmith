package server

import (
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"strings"
	"sync/atomic"
	"testing"

	"bloxsmith/internal/account"
	"bloxsmith/internal/dashboard"
	"bloxsmith/internal/rest"
	"bloxsmith/internal/vault"
)

func TestHealthReportOffMakesNoPortalRequests(t *testing.T) {
	h, d, hits := lockedTestServer(t)
	d.Dashboard = dashboard.New(d.Rest, d.Cache)
	d.Account = account.New(d.Rest.BaseURL(), d.Auth, d.Cache)
	for _, switched := range []bool{false, true} {
		if switched {
			d.Auth.SetOverride("unknown-account-token")
		}
		for _, path := range []string{"/api/grid-health?grid=one", "/api/health-report", "/api/health-report?format=md", "/api/topology?format=json", "/api/topology?format=drawio"} {
			rr := httptest.NewRecorder()
			h.ServeHTTP(rr, lockReq("GET", path))
			if rr.Code != http.StatusForbidden {
				t.Errorf("switched=%v %s: status %d, want 403; %s", switched, path, rr.Code, rr.Body.String())
				continue
			}
			body := bodyOf(t, rr)
			if body["ok"] != false || body["error"] != "off" {
				t.Errorf("%s: body = %v, want ok:false error:off", path, body)
			}
		}
	}
	if *hits != 0 {
		t.Fatalf("disabled report made %d Portal requests", *hits)
	}
}

func TestHealthReportSettingNeedsAdminAndAuditsEachFlipOnce(t *testing.T) {
	_, d, hits := lockedTestServer(t)
	d.Guard.Token = "admin-token"
	mux := http.NewServeMux()
	d.registerAll(mux)
	id := vault.WriteID(d.Vault.ActiveTenantID(), vault.NoSwitch)
	post := func(body, token string) *httptest.ResponseRecorder {
		r := refReq("POST", "/api/vault/tenant-health-report", body, "")
		r.Header.Set("X-Auth-Token", token)
		rr := httptest.NewRecorder()
		mux.ServeHTTP(rr, r)
		return rr
	}
	if rr := post(`{"health_report":true}`, ""); rr.Code != 403 {
		t.Fatalf("non-admin: %d %s", rr.Code, rr.Body.String())
	}
	if d.Vault.HealthReport(id) {
		t.Fatal("non-admin enabled the report")
	}
	for _, body := range []string{`{"health_report":"yes"}`, `{}`} {
		if rr := post(body, "admin-token"); rr.Code != 400 {
			t.Fatalf("invalid bool %s: %d %s", body, rr.Code, rr.Body.String())
		}
	}
	for _, on := range []bool{true, true, false, false} {
		value := "false"
		if on {
			value = "true"
		}
		if rr := post(`{"health_report":`+value+`}`, "admin-token"); rr.Code != 200 || d.Vault.HealthReport(id) != on {
			t.Fatalf("set %v: %d %s", on, rr.Code, rr.Body.String())
		}
	}
	for _, event := range []string{"health-report-on", "health-report-off"} {
		if rows := auditEvents(t, d, event); len(rows) != 1 || rows[0]["tenant"] != id {
			t.Fatalf("%s audit = %v, want one entry for %s", event, rows, id)
		}
	}
	if *hits != 0 {
		t.Fatalf("saving the setting made %d Portal requests", *hits)
	}
}

func TestHealthReportRoutesRegisteredInCorrectGroups(t *testing.T) {
	registered := map[string]bool{}
	for _, pattern := range allRoutes(t) {
		registered[pattern] = true
	}
	for pattern, want := range map[string]group{
		"GET /api/grid-health":                 grpReports,
		"GET /api/health-report":               grpReports,
		"GET /api/topology":                    grpReports,
		"POST /api/vault/tenant-health-report": grpAlways,
	} {
		_, path := splitPattern(pattern)
		got, exists := groupByPath[path]
		if !registered[pattern] || !exists || got != want {
			t.Errorf("%s: registered=%v group=%v listed=%v, want group %v", pattern, registered[pattern], got, exists, want)
		}
	}
}

func TestHealthReportHealthGroupOffBlocksReports(t *testing.T) {
	h, d, hits := lockedTestServer(t)
	d.StateDir = t.TempDir()
	id := vault.WriteID(d.Vault.ActiveTenantID(), vault.NoSwitch)
	if res := d.Vault.SetHealthReport(id, true); res["ok"] != true {
		t.Fatal(res)
	}
	if err := d.saveGroups(groupSwitches{Dashboard: true, Automation: true}); err != nil {
		t.Fatal(err)
	}
	for _, path := range []string{"/api/grid-health?grid=one", "/api/health-report", "/api/health-report?format=md", "/api/topology?format=json", "/api/topology?format=drawio"} {
		rr := httptest.NewRecorder()
		h.ServeHTTP(rr, lockReq("GET", path))
		if rr.Code != 403 {
			t.Errorf("%s: %d %s", path, rr.Code, rr.Body.String())
			continue
		}
		if bodyOf(t, rr)["group_off"] != true {
			t.Errorf("%s: not blocked by the Health check group: %s", path, rr.Body.String())
		}
	}
	if *hits != 0 {
		t.Fatalf("disabled group made %d Portal requests", *hits)
	}
}

func TestHealthReportWriteTargetIncludesReadOnlyTenantSetting(t *testing.T) {
	h, d, _ := lockedTestServer(t)
	id := vault.WriteID(d.Vault.ActiveTenantID(), vault.NoSwitch)
	for _, on := range []bool{false, true} {
		if res := d.Vault.SetHealthReport(id, on); res["ok"] != true {
			t.Fatal(res)
		}
		rr := httptest.NewRecorder()
		h.ServeHTTP(rr, lockReq("GET", "/api/vault/write-target"))
		body := bodyOf(t, rr)
		if rr.Code != 200 || body["writable"] != false || body["health_report"] != on {
			t.Fatalf("read-only tenant report=%v: %d %s", on, rr.Code, strings.TrimSpace(rr.Body.String()))
		}
	}
}

func TestHealthReportEnabledRoutesReturnRequestedFormats(t *testing.T) {
	h, d, _ := lockedTestServer(t)
	var hits atomic.Int32
	portal := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		hits.Add(1)
		w.Header().Set("Content-Type", "application/json")
		_, _ = w.Write([]byte(`{"results":[],"total":0}`))
	}))
	t.Cleanup(portal.Close)
	d.Rest = rest.New(portal.URL, d.Auth)
	d.Dashboard = dashboard.New(d.Rest, d.Cache)
	id := vault.WriteID(d.Vault.ActiveTenantID(), vault.NoSwitch)
	if res := d.Vault.SetHealthReport(id, true); res["ok"] != true {
		t.Fatal(res)
	}
	for _, tc := range []struct{ path, contentType, filename string }{
		{"/api/health-report", "application/json", ""},
		{"/api/grid-health?grid=one", "application/json", ""},
		{"/api/health-report?format=md", "text/markdown", "health-check-report.md"},
		{"/api/topology?format=json", "application/json", ""},
		{"/api/topology?format=drawio", "application/xml", "network-map.drawio"},
	} {
		rr := httptest.NewRecorder()
		h.ServeHTTP(rr, lockReq("GET", tc.path))
		if rr.Code != 200 || !strings.HasPrefix(rr.Header().Get("Content-Type"), tc.contentType) {
			t.Fatalf("%s: %d content-type=%q body=%s", tc.path, rr.Code, rr.Header().Get("Content-Type"), rr.Body.String())
		}
		if tc.filename != "" && !strings.Contains(rr.Header().Get("Content-Disposition"), tc.filename) {
			t.Errorf("%s: missing download filename: %s", tc.path, rr.Header().Get("Content-Disposition"))
		}
		switch tc.contentType {
		case "application/json":
			if !json.Valid(rr.Body.Bytes()) {
				t.Errorf("%s: invalid JSON: %s", tc.path, rr.Body.String())
			}
		case "text/markdown":
			if !strings.Contains(rr.Body.String(), "Health Check report") {
				t.Errorf("missing report title: %s", rr.Body.String())
			}
		case "application/xml":
			if !strings.Contains(rr.Body.String(), "<mxfile") {
				t.Errorf("missing drawio document: %s", rr.Body.String())
			}
		}
	}
	if hits.Load() == 0 {
		t.Fatal("enabled reports never read the fake Portal")
	}
}
