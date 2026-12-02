package server

import (
	"errors"
	"fmt"
	"net/http"
	"sort"
	"strings"
	"time"

	"bloxsmith/internal/demo"
	"bloxsmith/internal/edit"
	"bloxsmith/internal/httpx"
	"bloxsmith/internal/rest"
	"bloxsmith/internal/runs"
)

// Set up demo data (Automate): each person signed in to a shared Infoblox
// account gets their own IP space, DNS view, zone and example network, named
// after their login (demo.PersonFor), so sales engineers sharing one account
// never overwrite each other's.
//
//	GET  /api/demo-data         who is signed in, and what of theirs exists
//	POST /api/demo-data         {dry:true} preview; {dry:false} make what is missing
//	POST /api/demo-data/remove  {dry:true} preview; {dry:false, confirm} delete it
//
// What Set up makes is recorded as one run in Made with Bloxsmith (Owner is
// the person), and Remove deletes only the IDs in that run plus the examples
// inside its own zone and network. Both POSTs are on the tenant write list
// (writelock.go) and their previews on dryPreviewPosts.
func (d *Deps) registerDemoDataRoutes(mux router) {
	mux.HandleFunc("GET /api/demo-data", d.demoDataGet)
	mux.HandleFunc("POST /api/demo-data", d.body(d.demoDataSetup))
	mux.HandleFunc("POST /api/demo-data/remove", d.body(d.demoDataRemove))
}

const (
	demoDataJob = "demo-data"
	// demoNet is the example network inside each person's space. Spaces are
	// separate address worlds, so every person can use the same range. It is
	// outside the Demo server page's default 10.99.0.0/24, which may share
	// the space.
	demoNet  = "10.250.1.0"
	demoCIDR = 24
	// demoBlock holds demoNet, so "Make a new network" has room for examples.
	demoBlock     = "10.250.0.0"
	demoBlockCIDR = 16
	demoOwnerTag  = "bloxsmith_demo_owner"
)

// signedInEmail is the email of the person the request's key belongs to, from
// /v2/current_user, or "" when Infoblox does not say. A good answer is kept per
// credential (TenantTag), so it is asked once per key and never handed to a
// different key. A failed answer is not kept.
func (d *Deps) signedInEmail(c *rest.Client) string {
	if c == nil {
		return ""
	}
	tag := c.TenantTag()
	if v, ok := d.logins.Load(tag); ok {
		return v.(string)
	}
	body, st, err := c.GetEx("/v2/current_user", nil)
	if err != nil || st != 200 {
		return ""
	}
	m, _ := body.(map[string]any)
	res, _ := m["result"].(map[string]any)
	email := strings.TrimSpace(anyStr(res["email"]))
	if loginOf(email) == "" {
		return ""
	}
	d.logins.Store(tag, email)
	return email
}

// demoFound is what of one person's demo data exists now. nil means missing.
// rzone is the reverse zone (demo.ReverseZone) in the person's view.
type demoFound struct{ space, block, view, zone, rzone, subnet map[string]any }

// demoPart is one part of the demo data: its run kind, its words on screen,
// its name for person p, and the object found, nil when missing.
type demoPart struct {
	kind, word, name string
	obj              map[string]any
}

func (f demoFound) parts(p demo.Person) []demoPart {
	return []demoPart{
		{"ip_space", kindWords["ip_space"], p.Name, f.space},
		{"address_block", kindWords["address_block"], fmt.Sprintf("%s/%d", demoBlock, demoBlockCIDR), f.block},
		{"dns_view", kindWords["dns_view"], p.Name, f.view},
		{"dns_zone", kindWords["dns_zone"], p.Zone, f.zone},
		{"dns_zone", "reverse zone", demo.ReverseZone, f.rzone},
		{"subnet", kindWords["subnet"], fmt.Sprintf("%s/%d", demoNet, demoCIDR), f.subnet},
	}
}

