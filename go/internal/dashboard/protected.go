package dashboard

// Protected names shares Site lists' list format and policy helpers, but never
// sends internal names to the threat service or adopts a customer's list.
import (
	"context"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"fmt"
	"net/netip"
	"sort"
	"strconv"
	"strings"
	"sync"
	"time"
)

const ProtectedListName = "Bloxsmith protected names"

type protectedGroup struct {
	key, title, defaults string
	labels               []string
}

var protectedGroups = []protectedGroup{
	{"rare", "Almost never a real device", "block", strings.Fields("wpad isatap localhost broadcasthost")},
	{"network", "Network gear looks these up", "if_unused", strings.Fields("CISCO-CAPWAP-CONTROLLER pnpserver ztp provisioning prov tftp boot pxe")},
	{"admin", "Admin tools and hardware", "ask", strings.Fields("proxy puppet salt chef ansible foreman vcenter esxi vsphere ilo idrac ipmi bmc")},
	{"servers", "Real servers often use these", "never", strings.Fields("ldap sso kdc ntp mail wsus vpn db backup")},
	{"microsoft", "Microsoft 365 and similar", "own_domains", strings.Fields("autodiscover lyncdiscover sip enterpriseenrollment enterpriseregistration")},
}

// ProtectedRecord is saved before the first write and after each confirmed
// step. A pending creation survives a lost reply or a process restart.
type ProtectedRecord struct {
	Account      string         `json:"account"`
	At           string         `json:"at"`
	PolicyID     int            `json:"policy_id"`
	Policy       string         `json:"policy"`
	ListID       int            `json:"list_id"`
	Made         bool           `json:"made"`
	Pending      bool           `json:"pending"`
	Gone         bool           `json:"gone"`
	Names        []string       `json:"names"`
	PendingNames []string       `json:"pending_names,omitempty"`
	Rule         map[string]any `json:"rule"`
	RuleWritten  bool           `json:"rule_written"`
}

type protectedSnapshot struct {
	zones, records, lists, policies, internal []any
	errors                                    []string
}

func protectedHash(v any) string {
	b, _ := json.Marshal(v)
	h := sha256.Sum256(b)
	return hex.EncodeToString(h[:])
}
func protectedText(v any) string {
	if v == nil {
		return ""
	}
	return fmt.Sprint(v)
}
func protectedName(v any) string            { return canonDomain(protectedText(v)) }
func protectedUnder(name, zone string) bool { return name == zone || strings.HasSuffix(name, "."+zone) }
func protectedOutside(label string) bool {
	return label == "wpad" || label == "isatap" || label == "cisco-capwap-controller"
}
func protectedFailure(status int, outcome, message string) (map[string]any, int) {
	return map[string]any{"ok": false, "outcome": outcome, "error": message, "test_lookup": "not tested"}, status
}

// protectedMaxPages caps one list at 200,000 rows.
const protectedMaxPages = 200

func (s *Service) protectedPages(path string) ([]any, error) {
	return s.protectedPagesFor(context.Background(), path)
}

func (s *Service) protectedPagesFor(ctx context.Context, path string) ([]any, error) {
	query := map[string]string{}
	if path == "/api/ddi/v1/dns/record" {
		labels := []string{}
		for _, g := range protectedGroups {
			for _, label := range g.labels {
				labels = append(labels, strings.ToLower(label))
			}
		}
		query["_filter"] = `name_in_zone~"^((` + strings.Join(labels, "|") + `|[*])([.].*)?|@)$"`
		query["_fields"] = "id,name_in_zone,zone,view,type,source,rdata,dns_rdata,absolute_name_spec"
	}
	return s.protectedPagesCtx(ctx, path, query, nil)
}

// A full last page is not proof that the read ended. Page to the end and fail
// closed on repeated ids, malformed pages, explicit truncation or the cap.
// extra carries _filter and _fields. A slots channel limits reads in flight
// across callers and lets pages after the first be read side by side.
func (s *Service) protectedPagesCtx(ctx context.Context, path string, extra map[string]string, slots chan struct{}) ([]any, error) {
	type page struct {
		body any
		st   int
		err  error
	}
	read := func(n int) page {
		query := map[string]string{"_limit": "1000", "_order_by": "id", "_offset": strconv.Itoa(n * 1000)}
		for k, v := range extra {
			query[k] = v
		}
		if slots != nil {
			slots <- struct{}{}
			defer func() { <-slots }()
		}
		if err := ctx.Err(); err != nil {
			return page{err: err}
		}
		b, st, err := s.Rest.GetExCtx(ctx, path, query)
		return page{b, st, err}
	}
	out := []any{}
	seen := map[string]bool{}
	for next, wave := 0, 1; next < protectedMaxPages; {
		pages := make([]page, min(wave, protectedMaxPages-next))
		var wg sync.WaitGroup
		for i := range pages {
			wg.Add(1)
			go func(i, n int) { defer wg.Done(); pages[i] = read(n) }(i, next+i)
		}
		wg.Wait()
		next += len(pages)
		for _, p := range pages {
			if p.err != nil || p.st != 200 {
				return nil, fmt.Errorf("Could not check %s (%s)", path, httpWord(p.st))
			}
			m := asMap(p.body)
			rows, ok := m["results"].([]any)
			if !ok || m["truncated"] == true || m["partial"] == true {
				return nil, fmt.Errorf("Could not check %s: incomplete answer", path)
			}
			for _, r := range rows {
				id := protectedText(asMap(r)["id"])
				if id == "" || seen[id] {
					return nil, fmt.Errorf("Could not check %s: missing or repeated id", path)
				}
				seen[id] = true
				out = append(out, r)
			}
			if len(rows) < 1000 {
				if total, ok := intOf(m["total"]); ok && total > len(out) {
					return nil, fmt.Errorf("Could not check %s: truncated answer", path)
				}
				return out, nil
			}
		}
		if slots != nil {
			wave = cap(slots)
		}
	}
	return nil, fmt.Errorf("Could not check %s: too many results for a complete check", path)
}
func (s *Service) protectedRead() protectedSnapshot {
	return s.protectedReadWith(context.Background(), true)
}

