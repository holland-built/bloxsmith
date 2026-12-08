package dashboard

import (
	"context"
	_ "embed"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"net/netip"
	"net/url"
	"sort"
	"strings"
	"sync"
	"time"
)

//go:embed protected_names.json
var protectedWorkbook []byte

type protectedWorkbookRow struct {
	Row        int    `json:"row"`
	Name       string `json:"name"`
	Category   string `json:"category"`
	Risk       string `json:"risk"`
	RiskType   string `json:"riskType"`
	UsedBy     string `json:"usedBy"`
	Mitigation string `json:"mitigation"`
}

// protectedEntry is one distinct workbook name and every row it came from.
type protectedEntry struct {
	key  string
	rows []protectedWorkbookRow
}

var protectedRisks = map[string]int{"Critical": 0, "High": 1, "Medium": 2, "Low": 3}

func protectedEntries() ([]protectedEntry, int, error) {
	var workbook []protectedWorkbookRow
	if err := json.Unmarshal(protectedWorkbook, &workbook); err != nil {
		return nil, 0, err
	}
	at := map[string]int{}
	out := []protectedEntry{}
	for _, row := range workbook {
		key := strings.ToLower(row.Name)
		i, ok := at[key]
		if !ok {
			i = len(out)
			at[key] = i
			out = append(out, protectedEntry{key: key})
		}
		out[i].rows = append(out[i].rows, row)
	}
	return out, len(workbook), nil
}

// protectedCheckable says whether the record filter, which sees only the name
// inside a zone, can answer for this workbook entry. Prose rows, wildcards,
// <placeholders> and full hostnames cannot be answered that way.
func protectedCheckable(key string) bool {
	if strings.ContainsAny(key, " <>*") {
		return false
	}
	return !strings.Contains(key, ".") || strings.HasPrefix(key, "_")
}

func protectedRecordFilter(entries []protectedEntry) string {
	labels := []string{"[*]"}
	for _, e := range entries {
		if !protectedCheckable(e.key) {
			continue
		}
		labels = append(labels, strings.ReplaceAll(e.key, ".", "[.]"))
		// _msdcs is often its own zone, where the name stops before it.
		if head, _, ok := strings.Cut(e.key, "._msdcs"); ok {
			labels = append(labels, strings.ReplaceAll(head, ".", "[.]"))
		}
	}
	sort.Strings(labels)
	return `name_in_zone~"^((` + strings.Join(labels, "|") + `)([.].*)?)$"`
}

