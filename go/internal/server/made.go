package server

import (
	"bloxsmith/internal/dashboard"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"fmt"
	"log"
	"net/http"
	"net/netip"
	"sort"
	"strconv"
	"strings"
	"time"

	"bloxsmith/internal/edit"
	"bloxsmith/internal/httpx"
	"bloxsmith/internal/rest"
	"bloxsmith/internal/runs"
)

// Made with Bloxsmith (ui/src/tabs/Made.jsx): what Bloxsmith made and deleted,
// and one way to delete anything of those kinds, made here or not.
//
// "Made by Bloxsmith" means the exact id is in the runs ledger (see
// internal/runs for why not tags) AND the object still looks the way it did
// when it was made. Something someone has changed since is not called safe.
//
// Every delete is a preview then a confirmed delete. The preview returns a
// confirm code built from the tenant, the object, what it looks like now, and
// its name and IP space or DNS view;
// the delete reads the object again and refuses unless the code still
// matches. So the "are you sure" step cannot be skipped, and a code for one
// object, or for an object that changed, deletes nothing.
func (d *Deps) registerMadeRoutes(mux router) {
	mux.HandleFunc("GET /api/made/find", d.madeFind)
	mux.HandleFunc("POST /api/made/delete", d.body(d.madeDelete))
	mux.HandleFunc("POST /api/made/restore", d.body(d.madeRestore))
}

// madeKinds are the kinds this page deletes, with their Infoblox path for the
// DNS and IP ones. Not policies (owner's choice, 2026-11-13).
// Address blocks, IP spaces and DNS views were left out then too; the owner
// reversed that on 2026-12-09 ("if bloxsmith creates it, can delete"), because
// Bloxsmith creates them. A block, space or view is refused while it holds
// anything (madeBlockBlocker, madeContainerBlocker).
var madeKinds = map[string]string{
	"dns_record": "dns/record", "address": "ipam/address", "fixed_address": "dhcp/fixed_address",
	"subnet": "ipam/subnet", "address_block": "ipam/address_block", "ip_space": "ipam/ip_space", "dns_view": "dns/view", "dns_zone": "dns/auth_zone", "host": "ipam/host", "dhcp_range": "ipam/range",
	"custom_list": "", "policy_rule": "", "list_item": "",
}

// parseItemID reads a list_item id, "<list id>/<site>".
func parseItemID(id string) (int, string, bool) {
	i := strings.Index(id, "/")
	if i <= 0 || i == len(id)-1 {
		return 0, "", false
	}
	n, err := strconv.Atoi(id[:i])
	if err != nil || n <= 0 || !dashboard.IsDomain(id[i+1:]) {
		return 0, "", false
	}
	return n, dashboard.CanonDomain(id[i+1:]), true
}

// canonicalID is the one form of an item's id that a delete sends, for every
// form the parsers accept. ok is false when the id has no such form.
func canonicalID(kind, id string) (string, bool) {
	id = strings.TrimSpace(id)
	switch kind {
	case "custom_list":
		n, err := strconv.Atoi(id)
		return strconv.Itoa(n), err == nil && n > 0
	case "list_item":
		n, site, ok := parseItemID(id)
		return strconv.Itoa(n) + "/" + site, ok
	case "policy_rule":
		pid, list, action, ok := parseRuleID(id)
		return ruleID(pid, list, action), ok
	}
	const base = "/api/ddi/v1/"
	p, err := edit.ObjectPath(madeKinds[kind], id)
	return strings.TrimPrefix(p, base), err == nil
}

// lookOf is a short description of an Infoblox object: what a person would
// recognise, and what changes if someone repurposes it. "" when the object
// does not carry the fields.
func lookOf(kind string, m map[string]any) string {
	s := func(k string) string { return strings.TrimSpace(fmt.Sprint(m[k])) }
	if m == nil {
		return ""
	}
	var out string
	switch kind {
	case "dns_record":
		name := anyStr(m["absolute_name_spec"])
		if name == "" {
			return ""
		}
		rd, _ := json.Marshal(m["rdata"])
		out = name + " " + s("type") + " " + string(rd)
	case "address":
		out = anyStr(m["address"])
	case "fixed_address":
		if a := anyStr(m["address"]); a != "" {
			out = a + " " + anyStr(m["match_value"])
		}
	case "subnet", "address_block":
		if a := anyStr(m["address"]); a != "" {
			out = a + "/" + s("cidr")
		}
	case "dns_zone":
		out = anyStr(m["fqdn"])
	case "host":
		out = anyStr(m["name"])
	case "dhcp_range":
		if a := anyStr(m["start"]); a != "" {
			out = a + "-" + anyStr(m["end"])
		}
	case "custom_list", "ip_space", "dns_view":
		out = anyStr(m["name"])
	}
	return strings.TrimSpace(out)
}

// recordMade writes one run for a change made outside Automate, so it shows on
// Made with Bloxsmith. Nothing is written when nothing was made. A failed save
// is logged; the audit row the caller writes still names what was made.
func (d *Deps) recordMade(r *http.Request, source, title string, objs []runs.Object, note string, ok bool) {
	if len(objs) == 0 {
		return
	}
	l := d.ledger()
	if l == nil {
		return
	}
	tenant, _ := d.requestIdentity(r)
	status := runs.Built
	if !ok {
		status = runs.Failed
	}
	run := runs.Run{ID: runs.NewID(time.Now()), Job: source, Title: title, Source: source, Tenant: tenant,
		Created: time.Now().UTC().Format(time.RFC3339), Status: status, Note: note, Objects: objs}
	if err := l.Add(run); err != nil {
		log.Printf("[made] could not record %s %q: %v", source, title, err)
	}
}

