package dashboard

import (
	"context"
	"encoding/xml"
	"fmt"
	"sort"
	"strings"
	"time"
)

const topologySiteHostLimit = 50

type TopologyFeed struct {
	Status string `json:"status"`
	Reason string `json:"reason,omitempty"`
}

type TopologyHost struct {
	ID           string `json:"id"`
	Name         string `json:"name"`
	Status       string `json:"status"`
	Site         string `json:"site"`
	GridKey      string `json:"grid_key"`
	GridName     string `json:"grid_name"`
	GridMasterIP string `json:"grid_master_ip"`
	Role         string `json:"role"`
	IP           string `json:"ip"`
}

type TopologyAssociation struct {
	ID      string   `json:"id"`
	Name    string   `json:"name"`
	Status  string   `json:"status,omitempty"`
	HostIDs []string `json:"host_ids"`
}

type TopologySpace struct {
	ID     string   `json:"id"`
	Name   string   `json:"name"`
	Blocks []string `json:"blocks"`
}

// TopologyModel contains only observed inventory and explicitly resolved links.
// OmittedBySite describes the drawing cap, separately from upstream truncation.
type TopologyModel struct {
	AsReadOn      string                  `json:"as_read_on"`
	Hosts         []TopologyHost          `json:"hosts"`
	Services      []TopologyAssociation   `json:"services"`
	HAGroups      []TopologyAssociation   `json:"ha_groups"`
	Spaces        []TopologySpace         `json:"spaces"`
	Feeds         map[string]TopologyFeed `json:"feeds"`
	OmittedBySite map[string]int          `json:"omitted_by_site"`
	Notes         []string                `json:"notes"`
}

