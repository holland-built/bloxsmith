package server

import "net/http"

// registerAIRoutes wires the Phase 1h natural-language assistant: POST
// /api/query (server.py:6075). It is read-only + LLM-backed, so — like Python —
// it carries NO token requirement and is NOT in the mutating-path set (the
// same-origin CORS allowlist already blocks cross-origin reads).
func (d *Deps) registerAIRoutes(mux router) {
	mux.HandleFunc("POST /api/query", d.body(d.apiQuery))
}

// queryAccountIs reports whether this request is bound to account, an id from
// GET /api/vault/write-target. The page sends the account its chat belongs to,
// so one account's earlier answers never go out while another is in use.
//
// The lookups use the credential pinned when the request arrived, which carries
// no id. So the id is read now, and then the pinned credential must still be
// the one in use: if a switch landed in between, the id is not the pin's.
func (d *Deps) queryAccountIs(r *http.Request, account string) bool {
	id, unknown := d.writeIdentity()
	if unknown != "" || account != id {
		return false
	}
	pin := pinFrom(r)
	return pin == nil || pin.TenantTag() == d.Rest.TenantTag()
}

// apiQuery is POST /api/query (server.py:6075): run the LLM tool loop over the
// NOC data and return {answer, suggestions, trace?}. On an internal panic it
// mirrors Python's 500 shape — {"answer": "Error: internal error",
// "suggestions": []} — not the generic {"error": ...} the data routes use.
func (d *Deps) apiQuery(w http.ResponseWriter, r *http.Request, b map[string]any) {
	defer func() {
		if rec := recover(); rec != nil {
			d.logExc("/api/query", rec)
			d.json(w, r, 500, map[string]any{"answer": "Error: internal error", "suggestions": []any{}})
		}
	}()
	if _, sent := b["account"]; sent && !d.queryAccountIs(r, str(b, "account")) {
		d.json(w, r, http.StatusConflict, map[string]any{"account_changed": true,
			"error": "The account changed, so that question was not asked. Ask it again here."})
		return
	}
	// fill_job only fills a form, checked against the Automate jobs here.
	result := d.aiFor(r).WithJobs(checkJob).HandleQuery(r.Context(), str(b, "question"), str(b, "context"))
	d.json(w, r, 200, result)
}