// demoLookup reads the person's demo data by name. A read that fails is an
// error, never "missing": missing means Set up would make a second one.
func demoLookup(c *rest.Client, p demo.Person) (demoFound, error) {
	var f demoFound
	one := func(path, filter string) (map[string]any, error) {
		rows, err := c.GetStrict(path, map[string]string{"_filter": filter, "_limit": "2"})
		if err != nil {
			return nil, err
		}
		if len(rows) == 0 {
			return nil, nil
		}
		m, _ := rows[0].(map[string]any)
		if anyStr(m["id"]) == "" {
			return nil, fmt.Errorf("Infoblox listed one without an ID")
		}
		return m, nil
	}
	q := func(v string) string { s, _ := rest.CSPQ(v); return s }
	var err error
	if f.space, err = one("/api/ddi/v1/ipam/ip_space", `name=="`+q(p.Name)+`"`); err != nil {
		return f, err
	}
	if f.view, err = one("/api/ddi/v1/dns/view", `name=="`+q(p.Name)+`"`); err != nil {
		return f, err
	}
	if f.view != nil {
		if f.zone, err = one("/api/ddi/v1/dns/auth_zone", `fqdn=="`+q(p.Zone)+`" and view=="`+q(anyStr(f.view["id"]))+`"`); err != nil {
			return f, err
		}
		if f.rzone, err = one("/api/ddi/v1/dns/auth_zone", `fqdn=="`+demo.ReverseZone+`" and view=="`+q(anyStr(f.view["id"]))+`"`); err != nil {
			return f, err
		}
	}
	if f.space != nil {
		filter := fmt.Sprintf(`space=="%s" and address=="%s" and cidr==%d`, q(anyStr(f.space["id"])), demoBlock, demoBlockCIDR)
		if f.block, err = one("/api/ddi/v1/ipam/address_block", filter); err != nil {
			return f, err
		}
		filter = fmt.Sprintf(`space=="%s" and address=="%s" and cidr==%d`, q(anyStr(f.space["id"])), demoNet, demoCIDR)
		if f.subnet, err = one("/api/ddi/v1/ipam/subnet", filter); err != nil {
			return f, err
		}
	}
	return f, nil
}

// ownerTag is who an object says it was made for, or "".
func ownerTag(m map[string]any) string {
	tags, _ := m["tags"].(map[string]any)
	return strings.ToLower(anyStr(tags[demoOwnerTag]))
}

// demoConflict says which part of the person's names belongs to someone else:
// made for another email that cleans up to the same name. "" when none.
//
// An IP space of the person's name with no owner tag may be someone else's
// (the same login at another company, made by an older Demo server), so it
// is a conflict too, unless it is heldSpace: the one this machine's Demo
// server state holds. That one is used, never owned or removed.
func demoConflict(f demoFound, p demo.Person, heldSpace string) string {
	for _, x := range f.parts(p) {
		if x.obj != nil {
			if o := ownerTag(x.obj); o != "" && o != p.Email {
				return "The " + x.word + " " + x.name + " was made for someone else, so Bloxsmith will not use or change it. Ask them, or delete it in the Infoblox Portal."
			}
		}
	}
	if f.space != nil && ownerTag(f.space) == "" && (heldSpace == "" || anyStr(f.space["id"]) != heldSpace) {
		return "An IP space named " + p.Name + " is already there but was not made for you, so Bloxsmith will not use or change it. If it is yours, delete or rename it in the Infoblox Portal."
	}
	// An untagged zone in the person's view would never be removed, and would
	// then keep Remove from ever deleting the view, so it is a conflict too.
	for _, z := range []struct {
		obj        map[string]any
		word, name string
	}{{f.zone, "zone", p.Zone}, {f.rzone, "reverse zone", demo.ReverseZone}} {
		if z.obj != nil && ownerTag(z.obj) == "" {
			return "A " + z.word + " named " + z.name + " is already in your DNS view but was not made for you, so Bloxsmith will not use or change it. If it is yours, delete it in the Infoblox Portal."
		}
	}
	return ""
}

// demoHeldSpace is the IP space this machine's Demo server state holds, or "".
func (d *Deps) demoHeldSpace() string {
	if strings.TrimSpace(d.StateDir) == "" {
		return ""
	}
	return d.demoStore().NetSpaceID()
}

var kindWords = map[string]string{"ip_space": "IP space", "dns_view": "DNS view", "dns_zone": "DNS zone", "subnet": "network", "address_block": "address block",
	"dns_record": "DNS record", "address": "IP address", "dhcp_range": "DHCP range"}

// demoRun is the person's current demo-data run on this account: the newest
// one not yet fully removed, else the newest. nil when there is none.
func (d *Deps) demoRun(tenant, owner string) (*runs.Run, bool) {
	l := d.ledger()
	if l == nil {
		return nil, false
	}
	rs, err := l.List() // newest first
	if err != nil {
		return nil, false
	}
	var last *runs.Run
	for i := range rs {
		r := rs[i]
		if r.Job != demoDataJob || r.Owner != owner || r.Tenant != tenant {
			continue
		}
		if r.Status != runs.Removed {
			return &r, true
		}
		if last == nil {
			last = &r
		}
	}
	return last, false
}

