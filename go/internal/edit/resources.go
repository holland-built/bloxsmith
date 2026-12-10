package edit

import (
	"errors"
	"fmt"
	"net/netip"
	"strconv"
	"strings"

	"bloxsmith/internal/freecheck"
	"bloxsmith/internal/rest"
)

// The Cloud Resource Editor create/update builders (server.py:697-1004). Thin
// single-resource writes for the five types not covered by /api/dns/records or
// /api/selfservice/allocate. Delete is uniform (DELETE /api/ddi/v1/{id}) and
// lives in the route layer, not here.

// MadeTagKey and MadeTagValue are the tag Bloxsmith puts on what it creates,
// where Infoblox allows tags, so the Portal shows who made it. A label only:
// the record of exact ids (internal/runs) decides what Bloxsmith made, because
// Infoblox can pass tags down from a parent.
const (
	MadeTagKey   = "made_by"
	MadeTagValue = "bloxsmith"
)

// withMadeTag is tags plus the made_by tag, as a new map. Added at the live
// write only, so a Preview shows exactly what the person asked for.
func withMadeTag(tags any) M {
	out := M{}
	for k, v := range asMap(tags) {
		out[k] = v
	}
	out[MadeTagKey] = MadeTagValue
	return out
}

// tagsOf returns body["tags"] as a JSON object (nil-safe), matching Python's
// `body.get("tags") or {}`.
func tagsOf(v any) M {
	if m := asMap(v); m != nil {
		return m
	}
	return M{}
}

// --- dns_zone ----------------------------------------------------------------

func (c *Client) ZoneCreate(body M) (M, int) {
	fqdn := strOr(body, "fqdn")
	view := strOr(body, "view")
	if fqdn == "" {
		return M{"ok": false, "error": "fqdn is required"}, 400
	}
	if view == "" {
		return M{"ok": false, "error": "view is required"}, 400
	}
	zoneBody := M{"fqdn": fqdn, "view": view, "primary_type": "cloud"}
	if disabled, ok := body["disabled"].(bool); ok {
		zoneBody["disabled"] = disabled
	}
	if !isFalsy(body["comment"]) {
		zoneBody["comment"] = pyStr(body["comment"])
	}
	if !isFalsy(body["tags"]) {
		zoneBody["tags"] = body["tags"]
	}
	if truthyDry(body["dry"]) {
		return M{"ok": true, "dry_run": true, "would_create": zoneBody}, 200
	}
	stampLive(zoneBody, refOf(body))
	resp, status, _ := c.Rest.Write("POST", "/api/ddi/v1/dns/auth_zone", zoneBody, nil)
	if writeUnreadable(resp, status) {
		return createdUnreadable("DNS zone", status, ""), status
	}
	if status != 200 && status != 201 {
		return M{"ok": false, "error": writeFailed("create", status), "detail": resp}, statusOr(status, 502)
	}
	return M{"ok": true, "zone": resultOrSelf(resp)}, status
}

func (c *Client) ZoneUpdate(body M) (M, int) {
	id := strOr(body, "id")
	if id == "" {
		return M{"ok": false, "error": "id is required"}, 400
	}
	// The id here can arrive from the generic /api/edit/<resource>/<id> PATCH
	// route (server/edit.go's editUpdate), which URL-decodes the path segment
	// and previously passed it straight through to "/api/ddi/v1/"+id — the
	// same traversal-escapes-the-allowlist gap fixed for editDelete. Route
	// through ObjectPath so a ".."/encoded-slash id is rejected here too.
	objPath, err := ObjectPath("dns/auth_zone", id)
	if err != nil {
		return M{"ok": false, "error": "invalid object id"}, 400
	}
	up := M{}
	if has(body, "comment") {
		up["comment"] = pyStr(body["comment"])
	}
	if has(body, "tags") {
		up["tags"] = body["tags"]
	}
	if has(body, "disabled") {
		up["disabled"] = boolPy(body["disabled"])
	}
	return c.applyUpdate(body, id, objPath, up, "comment/tags/disabled", "DNS zone", "zone")
}

// --- subnet ------------------------------------------------------------------