// The comparison reads its own records, so it leaves them out here.
func (s *Service) protectedReadWith(ctx context.Context, records bool) protectedSnapshot {
	x := protectedSnapshot{errors: []string{}}
	if s == nil || s.Rest == nil {
		x.errors = append(x.errors, "Could not check Infoblox: no connection")
		return x
	}
	queries := []struct {
		path string
		dst  *[]any
	}{
		{"/api/ddi/v1/dns/auth_zone", &x.zones}, {"/api/ddi/v1/dns/record", &x.records}, {atcfw + "/named_lists", &x.lists}, {atcfw + "/security_policies", &x.policies}, {atcfw + "/internal_domain_lists", &x.internal},
	}
	errs := make([]error, len(queries))
	var wg sync.WaitGroup
	for i, q := range queries {
		if !records && q.dst == &x.records {
			continue
		}
		wg.Add(1)
		go func(i int, path string, dst *[]any) { defer wg.Done(); *dst, errs[i] = s.protectedPagesFor(ctx, path) }(i, q.path, q.dst)
	}
	wg.Wait()
	for _, err := range errs {
		if err != nil {
			x.errors = append(x.errors, err.Error())
		}
	}
	for _, v := range x.zones {
		z := asMap(v)
		if protectedText(z["fqdn"]) == "" || protectedText(z["primary_type"]) == "" {
			x.errors = append(x.errors, "Could not check the zone's authority")
			break
		}
	}
	for _, v := range x.records {
		if protectedText(asMap(v)["zone"]) == "" {
			x.errors = append(x.errors, "Could not check which zone a DNS record belongs to")
			break
		}
	}
	blockedLists := map[string]bool{}
	for i, v := range x.policies {
		p := asMap(v)
		if _, ok := protectedFullRules(p); !ok {
			id, _ := intOf(p["id"])
			full, _, err := s.readPolicy(id)
			if _, complete := protectedFullRules(full); err != nil || !complete {
				x.errors = append(x.errors, "Could not check all rules in "+protectedText(p["name"]))
				continue
			}
			p = full
			x.policies[i] = full
		}
		for _, v := range asSlice(p["rules"]) {
			r := asMap(v)
			if r["type"] == "custom_list" && (r["action"] == "action_block" || r["action"] == "action_block_nolog") {
				blockedLists[protectedText(r["data"])] = true
			}
		}
	}
	for name := range blockedLists {
		found := false
		for i, v := range x.lists {
			l := asMap(v)
			if l["name"] != name {
				continue
			}
			found = true
			if _, ok := l["items"].([]any); !ok {
				id, _ := intOf(l["id"])
				full, _, err := s.readList(id)
				if _, complete := full["items"].([]any); err != nil || !complete {
					x.errors = append(x.errors, "Could not check the names in "+name)
					continue
				}
				x.lists[i] = full
				l = full
			}
			if !protectedListReadable(l) {
				x.errors = append(x.errors, "Could not check all names in "+name)
			}
		}
		if !found {
			x.errors = append(x.errors, "Could not check the list "+name)
		}
	}
	return x
}
func protectedOwn(z map[string]any) bool {
	n := protectedName(z["fqdn"])
	typ := protectedName(z["type"])
	return n != "" && !protectedUnder(n, "in-addr.arpa") && !protectedUnder(n, "ip6.arpa") && z["primary_type"] == "cloud" && typ != "forward" && typ != "secondary" && z["disabled"] != true
}
func protectedRecordName(r, z map[string]any) string {
	for _, k := range []string{"absolute_name_spec", "absolute_name"} {
		if n := protectedName(r[k]); n != "" {
			return n
		}
	}
	n := protectedName(r["name_in_zone"])
	zone := protectedName(z["fqdn"])
	if n == "@" || n == "" {
		return zone
	}
	if protectedUnder(n, zone) {
		return n
	}
	return n + "." + zone
}
func protectedRule() map[string]any {
	return map[string]any{"type": "custom_list", "data": ProtectedListName, "action": "action_block", "description": "Added by Bloxsmith: protected names"}
}
func protectedFullRules(pol map[string]any) ([]any, bool) {
	rs, ok := pol["rules"].([]any)
	return rs, ok
}