// demoStatus is the shape GET returns, and the base of every other answer.
func demoStatus(p demo.Person, f demoFound, run *runs.Run) map[string]any {
	idName := func(m map[string]any, field string) any {
		if m == nil {
			return nil
		}
		return map[string]any{"id": anyStr(m["id"]), field: anyStr(m[field])}
	}
	cidrOf := func(m map[string]any) any {
		if m == nil {
			return nil
		}
		return map[string]any{"id": anyStr(m["id"]), "cidr": fmt.Sprintf("%v/%v", m["address"], numStr(m["cidr"]))}
	}
	var missing []string
	for _, x := range f.parts(p) {
		if x.obj == nil {
			missing = append(missing, x.word)
		}
	}
	ready, partial := len(missing) == 0, len(missing) > 0 && len(missing) < len(f.parts(p))
	reason := ""
	switch {
	case !ready && !partial:
		reason = "Your demo data is not set up yet. Set it up to get your own IP space, DNS view, zone, reverse zone, address block and example network."
	case partial:
		reason = "Setup stopped partway: the " + strings.Join(missing, ", ") + " is missing. Set up again to finish it."
	}
	out := map[string]any{"ok": true, "who": p.Who, "name": p.Name, "ready": ready, "partial": partial,
		"space": idName(f.space, "name"), "view": idName(f.view, "name"), "zone": idName(f.zone, "fqdn"), "reverse_zone": idName(f.rzone, "fqdn"), "subnet": cidrOf(f.subnet), "block": cidrOf(f.block)}
	if reason != "" {
		out["reason"] = reason
	}
	if run != nil {
		out["run"] = *run
	}
	return out
}

// unknownPerson is the answer when Infoblox does not say whose key this is.
func unknownPerson(what string) map[string]any {
	return map[string]any{"ok": false, "who": "", "name": "",
		"error": "Infoblox did not say who this API key belongs to, so Bloxsmith cannot tell whose demo data is whose. " + what}
}

func (d *Deps) demoDataGet(w http.ResponseWriter, r *http.Request) {
	defer d.recover500(w, r, "/api/demo-data")
	c := d.restFor(r)
	p := demo.PersonFor(d.signedInEmail(c))
	if p.Name == "" {
		d.json(w, r, 200, unknownPerson("Check the API key in Settings."))
		return
	}
	f, err := demoLookup(c, p)
	if err != nil {
		d.json(w, r, 502, map[string]any{"ok": false, "who": p.Who, "name": p.Name,
			"error": "Bloxsmith could not read your demo data from Infoblox: " + err.Error()})
		return
	}
	tenant, _ := d.requestIdentity(r)
	run, _ := d.demoRun(tenant, p.Email)
	out := demoStatus(p, f, run)
	if why := demoConflict(f, p, d.demoHeldSpace()); why != "" {
		out["ready"], out["conflict"], out["reason"] = false, true, why
	}
	d.json(w, r, 200, out)
}

// demoPrelude runs the checks every POST shares: role, account, person. It
// writes the refusal and returns ok false when one fails. Nothing has been
// sent to Infoblox but the current_user read.
func (d *Deps) demoPrelude(w http.ResponseWriter, r *http.Request, verb string) (tenant string, p demo.Person, c *rest.Client, ok bool) {
	if !d.roleGate(r, "operator") {
		d.json(w, r, 403, map[string]any{"ok": false, "error": "operator required"})
		return "", p, nil, false
	}
	tenant, unknown := d.requestIdentity(r)
	if unknown != "" {
		d.json(w, r, 409, map[string]any{"ok": false, "error": "Bloxsmith cannot tell which Infoblox account this is, so nothing was " + verb + ": " + unknown})
		return "", p, nil, false
	}
	c = d.restFor(r)
	p = demo.PersonFor(d.signedInEmail(c))
	if p.Name == "" {
		d.json(w, r, 409, unknownPerson("Nothing was "+verb+"."))
		return "", p, nil, false
	}
	return tenant, p, c, true
}

func wantsDry(b map[string]any) bool {
	dry, ok := b["dry"].(bool)
	return !ok || dry
}

const demoBusy = "Your demo data is being set up or removed right now. Try again in a moment."

// demoServerBusy says why demo data must wait, or "": a Demo server build or
// teardown on this machine may be making or using the same IP space. A
// record that cannot be read counts as busy.
func (d *Deps) demoServerBusy() string {
	if strings.TrimSpace(d.StateDir) == "" {
		return "" // no state folder: no demo server can run here
	}
	store := d.demoStore()
	live, err := store.Live()
	if err != nil || demoRunActive(live) {
		// A run left "building" or "removing" by a server that stopped is
		// recovered as runRecordsBusy does. Recover changes nothing while a
		// real build or teardown holds the demo lock.
		_ = store.Recover(time.Now)
		live, err = store.Live()
	}
	if err != nil {
		return "Bloxsmith could not read its demo server records, so it cannot tell whether a demo server is using your IP space."
	}
	if demoRunActive(live) {
		return demoServerWorking
	}
	return ""
}

// holdDemoServer takes the lock a Demo server build or teardown holds, for
// the whole of a live Set up or Remove, so the two never overlap. It never
// waits: a held lock is refused at once with the busy message. Stale runs
// are recovered first (demoServerBusy), because Recover needs the same lock.
func (d *Deps) holdDemoServer() (func(), string) {
	if why := d.demoServerBusy(); why != "" {
		return nil, why
	}
	if strings.TrimSpace(d.StateDir) == "" {
		return func() {}, ""
	}
	store := d.demoStore()
	release, err := store.Lock(time.Now)
	if errors.Is(err, demo.ErrBusy) {
		return nil, demoServerWorking
	}
	if err != nil {
		return nil, "Bloxsmith could not lock its demo server records, so it cannot tell whether a demo server is using your IP space."
	}
	// A build may have started and stopped between the check and the lock.
	if live, err := store.Live(); err != nil || demoRunActive(live) {
		release()
		return nil, demoServerWorking
	}
	return release, ""
}

