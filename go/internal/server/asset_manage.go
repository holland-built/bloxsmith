package server

import (
	"crypto/rand"
	"encoding/hex"
	"encoding/json"
	"net/http"
	"sync"
	"time"

	"bloxsmith/internal/dashboard"
	"bloxsmith/internal/edit"
	"bloxsmith/internal/httpx"
)

type assetSavedPlan struct {
	mu              sync.Mutex
	plan            *dashboard.AssetChangePlan
	tenant          string
	expires         time.Time
	applied, undone bool
	changed         []dashboard.ManagedAsset
}

func (d *Deps) registerAssetManageRoutes(mux router) {
	mux.HandleFunc("POST /api/csp/assets/preview", d.body(d.assetManagePreview))
	mux.HandleFunc("POST /api/csp/assets/apply", d.body(d.assetManageApply))
	mux.HandleFunc("POST /api/csp/assets/undo", d.body(d.assetManageUndo))
}

func (d *Deps) assetManageReady(w http.ResponseWriter, r *http.Request) (string, bool) {
	if !d.roleGate(r, "operator") {
		d.json(w, r, 403, map[string]any{"ok": false, "error": "operator required"})
		return "", false
	}
	tenant, why := d.requestIdentity(r)
	if why != "" || d.dash(r) == nil {
		d.json(w, r, 409, map[string]any{"ok": false, "error": "The active account could not be identified. Refresh before trying again."})
		return "", false
	}
	return tenant, true
}

func (d *Deps) assetManagePreview(w http.ResponseWriter, r *http.Request, b map[string]any) {
	tenant, ok := d.assetManageReady(w, r)
	if !ok {
		return
	}
	for k := range b {
		if k != "action" && k != "cqids" {
			d.json(w, r, 400, map[string]any{"ok": false, "error": "Preview accepts only action and cqids."})
			return
		}
	}
	var ids []string
	raw, _ := json.Marshal(b["cqids"])
	if json.Unmarshal(raw, &ids) != nil {
		d.json(w, r, 400, map[string]any{"ok": false, "error": "cqids must be a list of device IDs"})
		return
	}
	p, err := d.dash(r).PreviewAssetChange(r.Context(), str(b, "action"), ids)
	if err != nil {
		d.json(w, r, 400, map[string]any{"ok": false, "error": err.Error()})
		return
	}
	now := time.Now()
	d.assetPlans.Range(func(key, value any) bool {
		old := value.(*assetSavedPlan)
		if !old.mu.TryLock() {
			return true
		}
		expired := now.After(old.expires)
		old.mu.Unlock()
		if expired {
			d.assetPlans.Delete(key)
		}
		return true
	})
	id := newPreviewID()
	expires := now.Add(previewLife)
	d.assetPlans.Store(id, &assetSavedPlan{plan: p, tenant: tenant, expires: expires})
	d.json(w, r, 200, map[string]any{"ok": true, "plan_id": id, "action": p.Action, "selected_count": p.SelectedCount, "change_count": len(p.Assets), "left_out_count": len(p.LeftOut), "assets": p.Assets, "left_out": p.LeftOut, "expires_at": expires, "method": "api", "method_label": "Infoblox API fallback"})
}

func (d *Deps) assetManageApply(w http.ResponseWriter, r *http.Request, b map[string]any) {
	d.assetManageRun(w, r, b, false, func(detail map[string]any) {
		event := "asset-manage"
		if detail["action"] == "unmanage" {
			event = "asset-unmanage"
		}
		d.auditAppend(event, httpx.Actor(r), detail)
	})
}
func (d *Deps) assetManageUndo(w http.ResponseWriter, r *http.Request, b map[string]any) {
	d.assetManageRun(w, r, b, true, func(detail map[string]any) { d.auditAppend("asset-undo", httpx.Actor(r), detail) })
}

