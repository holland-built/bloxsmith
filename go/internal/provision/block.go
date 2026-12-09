package provision

import (
	"fmt"
	"net/netip"
	"sort"
	"strconv"
	"strings"

	"bloxsmith/internal/freecheck"
	"bloxsmith/internal/rest"
)

// BlockConfig is server.py's BlockConfig dataclass (1311).
type BlockConfig struct {
	Name      string
	IPSpace   string
	DryRun    bool
	ExtraTags M
	Blocks    []any // parsed block dicts (from parseBlocks)
	// ChangeRef is the ticket number the server checked; stamped on each block.
	ChangeRef string
}

// parseBlocks is _parse_blocks (server.py:1320): recursively normalize raw YAML
// block mappings, filling defaults.
//
// A non-mapping entry REFUSES the whole template rather than being skipped.
// Templates are operator-authored files, so a stray scalar or YAML null is a
// typo to fix, not data to route around. Skipping it meant a template listing
// three blocks provisioned two and reported success — and because the dry-run
// preview iterates this same parsed list, the preview under-reported
// identically, so an operator who checked first still could not see the missing
// block. Refusing here happens at config-build time, before any tenant call.
//
// Honest scope of the cost: this converts a silent partial success into a hard
// stop. An existing template carrying a stray YAML null that nobody noticed now
// blocks its next seeding run until someone edits the file. Nothing on a live
// tenant changes — this path only ever prevents runs, it never adds a write.
//
// path is the caller-facing position of raw ("address_blocks" at the top,
// "address_blocks[0].children" under recursion) so the error names the exact
// entry, in the same notation validateBlock already uses (template.go:406).
func parseBlocks(raw []any, path string) ([]any, error) {
	parsed := []any{}
	for i, r := range raw {
		at := fmt.Sprintf("%s[%d]", path, i)
		rm := asMap(r)
		if rm == nil {
			// pyRepr echoes the entry as it actually appears in the file — a
			// guessed or placeholder value here would send the operator to the
			// wrong line. pyRepr(nil) is the empty string though, which would
			// read as a blank value rather than an absent one, so a YAML null
			// (an empty list item) is named for what it is.
			got := pyRepr(r)
			if r == nil {
				got = "an empty entry (YAML null)"
			}
			return nil, perr("%s must be a mapping, got %s — fix the template; nothing was provisioned", at, got)
		}
		tags := M{}
		for k, v := range getMap(rm, "tags") {
			tags[k] = pyStr(v)
		}
		children, err := parseBlocks(getList(rm, "children"), at+".children")
		if err != nil {
			return nil, err
		}
		parsed = append(parsed, M{
			"address":     strings.TrimSpace(pyStr(rm["address"])),
			"cidr":        rm["cidr"],
			"region":      pyStr(rm["region"]),
			"environment": pyStr(rm["environment"]),
			"status":      resolve(nil, rm["status"], "available"),
			"location":    pyStr(rm["location"]),
			"comment":     pyStr(rm["comment"]),
			"tags":        tags,
			"children":    children,
		})
	}
	return parsed, nil
}

// TemplateToBlockConfig is template_to_block_config (server.py:1369).
func TemplateToBlockConfig(template, params M) (*BlockConfig, error) {
	name := resolve(params["name"], template["name"], "")
	ipSpace := resolve(params["ip_space"], template["ip_space"], defaultIPSpace)
	blocks, err := parseBlocks(getList(template, "address_blocks"), "address_blocks")
	if err != nil {
		return nil, err
	}
	if len(blocks) == 0 {
		return nil, perr("address_blocks (non-empty list) is required")
	}
	extraTags := M{}
	for k, v := range getMap(template, "tags") {
		extraTags[k] = pyStr(v)
	}
	return &BlockConfig{
		Name: name, IPSpace: ipSpace, DryRun: TruthyDry(params["dry"]),
		ExtraTags: extraTags, Blocks: blocks, ChangeRef: strings.TrimSpace(pyStr(params["change_ref"])),
	}, nil
}

// BlockProvisioner is server.py's BlockProvisioner (1385).
type BlockProvisioner struct {
	e         *Engine
	cfg       *BlockConfig
	emit      Emitter
	spaceID   string
	resilient bool

	// free is everything already in use, read by Provision before the first
	// block; each block is checked against it and added once made.
	free *freecheck.Snapshot
	// warnings is what overlaps a block only in another IP space: made
	// anyway, with this said under it.
	warnings []freecheck.Warning
}

