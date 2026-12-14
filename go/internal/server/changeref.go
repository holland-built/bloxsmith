package server

import (
	"bytes"
	"context"
	"encoding/json"
	"io"
	"log"
	"net/http"
	"strings"

	"bloxsmith/internal/edit"
	"bloxsmith/internal/httpx"
	"bloxsmith/internal/provision"
)

// CHANGE REFERENCE, server side. The setting is per tenant (vault.RequireRef),
// off by default. When it is on, every live write that withWriteLock gates
// needs a valid reference: header X-Change-Ref, or the query value change_ref
// for the SSE streams (EventSource cannot set headers). A request without one
// is refused with 428 before anything is sent upstream.
//
// A valid reference is handed to the handlers in the body field edit.ChangeRefKey
// (queries for streams), which is where the edit and provision code read it to
// stamp the object. Whatever a client put in that field itself is replaced, and
// with the setting OFF it is removed, so only this gate decides what is stamped.
// Deletes and teardowns have nothing to stamp: for them the reference is
// required and written to the audit log, as it is for every other write.

const changeRefHeader = "X-Change-Ref"

// refFrom reads the reference a request carries and says whether it is valid.
//
// The query value counts only on a GET or HEAD, the SSE streams, because that is
// the only place carryRef can hand it on. A POST, PATCH or DELETE has to send the
// header, so the gate never accepts a reference it cannot stamp.
func refFrom(r *http.Request) (string, bool) {
	raw := r.Header.Get(changeRefHeader)
	if raw == "" && (r.Method == http.MethodGet || r.Method == http.MethodHead) {
		raw = r.URL.Query().Get(edit.ChangeRefKey)
	}
	return edit.ValidChangeRef(raw)
}

type refCtxKey struct{}

// ctxRef is the reference the gate accepted for this request, or "". Handlers
// that rebuild their own request bodies (the job desk, seed-demo) read it here.
func ctxRef(r *http.Request) string {
	s, _ := r.Context().Value(refCtxKey{}).(string)
	return s
}

// blockPreviewRoutes are the two block routes whose handler treats a missing or
// truthy "dry" as a preview that writes nothing (provision.TruthyDry, the same
// parse the handler uses). They are not in dryPreviewPosts, so the read-only
// lock still refuses them; the reference gate must not ask on a preview.
var blockPreviewRoutes = map[string]bool{"/api/provision/block": true, "/api/teardown/block": true}

func blockPreview(r *http.Request, path string) bool {
	if r.Method != http.MethodPost || !blockPreviewRoutes[path] || r.Body == nil {
		return false
	}
	raw, err := io.ReadAll(io.LimitReader(r.Body, maxBody+1))
	r.Body = io.NopCloser(io.MultiReader(bytes.NewReader(raw), r.Body))
	if err != nil || len(raw) > maxBody {
		return false
	}
	b := map[string]any{}
	if len(raw) > 0 && json.Unmarshal(raw, &b) != nil {
		return false
	}
	return provision.TruthyDry(b["dry"])
}

