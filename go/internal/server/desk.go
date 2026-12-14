package server

import (
	"fmt"
	"net/http"
	"net/netip"
	"strings"
	"time"

	"bloxsmith/internal/edit"
	"bloxsmith/internal/httpx"
	"bloxsmith/internal/rest"
	"bloxsmith/internal/runs"
	"bloxsmith/internal/sse"
)

// The job desk (ui/src/tabs/Automate.jsx): a Build that records the exact IDs
// it made, and a Remove that deletes only those. See internal/runs for why the
// record is a list of IDs and not tags.
//
// Both POST routes are on the tenant write list (writelock.go), pass the
// central WriteGuard, and need the operator role, the same as the Self-Service
// write they wrap. The desk is a front for the existing builders, never a way
// around their checks.
func (d *Deps) registerDeskRoutes(mux router) {
	mux.HandleFunc("GET /api/desk/runs", d.deskRuns)
	mux.HandleFunc("GET /api/desk/spaces", d.deskSpaces)
	mux.HandleFunc("POST /api/desk/plan", d.body(d.deskPlan))
	mux.HandleFunc("POST /api/desk/run", d.body(d.deskRun))
	mux.HandleFunc("POST /api/desk/remove", d.body(d.deskRemove))
}

// ledger opens desk_runs.json beside vault.json on first use. nil when there
// is no state directory, and then nothing is built: a Build that cannot be
// recorded cannot be removed.
func (d *Deps) ledger() *runs.Ledger {
	d.runsOnce.Do(func() {
		if d.Runs == nil && d.StateDir != "" {
			d.Runs = runs.Open(d.StateDir)
		}
	})
	return d.Runs
}

func (d *Deps) deskRuns(w http.ResponseWriter, r *http.Request) {
	l := d.ledger()
	if l == nil {
		d.json(w, r, 200, map[string]any{"runs": []runs.Run{}})
		return
	}
	rs, err := l.List()
	if err != nil {
		d.json(w, r, 500, map[string]any{"error": "could not read the list of changes: " + err.Error()})
		return
	}
	demos, older := d.deskDemoRuns(rs)
	// tenant lets a page offer Delete only on what was made on the tenant in
	// use now; a list id from another tenant could name a different list here.
	tenant, _ := d.requestIdentity(r)
	d.json(w, r, 200, map[string]any{"runs": rs, "demo": demos, "older_demos": older, "tenant": tenant})
}

// deskJob turns one job's plain answers into a call on an existing builder.
// build runs the builder (dry or live); collect reads the IDs a live result
// proves were made; title names the run in Your recent changes.
type deskJob struct {
	build   func(d *Deps, r *http.Request, in map[string]any, dry bool) (map[string]any, int)
	collect func(res map[string]any, in map[string]any) ([]runs.Object, string)
	title   func(in map[string]any) string
}

// dnsTypes are the record types the DNS name job offers. Everything else is
// on the DNS page under Advanced.
var dnsTypes = map[string]bool{"A": true, "AAAA": true, "CNAME": true, "TXT": true}

// deskJobs are the jobs this route builds. Each check returns the message for
// a missing or wrong answer, or "".
type deskJobDef struct {
	check func(in map[string]any) string
	deskJob
}

var deskJobs = map[string]deskJobDef{
	"ip": {
		check: func(in map[string]any) string {
			if inStr(in, "subnet_id") == "" {
				return "Pick a network first."
			}
			return ""
		},
		deskJob: deskJob{
			build: func(d *Deps, r *http.Request, in map[string]any, dry bool) (map[string]any, int) {
				return d.editOneFor(r).SelfserviceAllocate(map[string]any{"subnet_id": inStr(in, "subnet_id"), "count": 1,
					"name": inStr(in, "name"), "dry": dry, "change_ref": ctxRef(r)})
			},
			collect: func(res, _ map[string]any) ([]runs.Object, string) { return allocatedObjects(res) },
			title: func(in map[string]any) string {
				if n := inStr(in, "name"); n != "" {
					return "IP address for " + n
				}
				return "IP address"
			},
		},
	},
	"dns": {
		check: func(in map[string]any) string {
			switch {
			case inStr(in, "zone_id") == "":
				return "Pick a zone first."
			case inStr(in, "name_in_zone") == "":
				return "Type the name, or @ for the zone itself."
			case !dnsTypes[strings.ToUpper(inStr(in, "type"))]:
				return "Pick A, AAAA, CNAME or TXT. Other types are on the DNS page."
			case inStr(in, "value") == "":
				return "Type what the name should point to."
			}
			return ""
		},
		deskJob: deskJob{
			build: func(d *Deps, r *http.Request, in map[string]any, dry bool) (map[string]any, int) {
				return d.editOneFor(r).DNSRecordCreate(map[string]any{"zone_id": inStr(in, "zone_id"),
					"name_in_zone": inStr(in, "name_in_zone"), "type": strings.ToUpper(inStr(in, "type")),
					"value": inStr(in, "value"), "dry": dry, "change_ref": ctxRef(r)})
			},
			collect: dnsObjects,
			title:   func(in map[string]any) string { return "DNS name " + dnsLabel(in) },
		},
	},
	"network": {
		check: func(in map[string]any) string {
			if inStr(in, "block_id") == "" {
				return "Pick an address block first."
			}
			if n, ok := in["cidr"].(float64); !ok || n < 8 || n > 30 || n != float64(int(n)) {
				return "Pick a network size."
			}
			n, _ := in["cidr"].(float64)
			return edit.CloudSizeCheck(strings.ToLower(inStr(in, "cloud")), int(n))
		},
		deskJob: deskJob{
			build: func(d *Deps, r *http.Request, in map[string]any, dry bool) (map[string]any, int) {
				return d.editOneFor(r).SubnetCreate(map[string]any{"block_id": inStr(in, "block_id"),
					"cidr": in["cidr"], "name": inStr(in, "name"), "cloud": inStr(in, "cloud"), "dry": dry, "change_ref": ctxRef(r)})
			},
			collect: subnetObjects,
			title: func(in map[string]any) string {
				if n := inStr(in, "name"); n != "" {
					return "Network " + n
				}
				return "Network"
			},
		},
	},
}