// allocateMade is what a Get an address result proves was made. A reservation
// comes back with its own id in "addresses" too, so that id is recorded once,
// as the reservation.
func allocateMade(res, b map[string]any) ([]runs.Object, string, string) {
	objs, note := allocatedObjects(res)
	title := "IP address"
	if n := anyStr(b["name"]); n != "" {
		title = "IP address for " + n
	}
	fa, _ := res["fixed_address"].(map[string]any)
	fid := ""
	if fa != nil && fa["ok"] == true {
		fid = anyStr(fa["id"])
	}
	out := []runs.Object{}
	for _, o := range objs {
		if o.ID == fid {
			continue
		}
		if o.Kind == "address" {
			o.Look = o.Label
		}
		if o.Kind == "dns_record" {
			if dns, _ := b["dns"].(map[string]any); dns != nil {
				o.Label = strings.TrimSpace(anyStr(dns["name"]) + " " + strings.ToUpper(anyStr(dns["type"])))
			}
		}
		out = append(out, o)
	}
	if fid != "" {
		mac := anyStr(fa["mac"])
		out = append([]runs.Object{{ID: fid, Kind: "fixed_address", State: runs.Created,
			Label: anyStr(fa["address"]) + " for " + mac,
			Look:  lookOf("fixed_address", map[string]any{"address": fa["address"], "match_value": mac})}}, out...)
		title = "Reservation for " + mac
	}
	return out, note, title
}

// ruleID names a policy rule, which has no id of its own: policy/list/action.
func ruleID(policyID int, list, action string) string {
	return fmt.Sprintf("%d/%s/%s", policyID, list, action)
}

func parseRuleID(id string) (int, string, string, bool) {
	i, j := strings.Index(id, "/"), strings.LastIndex(id, "/")
	if i <= 0 || j <= i+1 || j == len(id)-1 {
		return 0, "", "", false
	}
	p, err := strconv.Atoi(id[:i])
	if err != nil || p <= 0 {
		return 0, "", "", false
	}
	return p, id[i+1 : j], id[j+1:], true
}

func actionWord(a string) string {
	return strings.ReplaceAll(strings.TrimPrefix(a, "action_"), "_", " ")
}

// madeState is what a delete preview found.
type madeState struct {
	before  json.RawMessage
	gone    bool
	label   string
	look    string // what the object looks like now; binds the confirm code
	ver     string // Infoblox's version of it (updated_at, or a hash of a list's items); binds the confirm code too
	blocked string
	noCode  bool       // blocked for a reason a confirm code must not get past
	inside  *insideSet // what a refused container holds, for the screen; nil when nothing is listed
	item    madeItem   // what the confirm step calls it; binds the confirm code too
}

// madeItem is what a DNS or IP item is called and which IP space or DNS view it
// is in, as Infoblox answered just now. Scope is "" when its name is not known:
// the ID is never put in its place.
type madeItem struct {
	Value   string `json:"value"`
	Name    string `json:"name"`           // a network's own name
	Type    string `json:"type,omitempty"` // a DNS record's type and value
	Data    string `json:"data,omitempty"`
	Where   string `json:"where"`
	Scope   string `json:"scope"`
	ScopeID string `json:"scope_id"`
}

// itemOf reads the name of the item's IP space or DNS view. A key that may not
// see it, or one that is gone, leaves the name out; a failed read is an error.
func itemOf(cli *edit.Client, kind string, obj map[string]any, look string) (madeItem, error) {
	it := madeItem{Value: look}
	path := ""
	switch kind {
	case "subnet", "address", "address_block", "fixed_address", "dhcp_range":
		it.Where, path = "IP space", "ipam/ip_space"
		if it.ScopeID = anyStr(obj["space"]); it.ScopeID == "" {
			it.ScopeID = anyStr(obj["ip_space"])
		}
	case "dns_zone", "dns_record":
		it.Where, path = "DNS view", "dns/view"
		it.ScopeID = anyStr(obj["view"])
	}
	switch kind {
	case "subnet":
		it.Name = anyStr(obj["name"])
	case "address":
		it.Name = addressHolder(obj)
	case "dns_record":
		it.Value, it.Type, it.Data = anyStr(obj["absolute_name_spec"]), anyStr(obj["type"]), anyStr(obj["dns_rdata"])
	case "fixed_address":
		it.Value = anyStr(obj["address"])
	}
	if it.ScopeID == "" {
		return it, nil
	}
	p, err := edit.ObjectPath(path, it.ScopeID)
	if err != nil {
		return it, nil
	}
	body, st, _ := cli.Rest.GetEx(p, nil)
	switch st {
	case 200:
		m, _ := body.(map[string]any)
		if res, ok := m["result"].(map[string]any); ok {
			m = res
		}
		it.Scope = strings.TrimSpace(anyStr(m["name"]))
	case 401, 403, 404:
	default:
		return it, fmt.Errorf("could not read which %s it is in from Infoblox (%d). Nothing was deleted. Try again", it.Where, st)
	}
	return it, nil
}