func (c *Client) SubnetCreate(body M) (M, int) {
	blockID := strOr(body, "block_id")
	if blockID == "" {
		return M{"ok": false, "error": "block_id is required"}, 400
	}
	if body["cidr"] == nil {
		return M{"ok": false, "error": "cidr is required"}, 400
	}
	cidr, ok := intCoerce(body["cidr"])
	if !ok {
		return M{"ok": false, "error": "cidr must be an integer"}, 400
	}
	name := strOr(body, "name")
	tags := tagsOf(body["tags"])
	if name != "" {
		if _, exists := tags["Name"]; !exists {
			tags["Name"] = name
		}
	}
	comment := strOr(body, "comment")
	// cloud is the network job's "This network is for" choice. A cloud's own
	// addresses are held back after the network is made, never in a preview.
	cloud := strings.ToLower(strOr(body, "cloud"))
	if msg := CloudSizeCheck(cloud, cidr); msg != "" {
		return M{"ok": false, "error": msg}, 400
	}

	// block_id is the one id in this package a human types by hand: the Editor
	// tab renders it as a free-text field (ui/src/tabs/Editor.jsx, "Address
	// Block ID"), and whatever is typed went straight into the outgoing path.
	// Go's transport does not clean ".." out of a request path, so an id like
	// "../../../atlas/v1/<something>" left this process intact and reached an
	// arbitrary CSP path under the server's own tenant key — the same escape
	// already closed for the DELETE routes (server/edit.go's editDelete).
	//
	// ObjectPath is the existing validator for exactly this and accepts both id
	// shapes, so a full-form "ipam/address_block/<uuid>" produces a
	// byte-identical path to before. A BARE id changes: it used to build
	// /api/ddi/v1/<uuid>/nextavailablesubnet, which names no CSP object, and now
	// gets its kind prefix like every other id in this package.
	//
	// Validated once, ahead of the dry branch, so the preview and the live
	// create agree about which requests are acceptable and neither can be aimed
	// somewhere else.
	blockPath, err := ObjectPath("ipam/address_block", blockID)
	if err != nil {
		return M{"ok": false, "error": "invalid block id"}, 400
	}

	// Infoblox's nextavailablesubnet looks only inside the block's own
	// space, so its pick is checked against everything in use, in the
	// preview and again on the live run.
	block, space, msg, bstatus := c.blockOf(blockPath)
	if bstatus != 0 {
		return M{"ok": false, "error": msg}, bstatus
	}

	// Restore supplies an exact address. Never substitute the next free one.
	if address := strOr(body, "address"); address != "" {
		pick, err := netip.ParsePrefix(fmt.Sprintf("%s/%d", address, cidr))
		if err != nil || pick != pick.Masked() || pick.Bits() < block.Bits() || !block.Contains(pick.Addr()) {
			return M{"ok": false, "error": "The saved network address must be inside its address block."}, 400
		}
		if requested := strOr(body, "space"); requested != "" && requested != space {
			return M{"ok": false, "error": "The address block is no longer in the saved IP space."}, 409
		}
		lo, hi := freecheck.Bounds(pick)
		snap, fail, status := c.inUse(freecheck.All, false, lo, hi)
		if fail != nil {
			return fail, status
		}
		check := snap.CheckPrefix(space, pick, block)
		if !check.Free {
			return notFree(snap, pick.String(), check.Reason, truthyDry(body["dry"])), 409
		}
		create := M{"address": address, "cidr": cidr, "space": space, "name": name, "comment": comment, "tags": tags}
		if disabled, ok := body["disabled"].(bool); ok {
			create["disabled"] = disabled
		}
		if truthyDry(body["dry"]) {
			return M{"ok": true, "dry_run": true, "would_create": create}, 200
		}
		stampLive(create, refOf(body))
		resp, status, _ := c.Rest.Write("POST", "/api/ddi/v1/ipam/subnet", create, nil)
		if writeUnreadable(resp, status) {
			return createdUnreadable("subnet", status, ""), status
		}
		if status != 200 && status != 201 {
			return M{"ok": false, "error": writeFailed("create", status), "detail": resp}, statusOr(status, 502)
		}
		return M{"ok": true, "subnet": resultOrSelf(resp)}, status
	}

	if truthyDry(body["dry"]) {
		blo, bhi := freecheck.Bounds(block.Masked())
		snap, fail, fstatus := c.inUse(freecheck.All, true, blo, bhi)
		if fail != nil {
			return fail, fstatus
		}
		// GetStrict so a failed preview is DETECTABLE — but it must still
		// never abort the dry run: the real creation path below uses
		// Rest.Write with its own status check, so nothing here can create a
		// false duplicate. What changes is that a failed preview is now
		// reported as "unavailable" (with an operator-safe reason) instead of
		// leaving subnetAddr blank, which used to be indistinguishable from a
		// genuine "no address available in this block" result.
		preview, err := c.Rest.GetStrict(blockPath+"/nextavailablesubnet",
			map[string]string{"cidr": strconv.Itoa(cidr), "count": "1"})
		subnetAddr := ""
		var skipped []freecheck.Skip
		var warns []freecheck.Warning
		would := M{"cidr": cidr, "name": name, "comment": comment, "tags": tags}
		switch {
		case err != nil:
			// Case 3: the lookup failed outright — "address" gets an
			// obviously-not-real placeholder, never a blank value that could
			// be mistaken for a genuine (if empty) result.
			subnetAddr = "(unavailable)"
			reason := err.Error()
			if ue, ok := err.(*rest.UpstreamError); ok {
				reason = ue.Public()
			}
			would["address_preview"] = "unavailable"
			would["reason"] = reason
		case len(preview) == 0:
			// Case 2: the lookup succeeded but found nothing — a legitimate
			// "block is full", kept distinct from a broken lookup.
			would["address_preview"] = "none-available"
		default:
			// Case 1: Infoblox's pick, if it is free in every space. If not,
			// the lowest free one instead, and skipped says why.
			subnetAddr = pyStr(asMap(preview[0])["address"])
			pick, perr := netip.ParsePrefix(fmt.Sprintf("%s/%d", subnetAddr, cidr))
			if perr != nil {
				break
			}
			// Infoblox's pick when it is free here and nothing in another IP
			// space overlaps it. Otherwise the clean-first search's pick: a
			// clean one whenever one exists (the live run then replaces a
			// warned pick of Infoblox's with it), else the warned one.
			r := snap.CheckPrefix(space, pick, block)
			warns = r.Warnings
			if !r.Free || len(r.Warnings) > 0 {
				// With no clean one, Infoblox's warned pick stands.
				if ours, w, more, ok := snap.NextFreePrefix(space, block, cidr); !r.Free || (ok && len(w) == 0) {
					reason := r.Reason
					if r.Free {
						reason = freecheck.SharedReason(r.Warnings)
					}
					skipped = append(skipped, freecheck.Skip{Candidate: pick.String(), Reason: reason})
					skipped = append(skipped, more...)
					if !ok {
						subnetAddr = ""
						would["address_preview"] = "none-available"
						break
					}
					subnetAddr, warns = ours.Addr().String(), w
				}
			}
		}
		would["address"] = subnetAddr
		if pfx, err := netip.ParsePrefix(fmt.Sprintf("%s/%d", subnetAddr, cidr)); err == nil && CloudHeld(cloud, pfx) != nil {
			would["cloud"], would["held"] = cloud, CloudHeld(cloud, pfx)
		}
		return M{"ok": true, "dry_run": true, "would_create": would,
			"checked": snap.Counts.MapWith(warns), "skipped": freecheck.SkipList(skipped), "warnings": freecheck.WarnList(warns)}, 200
	}

	resp, status, _ := c.Rest.Write("POST", blockPath+"/nextavailablesubnet",
		nil, map[string]string{"cidr": strconv.Itoa(cidr), "count": "1"})
	if writeUnreadable(resp, status) {
		// nextavailablesubnet carved a subnet out of the block and we cannot
		// read which one. No id means the tagging PATCH below cannot run
		// either, so the subnet is invisible to teardown as well — both facts
		// go in the message rather than being flattened into "create failed".
		return createdUnreadable("subnet", status,
			"Its teardown tags could not be applied either, so no tag filter will find it"), status
	}
	if status != 200 && status != 201 {
		return M{"ok": false, "error": writeFailed("create", status), "detail": resp}, statusOr(status, 502)
	}
	rows := respAddresses(resp) // same results/result unwrap shape
	var subnet M
	if len(rows) > 0 {
		subnet = asMap(rows[0])
	}
	sid := ""
	if subnet != nil {
		sid = pyStr(subnet["id"])
	}
	if sid == "" {
		// A 2xx naming no subnet says nothing about whether one was carved out.
		return createdMaybe("subnet", status,
			"Its teardown tags could not be applied either, so no tag filter will find it"), unclearStatus(status)
	}
	scidr := cidr
	if v, ok := intCoerce(subnet["cidr"]); ok {
		scidr = v
	}
	// A fresh read of only what overlaps the pick. It also reads back the
	// new subnet itself, which is not a clash. A pick that clashes, or that
	// cannot be checked, was made a moment ago by this request and is removed
	// rather than left on the network.
	made, perr := netip.ParsePrefix(fmt.Sprintf("%s/%d", pyStr(subnet["address"]), scidr))
	out := M{"ok": false}
	reason, warns := c.recheckSubnet(out, space, made, perr, sid, block)
	if reason == "" && len(warns) > 0 {
		// Infoblox's pick is shared with another IP space. When a clean one
		// exists (the one the preview offered), it is made instead: Infoblox
		// would pick the same shared one again, so the clean one is created
		// by its address, and the shared pick is removed first.
		if res, st, done := c.replaceSharedSubnet(space, block, made, sid); done {
			if st != 0 {
				return res, st
			}
			subnet, sid = res, pyStr(res["id"])
		}
	}
	if reason != "" {
		label := fmt.Sprintf("%s/%d", pyStr(subnet["address"]), scidr)
		out["error"] = fmt.Sprintf("Infoblox picked %s, but %s, so it was removed. Preview again", label, reason)
		if dpath, derr := ObjectPath("ipam/subnet", sid); derr != nil {
			out["id"], out["error"] = sid, fmt.Sprintf("Infoblox picked %s, but %s. Remove it under Edit anything else on Automate", label, reason)
		} else if _, dst, _ := c.Rest.Write("DELETE", dpath, nil, nil); dst != 200 && dst != 204 && dst != 404 {
			out["id"], out["error"] = sid, fmt.Sprintf("Infoblox picked %s, but %s, and %s", label, reason, cleanupLeft(dst))
		}
		return out, 409
	}

	ref := refOf(body)
	patchBody := M{"tags": withMadeTagRef(tags, ref)}
	if name != "" {
		patchBody["name"] = name
	}
	if comment != "" || ref != "" {
		patchBody["comment"] = stampComment(comment, ref)
	}
	// The subnet now EXISTS on the live tenant. This PATCH is what makes it
	// findable again: site teardown selects subnets by tag filter
	// (_tfilter Site=="<site>", provision/decommission.go), so a subnet that
	// never gets its tags matches no teardown query, ever.
	//
	// Exactly ONE extra attempt, no loop and no backoff. Why one: the PATCH is
	// idempotent (writing the same tags twice ends in the same state), and the
	// most plausible failure here is a transient upstream blip, which a single
	// immediate retry clears. Why not more: this runs inside an operator's
	// synchronous HTTP request, so a loop or a sleep would hold that request
	// open against a tenant that is already misbehaving; if two consecutive
	// writes fail, the fault is not transient and further attempts only delay
	// the honest error. Note the real failure rate of this path is UNKNOWN — no
	// occurrence has been observed in production, so the retry is bounded to
	// the cheapest useful size rather than tuned to evidence we do not have.
	//
	// Deliberately NOT done: deleting the just-created subnet. A code-fired
	// destructive DELETE at the exact moment the tenant is already failing is
	// the wrong reflex — and the same compensating-delete pattern in
	// SelfserviceAllocate was broken for its entire life before being fixed.
	presp, pstatus, perr := c.Rest.Write("PATCH", "/api/ddi/v1/"+sid, patchBody, nil)
	// A refused retry does not undo a first write that may have landed.
	tagUnclear := false
	// An MCP approval that ended unclear or turned down is never sent again
	// (mcp/write.go): a second PATCH could make it twice.
	mcpEnded := errors.Is(perr, rest.ErrWriteUnclear) || errors.Is(perr, rest.ErrFormDiffers) || errors.Is(perr, rest.ErrApprovalMayWait)
	if mcpEnded {
		tagUnclear = !errors.Is(perr, rest.ErrFormDiffers)
	} else if pstatus != 200 && pstatus != 201 {
		tagUnclear = rest.UnclearFailure(pstatus)
		presp, pstatus, _ = c.Rest.Write("PATCH", "/api/ddi/v1/"+sid, patchBody, nil)
	}
	if pstatus != 200 && pstatus != 201 {
		// Still ok:false — a subnet that teardown cannot see is not a success.
		// tagging_failed marks the one failure shape that nonetheless left a
		// live object behind, so the route layer can audit the id instead of
		// writing nothing at all (an orphan with no record it was created).
		out := M{"ok": false, "error": fmt.Sprintf("subnet created but tagging failed (needed for teardown): %s", statusPhrase(pstatus)),
			"detail": presp, "id": sid, "tagging_failed": true}
		code := statusOr(pstatus, 502)
		holdReason := "the network's tags failed first"
		if tagUnclear || rest.UnclearFailure(pstatus) {
			holdReason = "the network's tags got no clear answer first"
			code = unclearStatus(pstatus)
			out["error"] = "subnet created, but the tagging needed for teardown got no clear answer and may or may not have worked. Check its tags in Infoblox"
		}
		if held := CloudHeld(cloud, made.Masked()); perr == nil && held != nil {
			notHeld := []any{}
			for _, h := range held {
				notHeld = append(notHeld, M{"address": h.Address, "label": h.Label, "reason": holdReason})
			}
			out["not_held"] = notHeld
		}
		return out, code
	}
	if r := asMap(presp); r != nil && asMap(r["result"]) != nil {
		subnet = asMap(r["result"])
	}
	out = M{"ok": true, "subnet": subnet}
	if cloud != "" && cloud != "none" {
		// Counted from the network Infoblox made, which can differ from the
		// one the preview showed.
		got, err := netip.ParsePrefix(fmt.Sprintf("%s/%v", pyStr(subnet["address"]), subnet["cidr"]))
		if err != nil {
			got, err = made, perr
		}
		hspace := pyStr(subnet["space"])
		if hspace == "" {
			hspace = space
		}
		if err != nil {
			out["hold_error"] = "Infoblox did not say which network it made, so none of " + cloudNames[cloud] + "'s addresses were held back"
		} else {
			out["held"], out["not_held"] = c.holdCloudAddresses(cloud, got, hspace, ref)
		}
	}
	return out, 200
}