func (e *Engine) NewBlockProvisioner(cfg *BlockConfig, emit Emitter) *BlockProvisioner {
	return &BlockProvisioner{e: e, cfg: cfg, emit: emit}
}

func (p *BlockProvisioner) blockTags(bdef M) M {
	tags := M{}
	for k, v := range p.cfg.ExtraTags {
		tags[k] = v
	}
	if p.cfg.Name != "" {
		tags["Template"] = p.cfg.Name
	}
	if !isFalsy(bdef["region"]) {
		tags["Region"] = pyStr(bdef["region"])
	}
	if !isFalsy(bdef["environment"]) {
		tags["Environment"] = pyStr(bdef["environment"])
	}
	if !isFalsy(bdef["status"]) {
		tags["Status"] = pyStr(bdef["status"])
	}
	if !isFalsy(bdef["location"]) {
		tags["Location"] = pyStr(bdef["location"])
	}
	for k, v := range getMap(bdef, "tags") {
		tags[k] = v
	}
	return tags
}

// exists takes the network n that createBlock already parsed, rather than
// re-reading bdef["address"], so the existence check names the SAME object the
// create names: createBlock POSTs networkAddr(n) (the masked network address,
// see ipNet in helpers.go), so a template written 10.0.1.5/24 creates 10.0.1.0.
// Filtering on the raw string looked for 10.0.1.5, never matched the block the
// previous run had created, and issued a duplicate create on a live tenant.
//
// Honest scope: this is a DELIBERATE divergence from the Python reference,
// which is not present in this repo and so could not be checked. It is taken
// anyway because the Go create path is internally inconsistent otherwise —
// every other participant (the POST body, the dry-run preview, the
// blocks_created bookkeeping) already uses the masked address. bdef is still
// read for the cidr term and both error messages. FindBlocksForRetag carried
// the same raw-address bug and has since been fixed the same way (finding B-F1).
func (p *BlockProvisioner) exists(bdef M, n *ipNetT) (bool, error) {
	space, err := cspq(p.spaceID)
	if err != nil {
		return false, err
	}
	addr, err := cspq(networkAddr(n))
	if err != nil {
		return false, err
	}
	cidr, _ := intCoerce(bdef["cidr"])
	results, err := p.e.Rest.GetStrict("/api/ddi/v1/ipam/address_block", map[string]string{
		"_filter": fmt.Sprintf(`space=="%s" and address=="%s" and cidr==%d`, space, addr, cidr)})
	if err != nil {
		return false, perrWrap(err, "could not check for existing address block %s/%d: %s", pyStr(bdef["address"]), cidr, upstreamPublic(err))
	}
	return len(results) > 0, nil
}

