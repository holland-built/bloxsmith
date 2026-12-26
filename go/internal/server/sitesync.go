package server

import (
	"fmt"
	"net/http"
	"sort"
	"strconv"
	"strings"
	"time"

	"bloxsmith/internal/dashboard"
	"bloxsmith/internal/httpx"
	"bloxsmith/internal/runs"
	"bloxsmith/internal/sitelists"
)

// Opening Overview or Website suggestions refreshes stale proposals. This
// only reads Infoblox. A watch can propose dropping only sites it added.
const syncEvery = 20 * time.Hour

var syncUses = map[string]bool{"inforank": true, "network": true, "both": true, "either": true}

func (d *Deps) registerSyncRoutes(mux router) {
	mux.HandleFunc("GET /api/lists/watches", d.listsWatches)
	mux.HandleFunc("POST /api/lists/watch", d.body(d.listsWatchSet))
	mux.HandleFunc("GET /api/lists/proposals", d.listsProposals)
	mux.HandleFunc("POST /api/lists/proposal/apply", d.body(d.listsProposalApply))
}

// listsWatches is GET /api/lists/watches: the lists with a daily proposal.
func (d *Deps) listsWatches(w http.ResponseWriter, r *http.Request) {
	st := d.siteState()
	if st == nil {
		d.json(w, r, 200, map[string]any{"ok": true, "watches": map[string]any{}})
		return
	}
	tenant, unknown := d.requestIdentity(r)
	if unknown != "" || tenant == "" {
		d.json(w, r, 409, map[string]any{"ok": false, "error": "Could not identify the selected account."})
		return
	}
	ws, err := st.Watches(tenant)
	if err != nil {
		d.json(w, r, 500, map[string]any{"ok": false, "error": "could not read the daily proposal settings"})
		return
	}
	d.json(w, r, 200, map[string]any{"ok": true, "watches": ws, "tenant": tenant})
}

// listsWatchSet is POST /api/lists/watch: turn the daily proposal for one
// list on (with what fills it) or off. Bloxsmith's own file, so it works on
// read-only tenants; approving a proposal is the gated part.
func (d *Deps) listsWatchSet(w http.ResponseWriter, r *http.Request, b map[string]any) {
	if !d.roleGate(r, "operator") {
		d.json(w, r, 403, map[string]any{"ok": false, "error": "operator required"})
		return
	}
	st := d.siteState()
	if st == nil {
		d.json(w, r, 500, map[string]any{"ok": false, "outcome": "not-sent", "error": "there is nowhere to keep the setting, so nothing was changed"})
		return
	}
	listID, ok := intArg(b["list_id"])
	if !ok || listID <= 0 {
		d.json(w, r, 400, map[string]any{"ok": false, "error": "pick a list"})
		return
	}
	on, ok := b["on"].(bool)
	if !ok || (!on && b["confirm"] != "disable") {
		d.json(w, r, 400, map[string]any{"ok": false, "error": "Type disable to stop watching this list."})
		return
	}
	tenant, unknown := d.requestIdentity(r)
	if unknown != "" || tenant == "" || b["tenant"] != tenant {
		d.json(w, r, 409, map[string]any{"ok": false, "error": "Reload to see the selected account's website suggestions."})
		return
	}
	d.syncMu.Lock()
	defer d.syncMu.Unlock()
	next := sitelists.Watch{ListID: listID, Use: anyStr(b["use"])}
	next.Top, _ = intArg(b["top"])
	if on {
		if !syncUses[next.Use] || next.Top < 1 || next.Top > dashboard.MaxListDomains {
			d.json(w, r, 400, map[string]any{"ok": false, "error": fmt.Sprintf("Pick a source and a number from 1 to %d.", dashboard.MaxListDomains)})
			return
		}
		list, status, err := d.dash(r).ListItems(listID)
		if err != nil {
			d.json(w, r, statusOr502(status), map[string]any{"ok": false, "error": err.Error()})
			return
		}
		next.ListName, _ = list["name"].(string)
	}
	err := st.UpdateWatch(tenant, strconv.Itoa(listID), func(cur sitelists.Watch, had bool) (sitelists.Watch, bool, error) {
		if !on {
			return cur, false, nil
		}
		if had {
			// What the sync added stays its own to drop later; a changed
			// setting is worked out again on the next look.
			next.Added = cur.Added
		}
		return next, true, nil
	})
	if err != nil {
		d.json(w, r, 500, map[string]any{"ok": false, "error": "could not save the setting"})
		return
	}
	d.json(w, r, 200, map[string]any{"ok": true, "on": on})
}

