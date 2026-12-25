package dashboard

import (
	"bytes"
	"context"
	"encoding/json"
	"fmt"
	"log"
	"net/http"
	"strings"
	"sync/atomic"
	"testing"
	"time"
)

func TestGridAccess(t *testing.T) {
	for _, tc := range []struct{ raw, want string }{
		{`[{"address":"Any","permission":"ALLOW"}]`, "Open to anyone"},
		{`[{"address":"any","permission":"DENY"}]`, "Restricted"},
		{`[{"address":"0.0.0.0/0","permission":"ALLOW"}]`, "Open to anyone"},
		{`[{"address":"::/0","permission":"ALLOW"}]`, "Open to anyone"},
		{`[{"address":"192.0.2.0/24","permission":"DENY"},{"address":"Any","permission":"ALLOW"}]`, "Restricted"},
		{`[{"address":"192.0.2.1","permission":"ALLOW"}]`, "Restricted"},
		{`[{"tsig_key_name":"example"}]`, "Restricted"},
		{`[{"address":"Any"}]`, ""}, {`[{"address":"Any","permission":"odd"}]`, ""},
		{`[{"unknown":"any"}]`, ""}, {`null`, ""}, {`[]`, "Empty list"},
	} {
		var v any
		if err := json.Unmarshal([]byte(tc.raw), &v); err != nil {
			t.Fatal(err)
		}
		if got := gridAccess(v); got != tc.want {
			t.Errorf("%s => %q, want %q", tc.raw, got, tc.want)
		}
	}
}

const gridHostList = `{"page":{"total_size":"2"},"results":[
 {"display_name":"account_a.example_1","composite_status":"online","tags":{"host/grid_name":"one","host/gridmaster_ip":"192.0.2.1","host/license_uid":"SECRET-uid"}},
 {"display_name":"b.example","composite_status":"offline","tags":{"host/grid_name":"two","host/gridmaster_ip":"192.0.2.2","host/license_uid":"SECRET-other"}}]}`
const testGrid = "one|192.0.2.1"

func TestGridChoice(t *testing.T) {
	var calls atomic.Int32
	s, _ := newAIToolsTestService(t, func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Path != "/api/infra/v1/detail_hosts" {
			calls.Add(1)
			w.WriteHeader(403)
			return
		}
		fmt.Fprint(w, gridHostList)
	})
	for _, tc := range []struct {
		key, auth string
		auto      bool
		want      string
	}{
		{"", "Token x", false, "Pick a Grid"},
		{testGrid, "Token x", true, "list changed"},
		{"other|", "Token x", false, "not in this account"},
		{"two|192.0.2.2", "Token x", false, "Not connected"},
		{testGrid, "", false, "Unlock the vault first"},
		{testGrid, "Bearer test", false, "Switch back to the API key"},
	} {
		got := s.With(s.Rest.PinTo(tc.auth)).GridHealth(context.Background(), tc.key, tc.auto)
		if !strings.Contains(got.Reason, tc.want) {
			t.Errorf("got %q, want %q", got.Reason, tc.want)
		}
	}
	if calls.Load() != 0 {
		t.Fatal("unexpected Grid read")
	}
}