func (p *BlockProvisioner) createBlock(bdef M, parent *ipNetT, result M) error {
	cidr, ok := intCoerce(bdef["cidr"])
	if !ok {
		return perr("Invalid block %s/%s: cidr is not an integer", pyStr(bdef["address"]), pyStr(bdef["cidr"]))
	}
	n, err := ipNet(pyStr(bdef["address"]), cidr)
	if err != nil {
		return perr("Invalid block %s/%s: %s", pyStr(bdef["address"]), pyStr(bdef["cidr"]), err.Error())
	}
	if parent != nil && !isProperSubnet(n, parent) {
		return perr("Child %s is not contained within parent %s", cidrStr(n), cidrStr(parent))
	}

	tags := p.blockTags(bdef)
	mode := dryPrefix(p.cfg.DryRun)
	p.emit(M{"step": fmt.Sprintf("%sCreating address block %s  status=%s", mode, cidrStr(n), pyStr(bdef["status"]))})

	// Not only the same block (exists, below, skips that one): anything in
	// any IP space that overlaps it, except its own parent. Checked in the
	// preview too, so a preview never promises a block the live run refuses.
	pfx, _ := netip.ParsePrefix(cidrStr(n))
	var parentPfx netip.Prefix
	if parent != nil {
		parentPfx, _ = netip.ParsePrefix(cidrStr(parent))
	}
	clash := p.free.CheckPrefix(p.spaceID, pfx, parentPfx)
	same := p.free.Has(freecheck.KindBlock, p.spaceID, pfx)
	if !clash.Free && !same {
		appendTo(result, "skipped_picks", M{"candidate": pfx.String(), "reason": clash.Reason})
		return perr("Block %s is not free: %s", pfx, clash.Reason)
	}
	p.warnings = append(p.warnings, clash.Warnings...)
	p.free.Add(freecheck.Network(freecheck.KindBlock, p.spaceID, "", pfx))

	if p.cfg.DryRun {
		appendTo(result, "blocks_created", M{"address": networkAddr(n), "cidr": cidr,
			"id": "(dry-run)", "status": pyStr(bdef["status"])})
	} else {
		ex, err := p.exists(bdef, n)
		if err != nil {
			return err
		}
		if ex {
			p.emit(M{"step": fmt.Sprintf("  Already exists — skipping: %s", cidrStr(n))})
		} else {
			body := M{"address": networkAddr(n), "cidr": cidr, "space": p.spaceID,
				"comment": pyStr(bdef["comment"]), "tags": tags}
			stampRef(body, p.cfg.ChangeRef)
			resp, status, _ := p.e.Rest.Write("POST", "/api/ddi/v1/ipam/address_block", body, nil)
			if (status != 200 && status != 201) || resp == nil {
				return failedWrite("create block", cidrStr(n), status, resp)
			}
			block := asMap(asMap(resp)["result"])
			if block == nil {
				block = M{}
			}
			p.emit(M{"step": fmt.Sprintf("  Created block id=%s", pyStr(block["id"]))})
			bid := pyStr(block["id"])
			if bid == "" {
				// Status was 200/201, so this block IS on the customer's network.
				// Recorded as "" it fell into rollback's skip below and vanished:
				// no delete, no residual row, and an "outcome":"not_needed" report
				// saying there had been nothing to undo. See idUnknown in site.go
				// for why the marker has to be its own value rather than a blank.
				bid = idUnknown
				p.emit(M{"step": fmt.Sprintf("  Warning: address block %s was created in Infoblox but the "+
					"response carried no id — it cannot be rolled back automatically or found again by id",
					cidrStr(n))})
			}
			appendTo(result, "blocks_created", M{"address": networkAddr(n), "cidr": cidr,
				"id": bid, "status": pyStr(bdef["status"])})
		}
	}

	for _, child := range getList(bdef, "children") {
		if p.resilient {
			if err := p.createBlock(asMap(child), n, result); err != nil {
				p.emit(M{"step": fmt.Sprintf("  Skipping failed child block (%s) — continuing", err.Error())})
				appendTo(result, "failed", err.Error())
			}
		} else if err := p.createBlock(asMap(child), n, result); err != nil {
			return err
		}
	}
	return nil
}

// rollback deletes the blocks this run created, youngest first, tolerating a
// failed delete into a residual list instead of abandoning the rest.
//
// It returns a report of what it did — {outcome, attempted, deleted, residual} —
// because a residual list alone cannot tell "both blocks were deleted
// successfully" apart from "nothing was ever created": both produce an empty
// list. Cardinality is not a status, so the outcome word is explicit and is
// always present. Same shape and same reasoning as SiteProvisioner.rollback.
//
// It still writes result["rollback_residual"] as before; that write is the
// in-place side effect existing callers and tests read.
//
// The residual label is address/cidr. Unlike the site's subnet entries, a
// blocks_created entry genuinely carries both fields (createBlock records
// "address" and an int "cidr" on both the dry-run and the real branch), so the
// label names a real block rather than rendering a trailing slash over a key
// that was never written.
func (p *BlockProvisioner) rollback(result M) M {
	p.emit(M{"step": "Rolling back created address blocks…"})
	created := getList(result, "blocks_created")
	residual := []any{}
	attempted, deleted := 0, 0
	for i := len(created) - 1; i >= 0; i-- {
		block := asMap(created[i])
		blockID := pyStr(block["id"])
		label := fmt.Sprintf("%s/%s", pyStr(block["address"]), pyStr(block["cidr"]))
		// idUnknown is the one non-id that must not be skipped in silence: the
		// block is LIVE and this run put it there. There is no id to DELETE, so
		// reporting it is the only honest action left.
		if blockID == idUnknown {
			p.emit(M{"step": fmt.Sprintf("  Rollback: cannot delete block %s — it was created but the "+
				"response carried no id. It is still there; remove it by hand.", label)})
			residual = append(residual, M{
				"kind":   "address_block",
				"id":     "",
				"label":  label,
				"status": 0,
				"reason": "created in Infoblox but the create response carried no id, so rollback could not delete it",
			})
			continue
		}
		if blockID == "" || blockID == "(dry-run)" {
			continue
		}
		attempted++
		_, status, _ := p.e.Rest.Write("DELETE", "/api/ddi/v1/"+blockID, nil, nil)
		if status == 404 { // already gone, so it is not left behind
			deleted++
			continue
		}
		if !(status >= 200 && status < 300) || acceptedUnconfirmed(status) {
			p.emit(M{"step": rollbackDeleteStep("block", blockID, status)})
			residual = append(residual, M{
				"kind":    "address_block",
				"id":      blockID,
				"label":   label,
				"status":  status,
				"unknown": rest.UnclearFailure(status),
			})
			continue
		}
		deleted++
	}

	result["rollback_residual"] = residual
	if len(residual) > 0 {
		p.emit(M{"step": rollbackIncompleteStep(residual)})
	}

	return rollbackReport(attempted, deleted, residual)
}

