package server

import (
	"bytes"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"strconv"
	"sync"
	"time"

	"bloxsmith/internal/dashboard"
	"bloxsmith/internal/httpx"
	"bloxsmith/internal/runs"
)

func (d *Deps) registerProtectedRoutes(mux router) {
	mux.HandleFunc("GET /api/protected-names", d.protectedGet)
	mux.HandleFunc("GET /api/protected-names/comparison", d.protectedComparison)
	mux.HandleFunc("GET /api/protected-names/comparison/dhcp", d.protectedDHCP)
	mux.HandleFunc("POST /api/protected-names/preview", d.body(d.protectedPreview))
	mux.HandleFunc("POST /api/protected-names/apply", d.body(d.protectedApply))
	mux.HandleFunc("POST /api/protected-names/undo", d.body(d.protectedUndo))
	mux.HandleFunc("POST /api/protected-names/demo", d.body(d.protectedDemoAction))
}

func (d *Deps) protectedComparison(w http.ResponseWriter, r *http.Request) {
	defer d.recover500(w, r, "/api/protected-names/comparison")
	account, unknown := d.requestIdentity(r)
	if unknown != "" || account == "" {
		d.json(w, r, 200, map[string]any{"ok": false, "names": []any{}, "errors": []string{"Could not identify the selected Portal account"}})
		return
	}
	d.json(w, r, 200, d.dash(r).ProtectedComparison(r.Context()))
}

func (d *Deps) protectedDHCP(w http.ResponseWriter, r *http.Request) {
	defer d.recover500(w, r, "/api/protected-names/comparison/dhcp")
	account, unknown := d.requestIdentity(r)
	if unknown != "" || account == "" {
		d.json(w, r, 200, map[string]any{"ok": false, "names": map[string]any{}, "errors": []string{"Could not identify the selected Portal account"}})
		return
	}
	d.json(w, r, 200, d.dash(r).ProtectedDHCP(r.Context(), account, r.URL.Query().Get("fresh") == "1"))
}
func protectedDemoFlag(b map[string]any) bool {
	return b["demo"] == true || b["demo"] == float64(1) || b["demo"] == "1"
}
func protectedValidDemo(b map[string]any) bool {
	return b["demo"] == nil || b["demo"] == false || b["demo"] == float64(0) || b["demo"] == "0" || protectedDemoFlag(b)
}

// The write guard and handler decode the same bounded JSON. Only explicit
// previews and in-memory demo calls can pass the read-only guard.
func protectedReadOnlyRequest(r *http.Request) bool {
	limit := requestBodyLimit(r.URL.Path)
	if r.Body == nil || r.ContentLength > int64(limit) {
		return false
	}
	raw, err := io.ReadAll(io.LimitReader(r.Body, int64(limit)+1))
	r.Body = io.NopCloser(io.MultiReader(bytes.NewReader(raw), r.Body))
	if err != nil || len(raw) > limit {
		return false
	}
	var b map[string]any
	return json.Unmarshal(raw, &b) == nil && (b["dry"] == true || protectedDemoFlag(b))
}

func (d *Deps) lockProtectedAccount(account string) func() {
	value, _ := d.protectedWrites.LoadOrStore(account, &sync.Mutex{})
	mu := value.(*sync.Mutex)
	mu.Lock()
	return mu.Unlock
}

