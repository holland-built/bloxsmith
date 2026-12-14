package dashboard

import (
	"errors"
	"log"
	"net/netip"
	"regexp"
	"sort"
	"strings"
)

// Cloud: planned vs built. The person picks the IP space that holds the plan;
// its subnets are compared with the subnets cloud discovery found, whichever IP
// space discovery put them in (AWS discovery makes one space per VPC). Served at
// GET /api/ipam/cloud-plan for the Network page. Read-only.
//
//   - planned: every subnet in the chosen space.
//   - discovered: every subnet carrying cloud discovery tags (cloudOfSubnet).
//     An untagged subnet is never counted as built.
//   - a match is the same network address AND the same prefix length. An
//     overlap, or a bigger or smaller range, is not a match.
//
// NEVER A PARTIAL ANSWER, for the reason overlaps.go gives: a subnet that was
// not read would be reported as not built or not planned. Nothing is cached, so
// Refresh and a change of space always read again.

const (
	planBuilt      = "built"
	planNotBuilt   = "not_built"
	planNotPlanned = "not_planned"

	unknownWord = "Unknown"
	msgPlan     = "Couldn't read every network and IP space, so nothing is compared."
)

// CloudPlanRow is one line of the report: a discovered subnet (built or not
// planned) or a planned subnet nothing was built for.
type CloudPlanRow struct {
	ID        string `json:"id"`
	State     string `json:"state"`
	Prefix    string `json:"prefix"`
	PlanName  string `json:"plan_name"`
	Cloud     string `json:"cloud"`
	Account   string `json:"account"`
	Network   string `json:"network"`
	CloudName string `json:"cloud_name"`
	Owner     string `json:"owner"`
	Detail    string `json:"detail"`
	// Matches is how many discovered subnets have this planned range. More
	// than one means the plan cannot say which of them it meant.
	Matches int `json:"matches"`
}

// CloudPlanTotals counts the rows by state; Ambiguous counts rows with Matches > 1.
type CloudPlanTotals struct {
	Built      int `json:"built"`
	NotBuilt   int `json:"not_built"`
	NotPlanned int `json:"not_planned"`
	Ambiguous  int `json:"ambiguous"`
}

// PlanSpace is one choice in the planning-space list.
type PlanSpace struct {
	ID   string `json:"id"`
	Name string `json:"name"`
}

func (s *Service) readSpaces() ([]PlanSpace, error) {
	rows, err := readToEmpty(s.Rest, "/api/ddi/v1/ipam/ip_space", map[string]string{"_fields": "id,name"}, msgPlan)
	if err != nil {
		return nil, err
	}
	out := make([]PlanSpace, 0, len(rows))
	for _, r := range rows {
		m := asMap(r)
		name := strings.TrimSpace(getStr(m["name"]))
		if name == "" {
			name = getStr(m["id"])
		}
		out = append(out, PlanSpace{ID: getStr(m["id"]), Name: name})
	}
	sort.SliceStable(out, func(i, j int) bool { return strings.ToLower(out[i].Name) < strings.ToLower(out[j].Name) })
	return out, nil
}

func planFailure(err error) map[string]any {
	log.Printf("[cloud-plan] %v", err)
	msg := msgPlan
	var oe *overlapError
	if errors.As(err, &oe) {
		msg = oe.msg
	}
	return map[string]any{"status": "incomplete", "error": msg}
}

// FetchPlanSpaces lists the IP spaces to choose a plan from.
func (s *Service) FetchPlanSpaces() map[string]any {
	spaces, err := s.readSpaces()
	if err != nil {
		return planFailure(err)
	}
	return map[string]any{"status": "ok", "spaces": spaces}
}

var awsAccount = regexp.MustCompile(`^\d{12}$`)

// cloudAccount names the account a discovered subnet is in:
// discovery_attrs.account_id when there is one, else the Azure
// subscription, the GCP project, or an AWS account number. AWS discovery tags
// seen live carry no account field, so without discovery_attrs it is the Owner tag when that is
// itself a 12-digit account number; anything else stays "Unknown".
func cloudAccount(cloud string, row map[string]any) string {
	if id := getStr(asMap(row["discovery_attrs"])["account_id"]); id != "" {
		return id
	}
	tags := asMap(row["tags"])
	switch cloud {
	case "AWS":
		if o := getStr(tags["discovery_aws/Owner"]); awsAccount.MatchString(o) {
			return o
		}
	case "Azure":
		for _, p := range azurePath(getStr(asMap(row["discovery_metadata"])["id"])) {
			if id, ok := strings.CutPrefix(p, "Subscription "); ok {
				return id
			}
		}
	case "GCP":
		if p, _ := gcpLink(getStr(tags["discovery_gcp/self_link"])); p != "" {
			return p
		}
	}
	return unknownWord
}

