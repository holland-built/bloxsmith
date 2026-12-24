package server

import (
	"context"
	"fmt"
	"net/http"
	"strings"

	demo "bloxsmith/internal/democleanup"
	"bloxsmith/internal/edit"
	"bloxsmith/internal/httpx"
	"bloxsmith/internal/rest"
	"bloxsmith/internal/runs"
)

func firstNonEmpty(xs ...string) string {
	for _, x := range xs {
		if x != "" {
			return x
		}
	}
	return ""
}

// zoneBlocker says why a zone must not be deleted, or "" when it is safe.
// Deleting a zone deletes every record in it, so the desk deletes one only
// when nothing but its own SOA and apex NS records is left. When it cannot list every
// record, it does not delete.
func zoneBlocker(cli *edit.Client, id string) (why string, unread bool) {
	const cantCheck = "Bloxsmith could not check what is left in this zone, so it was not deleted. Try again, or delete it on the DNS page."
	p, err := edit.ObjectPath("dns/auth_zone", id)
	if err != nil {
		return "not a valid Infoblox ID", false
	}
	if _, st, _ := cli.Rest.GetEx(p, nil); st == 404 {
		return "", false
	} else if st != 200 {
		return cantCheck, true
	}
	esc, err := rest.CSPQ(id)
	if err != nil {
		return cantCheck, false
	}
	const limit = 200
	recs, err := cli.Rest.GetStrict("/api/ddi/v1/dns/record", map[string]string{
		"_filter": `zone=="` + esc + `"`, "_fields": "type,name_in_zone", "_limit": fmt.Sprint(limit)})
	if err != nil {
		return cantCheck, false
	}
	if len(recs) >= limit {
		return fmt.Sprintf("This zone holds %d or more records, more than Bloxsmith checks, so it was not deleted.", limit), false
	}
	others := 0
	for _, x := range recs {
		m, _ := x.(map[string]any)
		// The zone's own SOA and NS records sit at its apex. An NS record
		// anywhere else is a delegation someone added, and counts.
		apex := strings.TrimSpace(anyStr(m["name_in_zone"])) == ""
		switch t := strings.ToUpper(anyStr(m["type"])); {
		case t == "SOA", t == "NS" && apex:
		default:
			others++
		}
	}
	if others > 0 {
		return fmt.Sprintf("This zone now holds %d record(s) this change did not make, so it was not deleted. Remove them first.", others), false
	}
	return "", false
}

// demoServerPlan is a demo server's line in a Remove preview.
func (d *Deps) demoServerPlan(r *http.Request, o runs.Object) map[string]any {
	row := map[string]any{"id": o.ID, "kind": o.Kind, "label": o.Label}
	dr, err := d.demoStore().Load(o.ID)
	switch {
	case err != nil:
		row["exists"], row["status"] = false, 0
		row["blocked"] = "Bloxsmith has no record of this demo server, so it cannot remove it."
	case dr.Status == "removed":
		row["exists"], row["gone"] = false, true
	default:
		row["exists"], row["status"] = true, 200
		row["label"] = demoLabel(dr)
		if dr.Status == "building" {
			row["blocked"] = "This demo server is still being built. Remove it once the build has finished."
		}
	}
	return row
}

// demoAccount is the account a demo server was built on: its own record, or the
// Automate change that started it. "" when neither recorded one.
func demoAccount(dr demo.Run, rs []runs.Run) string {
	if dr.Tenant != "" {
		return dr.Tenant
	}
	for _, run := range rs {
		for _, o := range run.Objects {
			if o.Kind == "demo_server" && o.ID == dr.Change {
				return run.Tenant
			}
		}
	}
	return ""
}