// listsProposals is GET /api/lists/proposals: the waiting proposals, each
// worked out again first when it is over syncEvery old.
func (d *Deps) listsProposals(w http.ResponseWriter, r *http.Request) {
	defer d.recover500(w, r, "/api/lists/proposals")
	st := d.siteState()
	if st == nil {
		d.json(w, r, 200, map[string]any{"ok": true, "proposals": []any{}})
		return
	}
	tenant, unknown := d.requestIdentity(r)
	if unknown != "" {
		d.json(w, r, 200, map[string]any{"ok": true, "proposals": []any{}})
		return
	}
	// One look at a time, so two pages opening together do not both work it out.
	d.syncMu.Lock()
	defer d.syncMu.Unlock()
	ws, err := st.Watches(tenant)
	if err != nil {
		d.json(w, r, 500, map[string]any{"ok": false, "error": "could not read the daily proposal settings"})
		return
	}
	never, err := d.neverAddOf(tenant)
	if err != nil {
		d.json(w, r, 500, map[string]any{"ok": false, "error": "could not read the never-add list"})
		return
	}
	now := time.Now().UTC()
	out := []any{}
	ids := make([]string, 0, len(ws))
	for id := range ws {
		ids = append(ids, id)
	}
	sort.Strings(ids)
	for _, id := range ids {
		wt := ws[id]
		if last, err := time.Parse(time.RFC3339, wt.Checked); err != nil || now.Sub(last) >= syncEvery {
			p := d.workOutProposal(r, &wt, never, now)
			err = st.UpdateWatch(tenant, id, func(cur sitelists.Watch, had bool) (sitelists.Watch, bool, error) {
				if !had {
					return cur, false, nil
				}
				cur.Checked, cur.Proposal, cur.Added = p.At, p, wt.Added
				return cur, true, nil
			})
			if err != nil {
				d.json(w, r, 500, map[string]any{"ok": false, "error": "Could not save the daily proposal."})
				return
			}
			wt.Checked, wt.Proposal = p.At, p
		}
		// A name may have been excluded on Risky names since the daily read.
		if p := wt.Proposal; p != nil && len(never) > 0 {
			p.Add, _ = dashboard.NeverAdd(p.Add, never)
			if p.Add == nil {
				p.Add = []string{}
			}
		}
		if p := wt.Proposal; p != nil && (len(p.Add) > 0 || len(p.Drop) > 0 || len(p.Risky) > 0 || p.Unchecked > 0 || p.Error != "") {
			out = append(out, map[string]any{"list_id": wt.ListID, "list_name": wt.ListName, "proposal": p})
		}
	}
	d.json(w, r, 200, map[string]any{"ok": true, "proposals": out})
}

