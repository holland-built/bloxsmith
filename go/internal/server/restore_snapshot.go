package server

import (
	"encoding/json"
	"strings"

	"bloxsmith/internal/runs"
)

var restoreOmissions = map[string][]string{
	"dns_record":    {"Automatically creating a reverse (PTR) record", "Inherited DNS settings"},
	"dns_zone":      {"The records inside the zone", "DNS server assignments, transfers and inherited settings"},
	"subnet":        {"DHCP options and inheritance", "Addresses, reservations and ranges inside the network"},
	"address_block": {"DHCP options and inheritance", "Networks and smaller blocks inside the block"},
	"dhcp_range":    {"DHCP options and inheritance", "DHCP leases and exclusions"},
	"host":          {"DHCP options and reservations", "Previously generated DNS record IDs"},
}

// Save only fields the restore builders use, plus the parent IDs they check.
// Nested API objects have their own allowlists: an A record must not retain
// unrelated TXT data, and host addresses must not retain DHCP option secrets.
func restoreSnapshot(kind string, body map[string]any) json.RawMessage {
	fields, supported := restoreFields[kind]
	if !supported {
		return nil
	}
	copyFields := func(src map[string]any, fields string) map[string]any {
		out := map[string]any{}
		for _, k := range strings.Fields(fields) {
			if v, ok := src[k]; ok {
				out[k] = v
			}
		}
		return out
	}
	saved := copyFields(body, fields)
	switch kind {
	case "subnet", "address_block", "dhcp_range":
		for k, v := range copyFields(body, "parent block_id") {
			saved[k] = v
		}
	case "host":
		for _, field := range []string{"addresses", "host_names"} {
			rows, ok := body[field].([]any)
			if !ok {
				continue
			}
			clean := []any{}
			fields := "name zone"
			if field == "addresses" {
				fields = "address space"
			}
			for _, row := range rows {
				m, _ := row.(map[string]any)
				clean = append(clean, copyFields(m, fields))
			}
			saved[field] = clean
		}
	case "dns_record":
		rd, _ := body["rdata"].(map[string]any)
		fields := map[string]string{"A": "address", "AAAA": "address", "CNAME": "cname", "PTR": "dname", "NS": "dname", "DNAME": "target", "TXT": "text", "MX": "preference exchange", "SRV": "priority weight port target", "CAA": "flags tag value"}
		if keys, ok := fields[strings.ToUpper(anyStr(body["type"]))]; ok {
			saved["rdata"] = copyFields(rd, keys)
		} else {
			clean := []any{}
			if rows, ok := rd["subfields"].([]any); ok && len(rows) == 1 {
				m, _ := rows[0].(map[string]any)
				if m["type"] == "PRESENTATION" {
					clean = append(clean, copyFields(m, "type value"))
				}
			}
			saved["rdata"] = map[string]any{"subfields": clean}
		}
	}
	raw, _ := json.Marshal(saved)
	return raw
}

// All JSON routes go through this boundary. Copy run objects before removing
// private snapshots, so response redaction never changes the persisted record.
func withoutRestoreBodies(value any) any {
	switch v := value.(type) {
	case runs.Run:
		if v.Objects != nil {
			objects := make([]runs.Object, len(v.Objects))
			copy(objects, v.Objects)
			v.Objects = objects
		}
		for i := range v.Objects {
			v.Objects[i].HasCopy = len(v.Objects[i].Before) > 0
			v.Objects[i].Before = nil
		}
		return v
	case *runs.Run:
		if v == nil {
			return v
		}
		return withoutRestoreBodies(*v)
	case []runs.Run:
		if v == nil {
			return v
		}
		out := make([]runs.Run, len(v))
		for i := range v {
			out[i] = withoutRestoreBodies(v[i]).(runs.Run)
		}
		return out
	case map[string]any:
		if v == nil {
			return v
		}
		out := make(map[string]any, len(v))
		for k, item := range v {
			out[k] = withoutRestoreBodies(item)
		}
		return out
	case []any:
		if v == nil {
			return v
		}
		out := make([]any, len(v))
		for i, item := range v {
			out[i] = withoutRestoreBodies(item)
		}
		return out
	default:
		return value
	}
}