func (d *Deps) deskRun(w http.ResponseWriter, r *http.Request, b map[string]any) {
	if !d.roleGate(r, "operator") {
		d.json(w, r, 403, map[string]any{"ok": false, "error": "operator required"})
		return
	}
	defer d.recoverEdit(w, r, "/api/desk/run")
	jobID := anyStr(b["job"])
	job, known := deskJobs[jobID]
	if !known {
		d.json(w, r, 400, map[string]any{"ok": false, "error": "unknown job"})
		return
	}
	in, _ := b["input"].(map[string]any)
	if in == nil {
		in = map[string]any{}
	}
	if msg := job.check(in); msg != "" {
		d.json(w, r, 400, map[string]any{"ok": false, "error": msg})
		return
	}

	// Preview: the builder's own dry run. Nothing is recorded. The reply names
	// the account it was made for ("" when that cannot be told), and the page
	// sends it back with the Build.
	if dry, ok := b["dry"].(bool); !ok || dry {
		res, status := job.build(d, r, in, true)
		if res != nil {
			d.namePreviewed(r, true, res)
		}
		d.json(w, r, status, res)
		return
	}
	// A caller that previewed nothing (the AI tools, older pages) sends no
	// account and runs as before.
	if d.refusePreviewed(w, r, b) {
		return
	}

	l := d.ledger()
	if l == nil {
		d.json(w, r, 500, map[string]any{"ok": false, "error": "Bloxsmith has nowhere to record this change, so it was not made."})
		return
	}
	title := job.title(in)
	tenant, _ := d.requestIdentity(r)
	run := runs.Run{ID: runs.NewID(time.Now()), Job: jobID, Title: title, Space: inStr(in, "space"), Tenant: tenant,
		Created: time.Now().UTC().Format(time.RFC3339), Status: runs.Building, Objects: []runs.Object{}}
	if err := l.Add(run); err != nil {
		d.json(w, r, 500, map[string]any{"ok": false, "error": "could not record the change, so it was not made: " + err.Error()})
		return
	}

	res, status := job.build(d, r, in, false)
	objs, note := job.collect(res, in)
	ok := resultOK(res)
	saveErr := l.Change(run.ID, func(x *runs.Run) error {
		x.Objects = objs
		x.Note = note
		if ok {
			x.Status = runs.Built
			if len(objs) == 1 && jobID == "ip" {
				x.Title = title + ": " + objs[0].Label
			}
		} else {
			x.Status = runs.Failed
			x.Error = anyStr(res["error"])
		}
		run = *x
		return nil
	})
	d.auditAppend("desk-build", httpx.Actor(r), map[string]any{
		"run": run.ID, "job": jobID, "status": run.Status, "objects": objectIDs(objs), "saved": saveErr == nil})
	if saveErr != nil {
		// The change was made but its record was not saved, so Remove cannot
		// see it. Say exactly what was made; the audit row above names it too.
		d.json(w, r, 500, map[string]any{"ok": false, "result": res,
			"error": "The change was made" + inBrackets(objs) + " but Bloxsmith could not save its record, so it cannot be removed from here: " + saveErr.Error()})
		return
	}
	if ok && jobID == "demo" && in["include_server"] == true {
		d.startKitServer(r, l, run.ID)
		if x, found, _ := l.Get(run.ID); found {
			run = x
		}
	}
	d.json(w, r, status, map[string]any{"ok": ok, "run": run, "result": res, "error": res["error"]})
}

