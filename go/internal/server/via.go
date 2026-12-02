package server

import (
	"encoding/json"
	"net/http"
	"sync"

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
	return out
}
