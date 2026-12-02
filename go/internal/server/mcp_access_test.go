package server

import (
	"encoding/json"
	"io"
	"net/http"
	"net/http/httptest"
	"strings"
	"sync/atomic"
	"testing"
)

// accessUpstream plays the Infoblox API, the Identity API's group list and an
// Infoblox MCP that answers app_ping and refuses every approval, as seen live
// on 2026-12-02. groups is the reply to /v2/current_user/groups; groupsStatus
// other than 200 makes that read fail. asked counts the group reads.
func accessUpstream(t *testing.T, groups string, groupsStatus int, asked *atomic.Int32) *httptest.Server {
	t.Helper()
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		body, _ := io.ReadAll(r.Body)
		switch r.URL.Path {
		case "/v2/current_user/groups":
			if r.Method != http.MethodGet {
				t.Errorf("the group read must only read, got %s", r.Method)
			}
			asked.Add(1)
			w.WriteHeader(groupsStatus)
			_, _ = w.Write([]byte(groups))
			return
		case "/mcp":
		default:
			_, _ = w.Write([]byte(`{"result":{"id":"dns/record/api"},"results":[{"id":"api"}]}`))
			return
		}
		var req struct {
			ID     *int `json:"id"`
			Params struct {
				Name string `json:"name"`
			} `json:"params"`
		}
		_ = json.Unmarshal(body, &req)
		if req.ID == nil {
			w.WriteHeader(http.StatusAccepted)
			return
		}
		text := `{"ok":true}`
		switch req.Params.Name {
		case "infoblox-portal_make_post_request":
			text = `{"instance_id":"f1","form_type":"approval/decide","fields":[{"label":"name","value":"x"}]}`
		case "infoblox-portal_submit_approval":
			text = `Request forbidden: not authorized`
		case "infoblox-portal_get_approval_form":
			text = `{"result":{"status":"error","message":"Request forbidden: not authorized"}}`
		}
		w.Header().Set("Content-Type", "application/json")
		_ = json.NewEncoder(w).Encode(map[string]any{"jsonrpc": "2.0", "id": *req.ID,
			"result": map[string]any{"content": []map[string]any{{"text": text}}}})
	}))
	t.Cleanup(srv.Close)
	return srv
}

const (
	adminGroups = `{"results":[{"name":"ib-td-user"},{"name":"ib-mcp-server-user"},{"name":"user"},{"name":"ib-mcp-server-admin"}]}`
	userGroups  = `{"results":[{"name":"user"},{"name":"ib-mcp-server-user"}]}`
	noMCPGroups = `{"results":[{"name":"user"},{"name":"ib-td-user"}]}`
)

func mcpTestReply(t *testing.T, d *Deps) map[string]any {
	t.Helper()
	h := d.withPinnedTenant(http.HandlerFunc(d.mcpTest))
	rr := httptest.NewRecorder()
	h.ServeHTTP(rr, httptest.NewRequest("GET", "/api/mcp/test", nil))
	var got map[string]any
	if err := json.Unmarshal(rr.Body.Bytes(), &got); err != nil {
		t.Fatalf("decode %q: %v", rr.Body.String(), err)
	}
	return got
}

// Test MCP also says whether the key can only read through the MCP, or read
// and write, from the key's Infoblox groups.
func TestMCPTestSaysWhetherTheKeyCanReadOrWrite(t *testing.T) {
	for _, tc := range []struct {
		name, groups string
		status       int
		want         string
	}{
		{"admin", adminGroups, 200, "Read and write (MCP Server Admin group)"},
		{"user", userGroups, 200, "Read only (MCP Server User group)"},
		{"none", noMCPGroups, 200, "Can't tell: no MCP group found; access may come from a custom role"},
		{"failed", `{"error":"no"}`, 403, "Couldn't check whether this key can read or write through the MCP: Infoblox answered HTTP 403"},
	} {
		t.Run(tc.name, func(t *testing.T) {
			var asked atomic.Int32
			d := viaDeps(accessUpstream(t, tc.groups, tc.status, &asked))
			got := mcpTestReply(t, d)
			if got["ok"] != true {
				t.Fatalf("the MCP answered the ping, got %v", got)
			}
			if got["access"] != tc.want {
				t.Fatalf("access = %q, want %q", got["access"], tc.want)
			}
		})
	}
}

func writeStatusReply(t *testing.T, d *Deps) map[string]any {
	t.Helper()
	h := d.withPinnedTenant(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Path == "/api/mcp/write-status" {
			d.mcpWriteStatus(w, r)
			return
		}
		_, _, _ = d.restFor(r).WithMCPWrites(r.Context()).Write("POST", "/api/ddi/v1/dns/record", map[string]any{"name": "x"}, nil)
		d.json(w, r, 200, map[string]any{})
	}))
	// One write the MCP refuses, which Bloxsmith remembers for this key.
	h.ServeHTTP(httptest.NewRecorder(), httptest.NewRequest("POST", "/api/dns/records", nil))
	rr := httptest.NewRecorder()
	h.ServeHTTP(rr, httptest.NewRequest("GET", "/api/mcp/write-status", nil))
	var got map[string]any
	_ = json.Unmarshal(rr.Body.Bytes(), &got)
	return got
}

// A refused MCP write for a key in the MCP Server Admin group cannot be a
// missing permission, so the reason drops that cause. Unknown groups keep
// both causes.
func TestWriteRefusalDropsThePermissionCauseForAnAdminKey(t *testing.T) {
	for _, tc := range []struct {
		name, groups string
		status       int
		want         string
	}{
		{"admin", adminGroups, 200, "Infoblox refused MCP writes for this key, although it has MCP Server Write"},
		{"user", userGroups, 200, "Infoblox refused MCP writes for this key"},
		{"none", noMCPGroups, 200, "Infoblox refused MCP writes for this key"},
		{"failed", `{}`, 500, "Infoblox refused MCP writes for this key"},
	} {
		t.Run(tc.name, func(t *testing.T) {
			var asked atomic.Int32
			// Each case its own key, so the per-key memory does not carry over.
			d := viaDeps(accessUpstream(t, tc.groups, tc.status, &asked))
			got := writeStatusReply(t, d)
			if got["mcp"] != false || got["why"] != tc.want {
				t.Fatalf("write-status = %v, want why %q", got, tc.want)
			}
			if tc.status == 200 {
				// The groups are read once for the key, then remembered.
				before := asked.Load()
				_ = writeStatusReply(t, d)
				if asked.Load() != before {
					t.Fatalf("the groups were read again: %d then %d", before, asked.Load())
				}
			}
		})
	}
}

// Test MCP's own group read is remembered, so a refusal after it is worded
// for the admin key without another read.
func TestMCPTestGroupsCarryToTheWriteRefusal(t *testing.T) {
	var asked atomic.Int32
	d := viaDeps(accessUpstream(t, adminGroups, 200, &asked))
	if s, _ := mcpTestReply(t, d)["access"].(string); !strings.HasPrefix(s, "Read and write") {
		t.Fatalf("access = %q", s)
	}
	got := writeStatusReply(t, d)
	if got["why"] != "Infoblox refused MCP writes for this key, although it has MCP Server Write" {
		t.Fatalf("write-status = %v", got)
	}
	if asked.Load() != 1 {
		t.Fatalf("groups read %d times, want 1", asked.Load())
	}
}