// dnsLabel is how a person recognises the record: "www.example.com A 10.1.2.3".
func dnsLabel(in map[string]any) string {
	name := inStr(in, "name_in_zone")
	if z := strings.TrimSuffix(inStr(in, "zone_name"), "."); z != "" {
		if name == "@" {
			name = z
		} else {
			name += "." + z
		}
	}
	return name + " " + strings.ToUpper(inStr(in, "type")) + " " + inStr(in, "value")
}

// dnsObjects reads the record ID a create result proves was made.
func dnsObjects(res, in map[string]any) ([]runs.Object, string) {
	if rec, _ := res["record"].(map[string]any); resultOK(res) && rec != nil {
		if id := anyStr(rec["id"]); id != "" {
			return []runs.Object{{ID: id, Kind: "dns_record", Label: dnsLabel(in), State: runs.Created}}, ""
		}
		return []runs.Object{}, "Infoblox made the record but did not return its ID, so it cannot be removed from here."
	}
	if createdUnreadable(res) {
		return []runs.Object{}, "The record may have been made but Infoblox did not say which, so check the zone by hand."
	}
	return []runs.Object{}, ""
}

// subnetObjects reads the network ID a create result proves was made. A
// network whose tags failed still exists, so it is recorded and can be removed.
func subnetObjects(res, in map[string]any) ([]runs.Object, string) {
	if res["pick_unknown"] == true {
		label := anyStr(res["address"])
		if n := inStr(in, "name"); n != "" {
			label += ", " + n
		}
		return []runs.Object{{ID: anyStr(res["id"]), Kind: "subnet", Label: label, State: runs.Error,
				Error: anyStr(res["error"]), Outcome: outcomeUnknown}},
			"This network may or may not still exist. Check it, then Remove it if it is there."
	}
	id := ""
	label := ""
	if sub, _ := res["subnet"].(map[string]any); resultOK(res) && sub != nil {
		id = anyStr(sub["id"])
		if a := anyStr(sub["address"]); a != "" {
			label = a + "/" + fmt.Sprint(sub["cidr"])
		}
	} else if res["tagging_failed"] == true {
		id = anyStr(res["id"])
	}
	if id == "" {
		if createdUnreadable(res) || resultOK(res) {
			return []runs.Object{}, "A network may have been made but Infoblox did not say which, so check the address block by hand."
		}
		return []runs.Object{}, ""
	}
	if label == "" {
		label = "network"
	}
	if n := inStr(in, "name"); n != "" {
		label += ", " + n
	}
	objs := []runs.Object{{ID: id, Kind: "subnet", Label: label, State: runs.Created}}
	// The addresses held back for a cloud are this run's too, so Remove
	// deletes them before the network. One that was not held is named.
	for _, h := range asList(res["held"]) {
		m, _ := h.(map[string]any)
		if hid := anyStr(m["id"]); hid != "" {
			objs = append(objs, runs.Object{ID: hid, Kind: "address", Label: anyStr(m["address"]) + ", " + anyStr(m["label"]), State: runs.Created})
		}
	}
	var missed []string
	for _, h := range asList(res["not_held"]) {
		m, _ := h.(map[string]any)
		missed = append(missed, anyStr(m["address"])+" ("+anyStr(m["label"])+": "+anyStr(m["reason"])+")")
	}
	note := ""
	if len(missed) > 0 {
		note = "The network was made, but these addresses were not held back: " + strings.Join(missed, "; ") +
			". Reserve them by hand on the Networks page before anything uses them."
	}
	if e := anyStr(res["hold_error"]); e != "" {
		note = "The network was made, but " + e + ". Reserve them by hand on the Networks page."
	}
	return objs, note
}

// allocatedObjects reads the IDs an allocate result proves were made. An
// address with no ID is left out and named in the note, so it is never offered
// for Remove; the same goes for a DNS record Infoblox accepted but did not show.
func allocatedObjects(res map[string]any) ([]runs.Object, string) {
	objs := []runs.Object{}
	var notes []string
	if ok := resultOK(res); ok || createdUnreadable(res) {
		for _, a := range asList(res["addresses"]) {
			m, _ := a.(map[string]any)
			if id := anyStr(m["id"]); id != "" {
				objs = append(objs, runs.Object{ID: id, Kind: "address", Label: anyStr(m["address"]), State: runs.Created})
			} else {
				notes = append(notes, "Infoblox did not return an ID for "+anyStr(m["address"])+", so it cannot be removed from here.")
			}
		}
		if rec, _ := res["record"].(map[string]any); rec != nil {
			if id := anyStr(rec["id"]); id != "" && rec["ok"] == true {
				objs = append(objs, runs.Object{ID: id, Kind: "dns_record", Label: "DNS record", State: runs.Created})
			} else if createdUnreadable(res) {
				notes = append(notes, "A DNS record may have been made but Infoblox did not say which, so check the zone by hand.")
			}
		}
	}
	// A failed build that could not give its addresses back.
	for _, o := range asList(res["orphaned"]) {
		if id := anyStr(o); id != "" {
			objs = append(objs, runs.Object{ID: id, Kind: "address", Label: "reserved address", State: runs.Created})
		}
	}
	return objs, strings.Join(notes, " ")
}

