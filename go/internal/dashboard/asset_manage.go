package dashboard

import (
	"context"
	"fmt"
	"strconv"
	"strings"
	"time"
)

const AssetChangeLimit = 100

// DocumentID never crosses the browser boundary. Only the resolver creates it.
type ManagedAsset struct {
	Cqid       string `json:"cqid"`
	Name       string `json:"name"`
	Managed    bool   `json:"managed"`
	DocumentID string `json:"-"`
}

type AssetLeftOut struct {
	Cqid   string `json:"cqid"`
	Name   string `json:"name"`
	Reason string `json:"reason"`
}

type AssetChangePlan struct {
	Action        string         `json:"action"`
	SelectedCount int            `json:"selected_count"`
	Assets        []ManagedAsset `json:"assets"`
	LeftOut       []AssetLeftOut `json:"left_out"`
}

type AssetChangeResult struct {
	OK                bool           `json:"ok"`
	Outcome           string         `json:"outcome"`
	Action            string         `json:"action"`
	SubmittedCount    int            `json:"submitted_count"`
	ChangedCount      int            `json:"changed_count"`
	VerifiedCount     int            `json:"verified_count"`
	NotConfirmedCount int            `json:"not_confirmed_count"`
	Checks            int            `json:"checks"`
	Message           string         `json:"message"`
	Changed           []ManagedAsset `json:"-"`
}

func assetManaged(v any) (bool, bool) {
	switch v := v.(type) {
	case bool:
		return v, true
	case string:
		switch strings.ToLower(v) {
		case "true", "1":
			return true, true
		case "false", "0":
			return false, true
		}
	case float64:
		if v == 0 || v == 1 {
			return v == 1, true
		}
	case int:
		if v == 0 || v == 1 {
			return v == 1, true
		}
	}
	return false, false
}

func (s *Service) assetRowsByIDs(ctx context.Context, ids []string, resolve bool) ([]map[string]any, error) {
	if s.Mcp == nil {
		return nil, fmt.Errorf("the inventory connection is unavailable")
	}
	if len(ids) == 0 {
		return []map[string]any{}, nil
	}
	dims := []string{assetsCube + ".cqid", assetsCube + ".managed"}
	if resolve {
		dims = []string{assetsCube + ".cqid", assetsCube + ".name", assetsCube + ".managed", assetsCube + ".source_table", assetsCube + ".composite_id"}
	}
	// One cqid can have several inventory records. Page through all of them
	// in a stable order so duplicates cannot hide another selected asset.
	const pageSize = 1000
	order := map[string]string{}
	for _, dim := range dims {
		order[dim] = "asc"
	}
	rows := []map[string]any{}
	for {
		page, err := s.Mcp.QueryCubeErr(ctx, assetsCube, []string{assetsMeasure}, map[string]any{
			"dimensions": dims, "limit": pageSize, "offset": len(rows), "order": order,
			"filters": []map[string]any{{"member": assetsCube + ".cqid", "operator": "equals", "values": ids}},
		})
		if err != nil || page == nil {
			return nil, fmt.Errorf("the selected devices could not be read: %s", failReason(err, "inventory read failed"))
		}
		rows = append(rows, page...)
		if len(page) < pageSize {
			return rows, nil
		}
	}
}