// ProtectedComparison reads DNS records and scopes from the selected Portal
// account and answers once per distinct name. RPZ evidence stays unknown until
// that source can be read with a verified scope mapping.
func (s *Service) ProtectedComparison(ctx context.Context) map[string]any {
	entries, workbookRows, err := protectedEntries()
	if err != nil {
		return map[string]any{"ok": false, "names": []any{}, "errors": []string{"Could not read the protected-name workbook"}}
	}
	var snapshot protectedSnapshot
	var views, records []any
	var viewErr, recordErr error
	var wg sync.WaitGroup
	wg.Add(3)
	go func() { defer wg.Done(); snapshot = s.protectedReadWith(ctx, false) }()
	go func() {
		defer wg.Done()
		views, viewErr = s.protectedPagesCtx(ctx, "/api/ddi/v1/dns/view", map[string]string{"_fields": "id,name"}, nil)
	}()
	go func() {
		defer wg.Done()
		records, recordErr = s.protectedPagesCtx(ctx, "/api/ddi/v1/dns/record", map[string]string{"_filter": protectedRecordFilter(entries), "_fields": "id,name_in_zone,absolute_name_spec,zone,view,type,dns_rdata"}, nil)
	}()
	wg.Wait()

	problems := []string{}
	if viewErr != nil {
		problems = append(problems, "Could not read DNS views")
	}
	// A failed zone read leaves the slice nil; a read of no zones does not.
	zonesRead := snapshot.zones != nil
	if !zonesRead {
		problems = append(problems, "Could not read authoritative DNS zones")
	}
	if recordErr != nil {
		problems = append(problems, "Could not read matching DNS records")
	}
	viewNames := map[string]string{}
	for _, value := range views {
		view := asMap(value)
		viewNames[protectedText(view["id"])] = protectedText(view["name"])
	}
	zones := map[string]map[string]any{}
	reverse := map[string]bool{}
	grids := map[string]bool{}
	for _, value := range snapshot.zones {
		zone := asMap(value)
		name := protectedName(zone["fqdn"])
		if protectedUnder(name, "in-addr.arpa") || protectedUnder(name, "ip6.arpa") {
			reverse[protectedText(zone["id"])] = true
			continue
		}
		zones[protectedText(zone["id"])] = zone
		if grid := protectedText(asMap(zone["tags"])["nios/grid_name"]); grid != "" {
			grids[grid] = true
		}
	}
	if zonesRead && len(zones) == 0 {
		problems = append(problems, "No DNS zones were returned, so no records were checked")
	}
	complete := zonesRead && len(zones) > 0 && recordErr == nil

	byLabel := map[string][]map[string]any{}
	wildcards := []any{}
	if complete {
		for _, value := range records {
			record := asMap(value)
			zoneID := protectedText(record["zone"])
			if reverse[zoneID] {
				continue
			}
			zone := zones[zoneID]
			tags := asMap(zone["tags"])
			grid := protectedText(tags["nios/grid_name"])
			platform := "uddi"
			if grid != "" || tags["nios/imported"] == "true" {
				platform = "nios"
			}
			viewID := protectedText(zone["view"])
			if viewID == "" {
				viewID = protectedText(record["view"])
			}
			view := viewNames[viewID]
			if view == "" {
				view = "name not returned"
			}
			zoneName := protectedText(zone["fqdn"])
			if zoneName == "" {
				zoneName = "Zone not returned"
			}
			label := strings.ToLower(protectedText(record["name_in_zone"]))
			place := map[string]any{"id": record["id"], "platform": platform, "grid": grid, "view": view, "zone": zoneName, "name": protectedRecordName(record, zone), "type": record["type"], "value": protectedText(record["dns_rdata"])}
			if label == "*" || strings.HasPrefix(label, "*.") {
				wildcards = append(wildcards, place)
				continue
			}
			// Index every leading run of labels, so wpad.lab counts for wpad.
			parts := strings.Split(label, ".")
			for i := range parts {
				key := strings.Join(parts[:i+1], ".")
				byLabel[key] = append(byLabel[key], place)
			}
			if lower := protectedName(zone["fqdn"]); strings.HasPrefix(lower, "_msdcs.") {
				byLabel[label+"._msdcs"] = append(byLabel[label+"._msdcs"], place)
			}
		}
	}

	names := []any{}
	for _, e := range entries {
		first := e.rows[0]
		risk := first.Risk
		rowNumbers, uses, codes := []int{}, []string{}, []string{}
		seen := map[string]bool{}
		for _, row := range e.rows {
			rowNumbers = append(rowNumbers, row.Row)
			if protectedRisks[row.Risk] < protectedRisks[risk] {
				risk = row.Risk
			}
			if !seen["u"+row.UsedBy] {
				uses, seen["u"+row.UsedBy] = append(uses, row.UsedBy), true
			}
			if !seen["m"+row.Mitigation] {
				codes, seen["m"+row.Mitigation] = append(codes, row.Mitigation), true
			}
		}
		status, places := "none", []map[string]any{}
		switch {
		case !protectedCheckable(e.key):
			status = "not_checked"
		case !complete:
			status = "unchecked"
		case len(byLabel[e.key]) > 0:
			status, places = "found", byLabel[e.key]
		}
		policy := map[string]any{"status": "not_checked"}
		if protectedCheckable(e.key) {
			policy = comparisonPolicyEvidence(snapshot, first.Name)
		}
		names = append(names, map[string]any{
			"name": first.Name, "rows": rowNumbers, "risk": risk, "usedBy": strings.Join(uses, "; "), "mitigation": strings.Join(codes, "; "),
			"records": map[string]any{"status": status, "places": places}, "policy": policy,
		})
	}
	gridNames := []string{}
	for grid := range grids {
		gridNames = append(gridNames, grid)
	}
	sort.Strings(gridNames)
	return map[string]any{"ok": len(problems) == 0, "names": names, "wildcards": wildcards, "errors": problems,
		"checked_at": time.Now().UTC().Format(time.RFC3339), "workbook_rows": workbookRows, "distinct_names": len(entries),
		"zones_checked": len(zones), "reverse_zones": len(reverse), "grids": gridNames}
}

