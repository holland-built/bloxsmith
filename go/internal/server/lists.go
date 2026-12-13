package server

import (
	"fmt"
	"net/http"
	"strconv"
	"strings"

	"bloxsmith/internal/dashboard"
	"bloxsmith/internal/httpx"
	"bloxsmith/internal/sitelists"
)

// registerListRoutes wires Site lists: put domains (from InfoRank, a CSV or
// pasted text) into a custom list, and the list into a security policy.
func (d *Deps) registerListRoutes(mux router) {
	mux.HandleFunc("GET /api/lists/inforank", d.listsInfoRank)
	mux.HandleFunc("GET /api/lists/busiest", d.listsBusiest)
	mux.HandleFunc("GET /api/lists/never-add", d.listsNeverAddGet)
	mux.HandleFunc("POST /api/lists/never-add", d.body(d.listsNeverAddSet))
	mux.HandleFunc("GET /api/lists/targets", d.listsTargets)
	mux.HandleFunc("GET /api/lists/items", d.listsItems)
	mux.HandleFunc("POST /api/lists/apply", d.body(d.listsApply))
}

// listsInfoRank is GET /api/lists/inforank?top=N: the N most popular domains.
func (d *Deps) listsInfoRank(w http.ResponseWriter, r *http.Request) {
	defer d.recover500(w, r, "/api/lists/inforank")
	n, err := strconv.Atoi(r.URL.Query().Get("top"))
	if err != nil {
		d.json(w, r, 400, map[string]any{"ok": false, "error": "top must be a number"})
		return
	}
	res, err := d.dash(r).InfoRankTop(n)
	if err != nil {
		d.json(w, r, 502, map[string]any{"ok": false, "error": err.Error()})
		return
	}
	res["ok"] = true
	d.json(w, r, 200, res)
}

// listsTargets is GET /api/lists/targets: lists, policies and redirect pages.
func (d *Deps) listsTargets(w http.ResponseWriter, r *http.Request) {
	defer d.recover500(w, r, "/api/lists/targets")
	res, err := d.dash(r).ListTargets()
	if err != nil {
		d.json(w, r, 502, map[string]any{"ok": false, "error": "could not read the lists and policies from Infoblox"})
		return
	}
	res["ok"] = true
	d.json(w, r, 200, res)
}

// listsApply is POST /api/lists/apply: preview with dry:true, then apply.
// Every live run that sent anything to Infoblox gets an audit row, whatever
// its outcome, because a half-done change is the one most worth finding later.
func (d *Deps) listsApply(w http.ResponseWriter, r *http.Request, b map[string]any) {
	if !d.roleGate(r, "operator") {
		d.json(w, r, 403, map[string]any{"ok": false, "error": "operator required"})
		return
	}
	defer d.recoverEdit(w, r, "/api/lists/apply")
	if d.refusePreviewed(w, r, b) {
		return
	}
	p, err := dashboard.ParseListPlan(b)
	if err != nil {
		d.json(w, r, 400, map[string]any{"ok": false, "error": err.Error()})
		return
	}
	// The never-add list is applied here, from the saved list as it is now,
	// so it holds whatever the page sent. The fingerprint covers the sites
	// that are left, so if a change to the list after the preview changes
	// which sites go in, Apply refuses.
	never, err := d.neverAdd(r)
	if err != nil {
		d.json(w, r, 500, map[string]any{"ok": false, "error": "could not read the never-add list, so nothing was sent"})
		return
	}
	var leftOut []string
	p.Domains, leftOut = dashboard.NeverAdd(p.Domains, never)
	if len(p.Domains) == 0 {
		d.json(w, r, 400, map[string]any{"ok": false, "error": "every website is on the never-add list"})
		return
	}
	p.WantSites = !p.Dry // the sites that went in are recorded below
	res, status := d.dash(r).ApplyList(p)
	res["never_add_left_out"] = len(leftOut)
	d.namePreviewed(r, p.Dry, res)
	d.json(w, r, status, res)
	if !p.Dry {
		name := p.ListName
		if lst, _ := res["list"].(map[string]any); lst != nil && anyStr(lst["name"]) != "" {
			name = anyStr(lst["name"])
		}
		d.recordMade(r, "lists", "Site list "+name, listsMade(res, p.PolicyID, p.Action), anyStr(res["error"]), res["ok"] == true)
	}
	if p.Dry || res["outcome"] == nil || res["nothing_to_do"] == true {
		return
	}
	d.auditAppend("site-list-apply", httpx.Actor(r), map[string]any{
		"outcome": res["outcome"], "list": res["list"], "policy_id": p.PolicyID,
		"action": p.Action, "position": p.Position + 1, "domains": len(p.Domains),
		"steps": res["steps"]})
}