// inspect reads one object for a delete. A read that fails is an error, never
// "gone": nothing is deleted on a guess.
func (d *Deps) inspect(r *http.Request, kind, id string) (madeState, int, error) {
	switch kind {
	case "custom_list":
		n, err := strconv.Atoi(id)
		if err != nil || n <= 0 {
			return madeState{}, 400, fmt.Errorf("not a list id")
		}
		name, usedBy, ver, st, err := d.dash(r).ListState(n)
		if st == 404 {
			return madeState{gone: true, label: "list " + id}, 200, nil
		}
		if err != nil {
			return madeState{}, 502, err
		}
		m := madeState{label: name, look: name, ver: ver}
		if len(usedBy) > 0 {
			m.blocked = "Policy " + strings.Join(usedBy, ", ") + " still uses this list. Delete its rule first."
		}
		return m, 200, nil
	case "list_item":
		n, site, ok := parseItemID(id)
		if !ok {
			return madeState{}, 400, fmt.Errorf("not a site in a list")
		}
		name, present, usedBy, ver, st, err := d.dash(r).ListItemState(n, site)
		if st == 404 {
			return madeState{gone: true, label: site}, 200, nil
		}
		if err != nil {
			return madeState{}, 502, err
		}
		label := site + ", in list " + name
		if len(usedBy) > 0 {
			label += ", used by " + strings.Join(usedBy, ", ")
		}
		return madeState{gone: !present, label: label, look: site, ver: ver}, 200, nil
	case "policy_rule":
		pid, list, action, ok := parseRuleID(id)
		if !ok {
			return madeState{}, 400, fmt.Errorf("not a policy rule")
		}
		pname, n, fp, st, err := d.dash(r).RuleState(pid, list, action)
		if err != nil {
			return madeState{}, statusOr502(st), err
		}
		m := madeState{label: fmt.Sprintf("%s, %s, in policy %s", list, actionWord(action), pname), look: fp}
		switch {
		case n == 0:
			m.gone = true
		case n > 1:
			m.blocked = "The policy has more than one rule for this list and action, so Bloxsmith cannot tell which one. Change it in Infoblox."
		}
		return m, 200, nil
	}
	cli := d.editFor(r)
	p, err := edit.ObjectPath(madeKinds[kind], id)
	if err != nil {
		return madeState{}, 400, fmt.Errorf("not a valid Infoblox ID")
	}
	body, st, _ := cli.Rest.GetEx(p, nil)
	if st == 404 {
		return madeState{gone: true, label: id}, 200, nil
	}
	obj, _ := body.(map[string]any)
	if res, ok := obj["result"].(map[string]any); ok {
		obj = res
	}
	if st != 200 || obj == nil {
		return madeState{}, 502, fmt.Errorf("could not read it from Infoblox (%d)", st)
	}
	look := lookOf(kind, obj)
	before := restoreSnapshot(kind, obj)
	m := madeState{label: look, look: look, ver: anyStr(obj["updated_at"]), before: before}
	if m.label == "" {
		m.label = id
	}
	if m.item, err = itemOf(cli, kind, obj, look); err != nil {
		return madeState{}, 502, err
	}
	// A name nobody could read is not deletable here: the confirm step could not
	// say which of two alike items this is.
	if m.item.Where != "" && m.item.Scope == "" {
		m.blocked = "Bloxsmith could not read which " + m.item.Where + " this is in, so it cannot be deleted here. Check that this account may see that " + m.item.Where + ", then try again."
		m.noCode = true
		return m, 200, nil
	}
	// Nor one with no name of its own: the id would be all there is to confirm.
	if look == "" {
		word := kindWords[kind]
		if word == "" {
			word = "item"
		}
		m.blocked = "Infoblox did not say what this " + word + " is called, so it cannot be deleted here."
		m.noCode = true
		return m, 200, nil
	}
	in := &insideSet{}
	m.blocked = madeBlocker(cli, kind, id, in)
	if m.blocked != "" && len(in.rows) > 0 {
		m.inside = in
	}
	return m, 200, nil
}

// numStr writes a JSON number id as digits (fmt would write 1e+06).
func numStr(v any) string {
	if f, ok := v.(float64); ok {
		return strconv.FormatFloat(f, 'f', -1, 64)
	}
	return fmt.Sprint(v)
}

func statusOr502(st int) int {
	if st == 404 || st == 400 {
		return st
	}
	return 502
}

func confirmCode(tenant, kind, id, look string, made bool) string {
	sum := sha256.Sum256([]byte(strings.Join([]string{tenant, kind, id, look, strconv.FormatBool(made)}, "\x00")))
	return hex.EncodeToString(sum[:8])
}