// Build each block list's set once, then check suffixes in constant time per label.
func (x protectedSnapshot) blockedItems() map[string]bool {
	used, items := map[string]bool{}, map[string]bool{}
	for _, p := range x.policies {
		for _, r := range asSlice(asMap(p)["rules"]) {
			m := asMap(r)
			if m["type"] == "custom_list" && (m["action"] == "action_block" || m["action"] == "action_block_nolog") {
				used[protectedText(m["data"])] = true
			}
		}
	}
	for _, l := range x.lists {
		m := asMap(l)
		if used[protectedText(m["name"])] {
			for n := range itemSet(m) {
				items[n] = true
			}
		}
	}
	return items
}
func protectedListed(items map[string]bool, name string) bool {
	for {
		if items[name] {
			return true
		}
		_, tail, ok := strings.Cut(name, ".")
		if !ok {
			return false
		}
		name = tail
	}
}
func (x protectedSnapshot) recordIndex() map[string]map[string][]map[string]any {
	zones := map[string]map[string]any{}
	for _, z := range x.zones {
		m := asMap(z)
		zones[protectedText(m["id"])] = m
	}
	index := map[string]map[string][]map[string]any{}
	for _, v := range x.records {
		r := asMap(v)
		id := protectedText(r["zone"])
		label := strings.Split(protectedRecordName(r, zones[id]), ".")[0]
		if index[id] == nil {
			index[id] = map[string][]map[string]any{}
		}
		index[id][label] = append(index[id][label], r)
	}
	return index
}
func protectedAddress(r map[string]any) string {
	typ := protectedText(r["type"])
	if typ != "" && typ != "A" && typ != "AAAA" {
		return ""
	}
	addr := protectedText(asMap(r["rdata"])["address"])
	if addr == "" {
		addr = protectedText(r["dns_rdata"])
	}
	if _, err := netip.ParseAddr(addr); err != nil {
		return ""
	}
	return addr
}
func protectedRuleKey(r any) string {
	m := asMap(r)
	key := map[string]any{"type": protectedText(m["type"]), "data": protectedText(m["data"]), "action": protectedText(m["action"])}
	for _, k := range []string{"redirect_name", "tag_scope", "tags"} {
		v := m[k]
		empty := v == nil || protectedText(v) == ""
		switch a := v.(type) {
		case []any:
			empty = len(a) == 0
		case map[string]any:
			empty = len(a) == 0
		}
		if !empty {
			key[k] = v
		}
	}
	return protectedHash(key)
}
func protectedRulesEqual(a, b any) bool {
	left, lok := a.([]any)
	right, rok := b.([]any)
	if !lok || !rok || len(left) != len(right) {
		return false
	}
	for i, r := range left {
		if protectedRuleKey(r) != protectedRuleKey(right[i]) {
			return false
		}
	}
	return true
}
func (x protectedSnapshot) report(rec *ProtectedRecord) map[string]any {
	index, blocked := x.recordIndex(), x.blockedItems()
	domains := []string{}
	domainSeen := map[string]bool{}
	zones := []map[string]any{}
	for _, v := range x.zones {
		z := asMap(v)
		if protectedOwn(z) {
			zones = append(zones, z)
			n := protectedName(z["fqdn"])
			if !domainSeen[n] {
				domains = append(domains, n)
				domainSeen[n] = true
			}
		}
	}
	sort.Strings(domains)
	groups := []any{}
	inUse, open, unchecked, listed := 0, 0, 0, 0
	for _, g := range protectedGroups {
		rows := []any{}
		for _, label := range g.labels {
			lower := strings.ToLower(label)
			contexts := append([]map[string]any{}, zones...)
			if protectedOutside(lower) {
				contexts = append(contexts, map[string]any{})
			}
			for _, z := range contexts {
				zone := protectedName(z["fqdn"])
				base := lower
				if zone != "" {
					base += "." + zone
				}
				names := []string{base}
				seen := map[string]bool{base: true}
				records := map[string][]map[string]any{}
				wild := []map[string]any{}
				if zone != "" {
					for _, r := range append(append([]map[string]any{}, index[protectedText(z["id"])][lower]...), index[protectedText(z["id"])]["*"]...) {
						if protectedText(r["zone"]) != protectedText(z["id"]) {
							continue
						}
						n := protectedRecordName(r, z)
						if strings.HasPrefix(n, "*.") {
							wild = append(wild, r)
							candidate := lower + "." + strings.TrimPrefix(n, "*.")
							if !seen[candidate] {
								names = append(names, candidate)
								seen[candidate] = true
							}
							continue
						}
						if strings.Split(n, ".")[0] == lower {
							records[n] = append(records[n], r)
							if !seen[n] {
								names = append(names, n)
								seen[n] = true
							}
						}
					}
				}
				sort.Strings(names)
				for _, name := range names {
					found := records[name]
					note := ""
					if len(found) == 0 {
						for _, r := range wild {
							suffix := strings.TrimPrefix(protectedRecordName(r, z), "*.")
							if protectedUnder(name, suffix) && name != suffix {
								found = append(found, r)
								note = "Wildcard record answers this name."
							}
						}
					}
					state, text, holder := "open", "Open to anyone", "Nobody"
					dynamic, unknown := false, false
					holders := []string{}
					for _, r := range found {
						src, ok := r["source"].([]any)
						if !ok || len(src) == 0 {
							unknown = true
						}
						for _, v := range src {
							if strings.EqualFold(protectedText(v), "DYNAMIC") {
								dynamic = true
							}
						}
						if addr := protectedAddress(r); addr != "" {
							holders = append(holders, addr)
						}
					}
					if len(found) > 0 {
						holder = strings.Join(holders, ", ")
						if holder == "" {
							holder = "Device name unknown"
						}
						state, text = "owned", "Owned"
						if dynamic {
							state, text = "in_use", "In use by a device"
						}
						if unknown {
							state, text = "unchecked", "Could not check"
						}
					}
					allowed := !unknown && g.key != "servers" && (zone != "" || protectedOutside(lower)) && (g.key != "network" || len(found) == 0)
					if len(x.errors) > 0 {
						state, text = "unchecked", "Could not check"
						allowed = false
					}
					if zone == "" {
						state, text = "unchecked", "Could not check"
						holder = "Not checked"
						note = "Infoblox accepting a one-word entry is not tested."
					}
					listedHere := len(x.errors) == 0 && !unknown && protectedListed(blocked, name)
					if listedHere {
						listed++
						if state == "open" {
							state, text = "listed", "Listed; lookups not tested"
						} else {
							note = strings.TrimSpace(note + " Listed; lookups not tested.")
						}
					}
					switch state {
					case "in_use":
						inUse++
					case "open":
						open++
					case "unchecked":
						unchecked++
					}
					suggested := "Leave"
					if allowed {
						suggested = "Block lookups"
					}
					if g.key == "servers" {
						suggested = "Protect the real record"
					}
					if g.key == "network" && len(found) > 0 {
						suggested = "Review device"
					}
					rows = append(rows, map[string]any{"name": name, "label": label, "zone": zone, "view": protectedText(z["view"]), "holder": holder, "state": state, "state_text": text, "suggested": suggested, "can_block": allowed, "preticked": allowed && zone != "" && !listedHere && g.key == "rare", "note": note, "has_record": len(found) > 0, "listed": listedHere})
				}
			}
		}
		groups = append(groups, map[string]any{"key": g.key, "title": g.title, "default": g.defaults, "rows": protectedCompactRows(rows)})
	}
	tiles := map[string]any{"in_use": inUse, "open": open, "blocked": nil, "unchecked": unchecked}
	if len(x.errors) > 0 {
		tiles["in_use"], tiles["open"] = nil, nil
	}
	policies := []any{}
	for _, v := range x.policies {
		p := asMap(v)
		policies = append(policies, map[string]any{"id": p["id"], "name": p["name"], "is_default": p["is_default"] == true})
	}
	var applied any
	if rec != nil && !rec.Gone && rec.Made {
		applied = map[string]any{"at": rec.At, "policy": rec.Policy, "list": ProtectedListName, "names": rec.Names}
	}
	return map[string]any{"ok": len(x.errors) == 0, "checked_at": time.Now().UTC().Format(time.RFC3339), "own_domains": domains, "errors": x.errors, "tiles": tiles, "listed_not_tested": listed, "groups": groups, "policies": policies, "applied": applied}
}

// Empty domains share one checkbox. Keep each concrete name for writes and exports.
func protectedCompactRows(rows []any) []any {
	out := []any{}
	buckets := map[string][]map[string]any{}
	order := []string{}
	for _, v := range rows {
		r := asMap(v)
		if r["has_record"] == true || r["zone"] == "" {
			out = append(out, r)
			continue
		}
		key := protectedText(r["label"]) + "/" + protectedText(r["state"])
		if buckets[key] == nil {
			order = append(order, key)
		}
		buckets[key] = append(buckets[key], r)
	}
	for _, key := range order {
		rs := buckets[key]
		if len(rs) == 1 {
			out = append(out, rs[0])
			continue
		}
		row := rs[0]
		names, domains, contexts := []string{}, []string{}, []any{}
		seen := map[string]bool{}
		for _, r := range rs {
			n := protectedText(r["name"])
			if !seen[n] {
				names = append(names, n)
				domains = append(domains, protectedText(r["zone"]))
				seen[n] = true
			}
			contexts = append(contexts, map[string]any{"name": r["name"], "zone": r["zone"], "view": r["view"]})
		}
		row["name"], row["names"], row["domains"], row["contexts"], row["zone"], row["view"] = strings.ToLower(protectedText(row["label"])), names, domains, contexts, strings.Join(domains, ", "), ""
		if row["state"] == "open" {
			row["state_text"] = fmt.Sprintf("Open in %d domains", len(domains))
		}
		out = append(out, row)
	}
	return out
}

// ProtectedUnavailable keeps the report shape when local state cannot be read.
func ProtectedUnavailable(message string) map[string]any {
	return (protectedSnapshot{errors: []string{message}}).report(nil)
}