func (s *Service) PreviewAssetChange(ctx context.Context, action string, ids []string) (*AssetChangePlan, error) {
	if action != "manage" && action != "unmanage" {
		return nil, fmt.Errorf("action must be manage or unmanage")
	}
	if len(ids) == 0 || len(ids) > AssetChangeLimit {
		return nil, fmt.Errorf("select between 1 and %d devices per change", AssetChangeLimit)
	}
	unique := make([]string, 0, len(ids))
	wanted := map[string]bool{}
	for _, id := range ids {
		if strings.TrimSpace(id) == "" || len(id) > assetCqidMax {
			return nil, fmt.Errorf("each selected device needs a valid cqid")
		}
		if !wanted[id] {
			unique = append(unique, id)
			wanted[id] = true
		}
	}
	rows, err := s.assetRowsByIDs(ctx, unique, true)
	if err != nil {
		return nil, err
	}
	found := map[string]map[string]any{}
	ambiguous := map[string]bool{}
	for _, raw := range rows {
		r := flattenCubeRow(raw)
		id := getStr(r["cqid"])
		if !wanted[id] {
			return nil, fmt.Errorf("the inventory returned an unexpected device")
		}
		if _, dup := found[id]; dup {
			ambiguous[id] = true
			continue
		}
		found[id] = r
	}
	p := &AssetChangePlan{Action: action, SelectedCount: len(unique), Assets: []ManagedAsset{}, LeftOut: []AssetLeftOut{}}
	documents := map[string]bool{}
	for _, id := range unique {
		r, exists := found[id]
		name := getStr(r["name"])
		managed, known := assetManaged(r["managed"])
		reason := ""
		switch {
		case !exists:
			reason = "not found in the current inventory"
		case ambiguous[id]:
			reason = "the inventory returned more than one record for this device"
		case !known:
			reason = "managed status could not be read"
		case managed == (action == "manage"):
			if managed {
				reason = "already managed"
			} else {
				reason = "already unmanaged"
			}
		}
		source, composite := getStr(r["source_table"]), getStr(r["composite_id"])
		if reason == "" && (strings.TrimSpace(source) == "" || strings.ContainsAny(source, "/\r\n") || strings.TrimSpace(composite) == "" || strings.ContainsAny(composite, "\r\n")) {
			reason = "the inventory did not provide a usable document ID"
		}
		doc := "cloud_discovery/" + source + "/" + composite
		if reason == "" && documents[doc] {
			reason = "another selected device resolves to this document"
		}
		if reason != "" {
			p.LeftOut = append(p.LeftOut, AssetLeftOut{id, name, reason})
			continue
		}
		documents[doc] = true
		p.Assets = append(p.Assets, ManagedAsset{id, name, managed, doc})
	}
	return p, nil
}

// Apply uses direct API because no measured MCP bulk-write form is available.
// The success response shape is unmeasured: only fresh inventory reads prove a change.
func (s *Service) ApplyAssetChange(ctx context.Context, p *AssetChangePlan) AssetChangeResult {
	return s.applyAssetChange(ctx, p, 60*time.Second, time.Second)
}