// recheckSubnet checks made, the subnet sid just created in space inside block,
// against a fresh read around it. reason is why it must be removed, or "";
// warns is what overlaps it only in another IP space. out gets checked and
// skipped when it clashes.
func (c *Client) recheckSubnet(out M, space string, made netip.Prefix, perr error, sid string, block netip.Prefix) (reason string, warns []freecheck.Warning) {
	if perr != nil {
		return "its address cannot be checked", nil
	}
	snap, err := freecheck.AroundPrefix(c.Rest, freecheck.All, made)
	if err != nil {
		return "what is already in use could not be read (" + freecheck.Public(err) + ")", nil
	}
	r := snap.Without(sid).CheckPrefix(space, made, block)
	if !r.Free {
		out["checked"] = snap.Counts.Map()
		out["skipped"] = freecheck.SkipList([]freecheck.Skip{{Candidate: made.String(), Reason: r.Reason}})
		return r.Reason, nil
	}
	return "", r.Warnings
}

// replaceSharedSubnet swaps made (sid), a subnet Infoblox picked that another
// IP space also uses, for the lowest clean one in block, when one exists. done
// is false when nothing changed: no clean one, it could not be looked for, or
// the shared pick could not be removed; the shared pick then stands, warned.
// Otherwise the shared pick is gone and res is the clean subnet (status 0), or
// the failure (status set) with nothing left behind except where it says so.
func (c *Client) replaceSharedSubnet(space string, block, made netip.Prefix, sid string) (res M, status int, done bool) {
	clean, w, _, _, ok, err := freecheck.NextFreePrefixIn(c.Rest, false, space, block, made.Bits())
	if err != nil || !ok || len(w) > 0 || clean == made {
		return nil, 0, false
	}
	dpath, derr := ObjectPath("ipam/subnet", sid)
	if derr != nil {
		return nil, 0, false
	}
	if _, dst, _ := c.Rest.Write("DELETE", dpath, nil, nil); dst != 200 && dst != 204 && dst != 404 {
		if !rest.UnclearFailure(dst) {
			return nil, 0, false
		}
		// The shared pick may be gone or may not, so nothing is built on it.
		return M{CreatedUnreadableKey: true, "pick_unknown": true, "id": sid, "address": made.String(), "error": fmt.Sprintf("Infoblox picked %s, which another IP space also uses, "+
			"but it may or may not have been removed (%s). The clean %s was not made. Check it under Edit anything else on Automate",
			made, statusPhrase(dst), clean)}, unclearStatus(dst), true
	}
	label := clean.String()
	resp, st, _ := c.Rest.Write("POST", "/api/ddi/v1/ipam/subnet",
		M{"address": clean.Addr().String(), "cidr": clean.Bits(), "space": space}, nil)
	if writeUnreadable(resp, st) {
		return createdUnreadable("subnet", st, "Its teardown tags could not be applied either, so no tag filter will find it"), st, true
	}
	if st != 200 && st != 201 && rest.UnclearFailure(st) {
		return M{"ok": false, "error": fmt.Sprintf("Infoblox picked %s, which another IP space also uses, so it was removed; "+
			"%s may have been created, but Infoblox's answer was lost (%s). Check for it under Edit anything else on Automate before trying again",
			made, label, statusPhrase(st)), "detail": resp}, unclearStatus(st), true
	}
	if st != 200 && st != 201 {
		return M{"ok": false, "error": fmt.Sprintf("Infoblox picked %s, which another IP space also uses, so it was removed; "+
			"creating %s instead failed (%s). Preview again", made, label, statusPhrase(st)), "detail": resp}, statusOr(st, 502), true
	}
	sub := asMap(resultOrSelf(resp))
	nid := pyStr(sub["id"])
	out := M{"ok": false}
	reason, _ := c.recheckSubnet(out, space, clean, nil, nid, block)
	if nid == "" {
		reason = "its id did not come back"
	}
	if reason != "" {
		out["error"] = fmt.Sprintf("%s was made in place of %s, but %s, so it was removed. Preview again", label, made, reason)
		if dp, e := ObjectPath("ipam/subnet", nid); e != nil {
			out["id"], out["error"] = nid, fmt.Sprintf("%s was made in place of %s, but %s. Remove it under Edit anything else on Automate", label, made, reason)
		} else if _, dst, _ := c.Rest.Write("DELETE", dp, nil, nil); dst != 200 && dst != 204 && dst != 404 {
			out["id"], out["error"] = nid, fmt.Sprintf("%s was made in place of %s, but %s, and %s", label, made, reason, cleanupLeft(dst))
		}
		return out, 409, true
	}
	if sub["address"] == nil {
		sub["address"], sub["cidr"] = clean.Addr().String(), clean.Bits()
	}
	return sub, 0, true
}