const demoServerWorking = "A demo server is being built or removed right now, and it may use the same IP space. Try again when it has finished."

// demoDataSetup is POST /api/demo-data. The preview lists what is missing and
// returns a confirm code bound to the account and the person; a live run that
// sends that code is refused if either has changed since. Live, it makes
// each missing part in order, recording each ID the moment Infoblox returns
// it, so a run that stops partway can be finished or removed.
func (d *Deps) demoDataSetup(w http.ResponseWriter, r *http.Request, b map[string]any) {
	defer d.recoverEdit(w, r, "/api/demo-data")
	tenant, p, c, ok := d.demoPrelude(w, r, "made")
	if !ok {
		return
	}
	confirm := confirmCode(tenant, "demo-data-setup", p.Name, "", true)
	dry := wantsDry(b)
	if !dry {
		if !d.demoDataMu.TryLock() {
			d.json(w, r, 409, map[string]any{"ok": false, "error": demoBusy})
			return
		}
		defer d.demoDataMu.Unlock()
		release, why := d.holdDemoServer()
		if why != "" {
			d.json(w, r, 409, map[string]any{"ok": false, "error": why + " Nothing was made."})
			return
		}
		defer release()
	}
	f, err := demoLookup(c, p)
	if err != nil {
		d.json(w, r, 502, map[string]any{"ok": false, "error": "Bloxsmith could not read your demo data from Infoblox, so nothing was made: " + err.Error()})
		return
	}
	if why := demoConflict(f, p, d.demoHeldSpace()); why != "" {
		d.json(w, r, 409, map[string]any{"ok": false, "conflict": true, "error": why})
		return
	}
	run, _ := d.demoRun(tenant, p.Email)
	if run != nil && run.Status == runs.Removed {
		run = nil
	}

	if dry {
		would := []map[string]any{}
		for _, x := range f.parts(p) {
			if x.obj == nil {
				would = append(would, map[string]any{"kind": x.kind, "name": x.name})
			}
		}
		out := demoStatus(p, f, run)
		out["dry_run"], out["would_make"], out["confirm"] = true, would, confirm
		d.json(w, r, 200, out)
		return
	}
	// The code is required: without it a preview on one account could be
	// followed by a build on another.
	if anyStr(b["confirm"]) != confirm {
		d.json(w, r, 409, map[string]any{"ok": false, "error": "There was no preview, or the Infoblox account changed since it, so nothing was made. Preview again."})
		return
	}
	l := d.ledger()
	if l == nil {
		d.json(w, r, 500, map[string]any{"ok": false, "error": "Bloxsmith has nowhere to record this change, so it was not made."})
		return
	}
	// A run still marked building or removing is left from a request whose
	// last save failed: demoDataMu lets only one run at a time, so it is
	// continued, never waited on.

	// record adds objects to the person's run, making the run on first use,
	// and saves it at once.
	record := func(objs ...runs.Object) error {
		if run == nil {
			nr := runs.Run{ID: runs.NewID(time.Now()), Job: demoDataJob, Source: demoDataJob, Title: "Demo data for " + p.Who,
				Owner: p.Email, Tenant: tenant, Created: time.Now().UTC().Format(time.RFC3339), Status: runs.Building, Objects: objs}
			if f.space != nil {
				nr.Space = anyStr(f.space["id"])
			}
			if err := l.Add(nr); err != nil {
				return err
			}
			run = &nr
			return nil
		}
		return l.Change(run.ID, func(x *runs.Run) error {
			x.Objects = append(x.Objects, objs...)
			x.Status, x.Error = runs.Building, ""
			if x.Space == "" && f.space != nil {
				x.Space = anyStr(f.space["id"])
			}
			*run = *x
			return nil
		})
	}

	// Parts made for this person that the run does not hold (a create
	// Infoblox took but did not answer clearly) are adopted, so Remove can
	// delete them. Anything without this person's tag is used, never owned.
	held := map[string]bool{}
	if run != nil {
		for _, o := range run.Objects {
			held[o.ID] = true
		}
	}
	// The Demo server's space is used, never owned: it is not adopted even
	// when it carries this person's tag, so Remove never plans to delete it.
	srvSpace := d.demoHeldSpace()
	var adopt []runs.Object
	for _, x := range f.parts(p) {
		if x.obj != nil && ownerTag(x.obj) == p.Email && !held[anyStr(x.obj["id"])] &&
			(srvSpace == "" || anyStr(x.obj["id"]) != srvSpace) {
			adopt = append(adopt, demoObject(x, x.obj))
		}
	}
	// The run is saved before anything is made, so a record that cannot be
	// written stops Set up while nothing has been sent.
	missing := false
	for _, x := range f.parts(p) {
		missing = missing || x.obj == nil
	}
	if len(adopt) > 0 || missing {
		if err := record(adopt...); err != nil {
			d.json(w, r, 500, map[string]any{"ok": false, "error": "Bloxsmith could not save its record, so nothing was made: " + err.Error()})
			return
		}
	}

	tags := map[string]any{"managed_by": "bloxsmith", demoOwnerTag: p.Email}
	comment := "Bloxsmith demo data for " + p.Who + ". Safe to delete."
	// One step per part, in parts order: the space and view before what goes
	// in them.
	parts := f.parts(p)
	steps := []struct {
		slot *map[string]any
		path string
		body func() map[string]any
	}{
		{&f.space, "/api/ddi/v1/ipam/ip_space", func() map[string]any {
			return map[string]any{"name": p.Name, "comment": comment, "tags": tags}
		}},
		{&f.block, "/api/ddi/v1/ipam/address_block", func() map[string]any {
			return map[string]any{"space": anyStr(f.space["id"]), "address": demoBlock, "cidr": demoBlockCIDR,
				"name": p.Name + "-examples", "comment": comment, "tags": tags}
		}},
		{&f.view, "/api/ddi/v1/dns/view", func() map[string]any {
			return map[string]any{"name": p.Name, "comment": comment, "tags": tags}
		}},
		{&f.zone, "/api/ddi/v1/dns/auth_zone", func() map[string]any {
			return map[string]any{"fqdn": p.Zone, "view": anyStr(f.view["id"]), "primary_type": "cloud", "comment": comment, "tags": tags}
		}},
		{&f.rzone, "/api/ddi/v1/dns/auth_zone", func() map[string]any {
			return map[string]any{"fqdn": demo.ReverseZone, "view": anyStr(f.view["id"]), "primary_type": "cloud", "comment": comment, "tags": tags}
		}},
		{&f.subnet, "/api/ddi/v1/ipam/subnet", func() map[string]any {
			return map[string]any{"space": anyStr(f.space["id"]), "address": demoNet, "cidr": demoCIDR,
				"name": p.Name + "-examples", "comment": comment, "tags": tags}
		}},
	}
	made := []runs.Object{}
	failure := ""
	for i, s := range steps {
		part := parts[i]
		if *s.slot != nil {
			continue
		}
		res, st, _ := c.Write("POST", s.path, s.body(), nil)
		obj := resultMap(res)
		if (st == 200 || st == 201) && anyStr(obj["id"]) != "" {
			*s.slot = obj
			o := demoObject(part, obj)
			made = append(made, o)
			if err := record(o); err != nil {
				failure = "The " + part.word + " was made (" + o.ID + ") but Bloxsmith could not save its record: " + err.Error()
				break
			}
			continue
		}
		switch {
		case st == 200 || st == 201, rest.UnclearFailure(st):
			failure = "Infoblox gave no clear answer about the " + part.word + ", so it may or may not have been made. Set up again to check and finish."
		default:
			failure = fmt.Sprintf("Infoblox refused to make the %s (status %d)%s. Set up again to retry.", part.word, st, upstreamWords(res))
		}
		break
	}
	if run != nil {
		if err := l.Change(run.ID, func(x *runs.Run) error {
			if failure != "" {
				x.Status, x.Error = runs.Failed, failure
			} else {
				x.Status, x.Error = runs.Built, ""
			}
			*run = *x
			return nil
		}); err != nil {
			// Remove and Set up both continue from the run as last saved.
			failure = strings.TrimSpace(failure + " Bloxsmith could not save the final state of its record (" + err.Error() +
				"). What was made is recorded; Set up again to finish, or Remove to delete it.")
		}
	}
	d.auditAppend("demo-data-setup", httpx.Actor(r), map[string]any{
		"owner": p.Name, "made": objectIDs(made), "ok": failure == "", "error": failure})
	out := demoStatus(p, f, run)
	out["made"] = made
	if failure != "" {
		out["ok"], out["error"] = false, failure
		d.json(w, r, 502, out)
		return
	}
	d.json(w, r, 200, out)
}