// demoAccountRefusal says why a demo server must not be removed by this
// request, or "". One with no recorded account stays removable on any known
// account, because refusing it would strand a running server.
func (d *Deps) demoAccountRefusal(r *http.Request, change string) string {
	if _, unknown := d.requestIdentity(r); unknown != "" {
		return d.accountRefusal(r, "", "")
	}
	dr, err := d.demoStore().Load(change)
	if err != nil {
		return "" // the caller says there is no such run
	}
	var rs []runs.Run
	if l := d.ledger(); l != nil && dr.Tenant == "" {
		if rs, err = l.List(); err != nil {
			return "could not read the list of changes, so nothing was removed: " + err.Error()
		}
	}
	if recorded := demoAccount(*dr, rs); recorded != "" {
		return d.accountRefusal(r, recorded, "")
	}
	return ""
}

// removeDemoServer removes one legacy server by its change ID.
// "" means it is gone.
func (d *Deps) removeDemoServer(r *http.Request, change string) string {
	if dr, err := d.demoStore().Load(change); err == nil && dr.Status == "building" {
		return "This demo server is still being built. Remove it once the build has finished."
	}
	if why := d.demoAccountRefusal(r, change); why != "" {
		return why
	}
	dm, why := d.demoFor(r)
	if why != "" {
		return why
	}
	dr, err := dm.Teardown(context.WithoutCancel(r.Context()), change, func(demo.Event) {})
	detail := map[string]any{"change": change}
	if err != nil {
		why := dm.Clean(err.Error())
		detail["error"] = why
		d.auditAppend("demo-remove-error", httpx.Actor(r), detail)
		return why
	}
	d.auditAppend("demo-remove", httpx.Actor(r), detail)
	if dr != nil && dr.Status != "removed" {
		return firstNonEmpty(dr.Error, "The demo server was not fully removed. Remove again to retry.")
	}
	return ""
}

func demoLabel(dr *demo.Run) string {
	if dr.IP != "" {
		return "demo server " + dr.IP
	}
	return "demo server"
}

// deskDemoRuns reads the demo server runs: the live state of each one a desk
// run made (keyed by change ID), and the older ones built on the Demo server
// page that are not removed yet. Older runs are only listed; they are removed
// when someone presses Remove, never by themselves.
func (d *Deps) deskDemoRuns(rs []runs.Run) (map[string]any, []any) {
	demos, older := map[string]any{}, []any{}
	if strings.TrimSpace(d.StateDir) == "" {
		return demos, older
	}
	linked := map[string]bool{}
	for _, r := range rs {
		for _, o := range r.Objects {
			if o.Kind == "demo_server" && r.Tenant != "" {
				linked[o.ID] = true
			}
		}
	}
	for _, dr := range d.demoStore().List() {
		row := map[string]any{"change": dr.Change, "created": dr.Created, "status": dr.Status, "error": dr.Error, "ip": dr.IP,
			"tenant": demoAccount(dr, rs)}
		switch {
		case linked[dr.Change]:
			demos[dr.Change] = row
		case dr.Status != "removed":
			older = append(older, row)
		}
	}
	return demos, older
}

// removeOlderDemo previews or removes a demo server built on the Demo server
// page, by its change ID, with the same teardown that page uses.
func (d *Deps) removeOlderDemo(w http.ResponseWriter, r *http.Request, change string, b map[string]any) {
	dr, err := d.demoStore().Load(change)
	if err != nil {
		d.json(w, r, 404, map[string]any{"ok": false, "error": "No demo server run " + change})
		return
	}
	if dry, ok := b["dry"].(bool); !ok || dry {
		row := d.demoServerPlan(r, runs.Object{ID: change, Kind: "demo_server", Label: demoLabel(dr)})
		row["parts"] = demo.WouldRemove(dr)
		d.json(w, r, 200, map[string]any{"dry_run": true, "would_remove": []any{row}})
		return
	}
	why := d.removeDemoServer(r, change)
	d.auditAppend("desk-remove", httpx.Actor(r), map[string]any{"demo_change": change, "ok": why == ""})
	if why != "" {
		d.json(w, r, 502, map[string]any{"ok": false, "error": why})
		return
	}
	d.json(w, r, 200, map[string]any{"ok": true})
}
