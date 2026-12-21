package server

import (
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"fmt"
	"net/http"
	"reflect"
	"sort"
	"strings"
	"sync"
	"time"

	"bloxsmith/internal/edit"
	"bloxsmith/internal/httpx"
	"bloxsmith/internal/provision"
	"bloxsmith/internal/rest"
	"bloxsmith/internal/runs"
	"bloxsmith/internal/sse"
	"bloxsmith/internal/vault"
)

const zoneCopyLimit = 5000
const zoneCopyStreamPath = "/api/dns/zone-copy/stream"

type zoneCopyPlan struct {
	mu                                                          sync.Mutex
	at                                                          time.Time
	sourceID, sourceTag, destID, destTag, destTenant, destLabel string
	zone, view, fqdn, destZone, fingerprint                     string
	move, started, verified, removed                            bool
}

type zoneCopyRow struct {
	Type      string `json:"type"`
	Copy      int    `json:"copy"`
	Already   int    `json:"already"`
	NotCopied int    `json:"not_copied"`
}

type zoneCopyCheck struct {
	Rows        []zoneCopyRow    `json:"rows"`
	Clashes     []map[string]any `json:"clashes"`
	NotCopied   []map[string]any `json:"not_copied"`
	pending     []zoneRec
	already     int
	unsupported bool
}

func (d *Deps) registerZoneCopyRoutes(mux router) {
	mux.HandleFunc("GET /api/dns/zone-copy/targets", d.zoneCopyTargets)
	mux.HandleFunc("POST /api/dns/zone-copy/check", d.body(d.zoneCopyCheck))
	mux.HandleFunc("GET /api/dns/zone-copy/stream", d.zoneCopyRun)
	mux.HandleFunc("POST /api/dns/zone-copy/remove", d.body(d.zoneCopyRemove))
}

// destFor never changes the active account or consults its tile caches.
func (d *Deps) destFor(r *http.Request, tid string) (*rest.Client, string, string, error) {
	sourceID, unknown := d.requestIdentity(r)
	if unknown != "" {
		return nil, "", "", fmt.Errorf("%s", unknown)
	}
	source, auth := d.restFor(r).PinResolved()
	if auth == "" {
		return nil, "", "", fmt.Errorf("Unlock the vault first.")
	}
	sourceTenant := strings.SplitN(sourceID, "/", 2)[0]
	if tid == "" || tid == sourceTenant {
		label := "This account"
		if d.Vault != nil && d.Vault.LabelForTenantID(sourceTenant) != "" {
			label = d.Vault.LabelForTenantID(sourceTenant)
		}
		return source.PinTo(auth), sourceID, label, nil
	}
	if !strings.HasSuffix(sourceID, "/"+vault.NoSwitch) || !strings.HasPrefix(auth, "Token ") {
		return nil, "", "", fmt.Errorf("A portal account switch is active. Switch back to the API key before copying to another account.")
	}
	if d.Vault == nil {
		return nil, "", "", fmt.Errorf("The destination account is not saved.")
	}
	key, label, ok := d.Vault.KeyForTenant(tid)
	if !ok {
		return nil, "", "", fmt.Errorf("The destination account is unavailable. Unlock the vault and check again.")
	}
	return source.PinTo(key), vault.WriteID(tid, vault.NoSwitch), label, nil
}

func zoneCopyFail(d *Deps, w http.ResponseWriter, r *http.Request, err error) {
	d.json(w, r, 409, map[string]any{"ok": false, "error": err.Error()})
}