// Provision is BlockProvisioner.provision (server.py:1466). resilient=true skips
// a failed subtree and keeps the rest (seed use); default is atomic with
// rollback-on-failure.
//
// On success it returns the full result map and a nil error, unchanged.
//
// On FAILURE it returns (M{"rollback": report}, err) — both non-nil, and the map
// carries the rollback report and NOTHING else. The internal `result` map is
// deliberately not exported on this path: `blocks_created` lists the ids
// rollback has just DELETEd, and the success HTTP path renders that same field
// as the run's created objects, so returning it on failure would present
// tombstones as live blocks.
//
// The report is always present on the failure path — {outcome, attempted,
// deleted, residual} — so no meaning is ever carried by a missing key. A record
// with no "rollback" key is a legacy entry, which is honest and permanently
// distinguishable. On a dry-run failure the outcome is "skipped_dry_run":
// rollback deliberately does not run, because a preview created nothing.
//
// The IP-space lookup failures ABOVE still `return nil, err`, deliberately and
// asymmetrically: they happen before the provisioning closure runs, so nothing
// has been created, no rollback is possible, and there is no report to carry.
// A fabricated "not_needed" report there would describe a rollback that never
// ran at all.
func (p *BlockProvisioner) Provision(resilient bool) (M, error) {
	p.resilient = resilient
	result := M{"name": p.cfg.Name, "ip_space": p.cfg.IPSpace,
		"blocks_created": []any{}, "failed": []any{}, "dry_run": p.cfg.DryRun}
	space, err := cspq(p.cfg.IPSpace)
	if err != nil {
		return nil, err
	}
	spaceResults, err := p.e.Rest.GetStrict("/api/ddi/v1/ipam/ip_space", map[string]string{
		"_filter": fmt.Sprintf(`name=="%s"`, space)})
	if err != nil {
		return nil, perrWrap(err, "could not read IP space %s: %s", p.cfg.IPSpace, upstreamPublic(err))
	}
	if len(spaceResults) == 0 {
		return nil, perr("IP space not found: %s", p.cfg.IPSpace)
	}
	p.spaceID = pyStr(asMap(spaceResults[0])["id"])
	// What is already in use, read before the first block, but only around
	// each top-level block of the template (in every IP space): their child
	// blocks lie inside them. Like the IP-space lookup above, a failure here
	// comes before anything is created, so there is no rollback report to
	// carry. A preview may reuse each read for PreviewTTL; the live run reads
	// afresh. A block whose address cannot be read is refused by createBlock.
	var reads []*freecheck.Snapshot
	for _, b := range p.cfg.Blocks {
		bdef := asMap(b)
		cidr, ok := intCoerce(bdef["cidr"])
		if !ok {
			continue
		}
		pfx, perr2 := netip.ParsePrefix(fmt.Sprintf("%s/%d", pyStr(bdef["address"]), cidr))
		if perr2 != nil {
			continue
		}
		snap, err := freecheck.ForPrefix(p.e.Rest, freecheck.All, p.cfg.DryRun, pfx)
		if err != nil {
			return nil, perr("%s", freecheck.Public(err))
		}
		reads = append(reads, snap)
	}
	free := freecheck.Merge(reads...)
	p.free = free
	result["checked"] = free.Counts.Map()
	result["skipped_picks"] = []any{}

	runErr := func() error {
		for _, b := range p.cfg.Blocks {
			if resilient {
				if err := p.createBlock(asMap(b), nil, result); err != nil {
					p.emit(M{"step": fmt.Sprintf("Skipping failed block subtree (%s) — continuing", err.Error())})
					appendTo(result, "failed", err.Error())
				}
			} else if err := p.createBlock(asMap(b), nil, result); err != nil {
				return err
			}
		}
		return nil
	}()
	result["warnings"] = freecheck.WarnList(p.warnings)
	result["checked"] = free.Counts.MapWith(p.warnings)
	if runErr != nil {
		report := M{"outcome": "skipped_dry_run", "attempted": 0, "deleted": 0, "residual": []any{}}
		if !p.cfg.DryRun {
			p.emit(M{"step": fmt.Sprintf("Block provisioning failed (%s) — initiating rollback", runErr.Error())})
			report = p.rollback(result)
			noteCreateInDoubt(report, runErr)
		}
		return M{"rollback": report}, runErr
	}
	return result, nil
}

