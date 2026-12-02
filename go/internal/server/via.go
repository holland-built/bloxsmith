package server

import (
	"context"
	"encoding/json"
	"fmt"
	"net/http"
	"sync"
	"time"

	"bloxsmith/internal/mcp"
	"bloxsmith/internal/rest"
	"bloxsmith/internal/via"
)

// WHICH WAY EACH REPLY'S DATA CAME: THE INFOBLOX MCP OR THE API.
//
// withPinnedTenant gives every request a via.Trace; the REST client and the MCP
// client record each Infoblox call on it. d.json then adds the summary to the
// reply, as "_via" on an object and as the X-Bloxsmith-Via header on any reply,
// and the line under each panel and write button reads it
// (ui/src/components/ViaLine.jsx).
//
// A reply served from the cache made no calls, so its trace is empty. The last
// summary for the same account and the same URL is kept here and sent instead,
// so a cached panel still says where its data came from.

// mcpWriteStatus is GET /api/mcp/write-status: which way a single-item change
// would go now, for the line beside each write button before it is pressed.
// mcp true goes to the Infoblox MCP first; otherwise why says why the API
// makes it (mcp/write.go remembers a refused approval for an hour).
//
// A remembered refusal reads the key's groups once, so a key in the MCP Server
// Admin group is not told it may lack MCP Server Write.
func (d *Deps) mcpWriteStatus(w http.ResponseWriter, r *http.Request) {
	ds := d.dash(r)
	pin, key := d.restFor(r).PinResolved()
	why := via.NoService
	if ds != nil && ds.McpFor != nil && key != "" {
		c := ds.McpFor(key)
		why = c.WriteSkip()
		if _, known := c.HasWrite(); why == via.WriteDenied && !known {
			ctx, cancel := context.WithTimeout(r.Context(), 5*time.Second)
			if _, ok := readMCPAccess(ctx, pin, c); ok {
				why = c.WriteSkip()
			}
			cancel()
		}
	}
	d.json(w, r, 200, map[string]any{"mcp": why == "", "why": why})
}

// The Infoblox groups that grant the MCP (Infoblox ticket PTCI-4674): MCP
// Server Write, which includes read, and MCP Server Read. Custom roles can
// grant them too, and this list cannot see those.
const (
	mcpAdminGroup = "ib-mcp-server-admin"
	mcpUserGroup  = "ib-mcp-server-user"
)

// readMCPAccess reads the key's Infoblox groups (GET /v2/current_user/groups,
// a read only, straight to the API) and says in plain words whether the key
// can read and write through the MCP, or only read. ok false means the groups
// could not be read, and the line says why. What it finds is remembered on c
// for the write refusal's wording.
func readMCPAccess(ctx context.Context, pin *rest.Client, c *mcp.Client) (line string, ok bool) {
	body, st, err := pin.WithRouter(nil).WithTrace(nil).GetExCtx(ctx, "/v2/current_user/groups", nil)
	m, _ := body.(map[string]any)
	list, isList := m["results"].([]any)
	if err != nil || st != http.StatusOK || !isList {
		why := "Infoblox's answer could not be read"
		switch {
		case st != 0 && st != http.StatusOK:
			why = fmt.Sprintf("Infoblox answered HTTP %d", st)
		case err != nil:
			why = err.Error()
		}
		return "Couldn't check whether this key can read or write through the MCP: " + why, false
	}
	admin, user := false, false
	for _, g := range list {
		gm, _ := g.(map[string]any)
		switch name, _ := gm["name"].(string); name {
		case mcpAdminGroup:
			admin = true
		case mcpUserGroup:
			user = true
		}
	}
	c.NoteHasWrite(admin)
	switch {
	case admin:
		return "Read and write (MCP Server Admin group)", true
	case user:
		return "Read only (MCP Server User group)", true
	}
	return "Can't tell: no MCP group found; access may come from a custom role", true
}