func (s *Service) ProtectedReport(ctx context.Context, rec *ProtectedRecord) map[string]any {
	x := s.protectedRead()
	// Resolve view IDs only for the report; preview fingerprints use original zones.
	views := map[string]string{}
	needViews := false
	for _, z := range x.zones {
		if strings.HasPrefix(protectedText(asMap(z)["view"]), "dns/view/") {
			needViews = true
		}
	}
	if needViews {
		if rows, err := s.protectedPages("/api/ddi/v1/dns/view"); err == nil {
			for _, v := range rows {
				m := asMap(v)
				views[protectedText(m["id"])] = protectedText(m["name"])
			}
		}
	}
	for _, z := range x.zones {
		m := asMap(z)
		id := protectedText(m["view"])
		if strings.HasPrefix(id, "dns/view/") {
			m["view"] = views[id]
			if m["view"] == "" {
				m["view"] = "View name unavailable"
			}
		}
	}
	res := x.report(rec)
	// DNS ownership is known without DHCP enrichment. Return the address if
	// device names cannot be read within the report's remaining time.
	leaseCtx, cancelLeases := context.WithTimeout(ctx, 2*time.Second)
	defer cancelLeases()
	leases := map[string]string{}
	for _, g := range asSlice(res["groups"]) {
		for _, v := range asSlice(asMap(g)["rows"]) {
			r := asMap(v)
			if r["state"] != "in_use" {
				continue
			}
			holders := []string{}
			for _, addr := range strings.Split(protectedText(r["holder"]), ", ") {
				if _, err := netip.ParseAddr(addr); err != nil {
					continue
				}
				holder, seen := leases[addr]
				if !seen {
					holder = addr
					if len(leases) < 50 && leaseCtx.Err() == nil {
						body, st, err := s.Rest.GetExCtx(leaseCtx, "/api/ddi/v1/dhcp/lease", map[string]string{"_filter": `address=="` + addr + `"`, "_limit": "1"})
						if err == nil && st == 200 {
							for _, l := range asSlice(asMap(body)["results"]) {
								if hostname := protectedText(asMap(l)["hostname"]); hostname != "" {
									holder = hostname + ", " + addr
									break
								}
							}
						}
						leases[addr] = holder
					}
				}
				holders = append(holders, holder)
			}
			if len(holders) > 0 {
				r["holder"] = strings.Join(holders, "; ")
			}
		}
	}
	return res
}

type protectedPlan struct {
	snapshot         protectedSnapshot
	policy, list     map[string]any
	etag             string
	names, requested []string
	dropped          []any
	before, after    []any
	fingerprint      string
	warnings         []string
	id               int
}