// --- Block re-tag (server.py:2025) -------------------------------------------

// FindBlocksForRetag is _find_blocks_for_retag (server.py:2025).
func (e *Engine) FindBlocksForRetag(spaceID, template, address string, cidr any, site string) ([]any, error) {
	space, err := cspq(spaceID)
	if err != nil {
		return nil, err
	}
	params := map[string]string{"_filter": fmt.Sprintf(`space=="%s"`, space)}
	switch {
	case template != "":
		t, err := cspq(template)
		if err != nil {
			return nil, err
		}
		params["_tfilter"] = fmt.Sprintf(`Template=="%s"`, t)
	case site != "":
		s, err := cspq(site)
		if err != nil {
			return nil, err
		}
		params["_tfilter"] = fmt.Sprintf(`Site=="%s"`, s)
	// The address+cidr arm looks up a block by the address it is STORED at, and
	// createBlock stores the MASKED network address (networkAddr, see ipNet in
	// helpers.go): a block written 10.0.1.5/24 lives upstream as 10.0.1.0. So
	// the selector has to be masked the same way before it goes into the filter
	// — the raw caller string matched nothing and the retag silently changed
	// NOTHING while reporting success (finding B-F1, the same bug exists() had).
	//
	// Unlike exists(), which is handed a network createBlock already parsed,
	// this arm gets untrusted caller input and must parse it here. A parse
	// failure REFUSES rather than falling back to the raw address: the fallback
	// would restore the silent-no-op bug for exactly the inputs that trigger it,
	// and a retag that matches nothing is indistinguishable from a retag that
	// legitimately found nothing. Better to name the bad selector out loud.
	//
	// Honest scope: only this arm is masked. The template and site arms select
	// by tag and never name an address, so nothing there to mask.
	case address != "" && cidr != nil && pyStr(cidr) != "":
		c, ok := intCoerce(cidr)
		if !ok {
			return nil, perr("Invalid retag selector %s/%s: cidr is not an integer", address, pyStr(cidr))
		}
		n, err := ipNet(address, c)
		if err != nil {
			return nil, perr("Invalid retag selector %s/%d: %s", address, c, err.Error())
		}
		a, err := cspq(networkAddr(n))
		if err != nil {
			return nil, err
		}
		params["_filter"] += fmt.Sprintf(` and address=="%s" and cidr==%d`, a, c)
	default:
		return nil, perr("template, site, or address+cidr is required")
	}
	results, err := e.Rest.GetStrict("/api/ddi/v1/ipam/address_block", params)
	if err != nil {
		return nil, perrWrap(err, "could not read address blocks for retag: %s", upstreamPublic(err))
	}
	return results, nil
}