// findMade is the run that made kind/id, the one on this account first. DNS and
// IP ids are the same nowhere else, so a run on another account is returned too
// and the caller refuses it. List, rule and site ids repeat across accounts, so
// for those another account's run says nothing about the one here. A site in a
// run with no account recorded could be this one or not; the caller refuses it.
// id is in its canonicalID form.
func findMade(l *runs.Ledger, kind, id, tenant string) (runs.Run, runs.Object, bool) {
	var run runs.Run
	var obj runs.Object
	found := false
	rs, _ := l.List()
	for _, r := range rs {
		if r.Source == "delete" || (r.Tenant != tenant && madeKinds[kind] == "" && !(kind == "list_item" && r.Tenant == "")) {
			continue
		}
		for _, o := range r.Objects {
			if o.Kind != kind {
				continue
			}
			// Infoblox may read its own ids without regard to case, so case never
			// makes a DNS or IP id a different item here.
			if c, ok := canonicalID(kind, o.ID); !ok || (c != id && !(madeKinds[kind] != "" && strings.EqualFold(c, id))) {
				continue
			}
			if r.Tenant == tenant {
				return r, o, true
			}
			if !found || run.Tenant == "" {
				run, obj, found = r, o, true
			}
		}
	}
	return run, obj, found
}

// madeDelete is POST /api/made/delete {kind, id, dry, confirm}.
func (d *Deps) madeDelete(w http.ResponseWriter, r *http.Request, b map[string]any) {
	kind, id := anyStr(b["kind"]), strings.TrimSpace(anyStr(b["id"]))
	// Only a real delete (not a check) that is refused is logged and audited.
	dryFlag, isBool := b["dry"].(bool)
	real := isBool && !dryFlag
	refuse := func(code int, why string, out map[string]any) { d.madeRefuse(w, r, real, code, kind, id, why, out) }
	if !d.roleGate(r, "operator") {
		refuse(403, "You do not have permission to delete things here. Nothing was deleted.", nil)
		return
	}
	defer d.recoverEdit(w, r, "/api/made/delete")
	if _, ok := madeKinds[kind]; !ok || id == "" {
		refuse(400, "pick something to delete", nil)
		return
	}
	id, valid := canonicalID(kind, id)
	if !valid {
		refuse(400, "that is not a valid ID for this kind of item", nil)
		return
	}
	tenant, unknown := d.requestIdentity(r)
	if unknown != "" {
		refuse(409, "Bloxsmith cannot tell which Infoblox account this belongs to, so nothing was deleted: "+unknown, nil)
		return
	}
	// The confirm code is bound to the account too; this says so before anything is read.
	if checked, sent := b["account"]; sent && real && anyStr(checked) != tenant {
		refuse(409, "This was checked on another Infoblox account, so nothing was deleted. Check again to see it on this one.", nil)
		return
	}
	var run runs.Run
	var obj runs.Object
	found := false
	if l := d.ledger(); l != nil {
		run, obj, found = findMade(l, kind, id, tenant)
	}
	if found {
		// The recorded item is the one read and deleted, in its recorded case.
		id, _ = canonicalID(kind, obj.ID)
	}
	// A DNS or IP item with no recorded account is judged by the read below.
	unrecorded := found && run.Tenant == "" && madeKinds[kind] != ""
	if found && !unrecorded {
		if why := d.accountRefusal(r, run.Tenant, removeInPortal); why != "" {
			refuse(409, why, nil)
			return
		}
	}
	st, code, err := d.inspect(r, kind, id)
	if err != nil {
		refuse(code, err.Error(), nil)
		return
	}
	// Not here may mean it is on another account, so it is not called gone.
	if unrecorded && st.gone {
		refuse(409, d.accountRefusal(r, run.Tenant, removeInPortal), nil)
		return
	}
	// A rule's look is its policy's fingerprint, which other rules change, so
	// for a rule the ledger match alone decides.
	made := found && (kind == "policy_rule" || obj.Look == "" || obj.Look == st.look)
	bound := strings.Join([]string{st.look, st.ver, st.item.Value, st.item.Name, st.item.ScopeID, st.item.Scope}, "\x00")
	if kind == "policy_rule" {
		bound += "\x00" + st.label // the policy and list names shown: they can change while the ID does not
	}
	confirm := confirmCode(tenant, kind, id, bound, made)
	out := map[string]any{"kind": kind, "id": id, "label": st.label, "made": made,
		"changed": found && !made, "gone": st.gone, "blocked": st.blocked}
	if madeKinds[kind] != "" && !st.gone {
		out["item"] = st.item
	}
	if st.blocked != "" && st.inside != nil {
		out["inside"], out["more"], out["more_at_least"], out["unlisted"] = d.insideOut(tenant, st.inside), st.inside.more, st.inside.atLeast, st.inside.unlisted
	}
	if found {
		out["made_on"], out["made_page"] = run.Created, run.Source
	}
	// A site is not recorded on its own; one in a list Bloxsmith made counts
	// as made, and the page says it is the list that was made.
	if kind == "list_item" && !found && d.ledger() != nil {
		n, _, _ := parseItemID(id)
		if lrun, _, ok := d.ledger().Find("custom_list", strconv.Itoa(n), tenant); ok {
			made = true
			confirm = confirmCode(tenant, kind, id, bound, made)
			out["made"], out["changed"], out["made_on"], out["made_page"], out["made_why"] = true, false, lrun.Created, lrun.Source, "list"
		}
	}

	if dry, ok := b["dry"].(bool); !ok || dry {
		out["ok"], out["dry_run"] = true, true
		if !st.noCode {
			out["confirm"] = confirm
		}
		d.namePreviewed(r, true, out)
		d.json(w, r, 200, out)
		return
	}
	switch {
	case st.gone:
		out["ok"], out["already_gone"] = true, true
		if found {
			_ = d.ledger().MarkObject(run.ID, kind, obj.ID, runs.Gone)
		}
		d.json(w, r, 200, out)
		return
	case st.blocked != "":
		refuse(409, st.blocked, out)
		return
	case anyStr(b["confirm"]) != confirm:
		refuse(409, "It changed since the check, or it was not checked first. Nothing was deleted. Check again to see it as it is now.", out)
		return
	}

	who := "Not made by Bloxsmith"
	if made {
		who = "Made by Bloxsmith"
	}
	deleteRun := runs.Run{ID: runs.NewID(time.Now()), Source: "delete", Job: "delete", Tenant: tenant,
		Title: "Deleted " + st.label, Created: time.Now().UTC().Format(time.RFC3339), Status: runs.Removing, Note: who,
		Objects: []runs.Object{{ID: id, Kind: kind, Label: st.label, State: runs.Removing, Before: st.before}}}
	l := d.ledger()
	if len(st.before) > 0 {
		if l == nil {
			refuse(500, "The saved copy could not be recorded. Nothing was deleted.", out)
			return
		}
		if err := l.Add(deleteRun); err != nil {
			refuse(500, "The saved copy could not be recorded. Nothing was deleted.", out)
			return
		}
	}
	res, status := d.deleteOne(r, kind, id, st.look)
	if len(st.before) > 0 {
		if err := l.Change(deleteRun.ID, func(x *runs.Run) error {
			x.Status, x.Objects[0].State = runs.Failed, runs.Error
			if resultOK(res) {
				x.Status, x.Objects[0].State = runs.Built, runs.Deleted
				if res["already_gone"] == true {
					x.Objects[0].State = runs.Gone
				}
			} else {
				x.Objects[0].Error = anyStr(res["error"])
				if status >= 400 && status < 500 && status != http.StatusRequestTimeout {
					x.Objects[0].Before = nil
				}
			}
			return nil
		}); err != nil {
			res["ok"], res["error"], status = false, "The delete was sent, but its result could not be saved. Check Infoblox before trying again.", 500
			res["outcome"] = "unknown"
		}
	} else if resultOK(res) {
		// Lists, rules and sites retain their existing journal behavior.
		d.recordMade(r, "delete", "Deleted "+st.label, []runs.Object{{ID: id, Kind: kind, Label: st.label, State: runs.Deleted}}, who, true)
	}
	ok := resultOK(res)
	if ok {
		if found {
			_ = d.ledger().MarkObject(run.ID, kind, obj.ID, runs.Deleted)
		}
	}
	d.auditAppend("made-delete", httpx.Actor(r), map[string]any{
		"kind": kind, "id": id, "label": st.label, "made": made, "ok": ok, "error": res["error"]})
	if !ok {
		log.Printf("[made-delete] failed kind=%q id=%q status=%d: %v", kind, id, status, res["error"])
	}
	for k, v := range res {
		out[k] = v
	}
	out["ok"] = ok
	d.json(w, r, status, out)
}

