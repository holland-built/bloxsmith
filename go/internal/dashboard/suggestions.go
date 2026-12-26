package dashboard

import (
	"fmt"
	"slices"
	"sort"
	"time"

	"bloxsmith/internal/rest"
)

// InfoRankTop returns the first n domains of Infoblox's InfoRank list (most
// popular first) and the date Infoblox produced it.
func (s *Service) InfoRankTop(n int) (map[string]any, error) {
	if n < 1 || n > MaxListDomains {
		return nil, fmt.Errorf("top must be between 1 and %d", MaxListDomains)
	}
	v, err := s.Cache.DoTTL("inforank:set|"+s.Rest.TenantTag(), 24*time.Hour, func() (any, error) {
		body, status, err := s.Rest.GetEx("/tide/api/data/set/inforank", nil)
		if err != nil {
			return nil, err
		}
		if status != 200 {
			return nil, fmt.Errorf("InfoRank list: http %d", status)
		}
		m := asMap(body)
		sites := asSlice(m["site"])
		if len(sites) == 0 {
			return nil, fmt.Errorf("InfoRank list came back empty")
		}
		domains := make([]string, 0, len(sites))
		for _, x := range sites {
			// One odd entry must not hide the whole list.
			if d := canonDomain(getStr(asMap(x)["domain"])); isFQDN(d) {
				domains = append(domains, d)
			}
		}
		if len(domains) == 0 {
			return nil, fmt.Errorf("InfoRank returned no valid domains")
		}
		return map[string]any{"date": m["download_date"], "domains": domains}, nil
	})
	if err != nil {
		return nil, err
	}
	all := asMap(v)
	domains, _ := all["domains"].([]string)
	if n > len(domains) {
		n = len(domains)
	}
	return map[string]any{"date": all["date"], "total": len(domains), "domains": domains[:n]}, nil
}

// ListPlan changes only the contents of an existing custom list. Only the
// saved daily proposal can supply Drop, never a request body.
type ListPlan struct {
	ListID               int
	Domains, Drop        []string
	RiskyOK, UncheckedOK []string
	Dry                  bool
	Fingerprint          string
}

func ParseListPlan(b map[string]any) (ListPlan, error) {
	p := ListPlan{Dry: b["dry"] != false}
	p.Fingerprint, _ = b["fingerprint"].(string)
	p.ListID, _ = intOf(asMap(b["list"])["id"])
	if p.ListID <= 0 {
		return p, fmt.Errorf("pick an existing custom list")
	}
	raw := asSlice(b["domains"])
	if len(raw) == 0 || len(raw) > MaxListDomains {
		return p, fmt.Errorf("select between 1 and %d websites", MaxListDomains)
	}
	seen := map[string]bool{}
	for _, v := range raw {
		d := canonDomain(getStr(v))
		if !isFQDN(d) {
			return p, fmt.Errorf("invalid website name")
		}
		if !seen[d] {
			p.Domains = append(p.Domains, d)
			seen[d] = true
		}
	}
	for _, v := range asSlice(b["risky_ok"]) {
		p.RiskyOK = append(p.RiskyOK, canonDomain(getStr(v)))
	}
	for _, v := range asSlice(b["unchecked_ok"]) {
		p.UncheckedOK = append(p.UncheckedOK, canonDomain(getStr(v)))
	}
	return p, nil
}

// ListItems refuses incomplete snapshots. Missing entries could otherwise be
// mistaken for new additions and later dropped by a watch.
func (s *Service) ListItems(id int) (map[string]any, int, error) {
	l, st, err := s.readList(id)
	if err != nil {
		if st < 400 {
			st = 502
		}
		return nil, st, err
	}
	if got, ok := intOf(l["id"]); ok && got != id {
		return nil, 502, fmt.Errorf("Infoblox returned a different list")
	}
	if l["type"] != "custom_list" {
		return nil, 400, fmt.Errorf("pick a custom list")
	}
	if n, ok := intOf(l["item_count"]); ok && n == 0 && l["items"] == nil {
		l["items"] = []any{}
	}
	if !protectedListReadable(l) {
		return nil, 502, fmt.Errorf("could not read all the websites in the list")
	}
	items := []string{}
	for _, x := range asSlice(l["items"]) {
		items = append(items, canonDomain(x.(string)))
	}
	policies, known := l["policies"].([]any)
	names := []string{}
	for _, v := range policies {
		names = append(names, fmt.Sprint(v))
	}
	sort.Strings(names)
	return map[string]any{"id": id, "name": l["name"], "items": items, "policies": names, "policies_known": known}, 200, nil
}