// RetagBlock is _retag_block (server.py:2041).
func (e *Engine) RetagBlock(block M, status string, dryRun bool) (M, error) {
	tags := M{}
	for k, v := range getMap(block, "tags") {
		tags[k] = v
	}
	tags["Status"] = status
	if status == "available" {
		tags["Site"] = "unassigned"
		tags["Location"] = ""
		tags["Provisioned"] = ""
		tags["Decommissioned"] = ""
	}
	addr := fmt.Sprintf("%s/%s", pyStr(block["address"]), pyStr(block["cidr"]))
	if !dryRun {
		_, httpStatus, _ := e.Rest.Write("PATCH", "/api/ddi/v1/"+pyStr(block["id"]), M{"tags": tags}, nil)
		if !(httpStatus >= 200 && httpStatus < 300) {
			return nil, failedWrite("retag block", addr, httpStatus)
		}
		// A PATCH may also answer 201 for done, as the Editor's updates accept.
		if httpStatus != 201 && acceptedUnconfirmed(httpStatus) {
			return M{"address": addr, "id": pyStr(block["id"]), "status": status, "unconfirmed": true,
				"http_status": httpStatus}, nil
		}
	}
	return M{"address": addr, "id": pyStr(block["id"]), "status": status}, nil
}

// --- Address-block decommission (server.py:2063) -----------------------------

// BlockDecommissioner is server.py's BlockDecommissioner (2063): deletes blocks
// tagged Template==<name>, deepest-child-first (highest cidr first).
type BlockDecommissioner struct {
	e       *Engine
	name    string
	ipSpace string
	dryRun  bool
	emit    Emitter
	spaceID string
	// unconfirmed lists deletes Infoblox accepted without saying they finished.
	unconfirmed []any
}

// Unconfirmed lists the deletes Infoblox accepted without saying they finished.
func (d *BlockDecommissioner) Unconfirmed() []any { return d.unconfirmed }

func (e *Engine) NewBlockDecommissioner(name, ipSpace string, dryRun bool, emit Emitter) *BlockDecommissioner {
	return &BlockDecommissioner{e: e, name: name, ipSpace: ipSpace, dryRun: dryRun, emit: emit}
}

func (d *BlockDecommissioner) findBlocks() ([]any, error) {
	space, err := cspq(d.spaceID)
	if err != nil {
		return nil, err
	}
	name, err := cspq(d.name)
	if err != nil {
		return nil, err
	}
	results, err := d.e.Rest.GetStrict("/api/ddi/v1/ipam/address_block", map[string]string{
		"_filter": fmt.Sprintf(`space=="%s"`, space), "_tfilter": fmt.Sprintf(`Template=="%s"`, name)})
	if err != nil {
		return nil, perrWrap(err, "could not read address blocks for template %s: %s", d.name, upstreamPublic(err))
	}
	return results, nil
}

// deleteBlocks returns the blocks it DELETEd so far even when it fails, plus how
// many deletes it attempted. Block teardown is fail-forward — there is no
// rollback — so a refusal on block 41 of 60 leaves 40 blocks genuinely gone from
// the tenant. Returning nil there discarded the only list of them: the caller's
// error names the block that SURVIVED, and nothing anywhere named the ones that
// did not. The site teardown's exec* helpers have always returned their partial
// list for this reason (decommission.go); this is the block counterpart.
//
// attempted is counted rather than derived from len(deleted)+1, so it stays true
// if the loop ever gains a skip.
func (d *BlockDecommissioner) deleteBlocks(blocks []any) (deleted []any, attempted int, err error) {
	ordered := append([]any{}, blocks...)
	sort.SliceStable(ordered, func(i, j int) bool {
		ci, _ := intCoerce(asMap(ordered[i])["cidr"])
		cj, _ := intCoerce(asMap(ordered[j])["cidr"])
		return ci > cj // highest cidr first (reverse)
	})
	deleted = []any{}
	mode := dryPrefix(d.dryRun)
	for _, b := range ordered {
		block := asMap(b)
		blockID := pyStr(block["id"])
		addr := fmt.Sprintf("%s/%s", pyStr(block["address"]), pyStr(block["cidr"]))
		status := pyStr(getMap(block, "tags")["Status"])
		d.emit(M{"step": fmt.Sprintf("%sDeleting block: %s  status=%s  id=%s", mode, addr, status, blockID)})
		if !d.dryRun {
			attempted++
			_, httpStatus, _ := d.e.Rest.Write("DELETE", "/api/ddi/v1/"+blockID, nil, nil)
			if !(httpStatus >= 200 && httpStatus < 300) {
				return deleted, attempted, failedWrite("delete block", addr, httpStatus)
			}
			if acceptedUnconfirmed(httpStatus) {
				noteUnconfirmed(&d.unconfirmed, d.emit, "delete block", addr, blockID, httpStatus)
				continue
			}
		}
		deleted = append(deleted, M{"address": addr, "id": blockID, "status": status})
	}
	return deleted, attempted, nil
}