// upstreamWords is Infoblox's own message from an error body, or "".
func upstreamWords(res any) string {
	m, _ := res.(map[string]any)
	for _, e := range asList(m["error"]) {
		if em, _ := e.(map[string]any); anyStr(em["message"]) != "" {
			return ": " + anyStr(em["message"])
		}
	}
	return ""
}

// resultMap reads {"result": {...}} or a bare object.
func resultMap(v any) map[string]any {
	m, _ := v.(map[string]any)
	if r, ok := m["result"].(map[string]any); ok {
		return r
	}
	return m
}

// demoObject is the run's record of one part made or adopted, labelled
// "Network 10.250.1.0/24", "Reverse zone 250.10.in-addr.arpa." and so on.
func demoObject(x demoPart, obj map[string]any) runs.Object {
	label := strings.ToUpper(x.word[:1]) + x.word[1:] + " " + x.name
	return runs.Object{ID: anyStr(obj["id"]), Kind: x.kind, Label: label, State: runs.Created}
}

// demoRow is one thing Remove would delete, and what is known about it now.
type demoRow struct {
	obj     runs.Object
	exists  bool
	gone    bool
	status  int
	blocked string
	content bool // an example inside the person's zone or network, not in the run
	foreign bool // tagged for another person: never deleted
}