func TestGridHealth(t *testing.T) {
	for _, mode := range []string{"ok", "refused", "unsupported", "empty", "odd", "missing", "redirect", "partial"} {
		t.Run(mode, func(t *testing.T) {
			var logs bytes.Buffer
			old := log.Writer()
			log.SetOutput(&logs)
			defer log.SetOutput(old)
			var active, calls atomic.Int32
			s, _ := newAIToolsTestService(t, func(w http.ResponseWriter, r *http.Request) {
				if r.Method != "GET" || r.Header.Get("Authorization") != "Token SECRET-token" {
					t.Error("wrong method or auth")
				}
				if r.URL.Path == "/api/infra/v1/detail_hosts" {
					fmt.Fprint(w, gridHostList)
					return
				}
				if !strings.HasPrefix(r.URL.Path, "/wapi/v2.11/") || r.Header.Get("license_uid") != "SECRET-uid" {
					t.Error("wrong target")
				}
				calls.Add(1)
				if active.Add(1) > 4 {
					t.Error("too many simultaneous reads")
				}
				defer active.Add(-1)
				q := r.URL.Query()
				fields := q.Get("_return_fields")
				if fields == "" || strings.Contains(fields, "snmp") || strings.Contains(fields, "key") || q.Get("_paging") != "1" {
					t.Errorf("bad fields %s", fields)
				}
				object := strings.TrimPrefix(r.URL.Path, "/wapi/v2.11/")
				if object == "capacityreport" && q.Get("name") != "a.example" {
					t.Error("wrong capacity target")
				}
				switch mode {
				case "redirect":
					http.Redirect(w, r, "/unexpected", 302)
					return
				case "refused":
					http.Error(w, "SECRET-denied", 403)
					return
				case "unsupported":
					http.Error(w, `{"text":"SECRET-version"}`, 400)
					return
				case "empty":
					fmt.Fprint(w, `{"result":[]}`)
					return
				case "odd":
					fmt.Fprint(w, `{"result":{"bad":"SECRET-odd"}}`)
					return
				case "missing":
					fmt.Fprint(w, `{"result":[{}]}`)
					return
				case "partial":
					if object == "grid" && fields == "scheduled_backup" {
						http.Error(w, "SECRET-error", 403)
						return
					}
				}
				var data string
				switch object {
				case "grid":
					if fields == "scheduled_backup" {
						data = `{"scheduled_backup":{"enable":true,"backup_type":"LOCAL","backup_frequency":"DAILY","status":"IDLE","keep_local_copy":false,"user":"SECRET-user","password":"SECRET-password","backup_server":"SECRET-server"}}`
					} else {
						data = `{"lockout_setting":{"enable_sequential_failed_login_attempts_lockout":false},"password_setting":{"password_min_length":7,"num_lower_char":1,"expire_enable":false},"ntp_setting":{"enable_ntp":false,"keys":["SECRET-ntp"]},"security_setting":{"session_timeout":600,"banner":"SECRET-banner","admin_list":["SECRET-admin"]},"external_syslog_server_enable":false,"snmp_setting":{"community":"SECRET-snmp"}}`
					}
				case "grid:dns":
					data = `{"allow_recursive_query":true,"recursive_query_list":[{"address":"Any","permission":"ALLOW"}],"allow_transfer":[],"allow_update":[],"dnssec_validation_enabled":false,"response_rate_limiting":{"enable_rrl":false}}`
				case "member:dns":
					data = `{"host_name":"a.example","use_recursive_query_setting":false,"use_allow_transfer":false,"use_update_setting":false,"use_dnssec":false,"use_response_rate_limiting":false,"allow_transfer":[{"address":"Any","permission":"ALLOW"}]}`
				case "zone_auth":
					if q.Get("_page_id") == "" {
						fmt.Fprint(w, `{"result":[{"fqdn":"example","use_allow_transfer":false,"use_allow_update":false}],"next_page_id":"more"}`)
						return
					}
					data = `{"fqdn":"next.example","use_allow_transfer":true,"allow_transfer":[{"address":"Any","permission":"ALLOW"}],"use_allow_update":false}`
				case "member":
					data = `{"host_name":"a.example","node_info":[{"ha_status":"ACTIVE","service_status":[{"service":"MEMORY","status":"FAILED","description":"94% memory SECRET-uid"},{"service":"FAN1","status":"WARNING","description":"Fan warning"},{"service":"DISK_USAGE","status":"INACTIVE","description":"SECRET-unused"}]}]}`
				case "capacityreport":
					data = `{"role":"Primary","percent_used":0,"max_capacity":500,"total_objects":0}`
				case "member:license":
					data = fmt.Sprintf(`{"type":"DNS","kind":"Static","expiration_status":"NOT_EXPIRED","expiry_date":%d,"key":"SECRET-license"}`, time.Now().Add(60*24*time.Hour).Unix())
				case "license:gridwide":
					data = `{"type":"DHCP","expiration_status":"PERMANENT"},{"type":"DNS","expiration_status":"EXPIRED","expiry_date":500}`
				default:
					t.Error("unexpected path")
				}
				fmt.Fprintf(w, `{"result":[%s]}`, data)
			})
			got := s.With(s.Rest.PinTo("Token SECRET-token")).GridHealth(context.Background(), testGrid, false)
			b, _ := json.Marshal(got)
			reply := string(b)
			if strings.Contains(reply+logs.String(), "SECRET") {
				t.Fatal("sensitive data escaped")
			}
			// Capacity is asked for only once the Grid has named its members.
			want := int32(8)
			if mode == "ok" || mode == "partial" {
				want = 10 // the zones come in two pages
			}
			if calls.Load() != want || len(got.Rows) == 0 {
				t.Fatalf("missing reads %d %s", calls.Load(), reply)
			}
			if mode == "ok" || mode == "partial" {
				for _, want := range []string{"next.example", "94% memory", "Fan warning", "0%", "600 seconds", "Expires ", "Expired ", "1 permanent", "Open to anyone"} {
					if !strings.Contains(reply, want) {
						t.Errorf("missing %s in %s", want, reply)
					}
				}
				if strings.Count(reply, "Open to anyone") != 2 || got.Rows[0].Severity != "high" || !got.Read[capacity] || !got.Read[licenses] || !got.Read[settings] {
					t.Error(reply)
				}
				if mode == "ok" && (!got.Read[backups] || !strings.Contains(reply, "Local only") || !strings.Contains(reply, "last backup worked") || strings.Contains(reply, "Not read")) {
					t.Error(reply)
				}
				if mode == "partial" && (got.Read[backups] || !strings.Contains(got.Appendix, "backup schedule")) {
					t.Error(reply)
				}
			} else {
				for _, row := range got.Rows {
					// Having no zones or Grid-wide licenses is an answer.
					if mode == "empty" && row.Value == "None" && (row.Check == "Zones" || row.Check == "Licenses") {
						continue
					}
					if row.Severity != "unknown" || !strings.HasPrefix(row.Value, "Not read") {
						t.Error(row)
					}
				}
				if mode == "unsupported" && !strings.Contains(reply, "WAPI 2.11") {
					t.Error(reply)
				}
			}
		})
	}
}