// removeOrder: the demo server first, then hosts and records before the
// addresses they point at, ranges and zones next, networks last, so each
// network and zone is checked for leftovers only after this run's own
// contents are gone. A DNS view and an IP space (Set up demo data) go last,
// once the zones and networks inside them are gone.
var removeOrder = []string{"demo_server", "host", "dns_record", "address", "dhcp_range", "dns_zone", "subnet", "address_block", "dns_view", "ip_space"}

var removeKinds = map[string]string{"dns_record": "dns/record", "address": "ipam/address", "subnet": "ipam/subnet",
	"host": "ipam/host", "dhcp_range": "ipam/range", "dns_zone": "dns/auth_zone",
	"address_block": "ipam/address_block", "dns_view": "dns/view", "ip_space": "ipam/ip_space"}

// previewRefusal says why a Build must not run on the account in use now, or ""
// when its preview was made for that account.
func (d *Deps) previewRefusal(r *http.Request, previewed string) string {
	now, unknown := d.requestIdentity(r)
	switch {
	case unknown != "":
		return "Bloxsmith cannot tell which Infoblox account this is, so nothing was made: " + unknown
	case previewed == "":
		return "The preview could not tell which Infoblox account it was for, so nothing was made. Press Preview again."
	case previewed != now:
		return "This was previewed on another Infoblox account, so nothing was made. Press Preview again to check it on this one."
	}
	return ""
}

// namePreviewed puts the account a preview was made for in its reply, for the
// page to send back with the change. "" means it could not be told.
func (d *Deps) namePreviewed(r *http.Request, dry bool, res map[string]any) {
	if dry && res != nil {
		res["account"], _ = d.requestIdentity(r)
	}
}

// refusePreviewed answers 409 and reports true when a real change carries the
// account its preview was made for and that is not the account in use now. Every
// write with a preview asks it first, before anything is sent to Infoblox. It
// takes the field out of the body, so no builder ever sees it; a caller that
// sends none runs as before.
func (d *Deps) refusePreviewed(w http.ResponseWriter, r *http.Request, b map[string]any) bool {
	previewed, sent := b["account"]
	delete(b, "account")
	if !sent || b["dry"] == true {
		return false
	}
	why := d.previewRefusal(r, anyStr(previewed))
	if why != "" {
		d.json(w, r, 409, map[string]any{"ok": false, "outcome": "not-sent", "error": why})
	}
	return why != ""
}

// refuseStream is refusePreviewed for the jobs that stream: the account goes
// in the address, and a refusal is an error frame sent before anything else.
// done is what did not happen, "made" or "removed".
func (d *Deps) refuseStream(r *http.Request, qp map[string]any, dry bool, done string, emit sse.Emit) bool {
	previewed, sent := qp["account"]
	if !sent || dry {
		return false
	}
	why := d.previewRefusal(r, anyStr(previewed))
	if why == "" {
		return false
	}
	emit(map[string]any{"error": strings.Replace(why, "nothing was made", "nothing was "+done, 1), "outcome": "not-sent"})
	return true
}

// accountRefusal says why something recorded on one account must not be removed
// by this request, or "" when it was made on the account in use now. On any
// other account the object is not there, and a 404 would wrongly mark it gone.
// elsewhere says where to remove it when no account was recorded.
func (d *Deps) accountRefusal(r *http.Request, recorded, elsewhere string) string {
	now, unknown := d.requestIdentity(r)
	switch {
	case unknown != "":
		return "Bloxsmith cannot tell which Infoblox account this is, so nothing was removed: " + unknown
	case recorded == "":
		return "Bloxsmith did not record which Infoblox account this was made on, so nothing was removed. " + elsewhere
	case recorded != now:
		return "This was made on another Infoblox account, so nothing was removed. Switch to that account to remove it."
	}
	return ""
}

const removeInPortal = "Remove it in the Infoblox Portal."