func (d *Deps) zoneCopyTargets(w http.ResponseWriter, r *http.Request) {
	if !d.roleGate(r, "operator") {
		d.json(w, r, 403, map[string]any{"ok": false, "error": "operator required"})
		return
	}
	cli, _, _, err := d.destFor(r, r.URL.Query().Get("tenant"))
	if err != nil {
		zoneCopyFail(d, w, r, err)
		return
	}
	views, err := cli.GetStrict("/api/ddi/v1/dns/view", map[string]string{"_fields": "id,name", "_limit": "10000"})
	if err != nil {
		zoneCopyFail(d, w, r, fmt.Errorf("The destination DNS views could not be read."))
		return
	}
	source, _ := d.requestIdentity(r)
	current := strings.SplitN(source, "/", 2)[0]
	tenants := []map[string]any{}
	if d.Vault != nil {
		saved, _ := d.Vault.Status("", false, nil)["tenants"].([]map[string]any)
		for _, t := range saved {
			tid := str(t, "id")
			id := vault.WriteID(tid, vault.NoSwitch)
			if tid == current {
				id = source
			}
			tenants = append(tenants, map[string]any{"id": tid, "label": t["label"], "current": tid == current, "writable": d.Vault.WriteAllowed(id), "needs_ref": d.Vault.RequireRef(id)})
		}
	}
	found := false
	for _, t := range tenants {
		if t["current"] == true {
			found = true
		}
	}
	if !found {
		tenants = append(tenants, map[string]any{"id": current, "label": "This account", "current": true, "writable": d.Vault != nil && d.Vault.WriteAllowed(source), "needs_ref": d.Vault != nil && d.Vault.RequireRef(source)})
	}
	d.json(w, r, 200, map[string]any{"ok": true, "tenants": tenants, "views": views})
}

func zoneCopyObject(c *rest.Client, id string) (map[string]any, error) {
	m, _, err := zoneCopyObjectVersion(c, id)
	return m, err
}

func zoneCopyObjectVersion(c *rest.Client, id string) (map[string]any, string, error) {
	body, status, version, err := c.GetETag("/api/ddi/v1/"+id, nil)
	if err != nil || status != 200 {
		return nil, "", fmt.Errorf("The zone or DNS view could not be read.")
	}
	m := getMap(body)
	if inner, ok := m["result"].(map[string]any); ok {
		m = inner
	}
	if str(m, "id") != id {
		return nil, "", fmt.Errorf("The zone or DNS view did not return its identity.")
	}
	return m, version, nil
}

func zoneCopyDestinationMatches(c *rest.Client, p *zoneCopyPlan) error {
	z, err := zoneCopyObject(c, p.destZone)
	if err != nil {
		return err
	}
	if str(z, "view") != p.view || !strings.EqualFold(strings.TrimSuffix(str(z, "fqdn"), "."), p.fqdn) || str(z, "primary_type") != "cloud" {
		return fmt.Errorf("The destination zone name, view or type changed. The original cannot be removed.")
	}
	return nil
}

func zoneCopyDestination(c *rest.Client, view, fqdn string) (string, error) {
	v, err := rest.CSPQ(view)
	if err != nil {
		return "", err
	}
	f, err := rest.CSPQ(fqdn)
	if err != nil {
		return "", err
	}
	zones, err := c.GetStrict("/api/ddi/v1/dns/auth_zone", map[string]string{"_filter": `view=="` + v + `" and fqdn=="` + f + `"`, "_limit": "2"})
	if err != nil {
		return "", fmt.Errorf("The destination zone list could not be read.")
	}
	if len(zones) > 1 {
		return "", fmt.Errorf("More than one destination zone matched. Check its name and view.")
	}
	if len(zones) == 0 {
		return "", nil
	}
	m := getMap(zones[0])
	id := str(m, "id")
	if !validZoneID(id) || str(m, "primary_type") != "cloud" {
		return "", fmt.Errorf("The destination must be a primary cloud DNS zone.")
	}
	return id, nil
}

func zoneCopyRead(c *rest.Client, id string) (zoneRead, error) {
	z := readZoneRecords(c, id)
	if z.failed || !z.complete {
		return z, fmt.Errorf("All records could not be read. Nothing can be verified until a complete read succeeds.")
	}
	if len(z.recs) > zoneCopyLimit {
		return z, fmt.Errorf("This zone has more than 5,000 records. Copy up to 5,000 records at a time.")
	}
	return z, nil
}

func zoneCopyFingerprint(zone map[string]any, recs []zoneRec) string {
	rows := make([]string, 0, len(recs))
	for _, rec := range recs {
		b, _ := json.Marshal(rec)
		rows = append(rows, string(b))
	}
	sort.Strings(rows)
	b, _ := json.Marshal([]any{zone, rows})
	sum := sha256.Sum256(b)
	return hex.EncodeToString(sum[:])
}