// Decommission is BlockDecommissioner.decommission (server.py:2097).
//
// On success it returns the full result map and a nil error, unchanged.
//
// On a MID-DELETE FAILURE it returns (M{"incomplete": report}, err) — both
// non-nil, and the map carries the report and nothing else, exactly as
// BlockProvisioner.Provision does with M{"rollback": report}. Teardown is
// fail-forward, so that arm is reached with real address blocks already deleted
// from the tenant; the report is the only inventory of them. The failures ABOVE
// the delete loop (IP-space lookup, findBlocks, recordPlan) still return
// (nil, err) deliberately: they happen before the first DELETE, so nothing is
// gone and there is no inventory to carry.
func (d *BlockDecommissioner) Decommission() (M, error) {
	space, err := cspq(d.ipSpace)
	if err != nil {
		return nil, err
	}
	spaceResults, err := d.e.Rest.GetStrict("/api/ddi/v1/ipam/ip_space", map[string]string{
		"_filter": fmt.Sprintf(`name=="%s"`, space)})
	if err != nil {
		return nil, perrWrap(err, "could not read IP space %s: %s", d.ipSpace, upstreamPublic(err))
	}
	if len(spaceResults) == 0 {
		return nil, perr("IP space not found: %s", d.ipSpace)
	}
	d.spaceID = pyStr(asMap(spaceResults[0])["id"])
	blocks, err := d.findBlocks()
	if err != nil {
		return nil, err
	}

	// RECORD before the first delete, same rule and same seam as the site
	// teardown: the reads are done, nothing is gone yet, so this is the only
	// moment the full "before" state exists. A failure to record refuses.
	// See export.go.
	exportPath, err := d.recordPlan(blocks)
	if err != nil {
		return nil, err
	}

	deleted, attempted, err := d.deleteBlocks(blocks)
	if err != nil {
		// ONE canonical report object, returned verbatim to the caller AND
		// embedded verbatim in the emitted event, so the HTTP layer, the audit
		// log and the operator's stream can never disagree about what went.
		//
		// planned vs attempted vs deleted are three different numbers and all
		// three are needed: 60 blocks planned, 41 DELETEs issued, 40 succeeded
		// says the 41st is the one that refused and 19 were never touched.
		report := M{
			"outcome":        "incomplete",
			"failed_step":    "delete address blocks",
			"planned":        len(blocks),
			"attempted":      attempted,
			"deleted":        len(deleted),
			"blocks_deleted": deleted,
			"export_path":    exportPath,
		}
		if len(d.unconfirmed) > 0 {
			report["unconfirmed"] = d.unconfirmed
		}
		// Emitted for the SSE route (server/provision.go's seed-demo teardown),
		// which only ever sees the stream. Same grammar as the site teardown's
		// emitIncomplete — top-level incomplete/failed_step/error — so one SSE
		// consumer handles both teardowns.
		d.emit(M{
			"operation": "decommission-block", "template": d.name, "ip_space": d.ipSpace,
			"incomplete": true, "failed_step": "delete address blocks",
			"error": err.Error(), "report": report,
		})
		// Returned NON-NIL alongside the error, carrying the failure report and
		// nothing else — the same contract BlockProvisioner.Provision uses for
		// M{"rollback": report}. /api/teardown/block passes a no-op emitter, so
		// the returned map is the ONLY way that route can learn which blocks are
		// already gone.
		return M{"incomplete": report}, err
	}
	out := M{"name": d.name, "ip_space": d.ipSpace, "blocks_deleted": deleted, "dry_run": d.dryRun,
		"export_path": exportPath, "export_written": !d.dryRun}
	if len(d.unconfirmed) > 0 {
		out["unconfirmed"] = d.unconfirmed
	}
	return out, nil
}

