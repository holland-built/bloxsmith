package server

import (
	"net/http"
	"strings"

	"bloxsmith/internal/dashboard"
	"bloxsmith/internal/sitelists"
)

// registerListRoutes wires the check before Block this website. Block websites,
// the job that made and filled whole lists, moved to Proxblox; its paths answer
// 410 (retired.go).
func (d *Deps) registerListRoutes(mux router) {
	mux.HandleFunc("GET /api/lists/items", d.listsItems)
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