// deleteOne deletes the object the preview showed.
func (d *Deps) deleteOne(r *http.Request, kind, id, look string) (map[string]any, int) {
	switch kind {
	case "custom_list":
		n, _ := strconv.Atoi(id)
		gone, st, err := d.dash(r).DeleteList(n)
		if err != nil {
			return map[string]any{"ok": false, "error": err.Error()}, statusOr502(st)
		}
		return map[string]any{"ok": true, "already_gone": gone}, 200
	case "policy_rule":
		pid, list, action, _ := parseRuleID(id)
		return d.dash(r).RemoveRule(pid, list, action, look)
	case "list_item":
		n, site, _ := parseItemID(id)
		return d.dash(r).RemoveListItem(n, site)
	}
	cli := d.editFor(r)
	p, _ := edit.ObjectPath(madeKinds[kind], id)
	// Checked again right before the delete: someone may have put something in
	// the network or zone since the preview.
	if why := madeBlocker(cli, kind, id, nil); why != "" {
		return map[string]any{"ok": false, "error": why}, 409
	}
	res, st := cli.Delete(p)
	return res, st
}

// madeFind is GET /api/made/find?kind=&q=: up to 25 objects of one kind whose
// name contains q, or whose address is q. Each says whether Bloxsmith made it.
func (d *Deps) madeFind(w http.ResponseWriter, r *http.Request) {
	kind := r.URL.Query().Get("kind")
	q := strings.TrimSpace(r.URL.Query().Get("q"))
	if _, ok := madeKinds[kind]; !ok || q == "" || (r.URL.Query().Get("id") != "" && madeKinds[kind] == "") {
		d.json(w, r, 400, map[string]any{"ok": false, "error": "pick a kind and type a name or address"})
		return
	}
	tenant, _ := d.requestIdentity(r)
	rows, err := d.findObjects(r, kind, q)
	if err != nil {
		d.json(w, r, 502, map[string]any{"ok": false, "error": err.Error()})
		return
	}
	l := d.ledger()
	for _, row := range rows {
		if l != nil {
			if run, _, ok := l.Find(kind, anyStr(row["id"]), tenant); ok {
				row["made_on"] = run.Created
			}
		}
	}
	d.json(w, r, 200, map[string]any{"ok": true, "results": rows})
}

