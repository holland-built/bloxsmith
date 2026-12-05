package dashboard

import (
	"context"
	_ "embed"
	"encoding/json"
	"fmt"
	"regexp"
	"sort"
	"strings"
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

// ProtectedComparison reads DNS records and scopes from the selected Portal
// account. It reports policy and RPZ evidence as unknown until those sources
// can be read with a verified scope mapping.
func (s *Service) ProtectedComparison(ctx context.Context, selected string) map[string]any {
	result := map[string]any{"ok": true, "rows": []any{}, "errors": []string{}, "checked_at": time.Now().UTC().Format(time.RFC3339), "workbook_rows": 0, "distinct_names": 0}
	var workbook []protectedWorkbookRow
	if err := json.Unmarshal(protectedWorkbook, &workbook); err != nil {
		return map[string]any{"ok": false, "rows": []any{}, "errors": []string{"Could not read the protected-name workbook"}}
	}
	result["workbook_rows"] = len(workbook)
	names := map[string]bool{}
	for _, row := range workbook {
		names[strings.ToLower(row.Name)] = true
	}
	result["distinct_names"] = len(names)
	policySnapshot := s.protectedRead()
	views, _, viewErr := s.Rest.GetPageStrictCtx(ctx, "/api/ddi/v1/dns/view", map[string]string{"_limit": "1000", "_is_total_size_needed": "true"})
	zones, _, zoneErr := s.Rest.GetPageStrictCtx(ctx, "/api/ddi/v1/dns/auth_zone", map[string]string{"_limit": "1000", "_is_total_size_needed": "true"})
	labels := make([]string, 0, len(names))
	for name := range names {
		labels = append(labels, regexp.QuoteMeta(name))
	}
	sort.Strings(labels)
	filter := `name_in_zone~"^((` + strings.Join(labels, "|") + `)([.]|$)|@)$"`
	records, _, recordErr := s.Rest.GetPageStrictCtx(ctx, "/api/ddi/v1/dns/record", map[string]string{"_limit": "1000", "_is_total_size_needed": "true", "_filter": filter, "_fields": "id,name_in_zone,absolute_name_spec,zone,view,type,rdata,dns_rdata"})
	errors := []string{}
	if viewErr != nil {
		errors = append(errors, "Could not read DNS views")
	}
	if zoneErr != nil {
		errors = append(errors, "Could not read authoritative DNS zones")
	}
	if recordErr != nil {
		errors = append(errors, "Could not read matching DNS records")
	}
	viewNames := map[string]string{}
	for _, value := range views {
		view := asMap(value)
		viewNames[protectedText(view["id"])] = protectedText(view["name"])
	}
	rows := []any{}
	if viewErr == nil && zoneErr == nil {
		for _, wb := range workbook {
			if selected != "" && !strings.EqualFold(selected, wb.Name) {
				continue
			}
			for _, value := range zones {
				zone := asMap(value)
				zoneName := protectedText(zone["fqdn"])
				viewID := protectedText(zone["view"])
				viewName := viewNames[viewID]
				tags := asMap(zone["tags"])
				grid := protectedText(tags["nios/grid_name"])
				platform := "uddi"
				if grid != "" || tags["nios/imported"] == "true" {
					platform = "nios"
				}
				found := []any{}
				if recordErr == nil {
					for _, recordValue := range records {
						record := asMap(recordValue)
						if protectedText(record["zone"]) != protectedText(zone["id"]) {
							continue
						}
						fqdn := protectedRecordName(record, zone)
						if fqdn == strings.ToLower(wb.Name) || strings.HasPrefix(fqdn, strings.ToLower(wb.Name)+".") {
							found = append(found, map[string]any{"id": record["id"], "name": fqdn, "type": record["type"], "data": record["dns_rdata"]})
						}
					}
				}
				recordStatus := "none"
				if recordErr != nil {
					recordStatus = "unchecked"
				} else if len(found) > 0 {
					recordStatus = "found"
				}
				policy := map[string]any{"status": "unchecked", "detail": "Policy scope could not be verified for this DNS zone."}
				if platform == "uddi" {
					policy = comparisonPolicyEvidence(policySnapshot, wb.Name)
				}
				rows = append(rows, map[string]any{
					"row": wb.Row, "name": wb.Name, "category": wb.Category, "risk": wb.Risk, "risk_type": wb.RiskType, "usedBy": wb.UsedBy,
					"scope":   map[string]any{"id": protectedText(zone["id"]), "platform": platform, "grid": grid, "view": viewName, "view_id": viewID, "zone": zoneName},
					"records": map[string]any{"status": recordStatus, "items": found}, "policy": policy,
					"rpz": map[string]any{"status": "unchecked", "detail": "RPZ scope could not be verified for this DNS zone."}, "next_steps": fmt.Sprintf("Review %s in this view and zone. Confirm the service is not needed before changing DNS.", wb.Name), "mitigation": wb.Mitigation,
				})
			}
		}
	}
	result["rows"], result["errors"] = rows, errors
	result["ok"] = len(errors) == 0 && len(rows) > 0
	return result
}

func comparisonPolicyEvidence(snapshot protectedSnapshot, name string) map[string]any {
	if len(snapshot.errors) > 0 {
		return map[string]any{"status": "unchecked", "detail": "Could not read all policy and list settings."}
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
			if !ok {
				return map[string]any{"status": "unchecked", "detail": "A policy list was not returned."}
			}
			if !protectedListReadable(list) {
				return map[string]any{"status": "unchecked", "detail": "A policy list was incomplete."}
			}
			if protectedListed(itemSet(list), protectedName(name)) {
				items = append(items, map[string]any{"name": protectedText(policy["name"]), "list": listName, "action": protectedText(rule["action"])})
			}
		}
	}
	if len(items) > 0 {
		return map[string]any{"status": "found", "detail": "A block rule includes this name. Client scope and live enforcement are not proven.", "items": items}
	}
	return map[string]any{"status": "none", "detail": "No matching block rule was found in the readable Universal DDI policies."}
}