func (c *Client) SubnetUpdate(body M) (M, int) {
	id := strOr(body, "id")
	if id == "" {
		return M{"ok": false, "error": "id is required"}, 400
	}
	objPath, err := ObjectPath("ipam/subnet", id)
	if err != nil {
		return M{"ok": false, "error": "invalid object id"}, 400
	}
	up := M{}
	if has(body, "name") {
		up["name"] = pyStr(body["name"])
	}
	if has(body, "comment") {
		up["comment"] = pyStr(body["comment"])
	}
	if has(body, "tags") {
		up["tags"] = body["tags"]
	}
	if has(body, "disabled") {
		up["disabled"] = boolPy(body["disabled"])
	}
	return c.applyUpdate(body, id, objPath, up, "name/comment/tags/disabled", "subnet", "subnet")
}

// blockOf reads a block's range and IP space. A non-zero status means the read
// failed and msg says why.
func (c *Client) blockOf(blockPath string) (block netip.Prefix, space, msg string, status int) {
	resp, st, err := c.Rest.GetEx(blockPath, map[string]string{"_fields": "address,cidr,space"})
	if err != nil || st != 200 {
		return block, "", "could not read the address block: " + statusPhrase(st), statusOr(st, 502)
	}
	b := asMap(resultOrSelf(resp))
	block, ok := freecheck.PrefixOf(b)
	space = pyStr(b["space"])
	if !ok || space == "" {
		return block, "", "the address block's range or IP space could not be read", 502
	}
	return block, space, "", 0
}