// findFields: the field a name search uses per kind. Infoblox accepts "~"
// (contains) on names but not on addresses (checked live 2026-11-13), so an
// address is matched exactly on addrField.
var findFields = map[string][2]string{
	"dns_record": {"absolute_name_spec", ""}, "address": {"", "address"},
	"fixed_address": {"name", "address"}, "subnet": {"name", "address"}, "address_block": {"name", "address"}, "ip_space": {"name", ""}, "dns_view": {"name", ""},
	"dns_zone": {"fqdn", ""}, "host": {"name", ""}, "dhcp_range": {"name", "start"},
}

func (d *Deps) findObjects(r *http.Request, kind, q string) ([]map[string]any, error) {
	switch kind {
	case "custom_list", "policy_rule":
		return d.findListsAndRules(r, kind, q)
	}
	// A dossier already identifies one object. A partial name search could
	// miss it entirely when more than 25 objects share the name.
	if id := r.URL.Query().Get("id"); id != "" {
		path, err := edit.ObjectPath(madeKinds[kind], id)
		if err != nil {
			return nil, fmt.Errorf("invalid item ID")
		}
		body, status, _ := d.editFor(r).Rest.GetEx(path, nil)
		if status == 404 {
			return []map[string]any{}, nil
		}
		obj, _ := body.(map[string]any)
		if result, ok := obj["result"].(map[string]any); ok {
			obj = result
		}
		if status != 200 || anyStr(obj["id"]) != id {
			return nil, fmt.Errorf("could not verify this item in Infoblox")
		}
		return []map[string]any{{"id": id, "label": lookOf(kind, obj)}}, nil
	}
	esc, err := rest.CSPQ(q)
	if err != nil {
		return nil, err
	}
	f := findFields[kind]
	_, isIP := netip.ParseAddr(q)
	var filter string
	switch {
	case isIP == nil && f[1] != "":
		filter = fmt.Sprintf(`%s=="%s"`, f[1], esc)
	case f[0] != "":
		filter = fmt.Sprintf(`%s~"%s"`, f[0], esc)
	default:
		return nil, fmt.Errorf("type a full IP address to find addresses")
	}
	list, err := d.editFor(r).Rest.GetStrict("/api/ddi/v1/"+madeKinds[kind], map[string]string{"_filter": filter, "_limit": "25"})
	if err != nil {
		return nil, fmt.Errorf("could not search Infoblox")
	}
	out := []map[string]any{}
	for _, x := range list {
		m, _ := x.(map[string]any)
		label := lookOf(kind, m)
		if n := anyStr(m["name"]); n != "" && kind != "host" {
			label += ", " + n
		}
		out = append(out, map[string]any{"id": anyStr(m["id"]), "label": label})
	}
	return out, nil
}

func (d *Deps) findListsAndRules(r *http.Request, kind, q string) ([]map[string]any, error) {
	t, err := d.dash(r).ListTargets()
	if err != nil {
		return nil, fmt.Errorf("could not read lists and policies")
	}
	lq := strings.ToLower(q)
	out := []map[string]any{}
	if kind == "custom_list" {
		for _, x := range asList(t["lists"]) {
			m, _ := x.(map[string]any)
			if strings.Contains(strings.ToLower(anyStr(m["name"])), lq) {
				out = append(out, map[string]any{"id": numStr(m["id"]), "label": anyStr(m["name"])})
			}
		}
	} else {
		for _, x := range asList(t["policies"]) {
			p, _ := x.(map[string]any)
			pid, _ := strconv.Atoi(numStr(p["id"]))
			pname := anyStr(p["name"])
			for _, y := range asList(p["rules"]) {
				rule, _ := y.(map[string]any)
				data, action := fmt.Sprint(rule["data"]), fmt.Sprint(rule["action"])
				if fmt.Sprint(rule["type"]) != "custom_list" {
					continue
				}
				if strings.Contains(strings.ToLower(pname), lq) || strings.Contains(strings.ToLower(data), lq) {
					out = append(out, map[string]any{"id": ruleID(pid, data, action),
						"label": fmt.Sprintf("%s, %s, in policy %s", data, actionWord(action), pname)})
				}
			}
		}
	}
	sort.SliceStable(out, func(i, j int) bool { return anyStr(out[i]["label"]) < anyStr(out[j]["label"]) })
	if len(out) > 25 {
		out = out[:25]
	}
	return out, nil
}

// madeBlocker says why an item must not be deleted from this page, or "". An
// address block, IP space and DNS view have their own, stricter checks; the
// rest use the desk's.
func madeBlocker(cli *edit.Client, kind, id string, in *insideSet) string {
	if kind == "address_block" || kind == "ip_space" || kind == "dns_view" {
		var why string
		if kind == "address_block" {
			why = madeBlockBlocker(cli, id, in)
		} else {
			why = madeContainerBlocker(cli, kind, id, in)
		}
		// A refusal because the contents could not be read lists nothing: a
		// partial list would read as the whole of what is inside.
		if in != nil && strings.HasPrefix(why, "Bloxsmith could not") {
			*in = insideSet{}
		}
		return why
	}
	return blocker(cli, runs.Object{Kind: kind, ID: id})
}