func (d *Deps) assetManageRun(w http.ResponseWriter, r *http.Request, b map[string]any, undo bool, auditAction func(map[string]any)) {
	tenant, ok := d.assetManageReady(w, r)
	if !ok {
		return
	}
	for k := range b {
		if k != "plan_id" && k != edit.ChangeRefKey {
			d.json(w, r, 400, map[string]any{"ok": false, "error": "Apply and undo accept only the saved plan_id."})
			return
		}
	}
	id := str(b, "plan_id")
	raw, found := d.assetPlans.Load(id)
	if !found {
		d.json(w, r, 409, map[string]any{"ok": false, "error": "That preview is out of date. Preview again."})
		return
	}
	saved := raw.(*assetSavedPlan)
	// Serialize writes so two independently previewed overlapping selections
	// cannot both claim the same change as their own undo scope.
	d.assetWrites.Lock()
	defer d.assetWrites.Unlock()
	saved.mu.Lock()
	defer saved.mu.Unlock()
	if saved.tenant != tenant || time.Now().After(saved.expires) || (!undo && saved.applied) || (undo && (!saved.applied || saved.undone || len(saved.changed) == 0)) {
		d.json(w, r, 409, map[string]any{"ok": false, "error": "That plan is unavailable, expired, or already used. Preview again."})
		return
	}
	action := saved.plan.Action
	assets := saved.plan.Assets
	if undo {
		assets = saved.changed
		if action == "manage" {
			action = "unmanage"
		} else {
			action = "manage"
		}
	}
	ids := make([]string, 0, len(assets))
	original := map[string]string{}
	for _, a := range assets {
		ids = append(ids, a.Cqid)
		original[a.Cqid] = a.DocumentID
	}
	// Resolve again just before writing. Already-target assets and changed
	// document identities must not become part of this change's undo.
	var current *dashboard.AssetChangePlan
	if len(ids) > 0 {
		var err error
		current, err = d.dash(r).PreviewAssetChange(r.Context(), action, ids)
		if err != nil {
			d.json(w, r, 409, map[string]any{"ok": false, "error": err.Error()})
			return
		}
		for _, a := range current.Assets {
			if original[a.Cqid] != a.DocumentID {
				d.json(w, r, 409, map[string]any{"ok": false, "error": "A device's document ID changed after preview. Preview again."})
				return
			}
		}
	} else {
		current = &dashboard.AssetChangePlan{Action: action}
	}
	// The request may have waited for a running change or slow resolver.
	// Recheck the opt-in immediately before the one outbound write.
	if d.Vault == nil || !d.Vault.WriteAllowed(tenant) {
		auditAction(map[string]any{"tenant": tenant, "plan_id": id, "action": action, "count": 0, "outcome": "rejected", "reason": "tenant-read-only"})
		d.json(w, r, 403, d.writeLockRefusal(tenant, "", r.URL.Path))
		return
	}
	if d.Vault.RequireRef(tenant) {
		if _, valid := refFrom(r); !valid {
			auditAction(map[string]any{"tenant": tenant, "plan_id": id, "action": action, "count": 0, "outcome": "rejected", "reason": "change-ref-required"})
			d.json(w, r, http.StatusPreconditionRequired, map[string]any{"ok": false, "error": "needs a change reference. Nothing was changed.", "reason": "change-ref-required"})
			return
		}
	}
	if undo {
		saved.undone = true
	} else {
		saved.applied = true
	}
	result := d.dash(r).ApplyAssetChange(r.Context(), current)
	if !undo {
		saved.changed = result.Changed
		saved.expires = time.Now().Add(previewLife)
	}
	ref, _ := refFrom(r) // valid optional references belong in this feature's audit too
	auditAction(map[string]any{"tenant": tenant, "plan_id": id, "action": action, "count": result.ChangedCount, "submitted_count": result.SubmittedCount, "not_confirmed_count": result.NotConfirmedCount, "outcome": result.Outcome, "change_ref": ref})
	out := map[string]any{}
	encoded, _ := json.Marshal(result)
	_ = json.Unmarshal(encoded, &out)
	out["plan_id"] = id
	// Which ones Infoblox confirmed, so the page can name them apart from the rest.
	out["changed"] = append([]dashboard.ManagedAsset{}, result.Changed...)
	out["undo_available"] = !undo && len(saved.changed) > 0
	out["method"] = "api"
	out["method_label"] = "Infoblox API fallback"
	out["left_out"] = current.LeftOut
	d.json(w, r, 200, out)
}
func newPreviewID() string {
	b := make([]byte, 16)
	_, _ = rand.Read(b)
	return hex.EncodeToString(b)
}

const previewLife = 10 * time.Minute