// mcpTest is GET /api/mcp/test, Settings' Test MCP button. It forgets what was
// remembered about the MCP for this request's key (a refusal, timeouts, the
// rate window), asks the MCP once with app_ping, which reads and writes
// nothing, and says how that went in plain words. Its own answer is remembered
// again, so a fresh 403 still spares the next page the wait. "access" says
// whether the key can read and write through the MCP or only read, from its
// Infoblox groups (readMCPAccess).
func (d *Deps) mcpTest(w http.ResponseWriter, r *http.Request) {
	ds := d.dash(r)
	pin, key := d.restFor(r).PinResolved()
	if ds == nil || key == "" {
		d.json(w, r, 200, map[string]any{"ok": false, "message": "No Infoblox API key is set, so there is nothing to test."})
		return
	}
	c := ds.Mcp
	if ds.McpFor != nil {
		c = ds.McpFor(key)
	}
	if c == nil {
		d.json(w, r, 200, map[string]any{"ok": false, "message": "The Infoblox MCP is not set up in this copy of Bloxsmith."})
		return
	}
	c.Forget()
	ctx, cancel := context.WithTimeout(r.Context(), 10*time.Second)
	defer cancel()
	err := c.Initialize(ctx)
	if err == nil {
		_, err = c.CallTool(ctx, "infoblox-portal_app_ping", map[string]any{})
	}
	why := c.Note(err)
	// Its own time, so a slow ping does not leave the group read none.
	gctx, gcancel := context.WithTimeout(r.Context(), 5*time.Second)
	defer gcancel()
	access, _ := readMCPAccess(gctx, pin, c)
	if why == "" {
		d.json(w, r, 200, map[string]any{"ok": true, "access": access,
			"message": "The Infoblox MCP answered. Bloxsmith reads through it first."})
		return
	}
	d.json(w, r, 200, map[string]any{"ok": false, "why": why, "access": access,
		"message": "Bloxsmith will use the Infoblox API and say so on each panel: " + why + "."})
}

// ViaHeader carries the summary as JSON on every reply that made or reused calls.
const ViaHeader = "X-Bloxsmith-Via"

var viaMemo = struct {
	mu sync.Mutex
	m  map[string]via.Summary
}{m: map[string]via.Summary{}}

// viaMemoCap bounds the memory; past it, it starts over.
const viaMemoCap = 4096

// viaFor is the summary for this reply, or nil when nothing says.
func viaFor(r *http.Request) *via.Summary {
	if r == nil {
		return nil
	}
	key := pinFrom(r).TenantTag() + " " + r.URL.Path + "?" + r.URL.RawQuery
	viaMemo.mu.Lock()
	defer viaMemo.mu.Unlock()
	if s := via.From(r.Context()).Summary(); s != nil {
		if len(viaMemo.m) >= viaMemoCap {
			viaMemo.m = map[string]via.Summary{}
		}
		viaMemo.m[key] = *s
		return s
	}
	if s, ok := viaMemo.m[key]; ok {
		return &s
	}
	return nil
}

// withVia adds the summary to the reply: the header always, and "_via" when
// the reply is an object. The object is copied, never changed in place: it may
// be the cache's own copy, shared with other requests.
func withVia(w http.ResponseWriter, r *http.Request, data any) any {
	s := viaFor(r)
	if s == nil {
		return data
	}
	if b, err := json.Marshal(s); err == nil {
		w.Header().Set(ViaHeader, string(b))
	}
	m, ok := data.(map[string]any)
	if !ok {
		return data
	}
	out := make(map[string]any, len(m)+1)
	for k, v := range m {
		out[k] = v
	}
	out["_via"] = s
	// A failed reply after an MCP write that ended unconfirmed says how it
	// ended, in its own words: the builders drop Write's error, and would
	// otherwise say "outcome unknown" for a form that was turned down too.
	if p := via.From(r.Context()).WriteProblem(); p != "" && m["ok"] == false {
		out["error"] = p
	}
	return out
}