// listsBusiest is GET /api/lists/busiest?top=N: the N sites this tenant looked
// up most in the last 7 days.
func (d *Deps) listsBusiest(w http.ResponseWriter, r *http.Request) {
	defer d.recover500(w, r, "/api/lists/busiest")
	n, err := strconv.Atoi(r.URL.Query().Get("top"))
	if err != nil {
		d.json(w, r, 400, map[string]any{"ok": false, "error": "top must be a number"})
		return
	}
	res, err := d.dash(r).BusiestSites(n)
	if err != nil {
		d.json(w, r, 502, map[string]any{"ok": false, "error": err.Error()})
		return
	}
	res["ok"] = true
	d.json(w, r, 200, res)
}

// siteState opens site_lists.json beside vault.json on first use.
func (d *Deps) siteState() *sitelists.State {
	d.siteListsOnce.Do(func() {
		if d.SiteLists == nil && d.StateDir != "" {
			d.SiteLists = sitelists.Open(d.StateDir)
		}
	})
	return d.SiteLists
}

// neverAdd is the never-add list of the tenant in use.
func (d *Deps) neverAdd(r *http.Request) ([]string, error) {
	tenant, _ := d.requestIdentity(r)
	return d.neverAddOf(tenant)
}

func (d *Deps) neverAddOf(tenant string) ([]string, error) {
	st := d.siteState()
	if st == nil {
		return nil, nil
	}
	return st.NeverAdd(tenant)
}

// listsNeverAddGet is GET /api/lists/never-add. tenant is the account the list
// belongs to; a save sends it back (listsNeverAddSet).
func (d *Deps) listsNeverAddGet(w http.ResponseWriter, r *http.Request) {
	tenant, _ := d.requestIdentity(r)
	never, err := d.neverAddOf(tenant)
	if err != nil {
		d.json(w, r, 500, map[string]any{"ok": false, "error": "could not read the never-add list"})
		return
	}
	if never == nil {
		never = []string{}
	}
	d.json(w, r, 200, map[string]any{"ok": true, "sites": never, "tenant": tenant})
}