func (d *Deps) protectedDemoFor(r *http.Request) *dashboard.ProtectedDemo {
	account, _ := d.requestIdentity(r)
	owner := d.restFor(r).TenantTag()
	if owner == "" {
		owner = httpx.Actor(r)
	}
	key := account + "\x00" + owner
	if d.protectedDemos == nil {
		d.protectedDemos = map[string]*dashboard.ProtectedDemo{}
	}
	if d.protectedDemos[key] == nil {
		d.protectedDemos[key] = dashboard.NewProtectedDemo(account, owner)
	}
	return d.protectedDemos[key]
}
func (d *Deps) protectedLoad(account string) (*dashboard.ProtectedRecord, error) {
	l := d.ledger()
	if l == nil {
		return nil, nil
	}
	rs, err := l.List()
	if err != nil {
		return nil, err
	}
	for _, r := range rs {
		if r.Source == "protected-names" && r.Tenant == account {
			var rec dashboard.ProtectedRecord
			if len(r.Protected) == 0 || json.Unmarshal(r.Protected, &rec) != nil {
				return nil, fmt.Errorf("could not read the saved Undo record")
			}
			if rec.Account != account {
				return nil, fmt.Errorf("the Undo record belongs to another account")
			}
			return &rec, nil
		}
	}
	return nil, nil
}
func (d *Deps) protectedSave(rec *dashboard.ProtectedRecord) error {
	l := d.ledger()
	if l == nil {
		return fmt.Errorf("there is nowhere to save the Undo record")
	}
	raw, err := json.Marshal(rec)
	if err != nil {
		return err
	}
	sum := sha256.Sum256([]byte(rec.Account + "\x00" + rec.At))
	id := "protected-" + hex.EncodeToString(sum[:12])
	status := runs.Built
	if rec.Pending {
		status = runs.Building
	}
	if rec.Gone {
		status = runs.Removed
	}
	objs := []runs.Object{}
	if rec.Made {
		state := runs.Created
		if rec.Gone {
			state = runs.Deleted
		}
		objs = append(objs, runs.Object{ID: strconv.Itoa(rec.ListID), Kind: "custom_list", Label: dashboard.ProtectedListName, Look: dashboard.ProtectedListName, State: state})
		if rec.RuleWritten {
			objs = append(objs, runs.Object{ID: ruleID(rec.PolicyID, dashboard.ProtectedListName, "action_block"), Kind: "policy_rule", Label: rec.Policy, State: state})
		}
	}
	_, found, err := l.Get(id)
	if err != nil {
		return err
	}
	if found {
		return l.Change(id, func(r *runs.Run) error { r.Protected = raw; r.Objects = objs; r.Status = status; return nil })
	}
	return l.Add(runs.Run{ID: id, Job: "protected-names", Title: "Protected names in " + rec.Policy, Source: "protected-names", Tenant: rec.Account, Created: time.Now().UTC().Format(time.RFC3339Nano), Status: status, Objects: objs, Protected: raw})
}
func (d *Deps) protectedGet(w http.ResponseWriter, r *http.Request) {
	defer d.recover500(w, r, "/api/protected-names")
	if r.URL.Query().Get("demo") == "1" {
		d.protectedDemoMu.Lock()
		defer d.protectedDemoMu.Unlock()
		d.json(w, r, 200, d.protectedDemoFor(r).Report())
		return
	}
	account, unknown := d.requestIdentity(r)
	rec, err := d.protectedLoad(account)
	if err != nil || unknown != "" {
		d.json(w, r, 502, dashboard.ProtectedUnavailable("Could not check the saved account record"))
		return
	}
	d.json(w, r, 200, d.dash(r).ProtectedReport(r.Context(), rec))
}
func (d *Deps) protectedPreview(w http.ResponseWriter, r *http.Request, b map[string]any) {
	defer d.recover500(w, r, "/api/protected-names/preview")
	if !protectedValidDemo(b) {
		d.json(w, r, 400, map[string]any{"ok": false, "error": "demo must be true or false"})
		return
	}
	if protectedDemoFlag(b) {
		d.protectedDemoMu.Lock()
		defer d.protectedDemoMu.Unlock()
		res, st := d.protectedDemoFor(r).Preview(b)
		d.json(w, r, st, res)
		return
	}
	account, unknown := d.requestIdentity(r)
	rec, err := d.protectedLoad(account)
	if err != nil || unknown != "" {
		d.json(w, r, 409, map[string]any{"ok": false, "error": "Could not check the account's Undo record"})
		return
	}
	never, err := d.neverAddOf(account)
	if err != nil {
		d.json(w, r, 502, map[string]any{"ok": false, "error": "Could not check the never-add list"})
		return
	}
	if rec != nil && rec.Pending && !rec.Gone {
		// An earlier create may still be in flight. Read it back only after
		// that write finishes, then save any recovered ownership.
		unlock := d.lockProtectedAccount(account)
		defer unlock()
		rec, err = d.protectedLoad(account)
		if err != nil {
			d.json(w, r, 502, map[string]any{"ok": false, "error": "Could not check the account's Undo record"})
			return
		}
	}
	pending := rec != nil && rec.Pending && !rec.Gone
	res, st := d.dash(r).ProtectedPreview(b, account, rec, never)
	if pending && !rec.Pending {
		if err := d.protectedSave(rec); err != nil {
			d.json(w, r, 500, map[string]any{"ok": false, "error": "Could not save the recovered Undo record"})
			return
		}
	}
	d.json(w, r, st, res)
}
func (d *Deps) protectedApply(w http.ResponseWriter, r *http.Request, b map[string]any) {
	if !d.roleGate(r, "operator") {
		d.json(w, r, 403, map[string]any{"ok": false, "error": "operator required"})
		return
	}
	// dry is accepted only as a read-only preview, matching dryPreviewPosts.
	if b["dry"] == true {
		d.protectedPreview(w, r, b)
		return
	}
	defer d.recoverEdit(w, r, "/api/protected-names/apply")
	res := map[string]any{"ok": false, "outcome": "not-sent", "error": "Could not check the account's Undo record", "test_lookup": "not tested"}
	st := 409
	if !protectedDemoFlag(b) {
		defer func() {
			d.auditAppend("protected-names-apply", httpx.Actor(r), map[string]any{"names": b["names"], "policy_id": b["policy_id"], "outcome": res["outcome"], "error": res["error"]})
		}()
	}
	if !protectedValidDemo(b) {
		res["error"] = "demo must be true or false"
		d.json(w, r, 400, res)
		return
	}
	if protectedDemoFlag(b) {
		d.protectedDemoMu.Lock()
		defer d.protectedDemoMu.Unlock()
		res, st = d.protectedDemoFor(r).Apply(b)
		d.json(w, r, st, res)
		return
	}
	account, unknown := d.requestIdentity(r)
	defer d.lockProtectedAccount(account)()
	rec, err := d.protectedLoad(account)
	if err == nil && unknown == "" {
		never, e := d.neverAddOf(account)
		if e == nil {
			res, st = d.dash(r).ProtectedApply(b, account, rec, never, d.protectedSave)
		} else {
			res["error"] = "Could not check the never-add list"
		}
	}
	d.json(w, r, st, res)
}
func (d *Deps) protectedUndo(w http.ResponseWriter, r *http.Request, b map[string]any) {
	if !d.roleGate(r, "operator") {
		d.json(w, r, 403, map[string]any{"ok": false, "error": "operator required"})
		return
	}
	defer d.recoverEdit(w, r, "/api/protected-names/undo")
	res := map[string]any{"ok": false, "outcome": "not-sent", "error": "Could not check the account's Undo record"}
	st := 409
	names := []string{}
	policy := 0
	if !protectedDemoFlag(b) && b["dry"] == false {
		defer func() {
			d.auditAppend("protected-names-undo", httpx.Actor(r), map[string]any{"names": names, "policy_id": policy, "outcome": res["outcome"], "error": res["error"]})
		}()
	}
	if !protectedValidDemo(b) {
		res["error"] = "demo must be true or false"
		d.json(w, r, 400, res)
		return
	}
	if protectedDemoFlag(b) {
		d.protectedDemoMu.Lock()
		defer d.protectedDemoMu.Unlock()
		res, st = d.protectedDemoFor(r).Undo(b)
		d.json(w, r, st, res)
		return
	}
	account, unknown := d.requestIdentity(r)
	if b["dry"] == false {
		defer d.lockProtectedAccount(account)()
	}
	rec, err := d.protectedLoad(account)
	if rec != nil {
		names = rec.Names
		policy = rec.PolicyID
	}
	if err == nil && unknown == "" {
		res, st = d.dash(r).ProtectedUndo(b, account, rec, d.protectedSave)
		// Undo may reconcile a saved addition whose reply was lost.
		if rec != nil {
			names = rec.Names
		}
	}
	d.json(w, r, st, res)
}
func (d *Deps) protectedDemoAction(w http.ResponseWriter, r *http.Request, b map[string]any) {
	if !d.roleGate(r, "operator") {
		d.json(w, r, 403, map[string]any{"ok": false, "error": "operator required"})
		return
	}
	d.protectedDemoMu.Lock()
	defer d.protectedDemoMu.Unlock()
	res, st := d.protectedDemoFor(r).Action(anyStr(b["action"]))
	d.json(w, r, st, res)
}