// removeElsewhere is where to remove a run with no recorded account. The Portal
// cannot remove a demo server's VM; the Demo server page can.
func (d *Deps) removeElsewhere(run runs.Run) string {
	for _, o := range run.Objects {
		if o.Kind != "demo_server" || (o.State != runs.Created && o.State != runs.Error) {
			continue
		}
		if dr, err := d.demoStore().Load(o.ID); err == nil && dr.Status != "removed" {
			return "Tear down its demo server on the Demo server page."
		}
	}
	return removeInPortal
}

// deskRemove previews (dry) or deletes everything a run made that is still
// there. Running it again retries only what is left.
func (d *Deps) deskRemove(w http.ResponseWriter, r *http.Request, b map[string]any) {
	if !d.roleGate(r, "operator") {
		d.json(w, r, 403, map[string]any{"ok": false, "error": "operator required"})
		return
	}
	defer d.recoverEdit(w, r, "/api/desk/remove")
	l := d.ledger()
	if l == nil {
		d.json(w, r, 404, map[string]any{"ok": false, "error": "run not found"})
		return
	}
	if ch := anyStr(b["demo_change"]); ch != "" {
		if why := d.demoAccountRefusal(r, ch); why != "" {
			d.json(w, r, 409, map[string]any{"ok": false, "error": why})
			return
		}
		d.removeOlderDemo(w, r, ch, b)
		return
	}
	id := anyStr(b["run"])
	run, found, err := l.Get(id)
	if err != nil || !found {
		d.json(w, r, 404, map[string]any{"ok": false, "error": "run not found"})
		return
	}
	// Demo data belongs to one person and shares an IP space with the Demo
	// server; only its own Remove checks both, so it is not removed here.
	if run.Job == demoDataJob {
		d.json(w, r, 409, map[string]any{"ok": false, "error": "This is someone's demo data. Remove it with Remove demo data on Make a change, which checks it is yours and that no demo server is using it."})
		return
	}
	if why := d.accountRefusal(r, run.Tenant, d.removeElsewhere(run)); why != "" {
		d.json(w, r, 409, map[string]any{"ok": false, "error": why})
		return
	}
	if run.Status == runs.Building || run.Status == runs.Removing {
		d.json(w, r, 409, map[string]any{"ok": false, "error": "This change is still in progress. Try again in a moment."})
		return
	}
	cli := d.editFor(r)
	// What this run itself recorded is not someone else's contents: its
	// addresses inside its network, its network inside its space.
	ours := map[string]bool{}
	for _, o := range run.Objects {
		ours[o.ID] = true
	}

	if dry, ok := b["dry"].(bool); !ok || dry {
		would := []map[string]any{}
		for _, o := range run.Objects {
			if o.State != runs.Created && o.State != runs.Error {
				continue
			}
			if o.Kind == "demo_server" {
				would = append(would, d.demoServerPlan(r, o))
				continue
			}
			p, perr := edit.ObjectPath(removeKinds[o.Kind], o.ID)
			if perr != nil {
				continue
			}
			_, st, _ := cli.Rest.GetEx(p, nil)
			// Only a 404 means gone. Any other failure means Bloxsmith could not
			// check, which is not the same thing.
			row := map[string]any{"id": o.ID, "kind": o.Kind, "label": o.Label,
				"exists": st == 200, "gone": st == 404, "status": st}
			if st != 200 && st != 404 {
				row["blocked"] = "The object could not be read from Infoblox. Nothing will be deleted."
			}
			if st == 200 {
				if why := runBlocker(cli, o, ours); why != "" {
					row["blocked"] = why
				}
			}
			would = append(would, row)
		}
		d.json(w, r, 200, map[string]any{"dry_run": true, "run": run, "would_remove": would})
		return
	}

	// The objects to delete are copied inside the same locked step that marks
	// the run removing, so a second Remove that read the run earlier cannot
	// work from a stale copy and delete twice.
	var objs []runs.Object
	if err := l.Change(id, func(x *runs.Run) error {
		if x.Status == runs.Building || x.Status == runs.Removing {
			return fmt.Errorf("in progress")
		}
		x.Status = runs.Removing
		objs = append([]runs.Object(nil), x.Objects...)
		return nil
	}); err != nil {
		d.json(w, r, 409, map[string]any{"ok": false, "error": "This change is still in progress. Try again in a moment."})
		return
	}

	// ids, when sent, is the preview's ticked list (RunRow.jsx RemovePlan):
	// only those are deleted, so the run does what the preview showed.
	var only map[string]bool
	if list, ok := b["ids"].([]any); ok {
		only = map[string]bool{}
		for _, v := range list {
			only[anyStr(v)] = true
		}
	}
	failed := 0
	for _, kind := range removeOrder {
		for i := range objs {
			o := &objs[i]
			if o.Kind != kind || (o.State != runs.Created && o.State != runs.Error) {
				continue
			}
			earlier := o.Outcome
			o.Outcome = ""
			// The preview's ticked list decides what is deleted: an item it
			// showed as already gone, kept, or not checkable gets no DELETE.
			if only != nil && !only[o.ID] {
				if d.leftAsIs(cli, o, earlier) {
					failed++
				}
				continue
			}
			if o.Kind == "demo_server" {
				if why := d.removeDemoServer(r, o.ID); why != "" {
					o.State, o.Error = runs.Error, why
					failed++
				} else {
					o.State, o.Error = runs.Deleted, ""
				}
				continue
			}
			p, perr := edit.ObjectPath(removeKinds[o.Kind], o.ID)
			if perr != nil {
				o.State, o.Error, o.Outcome = runs.Error, "not a valid Infoblox ID", outcomeNotSent
				failed++
				continue
			}
			// Checked again right before the delete, because someone may have
			// put something in the network since the preview. A small gap
			// remains between this check and the DELETE; Infoblox offers no
			// "delete only if empty". The run's own held addresses were deleted
			// just before (removeOrder), so nothing is skipped here: one whose
			// delete failed is still inside and must keep the network.
			if why, unread := runCheck(cli, *o, nil); why != "" {
				o.State, o.Error, o.Outcome = runs.Error, why, outcomeNotSent
				// This pass sent nothing, but an earlier delete may have landed,
				// and without a read of the object that is still not known.
				if earlier == outcomeUnknown && unread {
					o.Error, o.Outcome = rest.OutcomeUnknown, outcomeUnknown
				}
				failed++
				continue
			}
			body, st, readErr := cli.Rest.GetEx(p, nil)
			if st == 404 {
				o.State, o.Error = runs.Gone, ""
				continue
			}
			before, _ := body.(map[string]any)
			if v, ok := before["result"].(map[string]any); ok {
				before = v
			}
			if readErr != nil || st != 200 || before == nil {
				o.State, o.Error, o.Outcome = runs.Error, "The object could not be read to save a copy. Nothing was deleted.", outcomeNotSent
				if earlier == outcomeUnknown {
					o.Error, o.Outcome = rest.OutcomeUnknown, outcomeUnknown
				}
				failed++
				continue
			}
			o.Before = restoreSnapshot(o.Kind, before)
			if err := l.Change(id, func(x *runs.Run) error { x.Objects = objs; return nil }); err != nil {
				o.State, o.Error, o.Outcome = runs.Error, "The saved copy could not be recorded. Nothing was deleted.", outcomeNotSent
				failed++
				continue
			}
			res, status := cli.Delete(p)
			switch {
			case resultOK(res) && res["already_gone"] == true:
				o.State, o.Error = runs.Gone, ""
			case resultOK(res):
				o.State, o.Error = runs.Deleted, ""
			default:
				o.State, o.Error, o.Outcome = runs.Error, anyStr(res["error"]), outcomeRefused
				switch {
				case rest.UnclearFailure(status):
					o.Outcome = outcomeUnknown
				case earlier == outcomeUnknown:
					// This retry was refused, but the first delete may have landed.
					o.Error, o.Outcome = rest.OutcomeUnknown, outcomeUnknown
				}
				if status >= 400 && status < 500 && status != http.StatusRequestTimeout && o.Outcome != outcomeUnknown {
					o.Before = nil
				}
				failed++
			}
		}
	}
	saveErr := l.Change(id, func(x *runs.Run) error {
		x.Objects = objs
		if failed > 0 {
			x.Status = runs.RemoveFailed
			x.Error = removeSummary(objs)
		} else {
			x.Status = runs.Removed
			x.Error = ""
		}
		run = *x
		return nil
	})
	d.auditAppend("desk-remove", httpx.Actor(r), map[string]any{
		"run": id, "status": run.Status, "objects": objectStates(objs), "saved": saveErr == nil})
	if saveErr != nil {
		d.json(w, r, 500, map[string]any{"ok": false,
			"error": "Bloxsmith could not save what Remove did. Reload and press Remove again; items already deleted count as done: " + saveErr.Error()})
		return
	}
	code := 200
	if failed > 0 {
		code = 502
	}
	d.json(w, r, code, map[string]any{"ok": failed == 0, "run": run, "error": run.Error})
}