func zoneCopyName(n string) string {
	if n == "" || n == "@" {
		return "@"
	}
	return strings.ToLower(n)
}
func zoneCopyAllowed(rec zoneRec) (bool, string) {
	if rec.Type == "SOA" || rec.Type == "NS" && zoneCopyName(rec.Name) == "@" {
		return false, "The destination zone has its own SOA and name servers."
	}
	switch rec.Type {
	case "A", "AAAA", "CNAME", "PTR", "NS", "DNAME", "TXT", "MX", "SRV", "CAA":
		if len(rec.RData) == 0 {
			return false, "The record's data could not be read."
		}
		return true, ""
	default:
		return false, "This record type is not supported for copying (including DNSSEC records)."
	}
}

// Keep user tags, but never inherit the source's Bloxsmith ownership or change tracking.
// The copy gets its own made_by and, when required, change_ref tags.
func zoneCopyTags(tags map[string]any) map[string]any {
	out := map[string]any{}
	for k, v := range tags {
		if k == edit.MadeTagKey || k == edit.ChangeRefKey || strings.HasPrefix(k, "bloxsmith_") || k == "managed_by" && v == "bloxsmith" {
			continue
		}
		out[k] = v
	}
	return out
}

func zoneCopySame(a, b zoneRec) bool {
	return zoneCopyName(a.Name) == zoneCopyName(b.Name) && a.Type == b.Type && edit.SameRecordData(a.RData, b.RData) && fmt.Sprint(a.TTL) == fmt.Sprint(b.TTL) && a.Disabled == b.Disabled && a.Comment == b.Comment && reflect.DeepEqual(zoneCopyTags(a.Tags), zoneCopyTags(b.Tags))
}

func zoneCopyCompare(source, dest []zoneRec) zoneCopyCheck {
	out := zoneCopyCheck{Rows: []zoneCopyRow{}, Clashes: []map[string]any{}, NotCopied: []map[string]any{}, pending: []zoneRec{}}
	groups := map[string]*zoneCopyRow{}
	used := make([]bool, len(dest))
	for _, rec := range source {
		row := groups[rec.Type]
		if row == nil {
			row = &zoneCopyRow{Type: rec.Type}
			groups[rec.Type] = row
		}
		allowed, why := zoneCopyAllowed(rec)
		if !allowed {
			row.NotCopied++
			out.NotCopied = append(out.NotCopied, map[string]any{"name": zoneCopyName(rec.Name), "type": rec.Type, "why": why})
			if rec.Type != "SOA" && !(rec.Type == "NS" && zoneCopyName(rec.Name) == "@") {
				out.unsupported = true
			}
			continue
		}
		match := -1
		sameName := []zoneRec{}
		for i, there := range dest {
			if zoneCopyName(rec.Name) == zoneCopyName(there.Name) && rec.Type == there.Type {
				sameName = append(sameName, there)
				if !used[i] && zoneCopySame(rec, there) {
					match = i
					break
				}
			}
		}
		if match >= 0 {
			used[match] = true
			row.Already++
			out.already++
			continue
		}
		if len(sameName) > 0 {
			row.NotCopied++
			why := "Already there with different data, TTL or disabled state. It will be left alone."
			for _, there := range sameName {
				fields := []string{}
				if rec.Comment != there.Comment {
					fields = append(fields, "comment")
				}
				if !reflect.DeepEqual(zoneCopyTags(rec.Tags), zoneCopyTags(there.Tags)) {
					fields = append(fields, "tags")
				}
				if len(fields) > 0 {
					why = "Already there with different " + strings.Join(fields, " and ") + ". It will be left alone."
					break
				}
			}
			out.Clashes = append(out.Clashes, map[string]any{"name": zoneCopyName(rec.Name), "type": rec.Type, "here": rec.RData, "there": sameName, "why": why})
			continue
		}
		row.Copy++
		out.pending = append(out.pending, rec)
	}
	keys := []string{}
	// A matching value does not hide extra, different values in the same set.
	for i, rec := range dest {
		if used[i] {
			continue
		}
		allowed, _ := zoneCopyAllowed(rec)
		if !allowed {
			continue
		}
		for _, here := range source {
			if zoneCopyName(here.Name) != zoneCopyName(rec.Name) || here.Type != rec.Type {
				continue
			}
			found := false
			for _, clash := range out.Clashes {
				if clash["name"] == zoneCopyName(rec.Name) && clash["type"] == rec.Type {
					found = true
					break
				}
			}
			if !found {
				out.Clashes = append(out.Clashes, map[string]any{"name": zoneCopyName(rec.Name), "type": rec.Type, "here": here.RData, "there": rec.RData, "why": "The destination has extra data at the same name and type. It will be left alone."})
			}
			break
		}
	}
	for k := range groups {
		keys = append(keys, k)
	}
	sort.Strings(keys)
	for _, k := range keys {
		out.Rows = append(out.Rows, *groups[k])
	}
	out.NotCopied = append(out.NotCopied, map[string]any{"name": "Zone settings", "type": "Settings", "why": "DNSSEC settings, primaries, access rules and name-server groups are not copied. The destination DNS view must already exist."})
	return out
}