// notFree is the refusal for a candidate something already uses. On a live
// run the preview offered it, so the message asks for a new preview.
func notFree(snap *freecheck.Snapshot, candidate, reason string, dry bool) M {
	msg := fmt.Sprintf("%s is not free: %s", candidate, reason)
	if !dry {
		msg = fmt.Sprintf("%s is not free: %s. Nothing was created; preview again", candidate, reason)
	}
	return M{"ok": false, "error": msg, "checked": snap.Counts.Map(),
		"skipped": freecheck.SkipList([]freecheck.Skip{{Candidate: candidate, Reason: reason}})}
}

// --- address_block (create only) ---------------------------------------------

func (c *Client) BlockCreate(body M) (M, int) {
	address := strOr(body, "address")
	space := strOr(body, "space")
	if address == "" {
		return M{"ok": false, "error": "address is required"}, 400
	}
	if body["cidr"] == nil {
		return M{"ok": false, "error": "cidr is required"}, 400
	}
	cidr, ok := intCoerce(body["cidr"])
	if !ok {
		return M{"ok": false, "error": "cidr must be an integer"}, 400
	}
	if space == "" {
		return M{"ok": false, "error": "space is required"}, 400
	}
	blockBody := M{"address": address, "cidr": cidr, "space": space,
		"comment": strOr(body, "comment"), "tags": tagsOf(body["tags"])}
	pfx, perr := netip.ParsePrefix(fmt.Sprintf("%s/%d", address, cidr))
	if perr != nil {
		return M{"ok": false, "error": fmt.Sprintf("%s/%d is not a network address", address, cidr)}, 400
	}
	// Checked in the preview and again on the live run: a block that overlaps
	// anything in any IP space, other than a block of its own space around it,
	// is refused.
	lo, hi := freecheck.Bounds(pfx.Masked())
	snap, fail, fstatus := c.inUse(freecheck.All, truthyDry(body["dry"]), lo, hi)
	if fail != nil {
		return fail, fstatus
	}
	r := snap.CheckPrefix(space, pfx, netip.Prefix{})
	if !r.Free {
		return notFree(snap, pfx.String(), r.Reason, truthyDry(body["dry"])), 409
	}
	if truthyDry(body["dry"]) {
		return M{"ok": true, "dry_run": true, "would_create": blockBody,
			"checked": snap.Counts.MapWith(r.Warnings), "skipped": []any{}, "warnings": freecheck.WarnList(r.Warnings)}, 200
	}
	stampRefOnly(blockBody, refOf(body))
	resp, status, _ := c.Rest.Write("POST", "/api/ddi/v1/ipam/address_block", blockBody, nil)
	if writeUnreadable(resp, status) {
		return createdUnreadable("address block", status, ""), status
	}
	if status != 200 && status != 201 {
		return M{"ok": false, "error": writeFailed("create", status), "detail": resp}, statusOr(status, 502)
	}
	return M{"ok": true, "block": resultOrSelf(resp)}, status
}

