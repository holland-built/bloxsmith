package dashboard

import "strings"

// Row shapers and slice helpers shared by the hub, DNS analytics and signals.

func normSourceDFP(raw []any) []any {
	host := func(d map[string]any) string {
		h := d["host"]
		if lst, ok := h.([]any); ok {
			if len(lst) > 0 {
				if m, ok := lst[0].(map[string]any); ok {
					return getStr(m["name"])
				}
			}
			return ""
		}
		hs := vToStr(h)
		if len(hs) > 40 {
			hs = hs[:40]
		}
		return hs
	}
	out := []any{}
	for _, di := range raw {
		d := asMap(di)
		out = append(out, map[string]any{
			"name":      getStr(d["name"]),
			"mode":      orStr(d["forwarding_policy"], d["mode"], ""),
			"host":      host(d),
			"resolvers": len(asSlice(d["default_resolvers"])),
		})
	}
	return out
}

func normAnycast(raw []any) []any {
	out := []any{}
	for _, ai := range raw {
		a := asMap(ai)
		state := "unknown"
		if rt, ok := a["runtime_status"].(map[string]any); ok {
			state = strings.ToLower(vToStr(orAny(rt["state"], rt)))
		} else if a["runtime_status"] != nil {
			state = strings.ToLower(vToStr(a["runtime_status"]))
		}
		if state == "" {
			state = "unknown"
		}
		out = append(out, map[string]any{
			"name":    getStr(a["name"]),
			"service": getStr(a["service"]),
			"ip":      getStr(a["anycast_ip_address"]),
			"state":   state,
		})
	}
	return out
}

// toAnyN widens any []T (for example []map[string]any rows) to []any.
func toAnyN[T any](s []T) []any {
	out := make([]any, len(s))
	for i, v := range s {
		out[i] = v
	}
	return out
}

func anyToMaps(v any) []map[string]any {
	switch t := v.(type) {
	case []map[string]any:
		return t
	case []any:
		out := make([]map[string]any, 0, len(t))
		for _, x := range t {
			out = append(out, asMap(x))
		}
		return out
	}
	return nil
}