// leftAsIs records an item the preview did not tick: gone when that is proved
// now (Infoblox answers 404, or the demo server's record says it was removed),
// otherwise kept with nothing sent. An item whose earlier delete got no clear
// answer keeps that, because this pass still does not know. It reports whether
// the item is still left, so the run can be removed again later.
func (d *Deps) leftAsIs(cli *edit.Client, o *runs.Object, earlier string) (left bool) {
	gone := false
	if o.Kind == "demo_server" {
		dr, err := d.demoStore().Load(o.ID)
		gone = err == nil && dr.Status == "removed"
	} else if p, err := edit.ObjectPath(removeKinds[o.Kind], o.ID); err == nil {
		_, st, _ := cli.Rest.GetEx(p, nil)
		gone = st == 404
	}
	if gone {
		o.State, o.Error = runs.Gone, ""
		return false
	}
	o.State, o.Outcome = runs.Error, outcomeNotSent
	o.Error = "Left as it is, because the preview did not list it to delete. Remove again to check it."
	if earlier == outcomeUnknown {
		o.Error, o.Outcome = rest.OutcomeUnknown, outcomeUnknown
	}
	return true
}

// What a failed Remove knows about one object (runs.Object.Outcome).
const (
	outcomeUnknown = "unknown"
	outcomeRefused = "refused"
	outcomeNotSent = "not-sent"
)