// reverseSuffix is the reverse zone name that covers the whole of an IPv4
// block's whole octets: "251.10.in-addr.arpa" for 10.251.0.0/16. "" when it
// cannot be worked out (IPv6, or a block shorter than /8).
func reverseSuffix(address string, cidr int) string {
	a, err := netip.ParseAddr(strings.TrimSpace(address))
	if err != nil || !a.Is4() || cidr < 8 || cidr > 32 {
		return ""
	}
	b := a.As4()
	parts := []string{}
	for i := cidr/8 - 1; i >= 0; i-- {
		parts = append(parts, strconv.Itoa(int(b[i])))
	}
	return strings.Join(parts, ".") + ".in-addr.arpa"
}

// madeBlockBlocker refuses to delete an address block that still holds
// anything: networks, address blocks, addresses, DHCP ranges or reverse DNS
// zones, whoever made them. Deleting a block in Infoblox can take what is
// inside it, so even Bloxsmith's own children must go first (Undo all deletes
// newest first, and says so). When Bloxsmith cannot check, it does not delete.
func madeBlockBlocker(cli *edit.Client, id string, in *insideSet) string {
	const cantCheck = "Bloxsmith could not check what is left in this address block, so it was not deleted. Try again."
	p, err := edit.ObjectPath("ipam/address_block", id)
	if err != nil {
		return "not a valid Infoblox ID"
	}
	body, st, _ := cli.Rest.GetEx(p, nil)
	if st == 404 {
		return "" // already gone; the delete reports that
	}
	blk, _ := body.(map[string]any)
	if r, ok := blk["result"].(map[string]any); ok {
		blk = r
	}
	if st != 200 || blk == nil {
		return cantCheck
	}
	esc, err := rest.CSPQ(id)
	if err != nil {
		return cantCheck
	}
	const limit = 50
	var left []string
	count := func(n int, what string) {
		if n == 0 {
			return
		}
		c := strconv.Itoa(n)
		if n >= limit {
			c = strconv.Itoa(limit) + " or more"
		}
		left = append(left, c+" "+what)
	}
	for _, c := range [][2]string{{"ipam/subnet", "network(s)"}, {"ipam/address_block", "address block(s)"}, {"ipam/address", "address(es)"}, {"ipam/range", "DHCP range(s)"}} {
		rows, err := cli.Rest.GetStrict("/api/ddi/v1/"+c[0], map[string]string{"_filter": `parent=="` + esc + `"`, "_fields": insideFieldsFor(c[0]), "_limit": strconv.Itoa(limit)})
		if err != nil {
			return cantCheck
		}
		count(len(rows), c[1])
		in.add(c[0], rows)
	}
	cidr, _ := strconv.Atoi(numStr(blk["cidr"]))
	suffix := reverseSuffix(anyStr(blk["address"]), cidr)
	if suffix == "" {
		return cantCheck
	}
	zesc, err := rest.CSPQ(suffix)
	if err != nil {
		return cantCheck
	}
	// The name search matches text anywhere in the name ("251.10.in-addr.arpa"
	// also finds "1251.10.in-addr.arpa"), so a real zone can sit beyond the
	// first page. Every page is read; if the cap is reached with the last page
	// still full, the zones were not all seen and the block is refused.
	const zonePage, zonePageCap = 100, 50
	inside := 0
	for page := 0; ; page++ {
		if page >= zonePageCap {
			return "Bloxsmith could not check every DNS zone, so this address block was not deleted. Try again, or check its reverse zones in Infoblox."
		}
		zones, err := cli.Rest.GetStrict("/api/ddi/v1/dns/auth_zone", map[string]string{
			"_filter": `fqdn~"` + zesc + `"`, "_fields": insideFieldsFor("dns/auth_zone"), "_order_by": "id",
			"_limit": strconv.Itoa(zonePage), "_offset": strconv.Itoa(page * zonePage),
		})
		if err != nil {
			return cantCheck
		}
		for _, z := range zones {
			m, _ := z.(map[string]any)
			f := strings.ToLower(strings.TrimSuffix(anyStr(m["fqdn"]), "."))
			if f == suffix || strings.HasSuffix(f, "."+suffix) {
				inside++
				in.add("dns/auth_zone", []any{z})
			}
		}
		if len(zones) < zonePage {
			break
		}
	}
	count(inside, "reverse DNS zone(s)")
	if len(left) > 0 {
		return "This address block still holds " + strings.Join(left, ", ") + ", so it was not deleted. Delete the networks and other things inside it first, then try again."
	}
	return ""
}