func (d *Deps) zoneCopyCheck(w http.ResponseWriter, r *http.Request, b map[string]any) {
	if !d.roleGate(r, "operator") {
		d.json(w, r, 403, map[string]any{"ok": false, "error": "operator required"})
		return
	}
	source, auth := d.restFor(r).PinResolved()
	source = source.PinTo(auth)
	sourceID, unknown := d.requestIdentity(r)
	if unknown != "" {
		zoneCopyFail(d, w, r, fmt.Errorf("%s", unknown))
		return
	}
	zone, view := str(b, "zone_id"), str(b, "dest_view")
	if !validZoneID(zone) {
		zoneCopyFail(d, w, r, fmt.Errorf("Choose a primary DNS zone."))
		return
	}
	if path, err := edit.ObjectPath("dns/view", view); err != nil || path != "/api/ddi/v1/"+view {
		zoneCopyFail(d, w, r, fmt.Errorf("Choose an existing destination DNS view."))
		return
	}
	dest, destID, label, err := d.destFor(r, str(b, "dest_tenant"))
	if err != nil {
		zoneCopyFail(d, w, r, err)
		return
	}
	metadata, err := zoneCopyObject(source, zone)
	if err != nil {
		zoneCopyFail(d, w, r, err)
		return
	}
	if str(metadata, "primary_type") != "cloud" {
		zoneCopyFail(d, w, r, fmt.Errorf("Only primary cloud DNS zones can be copied."))
		return
	}
	fqdn := strings.TrimSuffix(strings.TrimSpace(str(b, "dest_fqdn")), ".")
	if fqdn == "" {
		fqdn = strings.TrimSuffix(str(metadata, "fqdn"), ".")
	}
	if fqdn == "" || len(fqdn) > 253 || strings.ContainsAny(fqdn, " /\\\"\n\r\t") {
		zoneCopyFail(d, w, r, fmt.Errorf("Enter a valid destination zone name."))
		return
	}
	if _, err = zoneCopyObject(dest, view); err != nil {
		zoneCopyFail(d, w, r, err)
		return
	}
	destZone, err := zoneCopyDestination(dest, view, fqdn)
	if err != nil {
		zoneCopyFail(d, w, r, err)
		return
	}
	if destZone == zone || destID == sourceID && view == str(metadata, "view") && strings.EqualFold(fqdn, strings.TrimSuffix(str(metadata, "fqdn"), ".")) {
		zoneCopyFail(d, w, r, fmt.Errorf("Choose a different DNS view or zone name."))
		return
	}
	a, err := zoneCopyRead(source, zone)
	if err != nil {
		zoneCopyFail(d, w, r, err)
		return
	}
	var z zoneRead
	if destZone != "" {
		z, err = zoneCopyRead(dest, destZone)
		if err != nil {
			zoneCopyFail(d, w, r, err)
			return
		}
	}
	check := zoneCopyCompare(a.recs, z.recs)
	p := &zoneCopyPlan{at: time.Now(), sourceID: sourceID, sourceTag: source.TenantTag(), destID: destID, destTag: dest.TenantTag(), destTenant: strings.SplitN(destID, "/", 2)[0], destLabel: label, zone: zone, view: view, fqdn: fqdn, destZone: destZone, fingerprint: zoneCopyFingerprint(metadata, a.recs), move: b["move"] == true}
	dropExpiredZoneCopies(&d.zoneCopies)
	id := newLabPreviewID()
	d.zoneCopies.Store(id, p)
	d.json(w, r, 200, map[string]any{"ok": true, "plan_id": id, "expires": p.at.Add(previewLife).UTC().Format(time.RFC3339), "rows": check.Rows, "clashes": check.Clashes, "not_copied": check.NotCopied, "dest": map[string]any{"label": label, "view": view, "zone_exists": destZone != ""}})
}