func comparisonPolicyEvidence(snapshot protectedSnapshot, name string) map[string]any {
	if len(snapshot.errors) > 0 {
		return map[string]any{"status": "unchecked"}
	}
	lists := map[string]map[string]any{}
	for _, value := range snapshot.lists {
		list := asMap(value)
		lists[protectedText(list["name"])] = list
	}
	items := []any{}
	for _, value := range snapshot.policies {
		policy := asMap(value)
		for _, ruleValue := range asSlice(policy["rules"]) {
			rule := asMap(ruleValue)
			if rule["type"] != "custom_list" || (rule["action"] != "action_block" && rule["action"] != "action_block_nolog") {
				continue
			}
			listName := protectedText(rule["data"])
			list, ok := lists[listName]
			if !ok || !protectedListReadable(list) {
				return map[string]any{"status": "unchecked"}
			}
			if protectedListed(itemSet(list), protectedName(name)) {
				items = append(items, map[string]any{"name": protectedText(policy["name"]), "list": listName})
			}
		}
	}
	if len(items) > 0 {
		return map[string]any{"status": "found", "items": items}
	}
	return map[string]any{"status": "none"}
}

const (
	protectedDHCPTTL = 10 * time.Minute
	// The largest lists take a minute or more at four reads at once.
	protectedDHCPTimeout = 5 * time.Minute
)

var protectedDHCPCodes = map[int]bool{252: true, 15: true, 119: true, 66: true, 67: true, 42: true, 150: true}

var protectedDHCPLists = []struct{ path, label, fields string }{
	{"dhcp/server", "server profile", "id,name,tags,dhcp_options"},
	{"dhcp/option_group", "option group", "id,name,tags,dhcp_options"},
	{"ipam/ip_space", "IP space", "id,name,tags,dhcp_options"},
	{"ipam/address_block", "address block", "id,name,address,cidr,space,tags,dhcp_options"},
	{"ipam/subnet", "subnet", "id,name,address,cidr,space,tags,dhcp_options"},
	{"ipam/range", "range", "id,name,start,end,space,tags,dhcp_options"},
	{"dhcp/fixed_address", "fixed address", "id,name,address,ip_space,tags,dhcp_options"},
}

// ProtectedDHCP reports which listed names DHCP options are configured to hand
// out. A complete answer is kept per account; fresh drops it first.
func (s *Service) ProtectedDHCP(ctx context.Context, account string, fresh bool) map[string]any {
	key := "protected-dhcp|" + account + "|" + s.Rest.TenantTag()
	if fresh {
		s.Cache.InvalidatePrefix(key)
	}
	v, _ := s.Cache.DoTTL(key, protectedDHCPTTL, func() (any, error) {
		// The answer is shared and cached, so a closed page does not cancel it.
		readCtx, cancel := context.WithTimeout(context.WithoutCancel(ctx), protectedDHCPTimeout)
		defer cancel()
		res := s.protectedDHCPRead(readCtx)
		if res["ok"] != true {
			return res, errors.New("incomplete DHCP read")
		}
		return res, nil
	})
	if res, ok := v.(map[string]any); ok {
		return res
	}
	return map[string]any{"ok": false, "names": map[string]any{}, "errors": []string{"Could not read DHCP options"}}
}

type protectedDHCPObject struct {
	group   string // set when this is an option group
	where   string
	options []any
	// platform is empty when the setting belongs to no one DNS system.
	platform, grid string
}

// protectedOptions reads dhcp_options strictly. Infoblox sends [] when nothing
// is set, so a missing or oddly shaped value is an incomplete answer.
func protectedOptions(value any) ([]any, bool) {
	options, ok := value.([]any)
	for _, option := range options {
		if _, isObject := option.(map[string]any); !isObject {
			return nil, false
		}
	}
	return options, ok
}

func protectedSystem(tags map[string]any) (platform, grid string) {
	grid = protectedText(tags["nios/grid_name"])
	if grid != "" || tags["nios/imported"] == "true" {
		platform = "nios"
	}
	return platform, grid
}