func (s *Service) applyAssetChange(ctx context.Context, p *AssetChangePlan, budget, interval time.Duration) AssetChangeResult {
	r := AssetChangeResult{Action: p.Action, Outcome: "rejected", Changed: []ManagedAsset{}}
	if s.Rest == nil || len(p.Assets) == 0 || len(p.Assets) > AssetChangeLimit || (p.Action != "manage" && p.Action != "unmanage") {
		r.Message = "There are no valid devices to change."
		return r
	}
	documents := make([]map[string]string, 0, len(p.Assets))
	ids := make([]string, 0, len(p.Assets))
	for _, a := range p.Assets {
		if a.DocumentID == "" {
			r.Message = "The saved plan has no document ID."
			return r
		}
		documents = append(documents, map[string]string{"id": a.DocumentID})
		ids = append(ids, a.Cqid)
	}
	_, status, err := s.Rest.Write("POST", "/api/assets/v1/"+p.Action, map[string]any{"documents": documents}, map[string]string{"synchronous": "true"})
	if err == nil && status >= 400 && status < 500 {
		r.Message = fmt.Sprintf("Infoblox refused the change (HTTP %d).", status)
		return r
	}
	r.SubmittedCount = len(ids)
	r.NotConfirmedCount = len(ids)
	r.Outcome = "unverified"
	verifyCtx, cancel := context.WithTimeout(context.WithoutCancel(ctx), budget)
	defer cancel()
	streaks := map[string]int{}
	confirmed := map[string]bool{}
	for verifyCtx.Err() == nil {
		rows, readErr := s.assetRowsByIDs(verifyCtx, ids, false)
		states := map[string]bool{}
		duplicates := map[string]bool{}
		seenIDs := map[string]bool{}
		if readErr == nil {
			for _, raw := range rows {
				row := flattenCubeRow(raw)
				id := getStr(row["cqid"])
				if seenIDs[id] {
					duplicates[id] = true
				}
				seenIDs[id] = true
				if v, ok := assetManaged(row["managed"]); ok {
					states[id] = v
				}
			}
		}
		all := readErr == nil && verifyCtx.Err() == nil
		for _, id := range ids {
			v, ok := states[id]
			if readErr == nil && verifyCtx.Err() == nil && ok && !duplicates[id] && v == (p.Action == "manage") {
				streaks[id]++
				if streaks[id] >= 3 {
					confirmed[id] = true
				}
			} else {
				streaks[id] = 0
				// A failed read adds no evidence, but a fresh mismatch revokes
				// the previous proof and must not remain in the Undo scope.
				if readErr == nil && verifyCtx.Err() == nil {
					delete(confirmed, id)
				}
				all = false
			}
		}
		if all {
			r.Checks++
		} else {
			r.Checks = 0
		}
		if r.Checks == 3 {
			break
		}
		timer := time.NewTimer(interval)
		select {
		case <-verifyCtx.Done():
			if !timer.Stop() {
				<-timer.C
			}
		case <-timer.C:
		}
	}
	for _, a := range p.Assets {
		if confirmed[a.Cqid] {
			r.Changed = append(r.Changed, a)
		}
	}
	r.ChangedCount = len(r.Changed)
	r.VerifiedCount = r.ChangedCount
	r.NotConfirmedCount = len(ids) - r.ChangedCount
	if r.Checks == 3 {
		r.OK = true
		r.Outcome = "verified"
		r.Message = fmt.Sprintf("%d devices confirmed across three consecutive inventory checks.", len(ids))
	} else {
		r.Message = fmt.Sprintf("%d devices confirmed; %d not confirmed within 60 seconds. Refresh before trying another change.", r.VerifiedCount, r.NotConfirmedCount)
	}
	if s.Cache != nil {
		for _, prefix := range []string{"assets|", "visibility-counts|", "chart|", "chartvalues|"} {
			s.Cache.InvalidatePrefix(prefix)
		}
	}
	return r
}

func normalizeManaged(v string) string {
	if v == "true" || v == "false" {
		return v
	}
	return "all"
}

func (s *Service) addAssetManaged(ctx context.Context, rows []any) {
	ids := make([]string, 0, len(rows))
	for _, v := range rows {
		ids = append(ids, getStr(asMap(v)["cqid"]))
	}
	found, err := s.assetRowsByIDs(ctx, ids, false)
	states := map[string]any{}
	if err == nil {
		for _, raw := range found {
			row := flattenCubeRow(raw)
			if v, ok := assetManaged(row["managed"]); ok {
				states[getStr(row["cqid"])] = v
			}
		}
	}
	for _, v := range rows {
		row := asMap(v)
		row["managed"] = states[getStr(row["cqid"])]
	}
}

func (s *Service) assetManagedCounts(ctx context.Context, filters []map[string]any) map[string]any {
	counts := map[string]any{"managed": nil, "unmanaged": nil, "all": nil}
	if s.Mcp == nil {
		return counts
	}
	// Separate measure-only reads preserve the list's six-dimension budget.
	var managed, unmanaged, all []map[string]any
	read := func(value string) []map[string]any {
		f := append([]map[string]any{}, filters...)
		if value != "all" {
			f = append(f, map[string]any{"member": assetsCube + ".managed", "operator": "equals", "values": []string{value}})
		}
		opts := map[string]any{}
		if len(f) > 0 {
			opts["filters"] = f
		}
		return s.Mcp.QueryCube(ctx, assetsCube, []string{assetsMeasure}, opts)
	}
	fanOut(3, func() { managed = read(strconv.FormatBool(true)) }, func() { unmanaged = read(strconv.FormatBool(false)) }, func() { all = read("all") })
	counts["managed"], counts["unmanaged"], counts["all"] = assetTotal(managed), assetTotal(unmanaged), assetTotal(all)
	return counts
}