// listsNeverAddSet is POST /api/lists/never-add {sites, tenant}: replaces the
// list. tenant must be the account in use, so a page still showing another
// account's list, after a switch in another browser tab, cannot replace this one.
// It is Bloxsmith's own file, so it is allowed on read-only tenants too.
func (d *Deps) listsNeverAddSet(w http.ResponseWriter, r *http.Request, b map[string]any) {
	if !d.roleGate(r, "operator") {
		d.json(w, r, 403, map[string]any{"ok": false, "error": "operator required"})
		return
	}
	st := d.siteState()
	if st == nil {
		d.json(w, r, 500, map[string]any{"ok": false, "outcome": "not-sent", "error": "there is nowhere to keep the list, so nothing was changed"})
		return
	}
	tenant, unknown := d.requestIdentity(r)
	switch sent, _ := b["tenant"].(string); {
	case unknown != "":
		d.json(w, r, 409, map[string]any{"ok": false, "outcome": "not-sent", "error": "Bloxsmith cannot tell which account is in use, so nothing was changed. Reload this page and try again."})
		return
	case sent == "":
		d.json(w, r, 409, map[string]any{"ok": false, "outcome": "not-sent", "error": "Bloxsmith cannot tell which account this list is for, so nothing was changed. Reload this page and try again."})
		return
	case sent != tenant:
		d.json(w, r, 409, map[string]any{"ok": false, "outcome": "not-sent", "error": "You switched accounts, so nothing was changed. Reload this page to see this account's list."})
		return
	}
	raw, ok := b["sites"].([]any)
	if !ok {
		d.json(w, r, 400, map[string]any{"ok": false, "error": "sites must be a list"})
		return
	}
	if len(raw) > sitelists.MaxNeverAdd {
		d.json(w, r, 400, map[string]any{"ok": false, "error": fmt.Sprintf("at most %d websites", sitelists.MaxNeverAdd)})
		return
	}
	sites := make([]string, 0, len(raw))
	var bad []string
	for _, v := range raw {
		s, _ := v.(string)
		if !dashboard.IsDomain(s) {
			if len(bad) < 10 {
				bad = append(bad, fmt.Sprintf("%q", s))
			}
			continue
		}
		sites = append(sites, s)
	}
	if len(bad) > 0 {
		d.json(w, r, 400, map[string]any{"ok": false, "error": "these are not domain names: " + strings.Join(bad, ", ")})
		return
	}
	// Written to the account checked above, even if it is switched meanwhile.
	saved, err := st.SetNeverAdd(tenant, sites)
	if err != nil {
		d.json(w, r, 500, map[string]any{"ok": false, "error": "could not save the never-add list"})
		return
	}
	d.json(w, r, 200, map[string]any{"ok": true, "sites": saved})
}

// listsItems is GET /api/lists/items?id=N: one custom list's sites, for
// removing them one at a time through the Made with Bloxsmith delete check.
// With id=blocked and site=, it is the check before Block this website instead.
func (d *Deps) listsItems(w http.ResponseWriter, r *http.Request) {
	defer d.recover500(w, r, "/api/lists/items")
	if r.URL.Query().Get("id") == "blocked" {
		d.blockListCheck(w, r, strings.TrimSpace(r.URL.Query().Get("site")))
		return
	}
	n, err := strconv.Atoi(r.URL.Query().Get("id"))
	if err != nil || n <= 0 {
		d.json(w, r, 400, map[string]any{"ok": false, "error": "pick a list"})
		return
	}
	res, st, err := d.dash(r).ListItems(n)
	if err != nil {
		d.json(w, r, statusOr502(st), map[string]any{"ok": false, "error": err.Error()})
		return
	}
	res["ok"] = true
	d.json(w, r, 200, res)
}

// blockListCheck is the preview of Block this website: the list BLOCK_LIST_ID
// names, the policies that use it, whether the site is on it or covered by a
// name above it that is, and whether the
// account keeps the site on its never-add list. It is one read of that list and
// changes nothing. The account and the list's id go back with the change, so a
// preview made for another one is refused (refuseBlockPreview).
func (d *Deps) blockListCheck(w http.ResponseWriter, r *http.Request, site string) {
	if site == "" {
		d.json(w, r, 400, map[string]any{"ok": false, "error": "pick a website"})
		return
	}
	if d.Cfg.BlockListID == "" {
		d.json(w, r, 200, map[string]any{"ok": true, "configured": false})
		return
	}
	res, st, err := d.dash(r).BlockListCheck(d.Cfg.BlockListID, site)
	if err != nil {
		d.json(w, r, statusOr502(st), map[string]any{"ok": false, "error": err.Error()})
		return
	}
	res["ok"], res["configured"] = true, true
	d.namePreviewed(r, true, res)
	if never, err := d.neverAdd(r); err == nil {
		_, left := dashboard.NeverAdd([]string{dashboard.CanonDomain(site)}, never)
		res["never_add"] = len(left) > 0
	}
	d.json(w, r, 200, res)
}