// Topology reads the same inventory sources as the dashboard. A failed source
// remains visible without throwing away the independently readable sections.
func (s *Service) Topology(ctx context.Context) TopologyModel {
	m := TopologyModel{AsReadOn: time.Now().UTC().Format(time.RFC3339), Hosts: []TopologyHost{}, Services: []TopologyAssociation{}, HAGroups: []TopologyAssociation{}, Spaces: []TopologySpace{}, Feeds: map[string]TopologyFeed{}, OmittedBySite: map[string]int{}, Notes: []string{}}
	if ctx.Err() != nil {
		for _, name := range []string{"hosts", "services", "ha_groups", "dhcp_hosts", "spaces", "blocks"} {
			m.Feeds[name] = TopologyFeed{Status: "error", Reason: "Read cancelled"}
		}
		return m
	}
	var hosts, services, ha, dhcp, spaces, blocks []any
	var total int
	var totalOK bool
	var hostsErr, servicesErr, haErr, dhcpErr, spacesErr, blocksErr error
	var servicesBody, haBody map[string]any
	mustFanOut(
		func() { hosts, total, totalOK, hostsErr = s.fetchHosts("") },
		func() {
			services, servicesBody, servicesErr = s.Rest.GetPageStrictCtx(ctx, "/api/infra/v1/detail_services", serviceInventoryParams())
		},
		func() {
			ha, haBody, haErr = s.Rest.GetPageStrictCtx(ctx, "/api/ddi/v1/dhcp/ha_group", map[string]string{"_limit": "1000", "_is_total_size_needed": "true"})
		},
		func() {
			dhcp, dhcpErr = readToEmpty(s.Rest, "/api/ddi/v1/dhcp/host", map[string]string{"_fields": "id,ophid"}, "DHCP host references could not be read")
		},
		func() {
			spaces, spacesErr = readToEmpty(s.Rest, "/api/ddi/v1/ipam/ip_space", map[string]string{"_fields": "id,name"}, "IP spaces could not be read")
		},
		func() {
			blocks, blocksErr = readToEmpty(s.Rest, "/api/ddi/v1/ipam/address_block", map[string]string{"_fields": "id,space,address,cidr,parent"}, "Address blocks could not be read")
		},
	)
	for name, err := range map[string]error{"hosts": hostsErr, "services": servicesErr, "ha_groups": haErr, "dhcp_hosts": dhcpErr, "spaces": spacesErr, "blocks": blocksErr} {
		m.Feeds[name] = TopologyFeed{Status: "ok"}
		if err != nil {
			m.Feeds[name] = TopologyFeed{Status: "error", Reason: failReason(err, "This inventory could not be read")}
		}
	}
	if hostsErr == nil && !listComplete(hosts, total, totalOK) {
		reason := "Host list completeness could not be established"
		if hostsTruncated(hosts, total, totalOK) {
			reason = hostsReason
		}
		m.Feeds["hosts"] = TopologyFeed{Status: "partial", Reason: reason}
	}
	if truncated, reason := serviceInventoryTruncated(services, servicesBody); servicesErr == nil && truncated {
		m.Feeds["services"] = TopologyFeed{Status: "partial", Reason: reason}
	}
	if n := pageTotalSize(haBody, -1); haErr == nil && !listComplete(ha, n, n >= 0) {
		m.Feeds["ha_groups"] = TopologyFeed{Status: "partial", Reason: "HA group list may be truncated; completeness could not be established"}
	}

	// Only IDs join inventories. Duplicate IDs/OPH IDs are ambiguous, so their
	// references are withheld instead of guessing from a name or an IP address.
	refs := map[string]string{}
	addRef := func(key, id string) {
		if key == "" {
			return
		}
		if prior, ok := refs[key]; ok && prior != id {
			refs[key] = ""
		} else if !ok {
			refs[key] = id
		}
	}
	omittedRefs := map[string]bool{}
	seen := map[string]bool{}
	counts := map[string]int{}
	for i, row := range hosts {
		h := asMap(row)
		id := getStr(h["id"])
		if id == "" {
			id = fmt.Sprintf("unidentified-%d", i)
		}
		if seen[id] {
			continue
		}
		seen[id] = true
		site := orStr(getStr(h["location"]), asMap(h["location"])["id"])
		if site == "" {
			site = "No location set"
		}
		counts[site]++
		if counts[site] > topologySiteHostLimit {
			m.OmittedBySite[site]++
			if hostID := getStr(h["id"]); hostID != "" {
				omittedRefs["id:"+hostID] = true
			}
			if oph := getStr(h["ophid"]); oph != "" {
				omittedRefs["oph:"+oph] = true
			}
			continue
		}
		tags := asMap(h["tags"])
		name := orStr(h["display_name"], h["name"], h["id"])
		if name == "" {
			name = "Unnamed host"
		}
		m.Hosts = append(m.Hosts, TopologyHost{ID: id, Name: name, Status: getStr(h["composite_status"]), Site: site, GridKey: hostGridKey(h), GridName: getStr(tags["host/grid_name"]), GridMasterIP: getStr(tags["host/gridmaster_ip"]), Role: strings.ToLower(getStr(tags["host/nios_role"])), IP: getStr(h["ip_address"])})
		addRef("id:"+getStr(h["id"]), id)
		if oph := getStr(h["ophid"]); oph != "" {
			addRef("oph:"+oph, id)
		}
	}
	resolve := func(h map[string]any) string {
		if id := getStr(h["id"]); id != "" {
			if resolved := refs["id:"+id]; resolved != "" {
				return resolved
			}
		}
		if oph := getStr(h["ophid"]); oph != "" {
			return refs["oph:"+oph]
		}
		return ""
	}
	servicesWithCappedHosts := 0
	for i, row := range services {
		svc := asMap(row)
		a := TopologyAssociation{ID: fmt.Sprintf("service-%d", i), Name: orStr(svc["name"], svc["service_type"], svc["id"]), Status: getStr(svc["composite_status"]), HostIDs: []string{}}
		if a.Name == "" {
			a.Name = "Unnamed service"
		}
		capped, unresolved := false, false
		for _, host := range asSlice(svc["hosts"]) {
			h := asMap(host)
			if id := resolve(h); id != "" {
				if !topologyContains(a.HostIDs, id) {
					a.HostIDs = append(a.HostIDs, id)
				}
			} else if omittedRefs["id:"+getStr(h["id"])] || omittedRefs["oph:"+getStr(h["ophid"])] {
				capped = true
			} else {
				unresolved = true
			}
		}
		if capped {
			servicesWithCappedHosts++
		}
		if unresolved {
			m.Notes = append(m.Notes, "Service "+a.Name+": some host references could not be resolved")
		}
		m.Services = append(m.Services, a)
	}
	if servicesWithCappedHosts > 0 {
		m.Notes = append(m.Notes, fmt.Sprintf("%d services point at hosts left out by the per-site cap", servicesWithCappedHosts))
	}
	dhcpRefs := map[string]string{}
	for _, row := range dhcp {
		h := asMap(row)
		if id := getStr(h["id"]); id != "" {
			dhcpRefs[id] = refs["oph:"+getStr(h["ophid"])]
		}
	}
	for i, row := range ha {
		h := asMap(row)
		a := TopologyAssociation{ID: fmt.Sprintf("ha-%d", i), Name: orStr(h["name"], h["id"]), HostIDs: []string{}}
		if a.Name == "" {
			a.Name = "Unnamed HA group"
		}
		for _, host := range asSlice(h["hosts"]) {
			if id := dhcpRefs[getStr(asMap(host)["host"])]; id != "" && !topologyContains(a.HostIDs, id) {
				a.HostIDs = append(a.HostIDs, id)
			}
		}
		// A partial pair must never look like a complete HA relationship.
		if len(a.HostIDs) != 2 || len(asSlice(h["hosts"])) != 2 {
			a.HostIDs = []string{}
			m.Notes = append(m.Notes, "HA group "+a.Name+": two distinct host references could not be resolved")
		}
		m.HAGroups = append(m.HAGroups, a)
	}
	for _, row := range spaces {
		space := asMap(row)
		m.Spaces = append(m.Spaces, TopologySpace{ID: getStr(space["id"]), Name: orStr(space["name"], space["id"]), Blocks: []string{}})
	}
	for _, row := range blocks {
		b := asMap(row)
		if getStr(b["parent"]) != "" {
			continue
		}
		prefix, ok := PrefixOf(b)
		if !ok {
			m.Notes = append(m.Notes, "An address block has no readable prefix")
			continue
		}
		found := false
		for i := range m.Spaces {
			if m.Spaces[i].ID == getStr(b["space"]) {
				m.Spaces[i].Blocks = append(m.Spaces[i].Blocks, prefix.String())
				found = true
				break
			}
		}
		if !found {
			m.Notes = append(m.Notes, "Address block "+prefix.String()+": IP space could not be resolved")
		}
	}
	return m
}