// recordPlan writes the address blocks this teardown is about to delete. A dry
// run writes nothing and reports where the file would go — see the site
// decommissioner's recordPlan for why.
func (d *BlockDecommissioner) recordPlan(blocks []any) (string, error) {
	plan := M{
		"template":        d.name,
		"ip_space":        d.ipSpace,
		"dry_run":         d.dryRun,
		"ip_space_id":     d.spaceID,
		"address_blocks":  blocks,
		"counts":          M{"address_blocks": len(blocks)},
		"delete_order":    "highest cidr first (deepest child before its parent)",
		"restore_caution": "re-creating these must go parent-first, the reverse of the delete order recorded above",
	}

	if d.dryRun {
		if strings.TrimSpace(d.e.exportDir()) == "" {
			d.emit(M{"step": "[DRY-RUN] NO record of which address blocks would be deleted could be " +
				"written — no directory is configured for it. A real teardown would REFUSE for this reason."})
			return "", nil
		}
		path := d.e.Export.PlannedPath(exportKindBlock, d.name)
		d.emit(M{"step": fmt.Sprintf("[DRY-RUN] a real teardown would first write the address blocks it is "+
			"about to delete to: %s  (nothing written now — nothing is being deleted)", path)})
		return path, nil
	}

	path, err := d.e.Export.Write(exportKindBlock, d.name, plan)
	if err != nil {
		return "", err
	}
	d.emit(M{"step": fmt.Sprintf("Wrote the address blocks about to be deleted to: %s", path)})
	return path, nil
}

// --- shared small helpers ----------------------------------------------------

func dryPrefix(dry bool) string {
	if dry {
		return "[DRY-RUN] "
	}
	return ""
}

// appendTo appends v to the []any stored at result[key].
func appendTo(result M, key string, v any) {
	result[key] = append(getList(result, key), v)
}

// itoa is used where a query param must be a string.
func itoa(n int) string { return strconv.Itoa(n) }

// failedWrite is the error for a create, delete or retag that did not succeed.
// Only a clear refusal may say it failed. detail, when given, is the reply.
func failedWrite(action, what string, status int, detail ...any) *Error {
	if rest.UnclearFailure(status) {
		e := perr("No clear answer to %s %s (status %d), so it may or may not have happened. "+
			"Check it under Edit anything else on Automate before trying again", action, what, status)
		e.Unclear = true
		return e
	}
	if len(detail) > 0 {
		return perr("Failed to %s %s: status %d %v", action, what, status, detail[0])
	}
	return perr("Failed to %s %s: status %d", action, what, status)
}

// acceptedUnconfirmed is a 2xx on a delete or tag change that is not the plain
// "done" of a 200 or 204: Infoblox took the request but did not say it finished.
func acceptedUnconfirmed(status int) bool {
	return status > 200 && status < 300 && status != 204
}

// noteUnconfirmed logs and lists a delete with an acceptedUnconfirmed answer.
// The teardown carries on as it always did; the object is just not called gone.
func noteUnconfirmed(list *[]any, emit Emitter, action, label, id string, status int) {
	emit(M{"step": "  " + failedWrite(action, label, status).Msg})
	*list = append(*list, M{"action": action, "label": label, "id": id, "status": status})
}

// rollbackIncompleteStep is the log line for objects rollback left behind,
// counted by what Bloxsmith knows about each one.
func rollbackIncompleteStep(residual []any) string {
	unknown, refused, notSent := 0, 0, 0
	for _, r := range residual {
		m := asMap(r)
		st, _ := m["status"].(int)
		switch {
		case pyStr(m["reason"]) != "":
			notSent++
		case rest.UnclearFailure(st):
			unknown++
		default:
			refused++
		}
	}
	parts := []string{}
	if unknown > 0 {
		parts = append(parts, fmt.Sprintf("%d may or may not be deleted (no clear answer)", unknown))
	}
	if refused > 0 {
		parts = append(parts, fmt.Sprintf("%d refused by Infoblox", refused))
	}
	if notSent > 0 {
		parts = append(parts, fmt.Sprintf("%d never sent (no id)", notSent))
	}
	return fmt.Sprintf("  Rollback incomplete: %d object(s) not confirmed as deleted: %s", len(residual), strings.Join(parts, ", "))
}

// rollbackDeleteStep is the log line for a cleanup delete that did not succeed.
// Only a clear refusal may say the delete failed.
func rollbackDeleteStep(what, id string, status int) string {
	if rest.UnclearFailure(status) {
		return fmt.Sprintf("  Rollback: no clear answer deleting %s id=%s, so it may or may not be gone", what, id)
	}
	return fmt.Sprintf("  Rollback: failed to delete %s id=%s (status=%d)", what, id, status)
}