func (s *Service) protectedPlan(b map[string]any, account string, rec *ProtectedRecord, never []string) (*protectedPlan, int, error) {
	fail := func(st int, msg string) (*protectedPlan, int, error) { return nil, st, fmt.Errorf("%s", msg) }
	if account == "" {
		return fail(409, "Could not check which account is in use")
	}
	if b["action"] != nil && b["action"] != "action_block" {
		return fail(409, "The action changed. Preview again")
	}
	if b["position"] != nil {
		pos, ok := intOf(b["position"])
		if !ok || pos != 0 {
			return fail(409, "The position changed. Preview again")
		}
	}
	id, ok := intOf(b["policy_id"])
	if !ok || id <= 0 {
		return fail(400, "Pick a policy")
	}
	raw, ok := b["names"].([]any)
	if !ok || len(raw) == 0 || len(raw) > MaxListDomains {
		return fail(400, fmt.Sprintf("One list can hold at most %d names. Pick between 1 and %d names", MaxListDomains, MaxListDomains))
	}
	p := &protectedPlan{id: id, dropped: []any{}, names: []string{}, requested: []string{}, warnings: []string{"Blocking lookups does not stop a device registering the name again.", "A list entry may also block names beneath it.", "Real test lookup: not tested. This affects only clients using the selected policy."}}
	seen := map[string]bool{}
	for _, v := range raw {
		n := protectedName(v)
		if n == "" || len(n) > 253 {
			return fail(400, "Pick valid DNS names")
		}
		for _, label := range strings.Split(n, ".") {
			if label == "" || len(label) > 63 || strings.Trim(label, "abcdefghijklmnopqrstuvwxyz0123456789-") != "" || strings.HasPrefix(label, "-") || strings.HasSuffix(label, "-") {
				return fail(400, "Pick valid DNS names")
			}
		}
		if !seen[n] {
			seen[n] = true
			p.requested = append(p.requested, n)
		}
	}
	sort.Strings(p.requested)
	p.snapshot = s.protectedRead()
	if len(p.snapshot.errors) > 0 {
		return fail(502, strings.Join(p.snapshot.errors, "; "))
	}
	index := p.snapshot.recordIndex()
	relevantZones, relevantRecords := map[string]any{}, map[string]any{}
	for _, name := range p.requested {
		label := strings.Split(name, ".")[0]
		group := ""
		for _, g := range protectedGroups {
			for _, l := range g.labels {
				if strings.EqualFold(l, label) {
					group = g.key
				}
			}
		}
		own := false
		for _, z := range p.snapshot.zones {
			zm := asMap(z)
			if protectedOwn(zm) && protectedUnder(name, protectedName(zm["fqdn"])) {
				own = true
			}
		}
		if group == "" || group == "servers" || (!own && !protectedOutside(label)) {
			return fail(400, name+" cannot be blocked here")
		}
		for _, zv := range p.snapshot.zones {
			z := asMap(zv)
			zid := protectedText(z["id"])
			if protectedUnder(name, protectedName(z["fqdn"])) && protectedOwn(z) {
				relevantZones[zid] = z
			}
			for _, r := range append(append([]map[string]any{}, index[zid][label]...), index[zid]["*"]...) {
				rn := protectedRecordName(r, z)
				if rn != name && !(strings.HasPrefix(rn, "*.") && name != strings.TrimPrefix(rn, "*.") && protectedUnder(name, strings.TrimPrefix(rn, "*."))) {
					continue
				}
				relevantRecords[protectedHash(r)] = r
				src, readable := r["source"].([]any)
				if group == "network" || !readable || len(src) == 0 {
					return fail(400, name+" is in use or could not be checked; it cannot be blocked here")
				}
			}
		}
		left, _ := NeverAdd([]string{name}, never)
		if len(left) == 0 {
			p.dropped = append(p.dropped, map[string]any{"name": name, "why": "On the never-add list; not blocked"})
		} else {
			p.names = append(p.names, name)
		}
	}
	if len(p.names) == 0 {
		return p, 400, fmt.Errorf("Every name is on the never-add list; not blocked")
	}
	body, st, etag, err := s.Rest.GetETag(fmt.Sprintf("%s/security_policies/%d", atcfw, id), nil)
	p.policy = asMap(asMap(body)["results"])
	p.etag = etag
	if err != nil || st != 200 || len(p.policy) == 0 {
		return fail(502, "Could not check the selected policy")
	}
	if etag == "" {
		return fail(502, "Infoblox did not supply a policy version; nothing can be saved safely")
	}
	p.before, ok = protectedFullRules(p.policy)
	if !ok {
		return fail(502, "Could not check the policy's full rule order")
	}
	if rec != nil && !rec.Gone && (rec.Account != account || !rec.Made || rec.Pending) {
		return fail(409, "A previous change is unknown; look for the list in Infoblox before trying again")
	}
	count := 0
	for _, v := range p.snapshot.lists {
		l := asMap(v)
		if l["type"] == "custom_list" {
			count++
		}
		if l["name"] == ProtectedListName {
			lid, _ := intOf(l["id"])
			if rec == nil || rec.Gone || !rec.Made || rec.ListID != lid {
				return fail(409, "A list with this name already exists and was not made by Bloxsmith for this account")
			}
			p.list = l
		}
	}
	if p.list == nil && rec != nil && !rec.Gone {
		return fail(409, "The recorded list is missing or changed, check in Infoblox before creating another")
	}
	if p.list == nil && count >= MaxCustomLists {
		return fail(409, "This account already has 100 custom lists. Nothing was changed")
	}
	if p.list != nil {
		l, st, err := s.readList(rec.ListID)
		if err != nil || st != 200 {
			return fail(502, "Could not check the saved list")
		}
		p.list = l
		if !protectedResolveList(l, rec) {
			return fail(409, "The list changed, check in Infoblox")
		}
		if rec.PolicyID != id {
			return fail(409, "The list already belongs to another policy; undo that change first")
		}
		for _, v := range p.snapshot.policies {
			pol := asMap(v)
			pid, _ := intOf(pol["id"])
			if pid != id && protectedUses(pol, ProtectedListName) {
				return fail(409, "Another policy uses this list; changing it would affect clients outside this preview")
			}
		}
	}
	total := itemSet(p.list)
	for _, n := range p.names {
		total[n] = true
	}
	if len(total) > MaxListDomains {
		return fail(400, fmt.Sprintf("One list can hold at most %d names; undo or reduce the selection first", MaxListDomains))
	}
	p.after = append([]any{protectedRule()}, p.before...)
	found := 0
	for index, r := range p.before {
		m := asMap(r)
		if m["type"] == "custom_list" && m["data"] == ProtectedListName {
			found++
			if index != 0 || rec == nil || protectedRuleKey(m) != protectedRuleKey(rec.Rule) {
				return fail(409, "The rule changed, check in Infoblox")
			}
			p.after = p.before
		}
		if m["action"] == "action_allow" {
			p.warnings = append(p.warnings, "The new top rule overrides Allow rule: "+protectedText(m["data"]))
		}
	}
	if found > 1 {
		return fail(409, "More than one rule uses this list; check in Infoblox")
	}
	for _, v := range p.snapshot.internal {
		m := asMap(v)
		for _, dom := range asSlice(m["internal_domains"]) {
			for _, n := range p.names {
				if protectedUnder(n, protectedName(dom)) {
					p.warnings = append(p.warnings, "Internal-domain bypass list "+protectedText(m["name"])+" includes "+n+"; blocking may be bypassed")
				}
			}
		}
	}
	savedAt := ""
	if rec != nil {
		savedAt = rec.At
	}
	p.fingerprint = protectedHash([]any{account, savedAt, p.requested, p.names, p.dropped, id, "action_block", 0, p.policy, p.etag, p.list, relevantZones, relevantRecords})
	return p, 200, nil
}
func (p *protectedPlan) preview() map[string]any {
	return map[string]any{"ok": true, "fingerprint": p.fingerprint, "names": p.names, "dropped": p.dropped, "list": map[string]any{"name": ProtectedListName, "new": p.list == nil}, "policy": map[string]any{"id": p.id, "name": p.policy["name"], "before": p.before, "after": p.after}, "warnings": p.warnings, "error": ""}
}
func (s *Service) ProtectedPreview(b map[string]any, account string, rec *ProtectedRecord, never []string) (map[string]any, int) {
	if rec != nil && rec.Pending && !rec.Gone {
		if err := s.protectedRecover(account, rec); err != nil {
			return protectedFailure(409, "unknown", err.Error())
		}
	}
	p, st, err := s.protectedPlan(b, account, rec, never)
	if err != nil {
		if p != nil {
			res := p.preview()
			res["ok"], res["error"], res["fingerprint"] = false, err.Error(), ""
			return res, st
		}
		return protectedFailure(st, "not-sent", err.Error())
	}
	return p.preview(), 200
}
func protectedListDescription(rec *ProtectedRecord) string {
	return "Made by Bloxsmith Protected names (" + protectedHash([]string{rec.Account, rec.At})[:16] + ")"
}

func (s *Service) protectedRecover(account string, rec *ProtectedRecord) error {
	message := "A previous creation is unknown. Check Bloxsmith protected names in Infoblox. The recorded creation and names must match before Bloxsmith can use the list."
	if rec.Account != account || rec.Made {
		return fmt.Errorf("%s", message)
	}
	lists, err := s.protectedPages(atcfw + "/named_lists")
	if err != nil {
		return err
	}
	matches := []map[string]any{}
	for _, v := range lists {
		l := asMap(v)
		if l["name"] == ProtectedListName {
			matches = append(matches, l)
		}
	}
	if len(matches) == 0 {
		rec.Pending = false
		rec.Gone = true
		return nil
	}
	if len(matches) != 1 {
		return fmt.Errorf("%s", message)
	}
	id, ok := intOf(matches[0]["id"])
	if !ok || id <= 0 {
		return fmt.Errorf("%s", message)
	}
	l, st, err := s.readList(id)
	if err != nil || st != 200 || l["description"] != protectedListDescription(rec) || !protectedSameList(l, rec) {
		return fmt.Errorf("%s", message)
	}
	rec.ListID, rec.Made, rec.Pending = id, true, false
	return nil
}
func protectedListReadable(l map[string]any) bool {
	items, ok := l["items"].([]any)
	if !ok {
		return false
	}
	if l["item_count"] != nil {
		n, ok := intOf(l["item_count"])
		if !ok || n != len(items) {
			return false
		}
	}
	for _, item := range items {
		if _, ok := item.(string); !ok {
			return false
		}
	}
	return true
}
func protectedSameList(l map[string]any, r *ProtectedRecord) bool {
	if !protectedListReadable(l) {
		return false
	}
	if l["name"] != ProtectedListName || l["type"] != "custom_list" {
		return false
	}
	items, ok := l["items"].([]any)
	if !ok {
		return false
	}
	have := itemSet(l)
	if len(items) != len(r.Names) || len(have) != len(r.Names) {
		return false
	}
	for _, n := range r.Names {
		if !have[n] {
			return false
		}
	}
	return true
}