func (d *Deps) zoneCopyLoad(r *http.Request, id string) (*zoneCopyPlan, error) {
	raw, ok := d.zoneCopies.Load(id)
	if !ok {
		return nil, fmt.Errorf("That check is out of date. Check the zone again.")
	}
	p := raw.(*zoneCopyPlan)
	source, unknown := d.requestIdentity(r)
	p.mu.Lock()
	defer p.mu.Unlock()
	if unknown != "" || p.sourceID != source || p.sourceTag != d.restFor(r).TenantTag() || time.Since(p.at) > previewLife {
		return nil, fmt.Errorf("That check is out of date or belongs to another account. Check the zone again.")
	}
	return p, nil
}

// Only this exact stream targets a tenant other than the request's source.
func (d *Deps) writeTarget(r *http.Request, path string) (string, string) {
	if path != zoneCopyStreamPath {
		return d.requestIdentity(r)
	}
	p, err := d.zoneCopyLoad(r, r.URL.Query().Get("plan"))
	if err != nil {
		return "", err.Error()
	}
	return p.destID, ""
}

func (d *Deps) zoneCopyMay(r *http.Request, id string) error {
	if !d.roleGate(r, "operator") {
		return fmt.Errorf("operator required")
	}
	if d.Vault == nil || !d.Vault.WriteAllowed(id) {
		return fmt.Errorf("This account is look only. Turn on Allow changes in Settings and check again.")
	}
	if d.Vault.RequireRef(id) {
		if _, ok := refFrom(r); !ok {
			return fmt.Errorf("A change reference is required. Check again with a change reference.")
		}
	}
	return nil
}

func (d *Deps) zoneCopyRun(w http.ResponseWriter, r *http.Request) {
	if !d.roleGate(r, "operator") {
		d.json(w, r, 403, map[string]any{"ok": false, "error": "operator required"})
		return
	}
	p, err := d.zoneCopyLoad(r, r.URL.Query().Get("plan"))
	if err != nil {
		zoneCopyFail(d, w, r, err)
		return
	}
	dest, id, _, err := d.destFor(r, p.destTenant)
	if err != nil {
		zoneCopyFail(d, w, r, err)
		return
	}
	if id != p.destID || dest.TenantTag() != p.destTag {
		zoneCopyFail(d, w, r, fmt.Errorf("The destination connection changed. Check again."))
		return
	}
	p.mu.Lock()
	if p.started {
		p.mu.Unlock()
		zoneCopyFail(d, w, r, fmt.Errorf("This copy has already started. Check its result before trying again."))
		return
	}
	p.started = true
	p.mu.Unlock()
	d.stream(w, r, "operator", func(emit sse.Emit) { d.zoneCopyExecute(r, p, dest, emit) })
}