func (s *Service) protectedDHCPRead(ctx context.Context) map[string]any {
	problems := []string{}
	slots := make(chan struct{}, 4)
	// Option codes first: the same number exists in several option spaces.
	spaces, spaceErr := s.protectedPagesCtx(ctx, "/api/ddi/v1/dhcp/option_space", map[string]string{"_fields": "id,protocol"}, slots)
	codes, codeErr := s.protectedPagesCtx(ctx, "/api/ddi/v1/dhcp/option_code", map[string]string{"_fields": "id,code,type,option_space"}, slots)
	if spaceErr != nil || codeErr != nil {
		return map[string]any{"ok": false, "names": map[string]any{}, "errors": []string{"Could not read DHCP option codes"}, "checked_at": time.Now().UTC().Format(time.RFC3339)}
	}
	// DHCPv6 numbers mean other things.
	v6 := map[string]bool{}
	for _, value := range spaces {
		space := asMap(value)
		v6[protectedText(space["id"])] = space["protocol"] == "ip6"
	}
	type optionCode struct {
		code int
		hex  bool
	}
	wanted := map[string]optionCode{}
	for _, value := range codes {
		m := asMap(value)
		code, ok := intOf(m["code"])
		if ok && protectedDHCPCodes[code] && !v6[protectedText(m["option_space"])] {
			wanted[protectedText(m["id"])] = optionCode{code, m["type"] == "hex"}
		}
	}

	results := make([][]any, len(protectedDHCPLists))
	failed := make([]error, len(protectedDHCPLists))
	var global []any
	var globalErr error
	var wg sync.WaitGroup
	wg.Add(1)
	go func() {
		defer wg.Done()
		slots <- struct{}{}
		defer func() { <-slots }()
		body, st, err := s.Rest.GetExCtx(ctx, "/api/ddi/v1/dhcp/global", map[string]string{"_fields": "dhcp_options"})
		result, ok := asMap(body)["result"].(map[string]any)
		if err != nil || st != 200 || !ok {
			globalErr = fmt.Errorf("global")
			return
		}
		if global, ok = protectedOptions(result["dhcp_options"]); !ok {
			globalErr = fmt.Errorf("global")
		}
	}()
	for i, list := range protectedDHCPLists {
		wg.Add(1)
		go func(i int, path, fields string) {
			defer wg.Done()
			results[i], failed[i] = s.protectedPagesCtx(ctx, "/api/ddi/v1/"+path, map[string]string{"_fields": fields}, slots)
		}(i, list.path, list.fields)
	}
	wg.Wait()
	if globalErr != nil {
		problems = append(problems, "Could not read global DHCP settings")
	}

	objects := []protectedDHCPObject{{where: "Global DHCP settings", options: global}}
	spaceTags := map[string]map[string]any{}
	for i, list := range protectedDHCPLists {
		if list.path != "ipam/ip_space" {
			continue
		}
		for _, value := range results[i] {
			m := asMap(value)
			spaceTags[protectedText(m["id"])] = asMap(m["tags"])
		}
	}
	groups := map[string]protectedDHCPObject{}
	groupUses := map[string][]string{}
	for i, list := range protectedDHCPLists {
		if failed[i] != nil {
			problems = append(problems, "Could not read the DHCP "+list.label+" list")
		}
		unreadable := false
		for _, value := range results[i] {
			m := asMap(value)
			options, ok := protectedOptions(m["dhcp_options"])
			unreadable = unreadable || !ok
			object := protectedDHCPObject{where: "DHCP " + list.label + " " + protectedDHCPName(m), options: options}
			object.platform, object.grid = protectedSystem(asMap(m["tags"]))
			// An address object belongs where its IP space does.
			if object.platform == "" && (strings.HasPrefix(list.path, "ipam/") || list.path == "dhcp/fixed_address") {
				space := protectedText(m["space"])
				if space == "" {
					space = protectedText(m["ip_space"])
				}
				if object.platform, object.grid = protectedSystem(spaceTags[space]); object.platform == "" {
					object.platform = "uddi"
				}
			}
			if list.path == "dhcp/option_group" {
				object.group = protectedText(m["id"])
				groups[object.group] = object
				continue
			}
			objects = append(objects, object)
		}
		if unreadable {
			problems = append(problems, "Could not read all DHCP "+list.label+" options")
		}
	}
	// An option is reported where it is set. A group's options are reported
	// once on the group, with the places that point at the group.
	for _, object := range objects {
		for _, value := range object.options {
			if o := asMap(value); o["type"] == "group" {
				id := protectedText(o["group"])
				groupUses[id] = append(groupUses[id], object.where)
				if _, ok := groups[id]; !ok && len(problems) == 0 {
					problems = append(problems, "Could not read a DHCP option group that is in use")
				}
			}
		}
	}
	groupIDs := []string{}
	for id := range groups {
		groupIDs = append(groupIDs, id)
	}
	sort.Strings(groupIDs)
	for _, id := range groupIDs {
		objects = append(objects, groups[id])
	}

	entries, _, err := protectedEntries()
	if err != nil {
		problems = append(problems, "Could not read the protected-name workbook")
	}
	listed := map[string]bool{}
	for _, e := range entries {
		if protectedCheckable(e.key) && !strings.Contains(e.key, ".") {
			listed[e.key] = true
		}
	}
	names := map[string][]any{}
	for _, object := range objects {
		for _, value := range object.options {
			o := asMap(value)
			code, ok := wanted[protectedText(o["option_code"])]
			text := protectedText(o["option_value"])
			if !ok || o["type"] == "group" || text == "" {
				continue
			}
			if code.code == 119 {
				decoded, readable := protectedSearchList(text, code.hex)
				if !readable {
					problems = append(problems, "Could not read the option 119 value on "+object.where)
					continue
				}
				text = decoded
			} else if code.hex {
				text = protectedUnhex(text)
			}
			hit := map[string]any{"where": object.where, "code": code.code, "value": text, "platform": object.platform, "grid": object.grid}
			matched := []string{}
			if code.code == 252 {
				matched = []string{"wpad"}
			} else {
				for _, label := range protectedValueLabels(code.code, text) {
					if listed[label] {
						matched = append(matched, label)
					}
				}
			}
			if len(matched) == 0 {
				continue
			}
			if object.group != "" {
				hit["used_by"] = append([]string{}, groupUses[object.group]...)
			}
			for _, name := range matched {
				names[name] = append(names[name], hit)
			}
		}
	}
	return map[string]any{"ok": len(problems) == 0, "names": names, "errors": problems, "checked_at": time.Now().UTC().Format(time.RFC3339)}
}