func (x demoRow) view() map[string]any {
	m := map[string]any{"id": x.obj.ID, "kind": x.obj.Kind, "label": x.obj.Label,
		"exists": x.exists, "gone": x.gone, "status": x.status}
	if x.blocked != "" {
		m["blocked"] = x.blocked
	}
	if x.content {
		m["example"] = true
	}
	return m
}

// demoRemovePlan is what Remove would delete: the run's own objects still to
// remove, and the examples inside its zone and network (records, addresses,
// DHCP ranges), which go first. Contents that cannot be listed make the
// whole plan an error: deleting a zone or network takes them too.
func demoRemovePlan(cli *edit.Client, run *runs.Run, email string) ([]demoRow, error) {
	rows := []demoRow{}
	if run == nil {
		return rows, nil
	}
	ours := map[string]bool{}
	for _, o := range run.Objects {
		ours[o.ID] = true
	}
	var contents []demoRow
	for _, o := range run.Objects {
		if o.State != runs.Created && o.State != runs.Error {
			continue
		}
		row := demoRow{obj: o}
		p, err := edit.ObjectPath(removeKinds[o.Kind], o.ID)
		if err != nil {
			row.blocked = "not a valid Infoblox ID"
			rows = append(rows, row)
			continue
		}
		body, st, _ := cli.Rest.GetEx(p, nil)
		row.status, row.exists, row.gone = st, st == 200, st == 404
		// Every recorded part must still carry this person's tag. One tagged
		// for another email is someone else's and is never deleted.
		if o := ownerTag(resultMap(body)); st == 200 && o != "" && o != email {
			row.blocked, row.foreign = "This was made for someone else, so it was not deleted.", true
			rows = append(rows, row)
			continue
		}
		if st == 200 {
			inside, err := demoContents(cli, o, resultMap(body))
			if err != nil {
				return nil, err
			}
			for _, c := range inside {
				ours[c.obj.ID] = true
			}
			contents = append(contents, inside...)
		}
		rows = append(rows, row)
	}
	for i := range rows {
		// The space, view and block must hold nothing else. The zone and network are
		// checked live, after their examples are gone.
		if k := rows[i].obj.Kind; rows[i].exists && (k == "ip_space" || k == "dns_view" || k == "address_block") {
			rows[i].blocked, _ = runCheck(cli, rows[i].obj, ours)
		}
	}
	return append(contents, rows...), nil
}

// demoContents lists the examples inside one of the person's zones or
// networks: every record but the zone's own SOA and apex NS, every address
// but the network's own two, every DHCP range.
func demoContents(cli *edit.Client, o runs.Object, obj map[string]any) ([]demoRow, error) {
	esc, err := rest.CSPQ(o.ID)
	if err != nil {
		return nil, err
	}
	list := func(path, field string) ([]any, error) {
		rows, err := cli.Rest.GetStrict(path, map[string]string{"_filter": field + `=="` + esc + `"`, "_limit": "500"})
		if err != nil {
			return nil, fmt.Errorf("Bloxsmith could not list what is inside your %s, so nothing was removed: %w", kindWords[o.Kind], err)
		}
		if len(rows) >= 500 {
			return nil, fmt.Errorf("your %s holds 500 or more items, more than Bloxsmith removes at once, so nothing was removed", kindWords[o.Kind])
		}
		return rows, nil
	}
	out := []demoRow{}
	add := func(kind, id, label string) {
		if id != "" {
			out = append(out, demoRow{obj: runs.Object{ID: id, Kind: kind, Label: label, State: runs.Created}, exists: true, status: 200, content: true})
		}
	}
	switch o.Kind {
	case "dns_zone":
		recs, err := list("/api/ddi/v1/dns/record", "zone")
		if err != nil {
			return nil, err
		}
		for _, x := range recs {
			m, _ := x.(map[string]any)
			name, typ := strings.TrimSpace(anyStr(m["name_in_zone"])), strings.ToUpper(anyStr(m["type"]))
			if typ == "SOA" || (typ == "NS" && name == "") {
				continue
			}
			add("dns_record", anyStr(m["id"]), strings.TrimSpace(name+" "+typ))
		}
	case "subnet":
		own := subnetOwnAddresses(fmt.Sprintf("%v/%v", obj["address"], numStr(obj["cidr"])))
		addrs, err := list("/api/ddi/v1/ipam/address", "parent")
		if err != nil {
			return nil, err
		}
		for _, x := range addrs {
			m, _ := x.(map[string]any)
			if !own[anyStr(m["address"])] {
				add("address", anyStr(m["id"]), anyStr(m["address"]))
			}
		}
		ranges, err := list("/api/ddi/v1/ipam/range", "parent")
		if err != nil {
			return nil, err
		}
		for _, x := range ranges {
			m, _ := x.(map[string]any)
			add("dhcp_range", anyStr(m["id"]), anyStr(m["start"])+"-"+anyStr(m["end"]))
		}
	}
	return out, nil
}