// A saved pending addition can have either landed in full or not landed.
// Neither case loses the original Undo record after a rejected/lost reply.
func protectedResolveList(l map[string]any, rec *ProtectedRecord) bool {
	if protectedSameList(l, rec) {
		rec.PendingNames = nil
		return true
	}
	if len(rec.PendingNames) == 0 {
		return false
	}
	next := *rec
	next.Names = append(append([]string{}, rec.Names...), rec.PendingNames...)
	sort.Strings(next.Names)
	if !protectedSameList(l, &next) {
		return false
	}
	rec.Names, rec.PendingNames = next.Names, nil
	return true
}

func protectedUses(p map[string]any, name string) bool {
	for _, r := range asSlice(p["rules"]) {
		m := asMap(r)
		if m["type"] == "custom_list" && m["data"] == name {
			return true
		}
	}
	return false
}
func (s *Service) ProtectedApply(b map[string]any, account string, rec *ProtectedRecord, never []string, save func(*ProtectedRecord) error) (map[string]any, int) {
	if protectedText(b["fingerprint"]) == "" {
		return protectedFailure(409, "not-sent", "Preview again before applying")
	}
	p, st, err := s.protectedPlan(b, account, rec, never)
	if err != nil {
		if st == 400 || st == 502 {
			st = 409
		}
		return protectedFailure(st, "not-sent", err.Error())
	}
	if b["fingerprint"] != p.fingerprint {
		return protectedFailure(409, "not-sent", "The names, findings or policy changed since the preview. Preview again")
	}
	if rec == nil || rec.Gone {
		rec = &ProtectedRecord{Account: account, At: time.Now().UTC().Format(time.RFC3339Nano), PolicyID: p.id, Policy: protectedText(p.policy["name"]), Names: []string{}, Rule: protectedRule()}
	}
	if p.list == nil {
		rec.Pending = true
		rec.Names = append([]string{}, p.names...)
		if save == nil || save(rec) != nil {
			return protectedFailure(500, "not-sent", "Could not save the Undo record; nothing was sent")
		}
		resp, st, err := s.Rest.Write("POST", atcfw+"/named_lists", map[string]any{"name": ProtectedListName, "type": "custom_list", "description": protectedListDescription(rec), "items_described": described(p.names)}, nil)
		id, ok := intOf(asMap(asMap(resp)["results"])["id"])
		if err != nil || st == 0 || st >= 500 || ((st == 200 || st == 201) && (!ok || id <= 0)) {
			return protectedFailure(502, "unknown", "The creation reply is unknown; look for the list Bloxsmith protected names in Infoblox. Retrying will not create another list")
		}
		if st != 200 && st != 201 {
			rec.Pending = false
			rec.Gone = true
			_ = save(rec)
			return protectedFailure(502, "rejected", "Infoblox refused the new list; nothing was changed")
		}
		rec.ListID, rec.Made, rec.Pending = id, true, false
		if save(rec) != nil {
			return protectedFailure(500, "partial", "The list was created but its Undo record could not be saved. Check in Infoblox")
		}
	} else {
		have := itemSet(p.list)
		add := []string{}
		for _, n := range p.names {
			if !have[n] {
				add = append(add, n)
			}
		}
		if len(add) > 0 {
			path := fmt.Sprintf("%s/named_lists/%d", atcfw, rec.ListID)
			body, st, etag, err := s.Rest.GetETag(path, nil)
			if err != nil || st != 200 || etag == "" || protectedHash(asMap(asMap(body)["results"])) != protectedHash(p.list) {
				return protectedFailure(409, "not-sent", "The list changed or its version could not be checked; preview again")
			}
			rec.PendingNames = append([]string{}, add...)
			if save(rec) != nil {
				return protectedFailure(500, "not-sent", "Could not save the Undo record")
			}
			_, st, err = s.Rest.WriteIfMatch("PATCH", path+"/items", map[string]any{"inserted_items_described": described(add)}, nil, etag)
			if err != nil || st < 200 || st >= 300 {
				return protectedFailure(502, "partial", "The list update was not confirmed; check in Infoblox")
			}
			rec.Names = append(rec.Names, add...)
			sort.Strings(rec.Names)
			rec.PendingNames = nil
			if save(rec) != nil {
				return protectedFailure(500, "partial", "The list was updated but the Undo record could not be saved")
			}
		}
	}
	l, _, err := s.readList(rec.ListID)
	if err != nil || !protectedSameList(l, rec) {
		return protectedFailure(502, "partial", "The list could not be read back exactly; the policy was left alone")
	}
	body, st, etag, err := s.Rest.GetETag(fmt.Sprintf("%s/security_policies/%d", atcfw, p.id), nil)
	pol := asMap(asMap(body)["results"])
	if err != nil || st != 200 || etag == "" || etag != p.etag || protectedHash(pol) != protectedHash(p.policy) {
		return protectedFailure(409, "partial", "The list is saved but the policy changed; preview again")
	}
	if protectedHash(p.before) != protectedHash(p.after) {
		rec.RuleWritten = true
		if save(rec) != nil {
			return protectedFailure(500, "partial", "Could not save the Undo record; the policy was left alone")
		}
		pol["rules"] = p.after
		_, st, err = s.Rest.WriteIfMatch("PUT", fmt.Sprintf("%s/security_policies/%d", atcfw, p.id), pol, nil, etag)
		if err != nil || st < 200 || st >= 300 {
			return protectedFailure(502, "partial", "The list is saved but the policy write was not confirmed; check in Infoblox")
		}
	}
	got, _, err := s.readPolicy(p.id)
	if err != nil || !protectedRulesEqual(got["rules"], p.after) {
		return protectedFailure(502, "unverified", "Reading the policy back did not preserve every rule in order; check in Infoblox")
	}
	res := p.preview()
	res["outcome"], res["test_lookup"] = "verified", "not tested"
	return res, 200
}