func topologyContains(values []string, value string) bool {
	for _, v := range values {
		if v == value {
			return true
		}
	}
	return false
}

type topologyGeometry struct {
	X        int    `xml:"x,attr,omitempty"`
	Y        int    `xml:"y,attr,omitempty"`
	Width    int    `xml:"width,attr,omitempty"`
	Height   int    `xml:"height,attr,omitempty"`
	Relative string `xml:"relative,attr,omitempty"`
	As       string `xml:"as,attr"`
}
type topologyCell struct {
	ID       string            `xml:"id,attr"`
	Value    string            `xml:"value,attr,omitempty"`
	Kind     string            `xml:"kind,attr,omitempty"`
	Style    string            `xml:"style,attr,omitempty"`
	Parent   string            `xml:"parent,attr,omitempty"`
	Vertex   string            `xml:"vertex,attr,omitempty"`
	Edge     string            `xml:"edge,attr,omitempty"`
	Source   string            `xml:"source,attr,omitempty"`
	Target   string            `xml:"target,attr,omitempty"`
	Geometry *topologyGeometry `xml:"mxGeometry,omitempty"`
}
type topologyDiagram struct {
	Name  string         `xml:"name,attr"`
	ID    string         `xml:"id,attr"`
	Cells []topologyCell `xml:"mxGraphModel>root>mxCell"`
}

