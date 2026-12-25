package server

import (
	"fmt"
	"net/http"
	"strings"

	"bloxsmith/internal/httpx"
	"bloxsmith/internal/provision"
	"bloxsmith/internal/rest"
)

// registerProvisionRoutes wires Tags on one address block. Create a network and
// Compare a site used to be here too; they moved to Proxblox and their old paths
// answer 410 (retired.go). The central write-guard (server.New) already gated
// the path and logged "write-authorized"; the handler adds the role gate, the
// engine call and the explicit action audit entry.
func (d *Deps) registerProvisionRoutes(mux router) {
	mux.HandleFunc("POST /api/retag/block", d.body(d.retagBlock))
}

// bstr is Python `str(body.get(k, "")).strip()` for scalar body values.
func bstr(b map[string]any, k string) string {
	v := b[k]
	if v == nil {
		return ""
	}
	if s, ok := v.(string); ok {
		return strings.TrimSpace(s)
	}
	return strings.TrimSpace(provision.PyStr(v))
}

// --- POST /api/retag/block (server.py:6234) ----------------------------------

// retagBlock changes the Status tag of ONE address block, picked by its exact
// address and size in one IP space. The many-block form (every block of a
// template or site) left Bloxsmith on 2026-12-24: a template or site is refused,
// and so is an address that matches more than one block. Nothing is written then.
func (d *Deps) retagBlock(w http.ResponseWriter, r *http.Request, b map[string]any) {
	if !d.roleGate(r, "operator") {
		d.json(w, r, 403, map[string]any{"ok": false, "error": "operator required"})
		return
	}
	defer d.recoverEdit(w, r, "/api/retag/block")
	if d.refusePreviewed(w, r, b) {
		return
	}
	if bstr(b, "template") != "" || bstr(b, "site") != "" {
		d.json(w, r, 400, map[string]any{"ok": false, "error": "Tags changes one address block at a time. Pick the block by its address and size, not by a template or site."})
		return
	}
	address := bstr(b, "address")
	cidr := b["cidr"]
	if address == "" || cidr == nil || provision.PyStr(cidr) == "" {
		d.json(w, r, 400, map[string]any{"ok": false, "error": "Pick the address block: its address and size are required."})
		return
	}
	status := bstr(b, "status")
	if status == "" {
		status = "available"
	}
	ipSpace := bstr(b, "ip_space")
	if ipSpace == "" {
		ipSpace = "default"
	}
	dry := provision.TruthyDry(b["dry"])

	esc, err := rest.CSPQ(ipSpace)
	if err != nil {
		d.logExc("/api/retag/block", err)
		d.json(w, r, 500, map[string]any{"error": "internal error"})
		return
	}
	// getStrictOrErr (ipam.go) distinguishes a failed read from a genuinely
	// empty one: a failed read must 502, not tell the caller their IP space
	// does not exist. It already writes the 502 itself on error.
	spaceResults, ok := d.getStrictOrErr(w, r, "/api/ddi/v1/ipam/ip_space", map[string]string{"_filter": fmt.Sprintf(`name=="%s"`, esc)})
	if !ok {
		return
	}
	if len(spaceResults) == 0 {
		d.json(w, r, 400, map[string]any{"error": "IP space not found: " + ipSpace})
		return
	}
	spaceID := provision.PyStr(mapOf(spaceResults[0])["id"])
	blocks, err := d.prov(r).FindBlockForRetag(spaceID, address, cidr)
	if err != nil {
		d.provErr(w, r, "/api/retag/block", err)
		return
	}
	if len(blocks) > 1 {
		d.json(w, r, 409, map[string]any{"ok": false, "error": fmt.Sprintf("%d address blocks match %s/%s in %s. Tags changes one block at a time, so nothing was changed.",
			len(blocks), address, provision.PyStr(cidr), ipSpace)})
		return
	}
	// The change goes only to the block the preview showed (block_id). If that
	// block is gone, or another block now stands at its address, nothing is
	// written: the person reviewed a different block.
	if !dry {
		want := bstr(b, "block_id")
		switch {
		case want == "":
			d.json(w, r, 400, map[string]any{"ok": false, "error": "Preview the change first: the block it shows is the only one changed."})
			return
		case len(blocks) == 0:
			d.json(w, r, 409, map[string]any{"ok": false, "outcome": "not-sent", "error": fmt.Sprintf("The address block %s/%s is no longer there, so nothing was changed. Preview again.", address, provision.PyStr(cidr))})
			return
		case provision.PyStr(mapOf(blocks[0])["id"]) != want:
			d.json(w, r, 409, map[string]any{"ok": false, "outcome": "not-sent", "error": fmt.Sprintf("The address block at %s/%s is not the one the preview showed, so nothing was changed. Preview again.", address, provision.PyStr(cidr))})
			return
		}
	}
	changed, unconfirmed := []any{}, []any{}
	for _, blk := range blocks {
		res, err := d.prov(r).RetagBlock(mapOf(blk), status, dry)
		if err != nil {
			// A dry run cannot reach this line: RetagBlock's only fallible work,
			// the PATCH, runs only when it is not dry.
			d.auditAppend("retag-block-error", httpx.Actor(r), map[string]any{
				"block": address + "/" + provision.PyStr(cidr), "status": status, "error": err.Error()})
			d.provErr(w, r, "/api/retag/block", err)
			return
		}
		if res["unconfirmed"] == true {
			unconfirmed = append(unconfirmed, res)
		} else {
			changed = append(changed, res)
		}
	}
	if len(unconfirmed) > 0 {
		d.json(w, r, 502, map[string]any{"status": status, "changed": changed, "unconfirmed": unconfirmed, "dry_run": dry,
			"error": "The address block may or may not have been re-tagged. Check it under Create or edit an item before trying again."})
	} else {
		res := map[string]any{"status": status, "changed": changed, "dry_run": dry}
		d.namePreviewed(r, dry, res)
		d.json(w, r, 200, res)
	}
	if !dry {
		detail := map[string]any{"block": address + "/" + provision.PyStr(cidr), "status": status, "count": len(changed)}
		if len(unconfirmed) > 0 {
			detail["unconfirmed"] = len(unconfirmed)
			detail["unconfirmed_items"] = unconfirmed
		}
		d.auditAppend("retag-block", httpx.Actor(r), detail)
	}
}

// --- shared small helpers ----------------------------------------------------

// provErr maps an engine error to Python's split handling: a *provision.Error
// (the `except ProvisionError` branch) -> 400 {"error": msg}; any other error
// (the `except Exception` branch) -> logged 500 {"error": "internal error"}.
func (d *Deps) provErr(w http.ResponseWriter, r *http.Request, label string, err error) {
	if provision.IsError(err) {
		d.json(w, r, 400, map[string]any{"error": err.Error()})
		return
	}
	d.logExc(label, err)
	d.json(w, r, 500, map[string]any{"error": "internal error"})
}

func mapOf(v any) map[string]any {
	if m, ok := v.(map[string]any); ok {
		return m
	}
	return map[string]any{}
}