func (s *Service) ProtectedUndo(b map[string]any, account string, rec *ProtectedRecord, save func(*ProtectedRecord) error) (map[string]any, int) {
	if rec != nil && (rec.Account != account || (!rec.Made && !rec.Gone)) {
		return protectedFailure(409, "not-sent", "This account has no record that Bloxsmith made these objects")
	}
	if rec == nil || rec.Gone {
		return map[string]any{"ok": true, "outcome": "already gone", "changes": []any{}, "fingerprint": ""}, 200
	}
	l, ls, err := s.readList(rec.ListID)
	if err != nil && ls != 404 {
		return protectedFailure(502, "not-sent", "Could not check the list")
	}
	if ls != 404 && !protectedResolveList(l, rec) {
		return protectedFailure(409, "not-sent", "The list changed, check in Infoblox")
	}
	path := fmt.Sprintf("%s/security_policies/%d", atcfw, rec.PolicyID)
	body, st, etag, err := s.Rest.GetETag(path, nil)
	pol := asMap(asMap(body)["results"])
	if err != nil || st != 200 || etag == "" {
		return protectedFailure(502, "not-sent", "Could not check the policy and its version")
	}
	rules, ok := protectedFullRules(pol)
	if !ok {
		return protectedFailure(502, "not-sent", "Could not check all policy rules")
	}
	keep := []any{}
	matches := 0
	for _, r := range rules {
		m := asMap(r)
		if m["type"] == "custom_list" && m["data"] == ProtectedListName {
			if !rec.RuleWritten || protectedRuleKey(m) != protectedRuleKey(rec.Rule) {
				return protectedFailure(409, "not-sent", "The rule changed, check in Infoblox")
			}
			matches++
		} else {
			keep = append(keep, r)
		}
	}
	if matches > 1 {
		return protectedFailure(409, "not-sent", "The rule changed, check in Infoblox")
	}
	policies, err := s.protectedPages(atcfw + "/security_policies")
	if err != nil {
		return protectedFailure(502, "not-sent", err.Error())
	}
	used := false
	for _, v := range policies {
		p := asMap(v)
		id, _ := intOf(p["id"])
		if _, ok := protectedFullRules(p); !ok {
			return protectedFailure(502, "not-sent", "Could not check every policy")
		}
		if id != rec.PolicyID && protectedUses(p, ProtectedListName) {
			used = true
		}
	}
	changes := []any{}
	if matches == 1 {
		changes = append(changes, "Remove the protected names rule from "+rec.Policy)
	}
	if ls != 404 {
		if used {
			changes = append(changes, "Keep the list: still used by another policy")
		} else {
			changes = append(changes, "Remove the list Bloxsmith protected names")
		}
	}
	fp := protectedHash([]any{account, rec, pol, etag, l, policies})
	if b["dry"] != false {
		return map[string]any{"ok": true, "outcome": "preview", "fingerprint": fp, "changes": changes, "error": ""}, 200
	}
	if b["fingerprint"] != fp {
		return protectedFailure(409, "not-sent", "The policy or list changed since the Undo preview. Preview again")
	}
	if matches == 1 {
		pol["rules"] = keep
		_, st, err = s.Rest.WriteIfMatch("PUT", path, pol, nil, etag)
		if err != nil || st < 200 || st >= 300 {
			return protectedFailure(502, "partial", "The rule removal was not confirmed; the list was kept")
		}
		got, _, err := s.readPolicy(rec.PolicyID)
		if err != nil || !protectedRulesEqual(got["rules"], keep) {
			return protectedFailure(502, "partial", "The remaining rules did not read back in order; the list was kept")
		}
	}
	// Re-read every policy after rule removal, so another policy cannot be
	// silently broken by deleting its list. Infoblox also refuses in-use deletes.
	policies, err = s.protectedPages(atcfw + "/security_policies")
	if err != nil {
		return protectedFailure(502, "partial", "Could not check list use after removing the rule; the list was kept")
	}
	for _, v := range policies {
		p := asMap(v)
		if _, ok := protectedFullRules(p); !ok {
			return protectedFailure(502, "partial", "Could not check all policies; the list was kept")
		}
		if protectedUses(p, ProtectedListName) {
			return map[string]any{"ok": true, "outcome": "partial", "error": "The rule was removed; the list is still used by another policy and was kept", "fingerprint": fp, "changes": changes}, 200
		}
	}
	if ls != 404 {
		// Verify the list again immediately before its delete.
		listPath := fmt.Sprintf("%s/named_lists/%d", atcfw, rec.ListID)
		body, readStatus, listETag, err := s.Rest.GetETag(listPath, nil)
		current := asMap(asMap(body)["results"])
		if err != nil || readStatus != 200 || listETag == "" || protectedHash(current) != protectedHash(l) {
			return protectedFailure(409, "partial", "The list changed or its version could not be checked; the list was kept")
		}
		_, st, err = s.Rest.WriteIfMatch("DELETE", listPath, nil, nil, listETag)
		if err != nil || (st != 404 && (st < 200 || st >= 300)) {
			return protectedFailure(502, "partial", "The rule was removed but the list removal was not confirmed")
		}
		_, st, _ = s.readList(rec.ListID)
		if st != 404 {
			return protectedFailure(502, "unverified", "The list removal could not be verified")
		}
	}
	rec.Gone = true
	if save == nil || save(rec) != nil {
		return protectedFailure(500, "partial", "Objects were removed but the Undo record could not be saved")
	}
	return map[string]any{"ok": true, "outcome": "undone", "fingerprint": fp, "changes": changes, "error": ""}, 200
}

// ProtectedDemo is an isolated sample world. It has no REST client, so even
// an invalid request cannot turn a demo action into an Infoblox call.
type ProtectedDemo struct {
	account, owner, zone     string
	records, policies, lists []any
	made                     map[string]bool
	record                   *ProtectedRecord
	generation               int
}

