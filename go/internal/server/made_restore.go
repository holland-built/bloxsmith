package server

import (
	"bytes"
	"encoding/json"
	"fmt"
	"net/http"
	"strconv"
	"strings"
	"time"

	"bloxsmith/internal/edit"
	"bloxsmith/internal/httpx"
	"bloxsmith/internal/rest"
	"bloxsmith/internal/runs"
)

const restoreNote = "It gets a new ID. Anything that pointed at the old one will not point at this one."

// Only these kinds have create builders. A saved copy is never a raw POST body.
var restoreFields = map[string]string{
	"dns_record":    "zone name_in_zone absolute_name_spec type rdata ttl comment tags disabled",
	"dns_zone":      "fqdn view comment tags disabled primary_type",
	"subnet":        "address cidr name comment tags space disabled",
	"address_block": "address cidr space comment tags",
	"dhcp_range":    "start end space comment tags disabled",
	"host":          "name comment tags auto_generate_records host_names",
}

func (d *Deps) madeRestore(w http.ResponseWriter, r *http.Request, b map[string]any) {
	kind, id, runID := anyStr(b["kind"]), anyStr(b["id"]), anyStr(b["run"])
	dry, validDry := b["dry"].(bool)
	path := "/api/ddi/v1/" + madeKinds[kind]
	label, newID := "", ""
	ok := false
	if validDry && !dry {
		defer func() {
			d.auditAppend("made-restore", httpx.Actor(r), map[string]any{"kind": kind, "old_id": id, "new_id": newID, "label": label, "path": path, "ok": ok})
		}()
	}
	refuse := func(status int, why string) { d.json(w, r, status, map[string]any{"ok": false, "error": why}) }
	if !d.roleGate(r, "operator") {
		refuse(403, "You do not have permission to restore things here.")
		return
	}
	if !validDry {
		refuse(400, "Choose a preview or a restore with dry set to true or false.")
		return
	}
	l := d.ledger()
	if l == nil {
		refuse(404, "The delete record was not found.")
		return
	}
	tenant, unknown := d.requestIdentity(r)
	if unknown != "" {
		refuse(409, "Bloxsmith cannot tell which account this belongs to.")
		return
	}
	run, found, err := l.Get(runID)
	if err != nil {
		refuse(500, "The delete record could not be read.")
		return
	}
	if !found {
		refuse(404, "The delete record was not found.")
		return
	}
	// Desk removals keep their maker source. A saved body plus the confirmed
	// Deleted object state below is the delete record, even on a maker run.
	if run.Tenant != tenant {
		refuse(409, "Only a recorded delete on this account can be restored.")
		return
	}
	var obj runs.Object
	found = false
	for _, o := range run.Objects {
		if o.Kind == kind && o.ID == id {
			obj = o
			found = true
			break
		}
	}
	if !found {
		refuse(404, "That item is not in this delete record.")
		return
	}
	label = obj.Label
	if len(obj.Before) == 0 {
		refuse(409, "This item was deleted before Bloxsmith kept a copy.")
		return
	}
	if obj.State != runs.Deleted {
		refuse(409, "This item was already restored, is being restored, or its delete was not confirmed. Nothing was created.")
		return
	}
	if _, supported := restoreFields[kind]; !supported {
		refuse(409, "Restoring this kind of item is not supported.")
		return
	}
	var saved map[string]any
	if json.Unmarshal(obj.Before, &saved) != nil || saved == nil {
		refuse(409, "The saved copy cannot be read.")
		return
	}
	cli := d.editFor(r)
	input, state, err := restoreInput(cli, kind, saved)
	if err != nil {
		refuse(409, err.Error())
		return
	}
	input["dry"] = true
	preview, status := restoreCreate(cli, kind, input)
	if !resultOK(preview) {
		d.json(w, r, status, preview)
		return
	}
	would := preview["would_create"]
	if kind == "dns_record" {
		would = preview["record"]
	}
	binding, _ := json.Marshal([]any{runID, obj.State, json.RawMessage(obj.Before), state, would})
	confirm := confirmCode(tenant, "restore:"+kind, id, string(binding), true)
	out := map[string]any{"ok": true, "dry_run": dry, "run": runID, "kind": kind, "old_id": id, "label": label, "path": path, "would_create": would, "note": restoreNote, "not_restored": restoreOmissions[kind]}
	if dry {
		out["confirm"] = confirm
		d.json(w, r, 200, out)
		return
	}
	if anyStr(b["confirm"]) != confirm {
		refuse(409, "It changed since the preview, or it was not checked first. Preview it again. Nothing was created.")
		return
	}
	// Claim under the ledger lock BEFORE the upstream write. Even an uncertain
	// response or a process restart must not let a second press create a duplicate.
	if err := l.Change(runID, func(x *runs.Run) error {
		if x.Tenant != tenant {
			return fmt.Errorf("the delete record changed")
		}
		for i := range x.Objects {
			o := &x.Objects[i]
			if o.Kind == kind && o.ID == id {
				if o.State != runs.Deleted || !bytes.Equal(o.Before, obj.Before) {
					return fmt.Errorf("already restored or changed")
				}
				o.State = "restored"
				o.Outcome = outcomeUnknown
				o.Error = "Restore started. Check Infoblox if no new ID is recorded."
				return nil
			}
		}
		return fmt.Errorf("item missing")
	}); err != nil {
		refuse(409, "This restore was already started or the saved record changed. Nothing was created.")
		return
	}
	input["dry"], input[edit.ChangeRefKey] = false, ctxRef(r)
	res, status := restoreCreate(cli, kind, input)
	key := "record"
	if kind != "dns_record" {
		key = cli.Resources()[kind].ResultKey
	}
	created, _ := res[key].(map[string]any)
	newID = anyStr(created["id"])
	if resultOK(res) && newID != "" {
		canonical, valid := canonicalID(kind, newID)
		if !valid || strings.EqualFold(canonical, id) {
			res = map[string]any{"ok": false, "error": "Infoblox did not return a new valid ID. Check it before doing anything else."}
			status = 502
		} else {
			newID = canonical
			ok = true
		}
	}
	if !ok {
		why := anyStr(res["error"])
		if why == "" {
			why = "Infoblox did not return a new ID. The restore may have happened. Check Infoblox before trying again."
		}
		_ = l.Change(runID, func(x *runs.Run) error {
			for i := range x.Objects {
				if x.Objects[i].Kind == kind && x.Objects[i].ID == id {
					x.Objects[i].Error = why
					// Only a definite refusal permits retry. A timeout (including
					// HTTP 408), 5xx or unreadable success may have created it.
					if status >= 400 && status < 500 && status != http.StatusRequestTimeout && !createdUnreadable(res) && !resultOK(res) {
						x.Objects[i].State = runs.Deleted
						x.Objects[i].Outcome = outcomeRefused
					} else {
						x.Objects[i].Outcome = outcomeUnknown
					}
				}
			}
			return nil
		})
		if status < 400 {
			status = 502
		}
		refuse(status, why)
		return
	}
	maker := runs.Run{ID: runs.NewID(time.Now()), Source: "restore", Job: "restore", Tenant: tenant, Title: "Restored " + label,
		Created: time.Now().UTC().Format(time.RFC3339), Status: runs.Built, Note: restoreNote,
		Objects: []runs.Object{{ID: newID, Kind: kind, Label: label, Look: lookOf(kind, created), State: runs.Created}}}
	if err := l.Add(maker); err != nil {
		ok = false
		refuse(500, "The item was restored as "+newID+", but its new record could not be saved. Check Infoblox.")
		return
	}
	if err := l.Change(runID, func(x *runs.Run) error {
		for i := range x.Objects {
			if x.Objects[i].Kind == kind && x.Objects[i].ID == id {
				x.Objects[i].NewID = newID
				x.Objects[i].Error, x.Objects[i].Outcome = "", ""
			}
		}
		return nil
	}); err != nil {
		ok = false
		refuse(500, "The item was restored as "+newID+", but the delete record could not be updated.")
		return
	}
	out["new_id"] = newID
	d.json(w, r, 200, out)
}

