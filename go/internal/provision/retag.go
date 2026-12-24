package provision

import (
	"fmt"

	"bloxsmith/internal/rest"
)

// --- Tags on one address block (server.py:2025) --------------------------------

// FindBlockForRetag lists the address blocks in one IP space stored at exactly
// this address and size. Changing the tags of many blocks at once (by template
// or site) left Bloxsmith on 2026-12-24; the caller refuses more than one match.
//
// A block is stored at its MASKED network address (networkAddr, see ipNet in
// helpers.go): a block written 10.0.1.5/24 lives upstream as 10.0.1.0. So the
// selector is masked the same way before it goes into the filter, or it matches
// nothing and the retag silently changes NOTHING while reporting success
// (finding B-F1). A parse failure refuses rather than falling back to the raw
// address, for the same reason.
func (e *Engine) FindBlockForRetag(spaceID, address string, cidr any) ([]any, error) {
	space, err := cspq(spaceID)
	if err != nil {
		return nil, err
	}
	if address == "" || cidr == nil || pyStr(cidr) == "" {
		return nil, perr("the address block's address and size are required")
	}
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
	results, err := e.Rest.GetStrict("/api/ddi/v1/ipam/address_block", map[string]string{
		"_filter": fmt.Sprintf(`space=="%s" and address=="%s" and cidr==%d`, space, a, c)})
	if err != nil {
		return nil, perrWrap(err, "could not read address blocks for retag: %s", upstreamPublic(err))
	}
	return results, nil
}

// RetagSets is every tag a retag to status sets, and its new value. "" clears
// it. Returning a block to the pool (available) also unassigns its site and
// clears where it was and when it was provisioned and decommissioned.
func RetagSets(status string) M {
	sets := M{"Status": status}
	if status == "available" {
		sets["Site"] = "unassigned"
		sets["Location"] = ""
		sets["Provisioned"] = ""
		sets["Decommissioned"] = ""
	}
	return sets
}

// RetagBlock is _retag_block (server.py:2041). Its answer names every tag it
// sets ("sets"), so a preview shows them all.
func (e *Engine) RetagBlock(block M, status string, dryRun bool) (M, error) {
	tags := M{}
	for k, v := range getMap(block, "tags") {
		tags[k] = v
	}
	sets := RetagSets(status)
	for k, v := range sets {
		tags[k] = v
	}
	addr := fmt.Sprintf("%s/%s", pyStr(block["address"]), pyStr(block["cidr"]))
	if !dryRun {
		_, httpStatus, _ := e.Rest.Write("PATCH", "/api/ddi/v1/"+pyStr(block["id"]), M{"tags": tags}, nil)
		if !(httpStatus >= 200 && httpStatus < 300) {
			return nil, failedWrite("retag block", addr, httpStatus)
		}
		// A PATCH may also answer 201 for done, as the Editor's updates accept.
		if httpStatus != 201 && acceptedUnconfirmed(httpStatus) {
			return M{"address": addr, "id": pyStr(block["id"]), "status": status, "sets": sets, "unconfirmed": true,
				"http_status": httpStatus}, nil
		}
	}
	return M{"address": addr, "id": pyStr(block["id"]), "status": status, "sets": sets}, nil
}

// failedWrite is the error for a retag that did not succeed.
// Only a clear refusal may say it failed.
func failedWrite(action, what string, status int) *Error {
	if rest.UnclearFailure(status) {
		e := perr("No clear answer to %s %s (status %d), so it may or may not have happened. "+
			"Check it under Create or edit an item before trying again", action, what, status)
		e.Unclear = true
		return e
	}
	return perr("Failed to %s %s: status %d", action, what, status)
}

// acceptedUnconfirmed is a 2xx on a tag change that is not the plain "done" of
// a 200 or 204: Infoblox took the request but did not say it finished.
func acceptedUnconfirmed(status int) bool {
	return status > 200 && status < 300 && status != 204
}