func NewProtectedDemo(account, owner string) *ProtectedDemo {
	d := &ProtectedDemo{account: account, owner: owner, zone: "demo-" + protectedHash([]string{account, owner})[:12] + ".example", records: []any{}, lists: []any{}, made: map[string]bool{}}
	d.policies = []any{map[string]any{"id": 1, "name": "Default global policy (sample)", "is_default": true, "rules": []any{}}, map[string]any{"id": 7, "name": "Protected names demo", "is_default": false, "rules": []any{}}}
	return d
}
func (d *ProtectedDemo) snapshot() protectedSnapshot {
	return protectedSnapshot{zones: []any{map[string]any{"id": "demo-zone", "fqdn": d.zone, "view": "Your demo view", "primary_type": "cloud"}}, records: d.records, policies: d.policies, lists: d.lists, internal: []any{}, errors: []string{}}
}
func (d *ProtectedDemo) Action(action string) (map[string]any, int) {
	switch action {
	case "plant":
		for id := range d.made {
			if strings.HasPrefix(id, "demo-record-") {
				return map[string]any{"ok": true, "error": ""}, 200
			}
		}
		d.generation++
		id := fmt.Sprintf("demo-record-%d", d.generation)
		d.records = append(d.records, map[string]any{"id": id, "name_in_zone": "wpad", "zone": "demo-zone", "source": []any{"DYNAMIC"}, "dns_rdata": "192.0.2.66"})
		d.made[id] = true
	case "reset":
		keep := []any{}
		for _, r := range d.records {
			if !d.made[protectedText(asMap(r)["id"])] {
				keep = append(keep, r)
			}
		}
		d.records = keep
		if d.record != nil && d.record.Account == d.account && d.record.Made {
			for _, p := range d.policies {
				pol := asMap(p)
				if pol["id"] != 7 {
					continue
				}
				rules := []any{}
				for _, r := range asSlice(pol["rules"]) {
					if protectedHash(r) != protectedHash(d.record.Rule) {
						rules = append(rules, r)
					}
				}
				pol["rules"] = rules
			}
			lists := []any{}
			for _, l := range d.lists {
				if !d.made["list-"+protectedText(asMap(l)["id"])] {
					lists = append(lists, l)
				}
			}
			d.lists = lists
		}
		d.made = map[string]bool{}
		d.record = nil
		d.generation++
	default:
		return protectedFailure(400, "not-sent", "Choose plant or reset")
	}
	return map[string]any{"ok": true, "error": ""}, 200
}
func (d *ProtectedDemo) Report() map[string]any {
	res := d.snapshot().report(d.record)
	tiles := asMap(res["tiles"])
	blocked := 0
	for _, g := range asSlice(res["groups"]) {
		for _, v := range asSlice(asMap(g)["rows"]) {
			r := asMap(v)
			if r["listed"] == true && d.lookup(protectedText(r["name"])) == "blocked" {
				r["state"], r["state_text"], r["note"] = "blocked", "Sample lookup blocked", "In-memory demo result; this is not a real DNS test."
				blocked++

			}
		}
	}
	tiles["blocked"] = blocked
	res["listed_not_tested"] = 0
	return res
}
func (d *ProtectedDemo) lookup(name string) string {
	// Evaluate the sample policy in order. No socket or resolver is involved.
	for _, v := range asSlice(asMap(d.policies[1])["rules"]) {
		r := asMap(v)
		for _, l := range d.lists {
			m := asMap(l)
			if r["data"] != m["name"] {
				continue
			}
			for n := range itemSet(m) {
				if protectedUnder(name, n) {
					if r["action"] == "action_block" {
						return "blocked"
					}
					return "answered"
				}
			}
		}
	}
	return "answered"
}
func (d *ProtectedDemo) Preview(b map[string]any) (map[string]any, int) {
	id, ok := intOf(b["policy_id"])
	if !ok || id != 7 {
		return protectedFailure(400, "not-sent", "Pick the Protected names demo policy; the default global policy is never changed")
	}
	if b["action"] != nil && b["action"] != "action_block" {
		return protectedFailure(409, "not-sent", "The action changed. Preview again")
	}
	if b["position"] != nil {
		pos, ok := intOf(b["position"])
		if !ok || pos != 0 {
			return protectedFailure(409, "not-sent", "The position changed. Preview again")
		}
	}
	raw, ok := b["names"].([]any)
	if !ok || len(raw) == 0 || len(raw) > MaxListDomains {
		return protectedFailure(400, "not-sent", "Pick names from the report")
	}
	allowed := map[string]bool{}
	for _, g := range asSlice(d.snapshot().report(d.record)["groups"]) {
		for _, v := range asSlice(asMap(g)["rows"]) {
			r := asMap(v)
			allowed[protectedText(r["name"])] = r["can_block"] == true
			if names, ok := r["names"].([]string); ok {
				for _, n := range names {
					allowed[n] = r["can_block"] == true
				}
			}
		}
	}
	names := []string{}
	seen := map[string]bool{}
	for _, v := range raw {
		n := protectedName(v)
		if !allowed[n] {
			return protectedFailure(400, "not-sent", n+" cannot be blocked here")
		}
		if !seen[n] {
			names = append(names, n)
			seen[n] = true
		}
	}
	sort.Strings(names)
	before := asSlice(asMap(d.policies[1])["rules"])
	after := before
	if !protectedUses(asMap(d.policies[1]), ProtectedListName) {
		after = append([]any{protectedRule()}, before...)
	}
	fp := protectedHash([]any{d.account, d.owner, d.generation, names, id, "action_block", 0, d.snapshot().records, d.policies, d.lists})
	return map[string]any{"ok": true, "fingerprint": fp, "names": names, "dropped": []any{}, "list": map[string]any{"name": ProtectedListName, "new": len(d.lists) == 0}, "policy": map[string]any{"id": 7, "name": "Protected names demo", "before": before, "after": after}, "warnings": []string{"Blocking lookups does not stop a device registering the name again.", "A list entry may also block names beneath it.", "All changes and lookup results here are in-memory samples."}, "error": ""}, 200
}
func (d *ProtectedDemo) Apply(b map[string]any) (map[string]any, int) {
	pre, st := d.Preview(b)
	if st != 200 {
		return pre, 409
	}
	if protectedText(b["fingerprint"]) == "" || b["fingerprint"] != pre["fingerprint"] {
		return protectedFailure(409, "not-sent", "The demo changed since the preview. Preview again")
	}
	names := pre["names"].([]string)
	items := []any{}
	seen := map[string]bool{}
	if d.record != nil && !d.record.Gone {
		for _, n := range d.record.Names {
			seen[n] = true
			items = append(items, n)
		}
	}
	for _, n := range names {
		if !seen[n] {
			items = append(items, n)
			seen[n] = true
		}
	}
	d.lists = []any{map[string]any{"id": 901, "name": ProtectedListName, "type": "custom_list", "items": items}}
	d.made["list-901"] = true
	asMap(d.policies[1])["rules"] = asMap(pre["policy"])["after"]
	all := []string{}
	for n := range seen {
		all = append(all, n)
	}
	sort.Strings(all)
	d.record = &ProtectedRecord{Account: d.account, At: time.Now().UTC().Format(time.RFC3339), PolicyID: 7, Policy: "Protected names demo", ListID: 901, Made: true, Names: all, Rule: protectedRule(), RuleWritten: true}
	result := "blocked"
	for _, n := range names {
		if d.lookup(n) != "blocked" {
			result = "answered"
		}
	}
	return map[string]any{"ok": true, "outcome": "verified", "error": "", "test_lookup": result}, 200
}
func (d *ProtectedDemo) Undo(b map[string]any) (map[string]any, int) {
	if d.record == nil || d.record.Gone {
		return map[string]any{"ok": true, "outcome": "already gone", "changes": []any{}, "fingerprint": ""}, 200
	}
	fp := protectedHash([]any{d.account, d.owner, d.record, d.policies, d.lists})
	changes := []any{"Remove the sample rule", "Remove the sample list"}
	if b["dry"] != false {
		return map[string]any{"ok": true, "outcome": "preview", "fingerprint": fp, "changes": changes}, 200
	}
	if b["fingerprint"] != fp {
		return protectedFailure(409, "not-sent", "The demo changed since the Undo preview")
	}
	keep := []any{}
	for _, r := range asSlice(asMap(d.policies[1])["rules"]) {
		if protectedHash(r) != protectedHash(d.record.Rule) {
			keep = append(keep, r)
		}
	}
	asMap(d.policies[1])["rules"] = keep
	d.lists = []any{}
	d.record.Gone = true
	delete(d.made, "list-901")
	return map[string]any{"ok": true, "outcome": "undone", "changes": changes, "fingerprint": fp, "error": ""}, 200
}