// workOutProposal reads the top sites and the list and says what would change.
// It only reads. A site flagged by the threat check, or one the check could
// not look up, is left out of the proposal and named in it.
func (d *Deps) workOutProposal(r *http.Request, wt *sitelists.Watch, never []string, now time.Time) *sitelists.Proposal {
	p := &sitelists.Proposal{At: now.Format(time.RFC3339Nano), Since: wt.Checked, Add: []string{}, Drop: []string{}}
	svc := d.dash(r)
	var ir, nw []string
	if wt.Use != "network" {
		res, err := svc.InfoRankTop(wt.Top)
		if err != nil {
			p.Error = "could not get the InfoRank list: " + err.Error()
			return p
		}
		ir, _ = res["domains"].([]string)
	}
	if wt.Use != "inforank" {
		res, err := svc.BusiestSites(wt.Top)
		if err != nil {
			p.Error = "could not get your network's busiest websites: " + err.Error()
			return p
		}
		nw, _ = res["domains"].([]string)
	}
	top, _ := dashboard.NeverAdd(pickTop(wt.Use, ir, nw), never)
	list, _, err := svc.ListItems(wt.ListID)
	if err != nil {
		p.Error = "could not read the list " + wt.ListName + ": " + err.Error()
		return p
	}
	have := map[string]bool{}
	for _, s := range list["items"].([]string) {
		have[s] = true
	}
	inTop := map[string]bool{}
	var add []string
	for _, s := range top {
		inTop[s] = true
		if !have[s] {
			add = append(add, s)
		}
	}
	// Once an entry disappears, a later manual re-add is not ours.
	owned := wt.Added[:0]
	for _, s := range wt.Added {
		if !have[s] {
			continue
		}
		owned = append(owned, s)
		if !inTop[s] {
			p.Drop = append(p.Drop, s)
		}
	}
	wt.Added = owned
	risky, unchecked, reason := svc.CheckSites(add)
	out := map[string]bool{}
	for _, t := range risky {
		out[t.Domain] = true
		p.Risky = append(p.Risky, map[string]any{"domain": t.Domain, "class": t.Class, "level": t.Level})
	}
	for _, s := range unchecked {
		out[s] = true
	}
	p.Unchecked, p.Reason = len(unchecked), reason
	for _, s := range add {
		if !out[s] {
			p.Add = append(p.Add, s)
		}
	}
	return p
}

// pickTop matches the source choices on Website suggestions.
func pickTop(use string, ir, nw []string) []string {
	inIR, inNW := map[string]bool{}, map[string]bool{}
	for _, s := range ir {
		inIR[s] = true
	}
	for _, s := range nw {
		inNW[s] = true
	}
	switch use {
	case "inforank":
		return ir
	case "network":
		return nw
	case "both":
		var out []string
		for _, s := range ir {
			if inNW[s] {
				out = append(out, s)
			}
		}
		return out
	}
	out := append([]string{}, ir...)
	for _, s := range nw {
		if !inIR[s] {
			out = append(out, s)
		}
	}
	return out
}

// Preview and apply use only the stored proposal, never client-supplied sites.
func (d *Deps) listsProposalApply(w http.ResponseWriter, r *http.Request, b map[string]any) {
	if !d.roleGate(r, "operator") {
		d.json(w, r, 403, map[string]any{"ok": false, "error": "operator required"})
		return
	}
	defer d.recoverEdit(w, r, "/api/lists/proposal/apply")
	if d.refusePreviewed(w, r, b) {
		return
	}
	st := d.siteState()
	listID, ok := intArg(b["list_id"])
	if st == nil || !ok {
		d.json(w, r, 400, map[string]any{"ok": false, "error": "pick a proposal"})
		return
	}
	tenant, unknown := d.requestIdentity(r)
	if unknown != "" || tenant == "" || b["tenant"] != tenant {
		d.json(w, r, 409, map[string]any{"ok": false, "error": "Reload to see the selected account's website suggestions."})
		return
	}
	d.syncMu.Lock()
	defer d.syncMu.Unlock()
	ws, err := st.Watches(tenant)
	if err != nil {
		d.json(w, r, 500, map[string]any{"ok": false, "error": "could not read the daily proposal settings"})
		return
	}
	wt, ok := ws[strconv.Itoa(listID)]
	if !ok || wt.ListID != listID || wt.Proposal == nil || wt.Proposal.Error != "" || wt.Proposal.At != anyStr(b["at"]) {
		d.json(w, r, 409, map[string]any{"ok": false, "error": "this proposal is no longer the latest. Look at it again"})
		return
	}
	prop := wt.Proposal
	dry := b["dry"] != false
	if !dry && len(prop.Drop) > 0 && b["confirm"] != "delete" {
		d.json(w, r, 400, map[string]any{"ok": false, "error": "Type delete to remove websites."})
		return
	}
	owned := map[string]bool{}
	for _, site := range wt.Added {
		owned[site] = true
	}
	for _, site := range prop.Drop {
		if !owned[site] {
			d.json(w, r, 409, map[string]any{"ok": false, "error": "The watch no longer owns all these sites. Refresh the proposal."})
			return
		}
	}
	never, err := d.neverAddOf(tenant)
	if err != nil {
		d.json(w, r, 500, map[string]any{"ok": false, "error": "could not read the never-add list, so nothing was sent"})
		return
	}
	adds, _ := dashboard.NeverAdd(prop.Add, never)
	plan := dashboard.ListPlan{ListID: listID, Domains: adds, Drop: prop.Drop, Dry: dry, Fingerprint: anyStr(b["fingerprint"])}
	if !dry && plan.Fingerprint == "" {
		d.json(w, r, 409, map[string]any{"ok": false, "error": "Preview first."})
		return
	}
	out, status := d.listWriter(r).ApplyList(plan)
	d.namePreviewed(r, dry, out)
	if dry && out["ok"] == true && len(prop.Drop) > 0 {
		if drops, _ := out["drop"].([]string); len(drops) != len(prop.Drop) {
			// The saved proposal is stale. Recompute ownership before anyone can approve.
			err := st.UpdateWatch(tenant, strconv.Itoa(listID), func(cur sitelists.Watch, had bool) (sitelists.Watch, bool, error) {
				cur.Checked = ""
				cur.Proposal = nil
				return cur, had, nil
			})
			if err != nil {
				d.json(w, r, 500, map[string]any{"ok": false, "error": "Could not update the watch."})
				return
			}
			d.json(w, r, 409, map[string]any{"ok": false, "error": "The list has changed. Reload the proposal."})
			return
		}
	}
	if !dry {
		added, _ := out["to_add"].([]string)
		dropped, _ := out["drop"].([]string)
		if out["ok"] == true || len(added)+len(dropped) > 0 {
			d.finishSync(r, tenant, wt, added, dropped, out["ok"] == true, out)
		}
	}
	d.json(w, r, status, out)
}

