package provision

import (
	"fmt"
	"net/netip"

	"bloxsmith/internal/freecheck"
)

// A REVERSE ZONE IS SHARED, SO IT IS ONLY DELETED WHEN NOBODY ELSE NEEDS IT.
//
// Reverse zones are cut at /8, /16 and /24, so a /25 site uses a zone covering
// the whole /24 and a /20 site one covering the whole /16. Deleting that zone
// takes reverse DNS from every other network in the range, and there is no undo.
//
// EVERY IP SPACE COUNTS, NOT ONLY THIS SITE'S. A DNS view can answer for several
// IP spaces, and the view's own ip_spaces list does not settle which: it can be
// empty, and a zone can hold records for a space that is not on it. So the read
// below carries no space filter. The cost is that a zone is sometimes kept
// because of an unrelated space reusing the same private addresses. That leaves
// an unneeded zone, which can be deleted by hand; the other mistake cannot be
// undone.
//
// ANY DOUBT KEEPS THE ZONE. readAllHosts refuses the whole teardown on a short
// read, because there a short list leaves objects behind unreported. Here the
// safe answer is available without stopping: keep the zone and say so.

// overlapPageSize and overlapPageCap bound the read. The filter asks only for
// networks over one zone, so reaching the cap means something is wrong.
const (
	overlapPageSize = 1000
	overlapPageCap  = 50
)

// reverseZoneRange is the address range covered by the zone CidrToReverseZone
// names for address/cidr. The /24, /16 and /8 steps must match that function.
func reverseZoneRange(address string, cidr int) (netip.Prefix, error) {
	a, err := netip.ParseAddr(address)
	if err != nil {
		return netip.Prefix{}, err
	}
	bits := 8
	switch {
	case cidr >= 24:
		bits = 24
	case cidr >= 16:
		bits = 16
	}
	return a.Prefix(bits)
}

// reverseZoneInUse says why the reverse zone for address/cidr must be kept, or
// "" when only siteSubnets, the subnets this teardown deletes, are in it.
func (d *SiteDecommissioner) reverseZoneInUse(address string, cidr int, siteSubnets []any) string {
	const unchecked = "could not check whether other networks still use it, so it was not deleted: %s"
	zone, err := reverseZoneRange(address, cidr)
	if err != nil {
		return fmt.Sprintf(unchecked, "its address range could not be worked out")
	}
	rows, err := d.e.subnetsOver(zone)
	if err != nil {
		return fmt.Sprintf(unchecked, upstreamPublic(err))
	}

	found := map[string]bool{}
	for _, r := range rows {
		found[pyStr(r["id"])] = true
	}
	ours := map[string]bool{}
	for _, s := range siteSubnets {
		sm := asMap(s)
		id := pyStr(sm["id"])
		ours[id] = true
		// This site's own networks must be in the answer. If one is not, the
		// answer is not the whole picture, whatever its total says.
		if p, ok := freecheck.PrefixOf(sm); ok && p.Overlaps(zone) && !found[id] {
			return fmt.Sprintf(unchecked, "the list of networks came back incomplete")
		}
	}

	first, others := "", 0
	for _, r := range rows {
		if ours[pyStr(r["id"])] {
			continue
		}
		p, ok := freecheck.PrefixOf(r)
		if !ok {
			return fmt.Sprintf(unchecked, "a network in the list has no readable address")
		}
		if !p.Overlaps(zone) {
			continue
		}
		others++
		if first == "" {
			first = p.String()
			if pyStr(r["space"]) != d.spaceID {
				first += " in another IP space"
			}
		}
	}
	switch others {
	case 0:
		return ""
	case 1:
		return fmt.Sprintf("still used by a network outside this site: %s", first)
	}
	return fmt.Sprintf("still used by %d networks outside this site, such as %s", others, first)
}

// subnetsOver reads every subnet, in every IP space, that overlaps zone, or
// returns an error. Like readAllHosts it never returns a partial list.
//
// A short page is not taken as the end, because a server may cap pages below
// _limit: the read goes on until it holds the reported total or, when no total
// is reported, until a page brings nothing new.
func (e *Engine) subnetsOver(zone netip.Prefix) ([]M, error) {
	lo, hi := freecheck.Bounds(zone)
	var rows []M
	seen := map[string]bool{}
	total, totalOK := 0, false
	offset := 0
	for page := 0; page < overlapPageCap; page++ {
		batch, body, err := e.Rest.GetPageStrict("/api/ddi/v1/ipam/subnet", map[string]string{
			"_filter": freecheck.NetworksOver(lo, hi), "_fields": "id,space,address,cidr", "_order_by": "id",
			"_limit": itoa(overlapPageSize), "_offset": itoa(offset), "_is_total_size_needed": "true"})
		if err != nil {
			return nil, err
		}
		if _, ok := body["results"].([]any); !ok {
			return nil, perr("the answer had no list of networks")
		}
		if page == 0 {
			total, totalOK = hostTotal(body)
		}
		before := len(rows)
		for _, b := range batch {
			m := asMap(b)
			id, _ := m["id"].(string)
			if id == "" {
				return nil, perr("a network in the list has no id")
			}
			if !seen[id] {
				seen[id] = true
				rows = append(rows, m)
			}
		}
		if totalOK && len(rows) >= total {
			return rows, nil
		}
		if len(rows) == before {
			if totalOK {
				return nil, perr("read %d of %d networks", len(rows), total)
			}
			return rows, nil
		}
		offset += len(batch)
	}
	return nil, perr("the list of networks did not end after %d pages", overlapPageCap)
}