// madeContainerBlocker refuses to delete an IP space or DNS view that still
// holds anything, whoever made it: for a space, address blocks, networks, DHCP
// ranges and addresses; for a view, zones and forward zones (a record lives in
// a zone, so a view with no zone has none). Deleting either in Infoblox can take
// its contents, so even Bloxsmith's own go first. This is stricter than the
// desk's containerBlocker, which lets the run's own children through and does
// not look at ranges or addresses. A search that comes back full is already
// proof the container is not empty, so no page past the first is needed to
// refuse; any failed read refuses too, never "empty".
func madeContainerBlocker(cli *edit.Client, kind, id string, in *insideSet) string {
	what, field, path := "IP space", "space", "ipam/ip_space"
	inside := [][2]string{{"ipam/address_block", "address block(s)"}, {"ipam/subnet", "network(s)"}, {"ipam/range", "DHCP range(s)"}, {"ipam/address", "address(es)"}}
	advice := "Delete the address blocks, networks and other things inside it first, then try again."
	if kind == "dns_view" {
		what, field, path = "DNS view", "view", "dns/view"
		inside = [][2]string{{"dns/auth_zone", "zone(s)"}, {"dns/forward_zone", "forward zone(s)"}}
		advice = "Delete the zones inside it first, then try again."
	}
	cantCheck := "Bloxsmith could not check what is left in this " + what + ", so it was not deleted. Try again."
	p, err := edit.ObjectPath(path, id)
	if err != nil {
		return "not a valid Infoblox ID"
	}
	body, st, _ := cli.Rest.GetEx(p, nil)
	if st == 404 {
		return "" // already gone; the delete reports that
	}
	obj, _ := body.(map[string]any)
	if r, ok := obj["result"].(map[string]any); ok {
		obj = r
	}
	if st != 200 || obj == nil {
		return cantCheck
	}
	esc, err := rest.CSPQ(id)
	if err != nil {
		return cantCheck
	}
	const limit = 50
	var left []string
	for _, c := range inside {
		rows, err := cli.Rest.GetStrict("/api/ddi/v1/"+c[0], map[string]string{"_filter": field + `=="` + esc + `"`, "_fields": insideFieldsFor(c[0]), "_limit": strconv.Itoa(limit)})
		if err != nil {
			return cantCheck
		}
		if n := len(rows); n > 0 {
			cs := strconv.Itoa(n)
			if n >= limit {
				cs = strconv.Itoa(limit) + " or more"
			}
			left = append(left, cs+" "+c[1])
			in.add(c[0], rows)
		}
	}
	if len(left) > 0 {
		return "This " + what + " still holds " + strings.Join(left, ", ") + ", so it was not deleted. " + advice
	}
	return ""
}

// What a refused container holds, for the screen: up to insideCap items of the
// kinds Made can delete. Other kinds are counted in the refusal text and not
// listed. It only lists; nothing here deletes.
const insideCap = 10

// insideSearchLimit is how many rows each search reads (the blockers' limit).
const insideSearchLimit = 50

// insideFieldsFor is the `_fields` each search may ask for. Infoblox answers 400
// "Unknown field" when a kind is asked for a field it does not have, which the
// checks (rightly) treat as unreadable, so every kind gets exactly the fields
// lookOf reads for it (checked on the live API, 2026-12-09).
func insideFieldsFor(path string) string {
	switch path {
	case "ipam/subnet", "ipam/address_block":
		return "id,address,cidr"
	case "ipam/range":
		return "id,start,end"
	case "ipam/address":
		return "id,address"
	case "dns/auth_zone", "dns/forward_zone":
		return "id,fqdn"
	}
	return "id"
}

var insideKinds = map[string]string{"ipam/subnet": "subnet", "ipam/address_block": "address_block", "ipam/address": "address", "ipam/range": "dhcp_range", "dns/auth_zone": "dns_zone"}

type insideRow struct {
	kind, id, label, look string
}

type insideSet struct {
	rows []insideRow
	more int // listable items past the cap that were seen
	// atLeast: a search came back full, so there are more inside than were read
	// and `more` is a lower bound.
	atLeast bool
	// unlisted is how many rows of kinds Made cannot delete (forward zones) were
	// seen: they are counted in the refusal text but not listed.
	unlisted int
}

// add notes the rows one search found. A nil set (the delete path) ignores them.
func (s *insideSet) add(path string, rows []any) {
	kind := insideKinds[path]
	if s == nil {
		return
	}
	if kind == "" {
		s.unlisted += len(rows)
		return
	}
	if len(rows) >= insideSearchLimit {
		s.atLeast = true
	}
	for _, x := range rows {
		m, _ := x.(map[string]any)
		id, ok := canonicalID(kind, anyStr(m["id"]))
		if !ok {
			continue
		}
		if len(s.rows) >= insideCap {
			s.more++
			continue
		}
		look := lookOf(kind, m)
		label := look
		if label == "" {
			label = id
		}
		s.rows = append(s.rows, insideRow{kind, id, label, look})
	}
}

// insideOut is the list the check answers with. made is the same test the check
// uses for "made by Bloxsmith": the ledger has it on this account and it still
// looks as it did.
func (d *Deps) insideOut(tenant string, s *insideSet) []map[string]any {
	out := []map[string]any{}
	l := d.ledger()
	for _, it := range s.rows {
		made := false
		if l != nil {
			if run, obj, ok := findMade(l, it.kind, it.id, tenant); ok && run.Tenant == tenant {
				made = obj.Look == "" || obj.Look == it.look
			}
		}
		out = append(out, map[string]any{"kind": it.kind, "id": it.id, "label": it.label, "made": made})
	}
	return out
}

// madeRefuse answers a delete that was refused and says why in plain words. A
// real delete (not a check) that is refused also leaves one log line and one
// audit row with ok:false and the reason, so a refusal is never silent.
func (d *Deps) madeRefuse(w http.ResponseWriter, r *http.Request, real bool, code int, kind, id, why string, out map[string]any) {
	if out == nil {
		out = map[string]any{}
	}
	out["ok"], out["error"] = false, why
	if real {
		log.Printf("[made-delete] refused kind=%q id=%q status=%d: %s", kind, id, code, why)
		d.auditAppend("made-delete", httpx.Actor(r), map[string]any{"kind": kind, "id": id, "ok": false, "error": why})
	}
	d.json(w, r, code, out)
}