func topologyPage(name, id string) topologyDiagram {
	return topologyDiagram{Name: name, ID: id, Cells: []topologyCell{{ID: "0"}, {ID: "1", Parent: "0"}}}
}
func (p *topologyDiagram) box(id, value, kind, parent, style string, x, y, w, h int) {
	p.Cells = append(p.Cells, topologyCell{ID: id, Value: value, Kind: kind, Parent: parent, Vertex: "1", Style: "whiteSpace=wrap;html=0;fontFamily=Inter;" + style, Geometry: &topologyGeometry{X: x, Y: y, Width: w, Height: h, As: "geometry"}})
}
func (p *topologyDiagram) line(source, target, kind string) {
	p.Cells = append(p.Cells, topologyCell{ID: fmt.Sprintf("edge-%d", len(p.Cells)), Kind: kind, Parent: "1", Edge: "1", Source: source, Target: target, Style: "edgeStyle=orthogonalEdgeStyle;endArrow=none;", Geometry: &topologyGeometry{Relative: "1", As: "geometry"}})
}
func topologyColor(status string) string {
	switch strings.ToLower(status) {
	case "online":
		return "fillColor=#D1FADF;strokeColor=#067647;"
	case "offline", "error":
		return "fillColor=#FEE4E2;strokeColor=#B42318;"
	case "pending", "stopped", "degraded":
		return "fillColor=#FEF0C7;strokeColor=#B54708;"
	default:
		return "fillColor=#EAECF0;strokeColor=#667085;"
	}
}

