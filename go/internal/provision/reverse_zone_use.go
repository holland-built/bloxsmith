package provision

import (
	"fmt"
	"net/netip"
	"strings"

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
// NETWORKS AND RECORDS ARE BOTH CHECKED. A zone can hold a PTR for a host whose
// address no network covers, so the zone's own records are read as well.
//
// Overlapping address blocks do not count: one like 10.0.0.0/8 encloses nearly every zone and would keep them all, and an empty one has no records to lose.
//
// ANY DOUBT KEEPS THE ZONE. readAllHosts refuses the whole teardown on a short
// read, because there a short list leaves objects behind unreported. Here the
// safe answer is available without stopping: keep the zone and say so.

// wholePageSize and wholePageCap bound readWhole. Both reads are narrowed to one
// zone, and reaching the cap keeps the zone.
const (
	wholePageSize = 1000
	wholePageCap  = 50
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

const unchecked = "could not check whether anything else still uses it, so it was not deleted: %s"

// reverseZoneInUse says why the reverse zone for address/cidr must be kept, or
// "" when only siteSubnets, the subnets this teardown deletes, use it.
func (d *SiteDecommissioner) reverseZoneInUse(zoneID, fqdn, address string, cidr int, siteSubnets []any) string {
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
	var ourNets []netip.Prefix
	for _, s := range siteSubnets {
		sm := asMap(s)
		id := pyStr(sm["id"])
		ours[id] = true
		p, ok := freecheck.PrefixOf(sm)
		if !ok || !p.Overlaps(zone) {
			continue
		}
		ourNets = append(ourNets, p)
		// This site's own networks must be in the answer. If one is not, the
		// answer is not the whole picture, whatever its total says.
		if !found[id] {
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
		return d.recordsInUse(zoneID, fqdn, ourNets)
	case 1:
		return fmt.Sprintf("still used by a network outside this site: %s", first)
	}
	return fmt.Sprintf("still used by %d networks outside this site, such as %s", others, first)
}

// recordsInUse says why the records in a reverse zone keep it, or "" when all
// it holds is its own SOA and NS and PTRs for addresses in ourNets.
func (d *SiteDecommissioner) recordsInUse(zoneID, fqdn string, ourNets []netip.Prefix) string {
	zq, err := cspq(zoneID)
	if err != nil {
		return fmt.Sprintf(unchecked, "its id could not be used to read its records")
	}
	// The zone filter and reading in id order were checked against a live tenant
	// for the zone comparison (server/dns_compare.go), and these fields are the
	// ones dashboard/protected.go reads. This list reports no total.
	rows, err := d.e.readWhole("/api/ddi/v1/dns/record", "DNS records", map[string]string{
		"_filter": fmt.Sprintf(`zone=="%s"`, zq), "_fields": "id,type,name_in_zone,absolute_name_spec"})
	if err != nil {
		return fmt.Sprintf(unchecked, upstreamPublic(err))
	}
	apex := strings.ToLower(strings.TrimSuffix(fqdn, "."))
	first, others := "", 0
	for _, r := range rows {
		rtype, _ := r["type"].(string)
		rtype = strings.ToUpper(strings.TrimSpace(rtype))
		name, ok := recordName(r, apex)
		if rtype == "" || !ok {
			return fmt.Sprintf(unchecked, "a DNS record in it has no readable type or name")
		}
		// An NS record anywhere but the top of the zone is a delegation.
		if name == apex && (rtype == "SOA" || rtype == "NS") {
			continue
		}
		label := rtype + " " + name + "."
		if rtype == "PTR" {
			if a, ok := ptrAddr(name); ok {
				if inAny(a, ourNets) {
					continue
				}
				label = "PTR " + a.String()
			}
		}
		others++
		if first == "" {
			first = label
		}
	}
	switch others {
	case 0:
		return ""
	case 1:
		return fmt.Sprintf("still holds a DNS record that is not for this site's networks: %s", first)
	}
	return fmt.Sprintf("still holds %d DNS records that are not for this site's networks, such as %s", others, first)
}

// recordName is a record's full name, lower case with no root dot. Without the
// full name it is built from the name inside the zone, where blank or "@" is the
// top of the zone.
func recordName(r M, apex string) (string, bool) {
	if full, _ := r["absolute_name_spec"].(string); strings.TrimSpace(full) != "" {
		return strings.ToLower(strings.TrimSuffix(strings.TrimSpace(full), ".")), true
	}
	name, ok := r["name_in_zone"].(string)
	if !ok {
		return "", false
	}
	if name = strings.ToLower(strings.TrimSpace(name)); name == "" || name == "@" {
		return apex, true
	}
	return name + "." + apex, true
}

// ptrAddr turns 5.0.20.10.in-addr.arpa into 10.20.0.5.
func ptrAddr(name string) (netip.Addr, bool) {
	rev, ok := strings.CutSuffix(name, ".in-addr.arpa")
	o := strings.Split(rev, ".")
	if !ok || len(o) != 4 {
		return netip.Addr{}, false
	}
	a, err := netip.ParseAddr(o[3] + "." + o[2] + "." + o[1] + "." + o[0])
	return a, err == nil
}

func inAny(a netip.Addr, nets []netip.Prefix) bool {
	for _, n := range nets {
		if n.Contains(a) {
			return true
		}
	}
	return false
}

// subnetsOver reads every subnet, in every IP space, that overlaps zone.
func (e *Engine) subnetsOver(zone netip.Prefix) ([]M, error) {
	lo, hi := freecheck.Bounds(zone)
	return e.readWhole("/api/ddi/v1/ipam/subnet", "networks", map[string]string{
		"_filter": freecheck.NetworksOver(lo, hi), "_fields": "id,space,address,cidr"})
}

// readWhole reads every row of a list, or returns an error. It never returns a
// partial list, and it gives up on anything that could hide a missing row:
//   - a row seen twice, because the offset was ignored or the list moved;
//   - a total that changes, or appears or disappears, between pages;
//   - an end that does not match the total. With no total only an empty page is
//     the end, because a server may cap pages below _limit.
func (e *Engine) readWhole(path, noun string, query map[string]string) ([]M, error) {
	var rows []M
	seen := map[string]bool{}
	total, hasTotal := 0, false
	for page := 0; page < wholePageCap; page++ {
		params := map[string]string{"_order_by": "id", "_limit": itoa(wholePageSize),
			"_offset": itoa(len(rows)), "_is_total_size_needed": "true"}
		for k, v := range query {
			params[k] = v
		}
		batch, body, err := e.Rest.GetPageStrict(path, params)
		if err != nil {
			return nil, err
		}
		if _, ok := body["results"].([]any); !ok {
			return nil, perr("the answer had no list of %s", noun)
		}
		n, ok := hostTotal(body)
		if page == 0 {
			total, hasTotal = n, ok
		} else if n != total || ok != hasTotal {
			return nil, perr("the list of %s changed while it was being read", noun)
		}
		for _, b := range batch {
			m := asMap(b)
			id, _ := m["id"].(string)
			if id == "" {
				return nil, perr("one of the %s has no id", noun)
			}
			if seen[id] {
				return nil, perr("the list of %s repeated itself while it was being read", noun)
			}
			seen[id] = true
			rows = append(rows, m)
		}
		if hasTotal && len(rows) == total {
			return rows, nil
		}
		if hasTotal && (len(batch) == 0 || len(rows) > total) {
			return nil, perr("read %d of %d %s", len(rows), total, noun)
		}
		if len(batch) == 0 {
			return rows, nil
		}
	}
	return nil, perr("the list of %s did not end after %d pages", noun, wholePageCap)
}
