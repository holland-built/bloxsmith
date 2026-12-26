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

// Website suggestions can update existing lists only.
func (d *Deps) registerListRoutes(mux router) {
	d.registerSyncRoutes(mux)
	mux.HandleFunc("GET /api/lists/suggestions", d.listsSuggestions)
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

// listsTargets is GET /api/lists/targets: existing custom lists.
func (d *Deps) listsTargets(w http.ResponseWriter, r *http.Request) {
	defer d.recover500(w, r, "/api/lists/targets")
	lists, err := d.dash(r).CustomLists()
	if err != nil {
		d.json(w, r, 502, map[string]any{"ok": false, "error": "could not read custom lists from Infoblox"})
		return
	}
	d.json(w, r, 200, map[string]any{"ok": true, "lists": lists})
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
	if b["drop"] != nil || b["policy"] != nil || b["policy_id"] != nil {
		d.json(w, r, 400, map[string]any{"ok": false, "error": "Choose an existing list and suggested websites."})
		return
	}
	tenant, unknown := d.requestIdentity(r)
	if unknown != "" || tenant == "" || tenant != anyStr(b["tenant"]) {
		d.json(w, r, 409, map[string]any{"ok": false, "error": "Reload suggestions for the selected account."})
		return
	}
	// Serialize manual changes with watch approvals so a concurrent manual
	// addition cannot be claimed by the watch.
	if !p.Dry {
		d.syncMu.Lock()
		defer d.syncMu.Unlock()
	}
	ir, nw, _, err := d.topLists(r)
	if err != nil {
		d.json(w, r, 502, map[string]any{"ok": false, "error": err.Error()})
		return
	}
	allowed := map[string]bool{}
	for _, site := range pickTop("either", ir, nw) {
		allowed[site] = true
	}
	for _, site := range p.Domains {
		if !allowed[site] {
			d.json(w, r, 409, map[string]any{"ok": false, "error": "Suggestions changed. Reload and preview again."})
			return
		}
	}
	res, status := d.listWriter(r).ApplyList(p)
	d.namePreviewed(r, p.Dry, res)
	d.json(w, r, status, res)
	if !p.Dry && res["outcome"] != nil && res["nothing_to_do"] != true {
		list, _ := res["list"].(map[string]any)
		name := anyStr(list["name"])
		added, _ := res["to_add"].([]string)
		d.recordMade(r, "lists", "Website suggestions for "+name, addedSites(p.ListID, name, added), anyStr(res["error"]), res["ok"] == true)
		d.auditAppend("site-list-apply", httpx.Actor(r), map[string]any{"outcome": res["outcome"], "list": res["list"], "domains": len(p.Domains)})
	}
}

func (d *Deps) listWriter(r *http.Request) *dashboard.Service {
	svc := d.dash(r)
	return svc.With(svc.Rest.WithMCPWrites(r.Context()))
}

// topLists reads InfoRank and this network's busiest sites. One that fails is
// named in missing and does not hide the other.
func (d *Deps) topLists(r *http.Request) (ir, nw []string, missing string, err error) {
	never, err := d.neverAdd(r)
	if err != nil {
		return nil, nil, "", fmt.Errorf("could not read the never-add list")
	}
	svc := d.dash(r)
	rank, rankErr := svc.InfoRankTop(100)
	busy, busyErr := svc.BusiestSites(100)
	if rankErr != nil && busyErr != nil {
		return nil, nil, "", fmt.Errorf("%v. %v", rankErr, busyErr)
	}
	if rankErr != nil {
		missing = "Only this network's busiest sites are shown. " + rankErr.Error() + "."
	} else {
		ir, _ = dashboard.NeverAdd(rank["domains"].([]string), never)
	}
	if busyErr != nil {
		missing = "Only InfoRank is shown. " + busyErr.Error() + "."
	} else {
		nw, _ = dashboard.NeverAdd(busy["domains"].([]string), never)
	}
	return ir, nw, missing, nil
}

func (d *Deps) listsSuggestions(w http.ResponseWriter, r *http.Request) {
	defer d.recover500(w, r, "/api/lists/suggestions")
	tenant, unknown := d.requestIdentity(r)
	if unknown != "" || tenant == "" {
		d.json(w, r, 409, map[string]any{"ok": false, "error": "Could not identify the selected account."})
		return
	}
	ir, nw, missing, err := d.topLists(r)
	if err != nil {
		d.json(w, r, 502, map[string]any{"ok": false, "error": err.Error()})
		return
	}
	risky, unchecked, reason := d.dash(r).CheckSites(pickTop("either", ir, nw))
	if risky == nil {
		risky = []dashboard.SiteThreat{}
	}
	if unchecked == nil {
		unchecked = []string{}
	}
	if ir == nil {
		ir = []string{}
	}
	if nw == nil {
		nw = []string{}
	}
	d.json(w, r, 200, map[string]any{"ok": true, "tenant": tenant, "inforank": ir, "busiest": nw, "risky": risky, "unchecked": unchecked, "reason": reason, "missing": missing})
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
	tenant, unknown := d.requestIdentity(r)
	if unknown != "" || tenant == "" {
		d.json(w, r, 409, map[string]any{"ok": false, "error": "Could not identify the selected account. Reload and try again."})
		return
	}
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

// Edit one name against the latest saved list so two tabs cannot overwrite each other.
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
	action, _ := b["action"].(string)
	site, _ := b["site"].(string)
	if (action != "add" && action != "remove") || site == "" || (action == "add" && !dashboard.IsDomain(site)) {
		d.json(w, r, 400, map[string]any{"ok": false, "error": "Enter a domain name such as example.com."})
		return
	}
	// Remove the exact saved entry, even if it predates today's input rules.
	if action == "add" {
		site = dashboard.CanonDomain(site)
	}
	saved, err := st.ChangeNeverAdd(tenant, site, action == "add")
	if err == sitelists.ErrFull {
		d.json(w, r, 400, map[string]any{"ok": false, "error": err.Error()})
		return
	}
	if err != nil {
		d.json(w, r, 500, map[string]any{"ok": false, "error": "Could not save the never-add list."})
		return
	}
	d.json(w, r, 200, map[string]any{"ok": true, "sites": saved, "tenant": tenant})
}

// listsItems is GET /api/lists/items?id=blocked&site=: the check before Block
// this website. With a list's own id it used to read that list's sites for
// Block websites, so that form says the job is in Proxblox and reads nothing.
func (d *Deps) listsItems(w http.ResponseWriter, r *http.Request) {
	defer d.recover500(w, r, "/api/lists/items")
	if r.URL.Query().Get("id") != "blocked" {
		d.goneToProxblox(w, r)
		return
	}
	d.blockListCheck(w, r, strings.TrimSpace(r.URL.Query().Get("site")))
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
