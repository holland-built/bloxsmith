package dashboard

import (
	"regexp"
	"slices"
	"strconv"
	"strings"
)

// Only these collections take a bare audit UUID. Never use an audit value as
// a path or a field name.
var auditCollections = map[string]struct{ path, fields string }{
	"auth_zone":           {"dns/auth_zone", "id,fqdn,view"},
	"addressservice":      {"ipam/address", "id,address,names,space"},
	"subnetservice":       {"ipam/subnet", "id,address,cidr,name,space"},
	"addressblockservice": {"ipam/address_block", "id,address,cidr,name,space"},
	"fixedaddressservice": {"dhcp/fixed_address", "id,address,name,ip_space"},
	"range":               {"ipam/range", "id,start,end,space"},
	"option_code":         {"dhcp/option_code", "id,name,code"},
	"option_space":        {"dhcp/option_space", "id,name"},
}

var auditUUID = regexp.MustCompile(`(?i)^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$`)

// CSPAuditNames returns false for invalid input. A missing ID means the
// object is gone only after a successful, complete collection read.
func (s *Service) CSPAuditNames(kind, raw string) (map[string]any, bool) {
	spec, ok := auditCollections[kind]
	ids := strings.Split(raw, ",")
	if !ok || len(ids) > 50 {
		return nil, false
	}
	for i, id := range ids {
		if !auditUUID.MatchString(id) {
			return nil, false
		}
		ids[i] = spec.path + "/" + strings.ToLower(id)
	}
	slices.Sort(ids)
	ids = slices.Compact(ids)
	return s.CachedRead("/api/csp-audit-names?ids="+strings.Join(ids, ","), func() map[string]any {
		filter := make([]string, len(ids))
		for i, id := range ids {
			filter[i] = `id=="` + id + `"`
		}
		rows, body, err := s.Rest.GetPageStrict("/api/ddi/v1/"+spec.path, map[string]string{
			"_fields": spec.fields, "_limit": strconv.Itoa(len(ids)), "_filter": strings.Join(filter, " or "),
		})
		_, valid := body["results"].([]any)
		page := asMap(body["page"])
		if err != nil || !valid || truthy(body["error"]) || truthy(page["next_page_token"]) || num(page["total_size"]) > len(rows) {
			return auditReadFailed(0)
		}
		out := make(map[string]any, len(rows))
		for _, raw := range rows {
			r := asMap(raw)
			id := strings.ToLower(getStr(r["id"]))
			if !slices.Contains(ids, id) || out[id] != nil {
				return auditReadFailed(0)
			}
			// An item can have no name. That must not hide the other names.
			item := map[string]string{"id": id, "name": auditName(kind, r)}
			if space := orStr(r["space"], r["ip_space"]); space != "" {
				item["space"] = space
			}
			if view := getStr(r["view"]); view != "" {
				item["view"] = view
			}
			out[id] = item
		}
		return map[string]any{"status": "ok", "items": out}
	}), true
}

func auditName(kind string, r map[string]any) string {
	name := strings.TrimSpace(getStr(r["name"]))
	// An IPAM address holds a list of names, each with its type.
	for _, n := range asSlice(r["names"]) {
		if name == "" {
			name = strings.TrimSuffix(strings.TrimSpace(getStr(asMap(n)["name"])), ".")
		}
	}
	switch kind {
	case "auth_zone":
		return strings.TrimSuffix(getStr(r["fqdn"]), ".")
	case "range":
		start, end := getStr(r["start"]), getStr(r["end"])
		if start == "" || end == "" {
			return ""
		}
		return start + " to " + end
	case "option_space":
		return name
	case "option_code":
		code := vToStr(r["code"])
		if name == "" || code == "" {
			return ""
		}
		return name + " (" + code + ")"
	}
	addr := getStr(r["address"])
	if addr == "" {
		return ""
	}
	if kind == "subnetservice" || kind == "addressblockservice" {
		cidr := vToStr(r["cidr"])
		if cidr == "" {
			return ""
		}
		addr += "/" + cidr
	}
	if name != "" {
		addr += " (" + name + ")"
	}
	return addr
}