func (d *Deps) zoneCopyExecute(r *http.Request, p *zoneCopyPlan, dest *rest.Client, emit sse.Emit) {
	source, auth := d.restFor(r).PinResolved()
	source = source.PinTo(auth)
	failed := []string{}
	differences := []string{}
	made, already := 0, 0
	runID := ""
	verified := false
	defer func() {
		if runID != "" {
			err := d.ledger().Change(runID, func(run *runs.Run) error {
				run.Status = runs.Built
				if len(failed) > 0 || !verified {
					run.Status = runs.Failed
				}
				run.Error = strings.Join(append(append([]string{}, failed...), differences...), " ")
				return nil
			})
			if err != nil {
				failed = append(failed, "The final result could not be saved.")
				verified = false
			}
		}
		p.mu.Lock()
		p.verified = verified
		p.at = time.Now()
		p.mu.Unlock()
		d.auditAppend("zone-copy", httpx.Actor(r), map[string]any{"run_id": runID, "tenant": p.destID, "made": made, "verified": verified, "failed": failed})
		emit(map[string]any{"ok": len(failed) == 0, "run_id": runID, "made": made, "already": already, "failed": failed, "verified": verified, "differences": differences, "undo_hint": "Switch to " + p.destLabel + " to undo what was made, under Made in Bloxsmith."})
	}()
	metadata, err := zoneCopyObject(source, p.zone)
	if err != nil {
		failed = append(failed, err.Error())
		return
	}
	a, err := zoneCopyRead(source, p.zone)
	if err != nil {
		failed = append(failed, err.Error())
		return
	}
	if zoneCopyFingerprint(metadata, a.recs) != p.fingerprint {
		failed = append(failed, "The source zone changed since Check. Check again before copying.")
		return
	}
	destZone, err := zoneCopyDestination(dest, p.view, p.fqdn)
	if err != nil {
		failed = append(failed, err.Error())
		return
	}
	if destZone != p.destZone {
		failed = append(failed, "The destination zone changed since Check. Check again before copying.")
		return
	}
	var b zoneRead
	if destZone != "" {
		b, err = zoneCopyRead(dest, destZone)
		if err != nil {
			failed = append(failed, err.Error())
			return
		}
	}
	check := zoneCopyCompare(a.recs, b.recs)
	already = check.already
	if len(check.Clashes) > 0 {
		differences = append(differences, "Records already there with different data, TTL, disabled state, comment or tags were left alone. The original cannot be removed.")
	}
	if check.unsupported {
		differences = append(differences, "Some user records could not be copied. The original cannot be removed.")
	}
	ledger := d.ledger()
	if ledger == nil {
		failed = append(failed, "There is no local record of changes. Copy was not started.")
		return
	}
	run := runs.Run{ID: runs.NewID(time.Now()), Job: "zone-copy", Title: "Copy " + p.fqdn, Source: "dns", Tenant: p.destID, Created: time.Now().UTC().Format(time.RFC3339), Status: runs.Building, Objects: []runs.Object{}}
	if err := ledger.Add(run); err != nil {
		failed = append(failed, "The record of changes could not be saved. Copy was not started.")
		return
	}
	runID = run.ID
	save := func(kind, id, label string) bool {
		made++
		if err := ledger.Change(runID, func(run *runs.Run) error {
			run.Objects = append(run.Objects, runs.Object{ID: id, Kind: kind, Label: label, State: runs.Created})
			return nil
		}); err != nil {
			failed = append(failed, "An object was made but its record could not be saved. Copy stopped; check the destination.")
			return false
		}
		return true
	}
	create := func(path string, body map[string]any) (string, bool) {
		if err := d.zoneCopyMay(r, p.destID); err != nil {
			failed = append(failed, err.Error())
			return "", false
		}
		comment := body["comment"]
		provision.StampRef(body, ctxRef(r))
		if path == "/api/ddi/v1/dns/record" {
			// Preserve the record's comment verbatim; the new reference stays in tags.
			body["comment"] = comment
		}
		tags := map[string]any{}
		if existing, ok := body["tags"].(map[string]any); ok {
			for k, v := range existing {
				tags[k] = v
			}
		}
		tags[edit.MadeTagKey] = edit.MadeTagValue
		body["tags"] = tags
		result, status, err := dest.Write("POST", path, body, nil)
		if err != nil || rest.NoClearAnswer(status) {
			failed = append(failed, rest.OutcomeUnknown)
			return "", false
		}
		if status < 200 || status >= 300 {
			failed = append(failed, fmt.Sprintf("%s %s was refused (status %d).", body["name_in_zone"], body["type"], status))
			return "", true
		}
		obj := getMap(result)
		if inner, ok := obj["result"].(map[string]any); ok {
			obj = inner
		}
		id := str(obj, "id")
		kind := "dns/record"
		if strings.HasSuffix(path, "auth_zone") {
			kind = "dns/auth_zone"
		}
		if _, err := edit.ObjectPath(kind, id); err != nil || !strings.HasPrefix(id, kind+"/") {
			failed = append(failed, rest.OutcomeUnknown)
			return "", false
		}
		return id, true
	}
	if destZone == "" {
		var proceed bool
		destZone, proceed = create("/api/ddi/v1/dns/auth_zone", map[string]any{"fqdn": p.fqdn, "view": p.view, "primary_type": "cloud"})
		if !proceed || destZone == "" {
			return
		}
		if !save("dns_zone", destZone, p.fqdn) {
			return
		}
		p.destZone = destZone
	}
	for i, rec := range check.pending {
		body := map[string]any{"zone": destZone, "name_in_zone": rec.Name, "type": rec.Type, "rdata": rec.RData, "disabled": rec.Disabled, "tags": zoneCopyTags(rec.Tags), "comment": rec.Comment}
		if rec.Name == "@" {
			body["name_in_zone"] = ""
		}
		if rec.TTL != nil {
			body["ttl"] = rec.TTL
		}
		id, proceed := create("/api/ddi/v1/dns/record", body)
		if id != "" && !save("dns_record", id, zoneCopyName(rec.Name)+" "+rec.Type) {
			return
		}
		emit(map[string]any{"done": i + 1, "total": len(check.pending), "label": zoneCopyName(rec.Name) + " " + rec.Type, "state": "copying"})
		if !proceed {
			return
		}
	}
	a, err = zoneCopyRead(source, p.zone)
	if err != nil {
		differences = append(differences, err.Error())
		return
	}
	metadata, err = zoneCopyObject(source, p.zone)
	if err != nil {
		differences = append(differences, err.Error())
		return
	}
	if zoneCopyFingerprint(metadata, a.recs) != p.fingerprint {
		differences = append(differences, "The source zone changed during the copy. The original cannot be removed.")
		return
	}
	b, err = zoneCopyRead(dest, destZone)
	if err != nil {
		differences = append(differences, err.Error())
		return
	}
	if err := zoneCopyDestinationMatches(dest, p); err != nil {
		differences = append(differences, err.Error())
		return
	}
	verifiedCheck := zoneCopyCompare(a.recs, b.recs)
	if len(verifiedCheck.pending) > 0 || len(verifiedCheck.Clashes) > 0 || verifiedCheck.unsupported {
		differences = append(differences, "Read back did not match all source records. The original cannot be removed.")
	}
	verified = len(failed) == 0 && len(differences) == 0
}