// DrawIO emits plain, uncompressed mxfile XML. encoding/xml escapes labels;
// html=0 prevents a host label from being interpreted as diagram markup.
func (m TopologyModel) DrawIO() ([]byte, error) {
	pages := []topologyDiagram{topologyPage("Overview", "overview"), topologyPage("Services", "services"), topologyPage("Address space", "address-space")}
	for i := range pages {
		pages[i].box("stamp", "as read on "+m.AsReadOn, "stamp", "1", "text;", 20, 10, 780, 30)
		pages[i].box("legend", "Online (green) · Offline/error (red) · Pending/stopped/degraded (amber) · Unknown (grey)", "legend", "1", "text;", 20, 45, 780, 45)
	}
	// Each site owns its grid boxes; each host owns exactly one cell.
	sites := map[string][]TopologyHost{}
	for _, h := range m.Hosts {
		sites[h.Site] = append(sites[h.Site], h)
	}
	var order []string
	for site := range sites {
		order = append(order, site)
	}
	sort.Strings(order)
	hostCells := map[string]string{}
	y := 110
	for si, site := range order {
		siteID := fmt.Sprintf("site-%d", si)
		grids := map[string][]TopologyHost{}
		var keys []string
		for _, h := range sites[site] {
			if _, ok := grids[h.GridKey]; !ok {
				keys = append(keys, h.GridKey)
			}
			grids[h.GridKey] = append(grids[h.GridKey], h)
		}
		sort.Strings(keys)
		height := 50
		for _, key := range keys {
			height += 55 + ((len(grids[key])+3)/4)*75
		}
		label := site
		if n := m.OmittedBySite[site]; n > 0 {
			label += fmt.Sprintf(" — %d hosts left out", n)
		}
		pages[0].box(siteID, label, "site", "1", "swimlane;startSize=35;fillColor=#FFFFFF;", 20, y, 940, height)
		gy := 45
		for gi, key := range keys {
			group := grids[key]
			gh := 45 + ((len(group)+3)/4)*75
			gridID := fmt.Sprintf("grid-%d-%d", si, gi)
			label := group[0].GridName
			if label == "" {
				label = "No grid reported"
			}
			if group[0].GridMasterIP != "" {
				label += " · GM " + group[0].GridMasterIP
			}
			pages[0].box(gridID, label, "grid", siteID, "swimlane;startSize=30;fillColor=#F2F4F7;", 15, gy, 910, gh)
			for hi, h := range group {
				id := fmt.Sprintf("host-%d", len(hostCells))
				hostCells[h.ID] = id
				pages[0].box(id, h.Name, "host", gridID, topologyColor(h.Status), 15+(hi%4)*220, 40+(hi/4)*75, 205, 60)
			}
			gy += gh + 10
		}
		y += height + 25
	}
	for _, h := range m.Hosts {
		if h.GridMasterIP == "" || h.Role == "gm" {
			continue
		}
		var target string
		matches := 0
		for _, gm := range m.Hosts {
			if gm.Role == "gm" && gm.GridKey == h.GridKey && gm.IP == h.GridMasterIP {
				target = hostCells[gm.ID]
				matches++
			}
		}
		if matches == 1 {
			pages[0].line(hostCells[h.ID], target, "grid-master")
		}
	}
	for i, a := range m.HAGroups {
		id := fmt.Sprintf("ha-%d", i)
		pages[0].box(id, a.Name, "ha-group", "1", "fillColor=#E0EAFF;", 20+(i%4)*235, y+(i/4)*90, 220, 60)
		if len(a.HostIDs) == 2 && hostCells[a.HostIDs[0]] != "" && hostCells[a.HostIDs[1]] != "" {
			for _, h := range a.HostIDs {
				pages[0].line(id, hostCells[h], "ha-host")
			}
		}
	}
	endY := []int{y + ((len(m.HAGroups)+3)/4)*90, 110, 110}
	serviceHosts := map[string]string{}
	for i, h := range m.Hosts {
		id := fmt.Sprintf("host-%d", i)
		serviceHosts[h.ID] = id
		pages[1].box(id, h.Name, "host", "1", topologyColor(h.Status), 20, 110+i*90, 250, 60)
	}
	for i, a := range m.Services {
		id := fmt.Sprintf("service-%d", i)
		pages[1].box(id, a.Name, "service", "1", topologyColor(a.Status), 400, 110+i*90, 250, 60)
		for _, h := range a.HostIDs {
			if target := serviceHosts[h]; target != "" {
				pages[1].line(id, target, "service-host")
			}
		}
	}
	n := len(m.Hosts)
	if len(m.Services) > n {
		n = len(m.Services)
	}
	endY[1] += n * 90
	for i, space := range m.Spaces {
		id := fmt.Sprintf("space-%d", i)
		height := 55 + ((len(space.Blocks)+3)/4)*65
		pages[2].box(id, space.Name, "space", "1", "swimlane;startSize=30;fillColor=#FFFFFF;", 20, endY[2], 940, height)
		for j, block := range space.Blocks {
			pages[2].box(fmt.Sprintf("block-%d-%d", i, j), block, "block", id, "fillColor=#E0EAFF;", 15+(j%4)*230, 40+(j/4)*65, 215, 50)
		}
		endY[2] += height + 25
	}
	var warnings []string
	var omittedSites []string
	for site := range m.OmittedBySite {
		omittedSites = append(omittedSites, site)
	}
	sort.Strings(omittedSites)
	for _, site := range omittedSites {
		warnings = append(warnings, fmt.Sprintf("%s: %d hosts left out (limit %d per site)", site, m.OmittedBySite[site], topologySiteHostLimit))
	}
	var feeds []string
	for name := range m.Feeds {
		feeds = append(feeds, name)
	}
	sort.Strings(feeds)
	for _, name := range feeds {
		f := m.Feeds[name]
		if f.Status == "error" {
			warnings = append(warnings, name+": Not read — "+f.Reason)
		} else if f.Status == "partial" {
			warnings = append(warnings, name+": Partial — "+f.Reason)
		}
	}
	warnings = append(warnings, m.Notes...)
	if len(warnings) > 0 {
		for i := range pages {
			pages[i].box("limitations", strings.Join(warnings, "\n"), "limitations", "1", "align=left;verticalAlign=top;fillColor=#FEF0C7;", 20, endY[i]+20, 940, 35+len(warnings)*25)
		}
	}
	file := struct {
		XMLName    xml.Name          `xml:"mxfile"`
		Compressed string            `xml:"compressed,attr"`
		Diagrams   []topologyDiagram `xml:"diagram"`
	}{Compressed: "false", Diagrams: pages}
	b, err := xml.MarshalIndent(file, "", "  ")
	if err != nil {
		return nil, err
	}
	return append([]byte(xml.Header), b...), nil
}