func restoreCreate(cli *edit.Client, kind string, input map[string]any) (map[string]any, int) {
	if kind == "dns_record" {
		return cli.DNSRecordCreate(input)
	}
	if kind == "subnet" {
		return cli.RestoreSubnet(input)
	}
	return cli.Resources()[kind].Create(input)
}

// Read every recorded parent and check the identity is free. Failed lookups
// refuse the restore; neither a preview nor an apply invents a missing parent.
func restoreInput(cli *edit.Client, kind string, saved map[string]any) (map[string]any, []any, error) {
	input := map[string]any{}
	for _, field := range strings.Fields(restoreFields[kind]) {
		if v, ok := saved[field]; ok {
			input[field] = v
		}
	}
	var state []any
	parent := func(kind, id, noun string) (map[string]any, error) {
		if id == "" {
			return nil, fmt.Errorf("The saved copy does not identify its %s.", noun)
		}
		p, err := edit.ObjectPath(kind, id)
		if err != nil {
			return nil, fmt.Errorf("The saved %s ID cannot be read.", noun)
		}
		body, status, err := cli.Rest.GetEx(p, nil)
		if status == 404 {
			return nil, fmt.Errorf("The %s no longer exists. Restore it separately first.", noun)
		}
		obj, _ := body.(map[string]any)
		if v, ok := obj["result"].(map[string]any); ok {
			obj = v
		}
		if err != nil || status != 200 || obj == nil || anyStr(obj["id"]) == "" {
			return nil, fmt.Errorf("The %s could not be checked. Nothing was created.", noun)
		}
		state = append(state, obj)
		return obj, nil
	}
	eq := func(k string, v any) (string, error) {
		if k == "cidr" {
			n, err := strconv.Atoi(fmt.Sprint(v))
			if err != nil || n < 0 || n > 128 {
				return "", fmt.Errorf("invalid network size")
			}
			return fmt.Sprintf("cidr==%d", n), nil
		}
		q, err := rest.CSPQ(fmt.Sprint(v))
		return k + `=="` + q + `"`, err
	}
	clash := func(path string, fields map[string]any) error {
		var terms []string
		for k, v := range fields {
			term, err := eq(k, v)
			if err != nil {
				return fmt.Errorf("The saved name or address cannot be checked.")
			}
			terms = append(terms, term)
		}
		rows, err := cli.Rest.GetStrict("/api/ddi/v1/"+path, map[string]string{"_filter": strings.Join(terms, " and "), "_limit": "1"})
		if err != nil {
			return fmt.Errorf("The name or address could not be checked. Nothing was created.")
		}
		if len(rows) > 0 {
			return fmt.Errorf("That name or address is already in use. Nothing was created.")
		}
		return nil
	}
	switch kind {
	case "dns_record":
		zone, err := parent("dns/auth_zone", anyStr(saved["zone"]), "DNS zone")
		if err != nil {
			return nil, nil, err
		}
		name := anyStr(saved["name_in_zone"])
		if _, present := saved["name_in_zone"]; !present {
			absolute := anyStr(saved["absolute_name_spec"])
			suffix := anyStr(zone["fqdn"])
			if absolute == "" || suffix == "" || !strings.HasSuffix(absolute, suffix) {
				return nil, nil, fmt.Errorf("The saved DNS name cannot be placed in its zone.")
			}
			name = strings.TrimSuffix(strings.TrimSuffix(absolute, suffix), ".")
		}
		input["zone_id"], input["name_in_zone"] = saved["zone"], name
		if name == "" {
			input["name_in_zone"] = "@"
		}
		value, err := restoreRecordValue(saved)
		if err != nil {
			return nil, nil, err
		}
		input["value"] = value
		wanted, err := edit.Rdata(strings.ToUpper(anyStr(saved["type"])), value)
		if err != nil {
			return nil, nil, err
		}
		zoneTerm, err := eq("zone", saved["zone"])
		if err != nil {
			return nil, nil, fmt.Errorf("The saved DNS zone cannot be checked.")
		}
		nameTerm, err := eq("name_in_zone", name)
		if err != nil {
			return nil, nil, fmt.Errorf("The saved DNS name cannot be checked.")
		}
		rows, err := cli.Rest.GetStrict("/api/ddi/v1/dns/record", map[string]string{"_filter": zoneTerm + " and " + nameTerm, "_limit": "1000"})
		if err != nil {
			return nil, nil, fmt.Errorf("The DNS name could not be checked. Nothing was created.")
		}
		for _, row := range rows {
			record, _ := row.(map[string]any)
			rdata, _ := record["rdata"].(map[string]any)
			if anyStr(record["type"]) == "" || rdata == nil {
				return nil, nil, fmt.Errorf("A record is already there, but its type or data could not be checked. Nothing was created.")
			}
			if strings.EqualFold(anyStr(record["type"]), anyStr(saved["type"])) && edit.SameRecordData(wanted, rdata) {
				return nil, nil, fmt.Errorf("That DNS record already exists with the same type and data. Nothing was created.")
			}
		}
	case "dns_zone":
		if anyStr(saved["primary_type"]) != "" && saved["primary_type"] != "cloud" {
			return nil, nil, fmt.Errorf("Only cloud DNS zones can be restored with this builder.")
		}
		if _, err := parent("dns/view", anyStr(saved["view"]), "DNS view"); err != nil {
			return nil, nil, err
		}
		if err := clash("dns/auth_zone", map[string]any{"fqdn": saved["fqdn"], "view": saved["view"]}); err != nil {
			return nil, nil, err
		}
	case "subnet", "address_block", "dhcp_range":
		if _, err := parent("ipam/ip_space", anyStr(saved["space"]), "IP space"); err != nil {
			return nil, nil, err
		}
		p := anyStr(saved["parent"])
		if kind == "subnet" && p == "" {
			p = anyStr(saved["block_id"])
		}
		if p != "" || kind == "subnet" {
			pk, noun := "ipam/address_block", "address block"
			if kind == "dhcp_range" {
				pk, noun = "ipam/subnet", "network"
			}
			if _, err := parent(pk, p, noun); err != nil {
				return nil, nil, err
			}
			if kind == "subnet" {
				input["block_id"] = p
			}
		}
		fields := map[string]any{"space": saved["space"], "address": saved["address"]}
		if kind != "dhcp_range" {
			fields["cidr"] = saved["cidr"]
		}
		if kind == "dhcp_range" {
			delete(fields, "address")
			fields["start"] = saved["start"]
		}
		if err := clash(madeKinds[kind], fields); err != nil {
			return nil, nil, err
		}
	case "host":
		rows, _ := saved["addresses"].([]any)
		addresses := []any{}
		if len(rows) == 0 {
			return nil, nil, fmt.Errorf("The saved host has no addresses.")
		}
		for _, row := range rows {
			a, _ := row.(map[string]any)
			if _, err := parent("ipam/ip_space", anyStr(a["space"]), "IP space"); err != nil {
				return nil, nil, err
			}
			addresses = append(addresses, map[string]any{"address": a["address"], "space": a["space"]})
		}
		input["addresses"] = addresses
		// Nested API read fields (ids, generated records) are not create inputs.
		if names, ok := saved["host_names"].([]any); ok {
			clean := []any{}
			for _, row := range names {
				m, _ := row.(map[string]any)
				if zone := anyStr(m["zone"]); zone != "" {
					if _, err := parent("dns/auth_zone", zone, "DNS zone"); err != nil {
						return nil, nil, err
					}
				}
				n := map[string]any{}
				for _, k := range []string{"name", "zone"} {
					if v, exists := m[k]; exists {
						n[k] = v
					}
				}
				if len(n) > 0 {
					clean = append(clean, n)
				}
			}
			input["host_names"] = clean
		}
		if err := clash("ipam/host", map[string]any{"name": saved["name"]}); err != nil {
			return nil, nil, err
		}
	}
	return input, state, nil
}

func restoreRecordValue(saved map[string]any) (string, error) {
	rd, _ := saved["rdata"].(map[string]any)
	fields := map[string]string{"A": "address", "AAAA": "address", "CNAME": "cname", "PTR": "dname", "NS": "dname", "DNAME": "target", "TXT": "text", "MX": "preference exchange", "SRV": "priority weight port target", "CAA": "flags tag value"}
	keys, ok := fields[strings.ToUpper(anyStr(saved["type"]))]
	if !ok {
		if subfields, ok := rd["subfields"].([]any); ok && len(subfields) == 1 {
			field, _ := subfields[0].(map[string]any)
			if field["type"] == "PRESENTATION" && anyStr(field["value"]) != "" {
				return anyStr(field["value"]), nil
			}
		}
		return "", fmt.Errorf("This DNS record type cannot be restored by the create builder.")
	}
	values := []string{}
	for _, key := range strings.Fields(keys) {
		v, present := rd[key]
		if !present {
			return "", fmt.Errorf("The saved DNS record is missing its value.")
		}
		values = append(values, fmt.Sprint(v))
	}
	value := strings.Join(values, " ")
	if strings.EqualFold(anyStr(saved["type"]), "TXT") {
		value = `"` + value + `"`
	}
	return value, nil
}