func siteSet(sites []string) map[string]bool {
	set := map[string]bool{}
	for _, d := range sites {
		set[d] = true
	}
	return set
}

// ApplyList repeats all reads on apply. The fingerprint binds both directions
// of the change, policy usage and the current threat verdict for each addition.
func (s *Service) ApplyList(p ListPlan) (map[string]any, int) {
	l, st, err := s.ListItems(p.ListID)
	if err != nil {
		return map[string]any{"ok": false, "error": err.Error()}, st
	}
	have := siteSet(l["items"].([]string))
	add, drop := []string{}, []string{}
	for _, d := range p.Domains {
		if !have[d] {
			add = append(add, d)
			have[d] = true
		}
	}
	for _, d := range p.Drop {
		if have[d] {
			drop = append(drop, d)
		}
	}
	risky, unchecked, reason := s.CheckSites(add)
	omit := map[string]bool{}
	allowRisk, allowUnchecked := siteSet(p.RiskyOK), siteSet(p.UncheckedOK)
	for _, t := range risky {
		omit[t.Domain] = !allowRisk[t.Domain]
	}
	for _, d := range unchecked {
		omit[d] = !allowUnchecked[d]
	}
	add = slices.DeleteFunc(add, func(d string) bool { return omit[d] })
	fp := rulesFingerprint([]any{s.Rest.TenantTag(), l, p.Domains, p.Drop, add, drop, risky, unchecked})
	out := map[string]any{"ok": true, "list": map[string]any{"id": p.ListID, "name": l["name"]},
		"other_policies": l["policies"], "policies_known": l["policies_known"], "to_add": add, "drop": drop,
		"risky": risky, "unchecked": unchecked, "reason": reason, "fingerprint": fp, "dry_run": p.Dry}
	if p.Dry {
		return out, 200
	}
	if fp != p.Fingerprint {
		return map[string]any{"ok": false, "error": "The list, policies or website checks changed. Preview again."}, 409
	}
	if len(add)+len(drop) == 0 {
		out["nothing_to_do"] = true
		return out, 200
	}
	path := fmt.Sprintf("%s/named_lists/%d/items", atcfw, p.ListID)
	// Record only changes confirmed on read-back, even after a lost reply.
	for _, op := range []struct {
		field, key string
		sites      []string
		present    bool
	}{
		{"inserted_items_described", "to_add", add, true},
		{"deleted_items_described", "drop", drop, false},
	} {
		if len(op.sites) == 0 {
			continue
		}
		sent := 0
		for _, batch := range chunk(op.sites, listChunk) {
			items := described(batch)
			if !op.present {
				for _, v := range items {
					delete(asMap(v), "description")
				}
			}
			_, st, err = s.Rest.Write("PATCH", path, map[string]any{op.field: items}, nil)
			if st >= 400 && st < 500 {
				break
			}
			sent += len(batch)
			if err != nil || st < 200 || st >= 300 {
				break
			}
		}
		confirmed := []string{}
		after, _, readErr := s.ListItems(p.ListID)
		if readErr == nil {
			now := siteSet(after["items"].([]string))
			for _, d := range op.sites[:sent] {
				if now[d] == op.present {
					confirmed = append(confirmed, d)
				}
			}
		}
		out[op.key] = confirmed
		if len(confirmed) != len(op.sites) || err != nil || st < 200 || st >= 300 {
			if op.present {
				out["drop"] = []string{}
			}
			out["ok"], out["outcome"], out["error"] = false, "partial", "Could not verify the entire change. Check the list before trying again."
			if rest.NoClearAnswer(st) || readErr != nil {
				out["outcome"], out["error"] = "unknown", rest.OutcomeUnknown
			}
			if st >= 400 && st < 500 {
				out["refused"] = true
				out["error"] = fmt.Sprintf("Infoblox refused the change (%s). Check the list before trying again.", httpWord(st))
				if sent == 0 && (op.present || len(add) == 0) {
					out["outcome"] = "refused"
				}
			}
			return out, 502
		}
	}
	out["outcome"] = "verified"
	return out, 200
}