// carryRef puts ref (or, for "", nothing) where the handler reads it. Bodies
// that are not a JSON object are left alone.
func carryRef(r *http.Request, ref string) {
	if r.Method == http.MethodGet || r.Method == http.MethodHead {
		q := r.URL.Query()
		if _, had := q[edit.ChangeRefKey]; had || ref != "" {
			if ref == "" {
				q.Del(edit.ChangeRefKey)
			} else {
				q.Set(edit.ChangeRefKey, ref)
			}
			r.URL.RawQuery = q.Encode()
		}
		return
	}
	if r.Body == nil || r.Body == http.NoBody {
		// A POST, PATCH or PUT with no body is {} to the handler: give it one.
		if ref != "" && r.Method != http.MethodDelete {
			out, _ := json.Marshal(map[string]any{edit.ChangeRefKey: ref})
			r.Body = io.NopCloser(bytes.NewReader(out))
			r.ContentLength = int64(len(out))
		}
		return
	}
	raw, err := io.ReadAll(io.LimitReader(r.Body, maxBody+1))
	r.Body = io.NopCloser(io.MultiReader(bytes.NewReader(raw), r.Body))
	if err != nil || len(raw) > maxBody {
		return
	}
	if r.Method == http.MethodDelete && len(bytes.TrimSpace(raw)) == 0 {
		return // a delete has nothing to stamp; the audit entry carries the reference
	}
	b := map[string]any{}
	// An empty body is {} to every handler, so it carries the reference too.
	if len(bytes.TrimSpace(raw)) > 0 && json.Unmarshal(raw, &b) != nil {
		return
	}
	if _, had := b[edit.ChangeRefKey]; !had && ref == "" {
		return // nothing to change: pass the bytes through untouched
	}
	if ref == "" {
		delete(b, edit.ChangeRefKey)
	} else {
		b[edit.ChangeRefKey] = ref
	}
	out, err := json.Marshal(b)
	if err != nil {
		return
	}
	r.Body = io.NopCloser(bytes.NewReader(out))
	r.ContentLength = int64(len(out))
}

// refGate applies the setting to one live write that is about to run. It returns
// false after answering 428 itself.
func (d *Deps) refGate(w http.ResponseWriter, r *http.Request, id, path string) (*http.Request, bool) {
	if d.Vault == nil || !d.Vault.RequireRef(id) {
		carryRef(r, "") // setting off: a ref sent anyway is dropped, nothing else changes
		return r, true
	}
	if blockPreview(r, path) {
		carryRef(r, "")
		return r, true
	}
	ref, ok := refFrom(r)
	if !ok {
		detail := map[string]any{"path": path, "method": r.Method, "tenant": id, "reason": "no-valid-change-ref"}
		if d.Audit != nil {
			d.auditAppend("write-refused-no-change-ref", httpx.Actor(r), detail)
		} else {
			log.Printf("[changeref] refused %s %s for tenant %q", r.Method, path, id)
		}
		d.json(w, r, http.StatusPreconditionRequired, map[string]any{
			"ok":     false,
			"error":  "needs a change reference. Nothing was changed.",
			"reason": "change-ref-required",
		})
		return r, false
	}
	if d.Audit != nil {
		d.auditAppend("write-change-ref", httpx.Actor(r), map[string]any{
			"path": path, "method": r.Method, "tenant": id, edit.ChangeRefKey: ref,
		})
	}
	carryRef(r, ref)
	return r.WithContext(context.WithValue(r.Context(), refCtxKey{}, ref)), true
}

// POST /api/vault/tenant-require-ref turns the requirement on or off for the
// current tenant. Admin-gated and audited like /api/vault/tenant-writable.
func (d *Deps) registerChangeRefRoutes(mux router) {
	mux.HandleFunc("POST /api/vault/tenant-require-ref", d.body(func(w http.ResponseWriter, r *http.Request, b map[string]any) {
		if !d.roleGate(r, "admin") {
			d.json(w, r, http.StatusForbidden, map[string]any{"ok": false, "error": "admin required"})
			return
		}
		id := strings.TrimSpace(str(b, "id"))
		if id == "" {
			resolved, unknown := d.writeIdentity()
			if unknown != "" {
				d.json(w, r, http.StatusConflict, map[string]any{"ok": false, "error": "cannot determine the current account — " + unknown})
				return
			}
			id = resolved
		}
		on, ok := b["require_ref"].(bool)
		if !ok {
			d.json(w, r, http.StatusBadRequest, map[string]any{"ok": false, "error": "require_ref must be true or false"})
			return
		}
		res := d.Vault.SetRequireRef(id, on)
		if okv, _ := res["ok"].(bool); okv {
			event := "change-ref-not-required"
			if on {
				event = "change-ref-required"
			}
			d.auditAppend(event, httpx.Actor(r), map[string]any{"tenant": id})
		}
		d.json(w, r, code(res, http.StatusBadRequest), res)
	}))
}