func protectedDHCPName(m map[string]any) string {
	address := protectedText(m["address"])
	if cidr, ok := intOf(m["cidr"]); ok && address != "" {
		address = fmt.Sprintf("%s/%d", address, cidr)
	}
	if start := protectedText(m["start"]); start != "" {
		address = start + " to " + protectedText(m["end"])
	}
	name := protectedText(m["name"])
	switch {
	case address == "":
		return name
	case name == "":
		return address
	}
	return address + " (" + name + ")"
}

// protectedUnhex turns a hex-typed option value into text when it is text.
func protectedUnhex(value string) string {
	raw, err := hex.DecodeString(strings.NewReplacer(":", "", " ", "").Replace(value))
	if err != nil {
		return value
	}
	text := strings.TrimRight(string(raw), "\x00")
	for _, c := range text {
		if c < 32 || c > 126 {
			return value
		}
	}
	return text
}

// protectedSearchList reads an option 119 value, which may be the domain names
// themselves or their DNS wire form written in hex (RFC 3397).
func protectedSearchList(value string, hexTyped bool) (string, bool) {
	compact := strings.NewReplacer(":", "", " ", "").Replace(value)
	if !hexTyped && !strings.Contains(value, ":") || strings.Trim(compact, "0123456789abcdefABCDEF") != "" {
		return value, true
	}
	raw, err := hex.DecodeString(compact)
	if err != nil {
		return "", false
	}
	if names, ok := protectedWireNames(raw); ok {
		return strings.Join(names, ", "), true
	}
	text := protectedUnhex(value)
	return text, text != value
}

func protectedWireNames(raw []byte) ([]string, bool) {
	const allowed = "abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789-_"
	names := []string{}
	for pos := 0; pos < len(raw); {
		labels := []string{}
		// A pointer must go further back each time, so this always ends.
		at, limit, next := pos, pos, -1
		for {
			if at >= len(raw) {
				return nil, false
			}
			n := int(raw[at])
			if n == 0 {
				at++
				break
			}
			if n >= 0xc0 {
				if at+1 >= len(raw) {
					return nil, false
				}
				to := (n&0x3f)<<8 | int(raw[at+1])
				if to >= limit {
					return nil, false
				}
				if next < 0 {
					next = at + 2
				}
				at, limit = to, to
				continue
			}
			if n > 63 || at+1+n > len(raw) {
				return nil, false
			}
			label := string(raw[at+1 : at+1+n])
			if strings.Trim(label, allowed) != "" {
				return nil, false
			}
			labels = append(labels, label)
			at += 1 + n
		}
		if next < 0 {
			next = at
		}
		if len(labels) == 0 {
			return nil, false
		}
		names = append(names, strings.Join(labels, "."))
		pos = next
	}
	return names, len(names) > 0
}

// protectedValueLabels is the first label of each hostname in an option value.
// Option 67 is a file path, so only a URL there names a host.
func protectedValueLabels(code int, value string) []string {
	out := []string{}
	seen := map[string]bool{}
	for _, token := range strings.FieldsFunc(value, func(r rune) bool { return strings.ContainsRune(", ;\t\"'", r) }) {
		if strings.Contains(token, "://") {
			u, err := url.Parse(token)
			if err != nil {
				continue
			}
			token = u.Hostname()
		} else if code == 67 || strings.ContainsAny(token, `/\:`) {
			continue
		}
		if _, err := netip.ParseAddr(token); err == nil {
			continue
		}
		label, _, _ := strings.Cut(strings.ToLower(token), ".")
		if label != "" && !seen[label] {
			seen[label] = true
			out = append(out, label)
		}
	}
	return out
}