// --- dhcp_range --------------------------------------------------------------

func (c *Client) RangeCreate(body M) (M, int) {
	start := strOr(body, "start")
	end := strOr(body, "end")
	space := strOr(body, "space")
	if start == "" {
		return M{"ok": false, "error": "start is required"}, 400
	}
	if end == "" {
		return M{"ok": false, "error": "end is required"}, 400
	}
	if space == "" {
		return M{"ok": false, "error": "space is required"}, 400
	}
	rangeBody := M{"start": start, "end": end, "space": space,
		"comment": strOr(body, "comment"), "tags": tagsOf(body["tags"])}
	if disabled, ok := body["disabled"].(bool); ok {
		rangeBody["disabled"] = disabled
	}
	lo, e1 := netip.ParseAddr(start)
	hi, e2 := netip.ParseAddr(end)
	if e1 != nil || e2 != nil || lo.BitLen() != hi.BitLen() || hi.Less(lo) {
		return M{"ok": false, "error": "start and end must be addresses, with start no higher than end"}, 400
	}
	// Checked in the preview and again on the live run: a range over another
	// range, a reservation or a host's address, in any IP space, is refused.
	snap, fail, fstatus := c.inUse(freecheck.Addresses, truthyDry(body["dry"]), lo, hi)
	if fail != nil {
		return fail, fstatus
	}
	r := snap.CheckSpan(space, lo, hi)
	if !r.Free {
		return notFree(snap, start+" to "+end, r.Reason, truthyDry(body["dry"])), 409
	}
	if truthyDry(body["dry"]) {
		return M{"ok": true, "dry_run": true, "would_create": rangeBody,
			"checked": snap.Counts.MapWith(r.Warnings), "skipped": []any{}, "warnings": freecheck.WarnList(r.Warnings)}, 200
	}
	stampLive(rangeBody, refOf(body))
	resp, status, _ := c.Rest.Write("POST", "/api/ddi/v1/ipam/range", rangeBody, nil)
	if writeUnreadable(resp, status) {
		return createdUnreadable("DHCP range", status, ""), status
	}
	if status != 200 && status != 201 {
		return M{"ok": false, "error": writeFailed("create", status), "detail": resp}, statusOr(status, 502)
	}
	return M{"ok": true, "range": resultOrSelf(resp)}, status
}