// FetchCloudPlan compares the chosen space's subnets with the discovered ones.
// It answers status "ok" with rows and totals; "incomplete" with a plain
// sentence and no rows when a read could not be shown to be whole; or "error"
// when this account has no such space.
func (s *Service) FetchCloudPlan(space string) map[string]any {
	var (
		spaces     []PlanSpace
		subnets    []any
		nErr, sErr error
	)
	mustFanOut(
		func() { spaces, nErr = s.readSpaces() },
		func() {
			subnets, sErr = readCounted(s.Rest, "/api/ddi/v1/ipam/subnet",
				map[string]string{"_fields": "id,space,address,cidr,name,tags,discovery_metadata,discovery_attrs"}, msgPlan)
		},
	)
	for _, err := range []error{sErr, nErr} {
		if err != nil {
			return planFailure(err)
		}
	}
	names := map[string]string{}
	for _, sp := range spaces {
		names[sp.ID] = sp.Name
	}
	if _, ok := names[space]; !ok {
		return map[string]any{"status": "error", "error": "That IP space isn't in this account. Pick another."}
	}

	type found struct {
		prefix netip.Prefix
		row    map[string]any
		cloud  string
		detail string
	}
	var discovered []found
	plan := map[netip.Prefix]map[string]any{}
	var planOrder []netip.Prefix
	planned := 0
	for _, r := range subnets {
		m := asMap(r)
		cloud, detail := cloudOfSubnet(m)
		inPlan := getStr(m["space"]) == space
		if cloud == "" && !inPlan {
			continue
		}
		p, ok := PrefixOf(m)
		if !ok {
			return planFailure(overlapFail(msgPlan, "network %s has no readable address", getStr(m["id"])))
		}
		p = p.Masked()
		if inPlan {
			planned++
			if _, seen := plan[p]; !seen {
				plan[p] = m
				planOrder = append(planOrder, p)
			}
		}
		if cloud != "" {
			discovered = append(discovered, found{p, m, cloud, detail})
		}
	}

	matches := map[netip.Prefix]int{}
	for _, d := range discovered {
		if plan[d.prefix] != nil {
			matches[d.prefix]++
		}
	}
	rows := []CloudPlanRow{}
	var totals CloudPlanTotals
	for _, d := range discovered {
		tags := asMap(d.row["tags"])
		network := names[getStr(d.row["space"])]
		if network == "" {
			network = unknownWord
		}
		name := getStr(tags["discovery_"+strings.ToLower(d.cloud)+"/Name"])
		if name == "" {
			name = getStr(d.row["name"])
		}
		row := CloudPlanRow{ID: getStr(d.row["id"]), State: planNotPlanned, Prefix: d.prefix.String(),
			Cloud: d.cloud, Account: cloudAccount(d.cloud, d.row), Network: network, CloudName: name,
			Owner: getStr(tags["discovery_"+strings.ToLower(d.cloud)+"/Owner"]), Detail: d.detail}
		if p := plan[d.prefix]; p != nil {
			row.State, row.PlanName, row.Matches = planBuilt, getStr(p["name"]), matches[d.prefix]
			totals.Built++
			if row.Matches > 1 {
				totals.Ambiguous++
			}
		} else {
			totals.NotPlanned++
		}
		rows = append(rows, row)
	}
	for _, p := range planOrder {
		if matches[p] == 0 {
			rows = append(rows, CloudPlanRow{ID: getStr(plan[p]["id"]), State: planNotBuilt, Prefix: p.String(),
				PlanName: getStr(plan[p]["name"])})
			totals.NotBuilt++
		}
	}
	// The plan first (built, then not built), then the rest; each by address.
	rank := map[string]int{planBuilt: 0, planNotBuilt: 1, planNotPlanned: 2}
	sort.SliceStable(rows, func(i, j int) bool {
		if a, b := rank[rows[i].State], rank[rows[j].State]; a != b {
			return a < b
		}
		return prefixLess(netip.MustParsePrefix(rows[i].Prefix), netip.MustParsePrefix(rows[j].Prefix))
	})
	return map[string]any{"status": "ok", "rows": rows, "totals": totals,
		"planned": planned, "discovered": len(discovered), "space": names[space]}
}