// removeSummary counts the objects Remove left, by what is known about each.
func removeSummary(objs []runs.Object) string {
	counts := map[string]int{}
	for _, o := range objs {
		if o.State == runs.Error {
			counts[o.Outcome]++
		}
	}
	parts := []string{}
	for _, c := range []struct {
		outcome, words string
	}{
		{outcomeUnknown, "%d item(s) may or may not have been removed, because Infoblox gave no clear answer."},
		{outcomeRefused, "%d item(s) were refused by Infoblox and not removed."},
		{outcomeNotSent, "%d item(s) were not removed because the delete was never sent."},
		{"", "%d item(s) were not confirmed as removed."},
	} {
		if n := counts[c.outcome]; n > 0 {
			parts = append(parts, fmt.Sprintf(c.words, n))
		}
	}
	return strings.Join(append(parts, "Check them, then Remove again to retry."), " ")
}

func objectIDs(objs []runs.Object) []any {
	out := []any{}
	for _, o := range objs {
		out = append(out, o.ID)
	}
	return out
}

func objectStates(objs []runs.Object) []any {
	out := []any{}
	for _, o := range objs {
		row := map[string]any{"id": o.ID, "state": o.State}
		if o.Outcome != "" {
			row["outcome"] = o.Outcome
		}
		out = append(out, row)
	}
	return out
}

// anyStr is the string in v, or "" when v is not a string.
func anyStr(v any) string {
	s, _ := v.(string)
	return s
}

// inStr is a trimmed string answer from a job's input.
func inStr(in map[string]any, k string) string { return strings.TrimSpace(anyStr(in[k])) }

func asList(v any) []any {
	l, _ := v.([]any)
	return l
}

// blocker is the leftover check for the kinds whose delete takes their
// contents with them: networks and zones. "" means safe to delete.
func blocker(cli *edit.Client, o runs.Object) string { return runBlocker(cli, o, nil) }

// runBlocker is blocker for a desk run: ours are the address IDs the run
// recorded itself, which Remove deletes before the network.
func runBlocker(cli *edit.Client, o runs.Object, ours map[string]bool) string {
	why, _ := runCheck(cli, o, ours)
	return why
}

// runCheck is runBlocker, and also says whether the object itself could not be
// read, so whether it still exists is not known.
func runCheck(cli *edit.Client, o runs.Object, ours map[string]bool) (why string, unread bool) {
	switch o.Kind {
	case "subnet":
		return subnetBlocker(cli, o.ID, ours)
	case "dns_zone":
		return zoneBlocker(cli, o.ID)
	case "ip_space":
		return containerBlocker(cli, "ipam/ip_space", o.ID, ours, "space", "IP space",
			[]string{"ipam/subnet", "network(s)"}, []string{"ipam/address_block", "address block(s)"})
	case "address_block":
		return containerBlocker(cli, "ipam/address_block", o.ID, ours, "parent", "address block",
			[]string{"ipam/subnet", "network(s)"}, []string{"ipam/address_block", "address block(s)"})
	case "dns_view":
		return containerBlocker(cli, "dns/view", o.ID, ours, "view", "DNS view",
			[]string{"dns/auth_zone", "zone(s)"}, []string{"dns/forward_zone", "forward zone(s)"})
	}
	return "", false
}