func (c *Client) RangeUpdate(body M) (M, int) {
	id := strOr(body, "id")
	if id == "" {
		return M{"ok": false, "error": "id is required"}, 400
	}
	objPath, err := ObjectPath("ipam/range", id)
	if err != nil {
		return M{"ok": false, "error": "invalid object id"}, 400
	}
	up := M{}
	if has(body, "start") {
		up["start"] = pyStr(body["start"])
	}
	if has(body, "end") {
		up["end"] = pyStr(body["end"])
	}
	if has(body, "comment") {
		up["comment"] = pyStr(body["comment"])
	}
	if has(body, "tags") {
		up["tags"] = body["tags"]
	}
	if has(body, "disabled") {
		up["disabled"] = boolPy(body["disabled"])
	}
	return c.applyUpdate(body, id, objPath, up, "start/end/comment/tags/disabled", "DHCP range", "range")
}

// --- host --------------------------------------------------------------------

func (c *Client) HostCreate(body M) (M, int) {
	name := strOr(body, "name")
	if name == "" {
		return M{"ok": false, "error": "name is required"}, 400
	}
	addresses, ok := body["addresses"].([]any)
	if !ok || len(addresses) == 0 {
		return M{"ok": false, "error": "addresses is required (list of {address, space})"}, 400
	}
	autoGen := true
	if v, present := body["auto_generate_records"]; present {
		autoGen = boolPy(v)
	}
	hostBody := M{"name": name, "comment": strOr(body, "comment"),
		"addresses": addresses, "auto_generate_records": autoGen}
	if !isFalsy(body["tags"]) {
		hostBody["tags"] = body["tags"]
	}
	if !isFalsy(body["host_names"]) {
		hostBody["host_names"] = body["host_names"]
	}
	// Checked in the preview and again on the live run: an address inside a
	// DHCP range, reserved, or already a host's, in any IP space, is refused.
	var ips []netip.Addr
	var spaces []string
	var lo, hi netip.Addr
	for _, a := range addresses {
		raw := strings.TrimSpace(pyStr(asMap(a)["address"]))
		ip, perr := netip.ParseAddr(raw)
		if perr != nil {
			return M{"ok": false, "error": fmt.Sprintf("%q is not an address", raw)}, 400
		}
		ips = append(ips, ip)
		spaces = append(spaces, strings.TrimSpace(pyStr(asMap(a)["space"])))
		if !lo.IsValid() || ip.Less(lo) {
			lo = ip
		}
		if !hi.IsValid() || hi.Less(ip) {
			hi = ip
		}
	}
	snap, fail, fstatus := c.inUse(freecheck.Addresses, truthyDry(body["dry"]), lo, hi)
	if fail != nil {
		return fail, fstatus
	}
	var warns []freecheck.Warning
	for i, ip := range ips {
		r := snap.CheckAddr(spaces[i], ip)
		if !r.Free {
			return notFree(snap, ip.String(), r.Reason, truthyDry(body["dry"])), 409
		}
		warns = append(warns, r.Warnings...)
	}
	if truthyDry(body["dry"]) {
		return M{"ok": true, "dry_run": true, "would_create": hostBody,
			"checked": snap.Counts.MapWith(warns), "skipped": []any{}, "warnings": freecheck.WarnList(warns)}, 200
	}
	stampLive(hostBody, refOf(body))
	resp, status, _ := c.Rest.Write("POST", "/api/ddi/v1/ipam/host", hostBody, nil)
	if writeUnreadable(resp, status) {
		return createdUnreadable("host", status, ""), status
	}
	if status != 200 && status != 201 {
		return M{"ok": false, "error": writeFailed("create", status), "detail": resp}, statusOr(status, 502)
	}
	return M{"ok": true, "host": resultOrSelf(resp)}, status
}

func (c *Client) HostUpdate(body M) (M, int) {
	id := strOr(body, "id")
	if id == "" {
		return M{"ok": false, "error": "id is required"}, 400
	}
	objPath, err := ObjectPath("ipam/host", id)
	if err != nil {
		return M{"ok": false, "error": "invalid object id"}, 400
	}
	up := M{}
	if has(body, "name") {
		up["name"] = pyStr(body["name"])
	}
	if has(body, "comment") {
		up["comment"] = pyStr(body["comment"])
	}
	if has(body, "addresses") {
		up["addresses"] = body["addresses"]
	}
	if has(body, "tags") {
		up["tags"] = body["tags"]
	}
	return c.applyUpdate(body, id, objPath, up, "name/comment/addresses/tags", "host", "host")
}