func (d *Deps) zoneCopyRemove(w http.ResponseWriter, r *http.Request, b map[string]any) {
	p, err := d.zoneCopyLoad(r, str(b, "plan_id"))
	if err != nil {
		zoneCopyFail(d, w, r, err)
		return
	}
	p.mu.Lock()
	defer p.mu.Unlock()
	if !p.move || !p.verified || p.removed {
		zoneCopyFail(d, w, r, fmt.Errorf("The original can only be removed after a move was read back and matched."))
		return
	}
	dry, ok := b["dry"].(bool)
	if !ok {
		zoneCopyFail(d, w, r, fmt.Errorf("Check the removal before applying it."))
		return
	}
	source, auth := d.restFor(r).PinResolved()
	source = source.PinTo(auth)
	metadata, err := zoneCopyObject(source, p.zone)
	if err != nil {
		zoneCopyFail(d, w, r, err)
		return
	}
	a, err := zoneCopyRead(source, p.zone)
	if err != nil {
		zoneCopyFail(d, w, r, err)
		return
	}
	if zoneCopyFingerprint(metadata, a.recs) != p.fingerprint {
		p.verified = false
		zoneCopyFail(d, w, r, fmt.Errorf("The source zone changed after verification. Nothing was removed. Check and copy again."))
		return
	}
	dest, id, _, err := d.destFor(r, p.destTenant)
	if err != nil || id != p.destID || dest.TenantTag() != p.destTag {
		zoneCopyFail(d, w, r, fmt.Errorf("The destination connection changed. Nothing was removed."))
		return
	}
	if err := zoneCopyDestinationMatches(dest, p); err != nil {
		p.verified = false
		zoneCopyFail(d, w, r, err)
		return
	}
	z, err := zoneCopyRead(dest, p.destZone)
	if err != nil {
		zoneCopyFail(d, w, r, err)
		return
	}
	check := zoneCopyCompare(a.recs, z.recs)
	if len(check.pending) > 0 || len(check.Clashes) > 0 || check.unsupported {
		p.verified = false
		zoneCopyFail(d, w, r, fmt.Errorf("The destination no longer matches. Nothing was removed."))
		return
	}
	plan := []map[string]any{}
	for _, rec := range a.recs {
		plan = append(plan, map[string]any{"kind": "dns_record", "id": rec.ID, "label": zoneCopyName(rec.Name) + " " + rec.Type})
	}
	plan = append(plan, map[string]any{"kind": "dns_zone", "id": p.zone, "label": str(metadata, "fqdn")})
	if dry {
		d.json(w, r, 200, map[string]any{"ok": true, "dry_run": true, "plan": plan, "cannot_undo": true, "message": "This removes the original zone and its records. It cannot be undone here."})
		return
	}
	if err := d.zoneCopyMay(r, p.sourceID); err != nil {
		zoneCopyFail(d, w, r, err)
		return
	}
	// Destination checks can take minutes. Re-read the original at the last
	// possible point, and carry its version to the delete when the API gives one.
	a, err = zoneCopyRead(source, p.zone)
	if err != nil {
		zoneCopyFail(d, w, r, err)
		return
	}
	metadata, version, err := zoneCopyObjectVersion(source, p.zone)
	if err != nil {
		zoneCopyFail(d, w, r, err)
		return
	}
	if zoneCopyFingerprint(metadata, a.recs) != p.fingerprint {
		p.verified = false
		zoneCopyFail(d, w, r, fmt.Errorf("The source zone changed during the removal check. Nothing was removed."))
		return
	}
	ledger := d.ledger()
	if ledger == nil {
		zoneCopyFail(d, w, r, fmt.Errorf("The deletion cannot be recorded. Nothing was removed."))
		return
	}
	run := runs.Run{ID: runs.NewID(time.Now()), Job: "zone-copy-remove", Title: "Remove original " + str(metadata, "fqdn"), Source: "delete", Tenant: p.sourceID, Created: time.Now().UTC().Format(time.RFC3339), Status: runs.Removing, Note: "Whole-zone removal cannot be undone here.", Objects: []runs.Object{{ID: p.zone, Kind: "dns_zone", Label: str(metadata, "fqdn"), State: runs.Error}}}
	if err := ledger.Add(run); err != nil {
		zoneCopyFail(d, w, r, fmt.Errorf("The deletion cannot be recorded. Nothing was removed."))
		return
	}
	// Removing the zone is the existing zone-delete operation. No restore copy is
	// offered: the existing restore builder explicitly excludes its records.
	_, status, writeErr := source.WriteIfMatch("DELETE", "/api/ddi/v1/"+p.zone, nil, nil, version)
	success := writeErr == nil && (status == 200 || status == 204)
	message := "The original zone was removed."
	if !success {
		message = "Infoblox refused to remove the original zone."
		if writeErr != nil || rest.NoClearAnswer(status) {
			message = rest.OutcomeUnknown
		}
	}
	saveErr := ledger.Change(run.ID, func(run *runs.Run) error {
		run.Status = runs.RemoveFailed
		run.Error = message
		if success {
			run.Status = runs.Removed
			run.Error = ""
			run.Objects[0].State = runs.Deleted
		}
		return nil
	})
	p.removed = true // never retry an ambiguous delete from this plan
	d.auditAppend("zone-copy-remove", httpx.Actor(r), map[string]any{"run_id": run.ID, "tenant": p.sourceID, "zone": p.zone, "ok": success})
	if saveErr != nil {
		success = false
		message += " The result could not be saved locally."
	}
	code := 200
	if !success {
		code = 409
	}
	d.json(w, r, code, map[string]any{"ok": success, "removed": success, "message": message, "error": func() string {
		if !success {
			return message
		}
		return ""
	}()})
}

// dropExpiredZoneCopies drops expired previews, including their fingerprints.
// A plan whose lock is held is busy (a copy or a removal can hold it for
// minutes), so it is skipped and looked at again on a later check: waiting
// for it would stall every other user's Check.
func dropExpiredZoneCopies(m *sync.Map) {
	m.Range(func(k, v any) bool {
		old := v.(*zoneCopyPlan)
		if !old.mu.TryLock() {
			return true
		}
		expired := time.Since(old.at) > previewLife
		old.mu.Unlock()
		if expired {
			m.Delete(k)
		}
		return true
	})
}