// containerBlocker says why an IP space or DNS view must not be deleted, or ""
// when it is safe: it holds nothing (networks and address blocks, or zones)
// but what is in ours. Deleting either in Infoblox takes its contents with it,
// so when Bloxsmith cannot check, it does not delete.
func containerBlocker(cli *edit.Client, kind, id string, ours map[string]bool, field, what string, inside ...[]string) (why string, unread bool) {
	cantCheck := "Bloxsmith could not check what is left in this " + what + ", so it was not deleted. Try again."
	p, err := edit.ObjectPath(kind, id)
	if err != nil {
		return "not a valid Infoblox ID", false
	}
	if _, st, _ := cli.Rest.GetEx(p, nil); st == 404 {
		return "", false // already gone; the delete reports that
	} else if st != 200 {
		return cantCheck, true
	}
	esc, err := rest.CSPQ(id)
	if err != nil {
		return cantCheck, false
	}
	var left []string
	for _, in := range inside {
		rows, err := cli.Rest.GetStrict("/api/ddi/v1/"+in[0], map[string]string{"_filter": field + `=="` + esc + `"`, "_fields": "id", "_limit": "50"})
		if err != nil {
			return cantCheck, false
		}
		n := 0
		for _, x := range rows {
			m, _ := x.(map[string]any)
			if !ours[anyStr(m["id"])] {
				n++
			}
		}
		if n > 0 {
			left = append(left, fmt.Sprintf("%d %s", n, in[1]))
		}
	}
	if len(left) > 0 {
		return "This " + what + " still holds " + strings.Join(left, " and ") + " that this change did not make, so it was not deleted. Remove those first.", false
	}
	return "", false
}

// subnetBlocker says why a network must not be deleted, or "" when it is safe.
// Deleting a network in Infoblox takes everything inside it too, so the desk
// deletes one only when it holds nothing but its own network and broadcast
// addresses (Infoblox lists those two as addresses in every IPv4 network) and
// no DHCP range. When it cannot check, it does not delete.
func subnetBlocker(cli *edit.Client, id string, ours map[string]bool) (why string, unread bool) {
	const cantCheck = "Bloxsmith could not check whether this network holds anything else, so it was not deleted. Try again, or delete it on the Networks page."
	p, err := edit.ObjectPath("ipam/subnet", id)
	if err != nil {
		return "not a valid Infoblox ID", false
	}
	body, st, _ := cli.Rest.GetEx(p, nil)
	if st == 404 {
		return "", false // already gone; the delete reports that
	}
	sub, _ := body.(map[string]any)
	if r, ok := sub["result"].(map[string]any); ok {
		sub = r
	}
	if st != 200 || sub == nil {
		return cantCheck, true
	}
	own := subnetOwnAddresses(fmt.Sprintf("%v/%v", sub["address"], sub["cidr"]))
	esc, err := rest.CSPQ(id)
	if err != nil {
		return cantCheck, false
	}
	filter := map[string]string{"_filter": `parent=="` + esc + `"`, "_limit": "50"}
	addrs, err := cli.Rest.GetStrict("/api/ddi/v1/ipam/address", filter)
	if err != nil {
		return cantCheck, false
	}
	others := 0
	for _, a := range addrs {
		m, _ := a.(map[string]any)
		if !own[anyStr(m["address"])] && !ours[anyStr(m["id"])] {
			others++
		}
	}
	ranges, err := cli.Rest.GetStrict("/api/ddi/v1/ipam/range", filter)
	if err != nil {
		return cantCheck, false
	}
	switch {
	case others > 0 && len(ranges) > 0:
		return fmt.Sprintf("This network now holds %d address(es) and %d DHCP range(s) this change did not make, so it was not deleted. Remove those first.", others, len(ranges)), false
	case others > 0:
		return fmt.Sprintf("This network now holds %d address(es) this change did not make, so it was not deleted. Release them first.", others), false
	case len(ranges) > 0:
		return fmt.Sprintf("This network now holds %d DHCP range(s) this change did not make, so it was not deleted. Remove them first.", len(ranges)), false
	}
	return "", false
}

// subnetOwnAddresses is the network and broadcast address of an IPv4 prefix
// like "10.7.0.0/29". Empty for anything else, so nothing is skipped.
func subnetOwnAddresses(prefix string) map[string]bool {
	own := map[string]bool{}
	pfx, err := netip.ParsePrefix(prefix)
	if err != nil || !pfx.Addr().Is4() {
		return own
	}
	pfx = pfx.Masked()
	b := pfx.Addr().As4()
	v := uint32(b[0])<<24 | uint32(b[1])<<16 | uint32(b[2])<<8 | uint32(b[3])
	v |= uint32(1)<<(32-pfx.Bits()) - 1
	own[pfx.Addr().String()] = true
	own[netip.AddrFrom4([4]byte{byte(v >> 24), byte(v >> 16), byte(v >> 8), byte(v)}).String()] = true
	return own
}

// inBrackets names what was made, as " (a, b)". With nothing to name it is
// empty, so the sentence never reads "The change was made ()".
func inBrackets(objs []runs.Object) string {
	labels := []string{}
	for _, o := range objs {
		if o.Label != "" {
			labels = append(labels, o.Label)
		}
	}
	if len(labels) == 0 {
		return ""
	}
	return " (" + strings.Join(labels, ", ") + ")"
}
