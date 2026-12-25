package server

import (
	"net/http"
	"strings"

	"bloxsmith/internal/dashboard"
	"bloxsmith/internal/sitelists"
)

// registerListRoutes wires the safety list and the check before Block this website. Block websites,
// the job that made and filled whole lists, moved to Proxblox; its paths answer
// 410 (retired.go).
func (d *Deps) registerListRoutes(mux router) {
	mux.HandleFunc("GET /api/lists/never-add", d.listsNeverAddGet)
	mux.HandleFunc("POST /api/lists/never-add", d.body(d.listsNeverAddSet))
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