// planKey is the preview's plan in one string, for the confirm code.
func planKey(rows []demoRow) string {
	lines := make([]string, 0, len(rows))
	for _, x := range rows {
		lines = append(lines, fmt.Sprintf("%s|%s|%t|%t|%s", x.obj.Kind, x.obj.ID, x.exists, x.gone, x.blocked))
	}
	sort.Strings(lines)
	return strings.Join(lines, "\n")
}

// demoDataRemove is POST /api/demo-data/remove. Like /api/made/delete, the
// preview returns a confirm code built from the account, the person and the
// exact plan; the delete builds the plan again and refuses unless the code
// still matches, so an account switch or a change since the preview deletes
// nothing.
func (d *Deps) demoDataRemove(w http.ResponseWriter, r *http.Request, b map[string]any) {
	defer d.recoverEdit(w, r, "/api/demo-data/remove")
	tenant, p, c, ok := d.demoPrelude(w, r, "removed")
	if !ok {
		return
	}
	dry := wantsDry(b)
	if !dry {
		if !d.demoDataMu.TryLock() {
			d.json(w, r, 409, map[string]any{"ok": false, "error": demoBusy})
			return
		}
		defer d.demoDataMu.Unlock()
		release, why := d.holdDemoServer()
		if why != "" {
			d.json(w, r, 409, map[string]any{"ok": false, "error": why + " Nothing was deleted."})
			return
		}
		defer release()
	}
	run, _ := d.demoRun(tenant, p.Email)
	if run != nil && run.Status == runs.Removed {
		run = nil
	}
	// A run still marked building or removing is left from a request whose
	// last save failed: demoDataMu lets only one run at a time, so it is
	// continued, never waited on.
	// Parts made for this person whose IDs were never recorded (Infoblox made
	// one but its answer was lost) are found by name and owner tag, so Remove
	// never reports success while leaving them behind.
	f, err := demoLookup(c, p)
	if err != nil {
		d.json(w, r, 502, map[string]any{"ok": false, "error": "Bloxsmith could not read your demo data from Infoblox, so nothing was removed: " + err.Error()})
		return
	}
	if why := demoConflict(f, p, d.demoHeldSpace()); why != "" {
		d.json(w, r, 409, map[string]any{"ok": false, "conflict": true, "error": why})
		return
	}
	held := map[string]bool{}
	if run != nil {
		for _, o := range run.Objects {
			if o.State == runs.Created || o.State == runs.Error {
				held[o.ID] = true
			}
		}
	}
	// The Demo server's space is used, never owned: it is not adopted even
	// when it carries this person's tag, so Remove never plans to delete it.
	srvSpace := d.demoHeldSpace()
	var adopt []runs.Object
	for _, x := range f.parts(p) {
		if x.obj != nil && ownerTag(x.obj) == p.Email && !held[anyStr(x.obj["id"])] &&
			(srvSpace == "" || anyStr(x.obj["id"]) != srvSpace) {
			adopt = append(adopt, demoObject(x, x.obj))
		}
	}
	planRun := run
	if len(adopt) > 0 {
		pr := runs.Run{}
		if run != nil {
			pr = *run
		}
		pr.Objects = append(append([]runs.Object(nil), pr.Objects...), adopt...)
		planRun = &pr
	}
	// A run recorded before this rule may hold the Demo server's space.
	if planRun != nil && srvSpace != "" {
		pr := *planRun
		pr.Objects = nil
		for _, o := range planRun.Objects {
			if o.ID != srvSpace {
				pr.Objects = append(pr.Objects, o)
			}
		}
		planRun = &pr
	}
	cli := d.editFor(r)
	plan, err := demoRemovePlan(cli, planRun, p.Email)
	if err != nil {
		d.json(w, r, 502, map[string]any{"ok": false, "error": err.Error()})
		return
	}
	confirm := confirmCode(tenant, "demo-data-remove", p.Name, planKey(plan), true)
	if dry {
		would := []map[string]any{}
		for _, x := range plan {
			would = append(would, x.view())
		}
		out := map[string]any{"ok": true, "dry_run": true, "who": p.Who, "name": p.Name, "would_remove": would, "confirm": confirm}
		if run != nil {
			out["run"] = *run
		}
		d.json(w, r, 200, out)
		return
	}
	if anyStr(b["confirm"]) != confirm {
		d.json(w, r, 409, map[string]any{"ok": false, "error": "This changed since the preview, or there was no preview. Nothing was deleted. Preview again."})
		return
	}
	if planRun == nil {
		d.json(w, r, 200, map[string]any{"ok": true, "who": p.Who, "name": p.Name, "removed": []any{}})
		return
	}
	l := d.ledger()
	if l == nil {
		d.json(w, r, 500, map[string]any{"ok": false, "error": "Bloxsmith has nowhere to record this removal, so nothing was deleted."})
		return
	}
	// The run, with any adopted parts, is marked removing before anything is
	// deleted. A record that cannot be saved stops here.
	var saveErr error
	if run == nil {
		nr := runs.Run{ID: runs.NewID(time.Now()), Job: demoDataJob, Source: demoDataJob, Title: "Demo data for " + p.Who,
			Owner: p.Email, Tenant: tenant, Created: time.Now().UTC().Format(time.RFC3339), Status: runs.Removing, Objects: adopt}
		saveErr = l.Add(nr)
		run = &nr
	} else {
		saveErr = l.Change(run.ID, func(x *runs.Run) error {
			x.Objects = append(x.Objects, adopt...)
			x.Status = runs.Removing
			return nil
		})
	}
	if saveErr != nil {
		d.json(w, r, 500, map[string]any{"ok": false, "error": "Bloxsmith could not save its record of this removal, so nothing was deleted: " + saveErr.Error()})
		return
	}

	// Gone in the preview counts as gone; everything else is deleted in
	// removeOrder, each container checked again right before its delete.
	done := map[string]runs.Object{}
	failed := 0
	for _, kind := range removeOrder {
		for _, x := range plan {
			o := x.obj
			if o.Kind != kind {
				continue
			}
			earlier := o.Outcome
			o.Outcome = ""
			if x.gone {
				o.State, o.Error = runs.Gone, ""
				done[o.ID] = o
				continue
			}
			if x.foreign {
				o.State, o.Error, o.Outcome = runs.Error, x.blocked, outcomeNotSent
				failed++
				done[o.ID] = o
				continue
			}
			objPath, perr := edit.ObjectPath(removeKinds[o.Kind], o.ID)
			if perr != nil {
				o.State, o.Error, o.Outcome = runs.Error, "not a valid Infoblox ID", outcomeNotSent
				failed++
				done[o.ID] = o
				continue
			}
			if why, unread := runCheck(cli, o, nil); why != "" {
				o.State, o.Error, o.Outcome = runs.Error, why, outcomeNotSent
				if earlier == outcomeUnknown && unread {
					o.Error, o.Outcome = rest.OutcomeUnknown, outcomeUnknown
				}
				failed++
				done[o.ID] = o
				continue
			}
			res, status := cli.Delete(objPath)
			switch {
			case resultOK(res) && res["already_gone"] == true:
				o.State, o.Error = runs.Gone, ""
			case resultOK(res):
				o.State, o.Error = runs.Deleted, ""
			default:
				o.State, o.Error, o.Outcome = runs.Error, anyStr(res["error"]), outcomeRefused
				if rest.UnclearFailure(status) || earlier == outcomeUnknown {
					o.Error, o.Outcome = rest.OutcomeUnknown, outcomeUnknown
				}
				failed++
			}
			done[o.ID] = o
		}
	}
	saveErr = l.Change(run.ID, func(x *runs.Run) error {
		for i := range x.Objects {
			if o, ok := done[x.Objects[i].ID]; ok {
				x.Objects[i] = o
				delete(done, o.ID)
			}
		}
		// Examples that were not in the run are added, so Made shows them.
		for _, x0 := range plan {
			if o, ok := done[x0.obj.ID]; ok {
				x.Objects = append(x.Objects, o)
			}
		}
		if failed > 0 {
			x.Status, x.Error = runs.RemoveFailed, removeSummary(x.Objects)
		} else {
			x.Status, x.Error = runs.Removed, ""
		}
		*run = *x
		return nil
	})
	d.auditAppend("demo-data-remove", httpx.Actor(r), map[string]any{
		"owner": p.Name, "run": run.ID, "status": run.Status, "objects": objectStates(run.Objects), "saved": saveErr == nil})
	if saveErr != nil {
		d.json(w, r, 500, map[string]any{"ok": false,
			"error": "Bloxsmith could not save what Remove did. Reload and remove again; items already deleted count as done: " + saveErr.Error()})
		return
	}
	code := 200
	if failed > 0 {
		code = 502
	}
	d.json(w, r, code, map[string]any{"ok": failed == 0, "who": p.Who, "name": p.Name, "run": *run,
		"removed": objectStates(run.Objects), "error": run.Error})
}