// finishSync records what an approved proposal did: the sites it added become
// the sync's own and the dropped ones stop being. done clears the proposal; a
// run that stopped part way leaves it, so approving again finishes the rest.
// A failure to save that is said in out, because the change itself happened.
func (d *Deps) finishSync(r *http.Request, tenant string, wt sitelists.Watch, added, dropped []string, done bool, out map[string]any) {
	gone := map[string]bool{}
	for _, s := range dropped {
		gone[s] = true
	}
	err := d.siteState().UpdateWatch(tenant, strconv.Itoa(wt.ListID), func(cur sitelists.Watch, had bool) (sitelists.Watch, bool, error) {
		if !had {
			return cur, false, nil
		}
		keep := []string{}
		seen := map[string]bool{}
		for _, s := range append(cur.Added, added...) {
			if !gone[s] && !seen[s] {
				seen[s] = true
				keep = append(keep, s)
			}
		}
		cur.Added = keep
		if done {
			cur.Proposal = nil
		} else {
			// Recompute the remainder from current list contents after a partial write.
			cur.Checked = ""
		}
		return cur, true, nil
	})
	if err != nil {
		out["warning"] = "the list was changed, but Bloxsmith could not note which websites it added, so a later proposal may not offer to drop them"
	}
	note := fmt.Sprintf("%d added, %d dropped", len(added), len(dropped))
	if len(added) > 0 || len(dropped) > 0 {
		d.recordMade(r, "lists", "Daily proposal for "+wt.ListName, addedSites(wt.ListID, wt.ListName, added), note, done)
	}
	d.auditAppend("site-list-sync", httpx.Actor(r), map[string]any{
		"list_id": wt.ListID, "list": wt.ListName, "added": len(added), "dropped": len(dropped)})
}

func addedSites(id int, name string, added []string) []runs.Object {
	objs := make([]runs.Object, 0, len(added))
	for _, s := range added {
		objs = append(objs, runs.Object{ID: strconv.Itoa(id) + "/" + s, Kind: "list_item", Label: s + ", in list " + name, State: runs.Created})
	}
	return objs
}

func intArg(v any) (int, bool) {
	switch n := v.(type) {
	case float64:
		if n == float64(int(n)) {
			return int(n), true
		}
	case string:
		i, err := strconv.Atoi(strings.TrimSpace(n))
		return i, err == nil
	}
	return 0, false
}