// applyUpdate is the ending the resource update builders share: refuse an
// empty update, preview a dry run, otherwise PATCH (or PUT) the object and
// report. fields lists the updatable fields for the empty-update message, noun
// names the object when the write landed but its reply could not be read, and
// key is where the updated object goes in the result.
func (c *Client) applyUpdate(body M, id, objPath string, up M, fields, noun, key string) (M, int) {
	if len(up) == 0 {
		return M{"ok": false, "error": "no fields to update (" + fields + ")"}, 400
	}
	if truthyDry(body["dry"]) {
		return M{"ok": true, "dry_run": true, "id": id, "would_update": up}, 200
	}
	if fail, st := c.stampUpdate(up, objPath, refOf(body)); fail != nil {
		return fail, st
	}
	resp, status, method := c.patchThenPut(objPath, up)
	if updateFailed(status) {
		return M{"ok": false, "error": writeFailed("update", status), "detail": resp, "method": method}, statusOr(status, 502)
	}
	if updateUnreadable(resp, status) {
		return updatedUnreadable(noun, id, method, status), bodyStatus(status)
	}
	return M{"ok": true, "method": method, key: resultOrSelf(resp)}, 200
}

// --- dispatch (server.py:_EDIT_RESOURCES / _EDIT_RESULT_KEY) ------------------

// Resource pairs each /api/edit/<resource> with its create/update builders.
// address_block has no update (create/delete only). A nil field means the verb
// is unsupported for that resource -> 404.
type Resource struct {
	Create    func(M) (M, int)
	Update    func(M) (M, int)
	ResultKey string // top-level key the written object lands under (audit id)
	// Kind is the CSP object-path prefix for this resource (e.g. "ipam/host"),
	// used by edit.ObjectPath to validate a DELETE route's id. It must match
	// the kind each Update builder above validates its own "id" field against.
	Kind string
	// Identity names the REQUEST fields that identify the object a create makes,
	// in the order an operator would search by. It exists for the one row that
	// can never carry an id: the CreatedUnreadableKey audit entry, where the
	// object is live on the tenant and the only true things we hold are what we
	// asked for. The route layer copies these keys out of the request body
	// verbatim (server/edit.go) — it never substitutes a placeholder for a field
	// the caller omitted.
	Identity []string
}

// Resources returns the dispatch table bound to this client.
func (c *Client) Resources() map[string]Resource {
	return map[string]Resource{
		"dns_zone": {Create: c.ZoneCreate, Update: c.ZoneUpdate, ResultKey: "zone", Kind: "dns/auth_zone",
			Identity: []string{"fqdn", "view"}},
		"subnet": {Create: c.SubnetCreate, Update: c.SubnetUpdate, ResultKey: "subnet", Kind: "ipam/subnet",
			Identity: []string{"block_id", "cidr", "name"}},
		"address_block": {Create: c.BlockCreate, ResultKey: "block", Kind: "ipam/address_block",
			Identity: []string{"address", "cidr", "space"}},
		"dhcp_range": {Create: c.RangeCreate, Update: c.RangeUpdate, ResultKey: "range", Kind: "ipam/range",
			Identity: []string{"start", "end", "space"}},
		"host": {Create: c.HostCreate, Update: c.HostUpdate, ResultKey: "host", Kind: "ipam/host",
			Identity: []string{"name"}},
	}
}

// Delete is the uniform DELETE /api/ddi/v1/{id} used by all five resource types
// plus the /api/dns/records/{id} and /api/ipam/addresses/{id} routes. Returns
// (result, status) ready for the route layer.
//
// UNCHANGED and not up for decision: upstream 404 still maps to ok:true, 200.
// That is deliberate idempotency — for a DELETE, "no such object" means the
// requested end state already holds, so re-running a teardown must not fail on
// what the first run removed.
//
// What is new is that the two success shapes are no longer indistinguishable.
// already_gone is set EXPLICITLY on both arms — true for the 404 arm, false for
// a real 200/204 — because the route layer records this delete in the audit
// log, and "this system deleted it" must not read identically to "it was
// already gone". The chain proves nobody edited the row; it can never prove the
// object existed, so the row must not imply it did.
//
// Honest scope: this cannot be retroactive. Every audit row written before this
// change carries no already_gone field at all, and its absence there means
// UNKNOWN — it must never be read as false.
func (c *Client) Delete(fullPath string) (M, int) {
	resp, status, _ := c.Rest.Write("DELETE", fullPath, nil, nil)
	if status == 404 {
		return M{"ok": true, "already_gone": true}, 200
	}
	if status == 200 || status == 204 {
		return M{"ok": true, "already_gone": false}, 200
	}
	if rest.UnclearFailure(status) {
		return M{"ok": false, "error": rest.OutcomeUnknown, "detail": resp}, statusOr(status, 502)
	}
	return M{"ok": false, "error": fmt.Sprintf("delete failed (%s)", statusPhrase(status)), "detail": resp}, statusOr(status, 502)
}
