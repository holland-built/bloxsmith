package dashboard

import (
	"context"
	"encoding/xml"
	"fmt"
	"net/http"
	"strings"
	"testing"
)

type topologyXML struct {
	Diagrams []struct {
		Name  string `xml:"name,attr"`
		Cells []struct {
			ID     string `xml:"id,attr"`
			Value  string `xml:"value,attr"`
			Kind   string `xml:"kind,attr"`
			Parent string `xml:"parent,attr"`
			Source string `xml:"source,attr"`
			Target string `xml:"target,attr"`
			Edge   string `xml:"edge,attr"`
		} `xml:"mxGraphModel>root>mxCell"`
	} `xml:"diagram"`
}

func topologyFixture(t *testing.T, hosts []map[string]any, total int, services, ha, dhcp []map[string]any, failed string) *Service {
	t.Helper()
	return newDashboardTestService(t, func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Path == failed {
			w.WriteHeader(403)
			return
		}
		var rows []map[string]any
		switch r.URL.Path {
		case "/api/infra/v1/detail_hosts":
			if r.URL.Query().Get("_limit") != "1000" {
				t.Errorf("hosts cap missing: %s", r.URL.RawQuery)
			}
			writeResultsWithPage(w, hosts, map[string]any{"total_size": fmt.Sprint(total)})
			return
		case "/api/infra/v1/detail_services":
			if r.URL.Query().Get("_limit") != "500" {
				t.Errorf("service inventory params missing")
			}
			writeResultsWithPage(w, services, map[string]any{"total_size": fmt.Sprint(len(services))})
			return
		case "/api/ddi/v1/dhcp/ha_group":
			writeResultsWithPage(w, ha, map[string]any{"total_size": fmt.Sprint(len(ha))})
			return
		case "/api/ddi/v1/dhcp/host":
			rows = dhcp
		case "/api/ddi/v1/ipam/ip_space":
			rows = []map[string]any{{"id": "ipam/ip_space/1", "name": "Office & < \"space\""}}
		case "/api/ddi/v1/ipam/address_block":
			rows = []map[string]any{{"id": "ipam/address_block/1", "space": "ipam/ip_space/1", "address": "10.0.0.0", "cidr": 16}, {"id": "ipam/address_block/2", "space": "ipam/ip_space/1", "address": "10.0.1.0", "cidr": 24, "parent": "ipam/address_block/1"}}
		default:
			t.Errorf("unexpected read: %s", r.URL.Path)
		}
		if r.URL.Query().Get("_offset") != "0" {
			rows = []map[string]any{}
		}
		if rows == nil {
			rows = []map[string]any{}
		}
		writeResults(w, rows)
	})
}

func topologyHost(id, name, site, grid, gm, role, ip string) map[string]any {
	h := bpHost(name, "online", nios(grid, gm, role, id, nil))
	h["id"], h["ophid"], h["location"], h["ip_address"] = id, "oph-"+id, site, ip
	return h
}

func readTopologyXML(t *testing.T, m TopologyModel) (topologyXML, string) {
	t.Helper()
	b, err := m.DrawIO()
	if err != nil {
		t.Fatal(err)
	}
	var doc topologyXML
	if err = xml.Unmarshal(b, &doc); err != nil {
		t.Fatalf("invalid XML: %v\n%s", err, b)
	}
	if len(doc.Diagrams) != 3 {
		t.Fatalf("got %d pages, want exactly 3", len(doc.Diagrams))
	}
	for i, name := range []string{"Overview", "Services", "Address space"} {
		if doc.Diagrams[i].Name != name {
			t.Fatalf("page %d = %q", i, doc.Diagrams[i].Name)
		}
	}
	return doc, string(b)
}

func TestTopologyDrawIOThreePagesHostsOnceEscapedAndSeparateGrids(t *testing.T) {
	hosts := []map[string]any{
		topologyHost("a", "GM & < \"one\"", "Office", "Same", "10.0.0.1", "GM", "10.0.0.1"),
		topologyHost("b", "Member", "Office", "Same", "10.0.0.1", "member", "10.0.0.2"),
		topologyHost("c", "Other GM", "Office", "Same", "10.1.0.1", "GM", "10.1.0.1"),
		topologyHost("d", "No site", "", "", "", "", "10.2.0.1"),
	}
	m := topologyFixture(t, hosts, 4, nil, nil, nil, "").Topology(context.Background())
	doc, raw := readTopologyXML(t, m)
	seen, grids, noLocation := map[string]int{}, 0, false
	for _, c := range doc.Diagrams[0].Cells {
		if c.Kind == "host" {
			seen[c.Value]++
		}
		if c.Kind == "grid" && strings.Contains(c.Value, "Same") {
			grids++
		}
		if c.Kind == "site" && strings.Contains(c.Value, "No location set") {
			noLocation = true
		}
	}
	for _, h := range hosts {
		if seen[getStr(h["display_name"])] != 1 {
			t.Errorf("host %q appears %d times", h["display_name"], seen[getStr(h["display_name"])])
		}
	}
	if grids != 2 || !noLocation {
		t.Fatalf("same-name grids = %d, no-location box = %v", grids, noLocation)
	}
	for _, escaped := range []string{"&amp;", "&lt;", "&#34;"} {
		if !strings.Contains(raw, escaped) {
			t.Errorf("missing escape %s", escaped)
		}
	}
	if !strings.Contains(raw, "as read on ") || !strings.Contains(raw, "Online") {
		t.Fatal("stamp or legend missing")
	}
	blocks := 0
	for _, c := range doc.Diagrams[2].Cells {
		if c.Kind == "block" {
			blocks++
			if c.Value != "10.0.0.0/16" {
				t.Errorf("not a top block: %s", c.Value)
			}
		}
	}
	if blocks != 1 {
		t.Errorf("top blocks = %d, want 1", blocks)
	}
}

func TestTopologyOnlyRealLinksAndHAResolvesTwoActualHosts(t *testing.T) {
	hosts := []map[string]any{
		topologyHost("a", "GM", "Office", "G", "10.0.0.1", "GM", "10.0.0.1"),
		topologyHost("b", "Member", "Office", "G", "10.0.0.1", "member", "10.0.0.2"),
		topologyHost("c", "Missing GM", "Office", "Elsewhere", "10.9.9.9", "member", "10.0.0.3"),
	}
	services := []map[string]any{{"id": "svc/1", "name": "DNS", "hosts": []any{map[string]any{"id": "b"}}}, {"id": "svc/2", "name": "Unresolved service", "hosts": []any{map[string]any{"id": "missing", "display_name": "GM"}}}}
	ha := []map[string]any{{"id": "ha/1", "name": "Pair", "hosts": []any{map[string]any{"host": "dhcp/host/1"}, map[string]any{"host": "dhcp/host/2"}}}, {"id": "ha/2", "name": "Unresolved pair", "hosts": []any{map[string]any{"host": "dhcp/host/1"}, map[string]any{"host": "dhcp/host/missing"}}}}
	dhcp := []map[string]any{{"id": "dhcp/host/1", "ophid": "oph-a"}, {"id": "dhcp/host/2", "ophid": "oph-b"}}
	doc, _ := readTopologyXML(t, topologyFixture(t, hosts, 3, services, ha, dhcp, "").Topology(context.Background()))
	for _, p := range doc.Diagrams {
		values := map[string]string{}
		for _, c := range p.Cells {
			values[c.ID] = c.Value
		}
		links := map[string]int{}
		for _, c := range p.Cells {
			if c.Edge == "1" {
				if values[c.Source] == "" || values[c.Target] == "" {
					t.Fatalf("dangling edge: %+v", c)
				}
				links[values[c.Source]+" -> "+values[c.Target]]++
			}
		}
		want := map[string]int{}
		if p.Name == "Overview" {
			want = map[string]int{"Member -> GM": 1, "Pair -> GM": 1, "Pair -> Member": 1}
		}
		if p.Name == "Services" {
			want = map[string]int{"DNS -> Member": 1}
		}
		if fmt.Sprint(links) != fmt.Sprint(want) {
			t.Errorf("%s edges = %v, want %v", p.Name, links, want)
		}
	}
}

func TestTopologyHostCapAndFeedFailuresAreVisible(t *testing.T) {
	var hosts []map[string]any
	for i := 0; i < 53; i++ {
		hosts = append(hosts, topologyHost(fmt.Sprint(i), fmt.Sprintf("Host %d", i), "Office", "", "", "", ""))
	}
	m := topologyFixture(t, hosts, 1001, nil, nil, nil, "/api/infra/v1/detail_services").Topology(context.Background())
	if m.OmittedBySite["Office"] != 3 {
		t.Fatalf("omitted = %v, want Office:3", m.OmittedBySite)
	}
	if m.Feeds["hosts"].Status != "partial" || m.Feeds["services"].Status != "error" {
		t.Fatalf("feed statuses = %v", m.Feeds)
	}
	doc, raw := readTopologyXML(t, m)
	n := 0
	for _, c := range doc.Diagrams[0].Cells {
		if c.Kind == "host" {
			n++
		}
	}
	if n != 50 {
		t.Fatalf("rendered %d hosts, want cap 50", n)
	}
	for _, phrase := range []string{"3 hosts left out", "Not read", "truncated"} {
		if !strings.Contains(raw, phrase) {
			t.Errorf("file omits %q", phrase)
		}
	}
}

func TestTopologyFailedHostsLeavesAddressSpaceAndReportsNotRead(t *testing.T) {
	m := topologyFixture(t, nil, 0, nil, nil, nil, "/api/infra/v1/detail_hosts").Topology(context.Background())
	if m.Feeds["hosts"].Status != "error" || m.Feeds["spaces"].Status != "ok" {
		t.Fatalf("feed statuses = %v", m.Feeds)
	}
	doc, raw := readTopologyXML(t, m)
	if !strings.Contains(raw, "Not read") {
		t.Fatal("missing warning")
	}
	for _, c := range doc.Diagrams[2].Cells {
		if c.Kind == "block" {
			return
		}
	}
	t.Fatal("host failure erased address space")
}

func TestTopologyObjectLocationAndHostsWithoutServices(t *testing.T) {
	host := topologyHost("a", "No services", "", "", "", "", "")
	// DetailLocation is an object in the Infrastructure API, with an ID and
	// address rather than a display name.
	host["location"] = map[string]any{"id": "infra/location/office"}
	m := topologyFixture(t, []map[string]any{host}, 1, nil, nil, nil, "").Topology(context.Background())
	if len(m.Hosts) != 1 || m.Hosts[0].Site != "infra/location/office" {
		t.Fatalf("object location lost: %+v", m.Hosts)
	}
	doc, _ := readTopologyXML(t, m)
	count := 0
	for _, c := range doc.Diagrams[1].Cells {
		if c.Kind == "host" && c.Value == "No services" {
			count++
		}
	}
	if count != 1 {
		t.Fatalf("host without services appears %d times on Services page", count)
	}
}

func TestTopologyOmittedCountsVisibleOnEveryPage(t *testing.T) {
	m := TopologyModel{OmittedBySite: map[string]int{"Office": 3}}
	doc, _ := readTopologyXML(t, m)
	for _, p := range doc.Diagrams {
		found := false
		for _, c := range p.Cells {
			if strings.Contains(c.Value, "Office: 3 hosts left out") {
				found = true
			}
		}
		if !found {
			t.Errorf("%s page hides omitted hosts", p.Name)
		}
	}
}

func TestTopologyCombinesServicesPointingAtCappedHosts(t *testing.T) {
	var hosts []map[string]any
	for i := 0; i < topologySiteHostLimit+2; i++ {
		hosts = append(hosts, topologyHost(fmt.Sprint(i), fmt.Sprintf("Host %d", i), "Office", "", "", "", ""))
	}
	services := []map[string]any{
		{"name": "DNS", "hosts": []any{map[string]any{"id": "50"}, map[string]any{"id": "51"}}},
		{"name": "DHCP", "hosts": []any{map[string]any{"ophid": "oph-51"}}},
		{"name": "Visible", "hosts": []any{map[string]any{"id": "0"}, map[string]any{"id": "0"}}},
		{"name": "Missing", "hosts": []any{map[string]any{"id": "not-in-inventory"}}},
	}
	m := topologyFixture(t, hosts, len(hosts), services, nil, nil, "").Topology(context.Background())
	want := "2 services point at hosts left out by the per-site cap"
	count := 0
	for _, note := range m.Notes {
		if note == want {
			count++
		}
		if strings.HasPrefix(note, "Service DNS:") || strings.HasPrefix(note, "Service DHCP:") || strings.HasPrefix(note, "Service Visible:") {
			t.Errorf("unexpected per-service cap/duplicate note: %s", note)
		}
	}
	if count != 1 {
		t.Errorf("combined cap note appears %d times: %v", count, m.Notes)
	}
	if !strings.Contains(strings.Join(m.Notes, "\n"), "could not be resolved") {
		t.Error("unresolved host warning lost")
	}
	if len(m.Services[0].HostIDs) != 0 || len(m.Services[1].HostIDs) != 0 || len(m.Services[2].HostIDs) != 1 || len(m.Services[3].HostIDs) != 0 {
		t.Errorf("service links = %+v", m.Services)
	}
	doc, _ := readTopologyXML(t, m)
	for _, page := range doc.Diagrams {
		count := 0
		for _, cell := range page.Cells {
			count += strings.Count(cell.Value, want)
		}
		if count != 1 {
			t.Errorf("%s has %d combined cap notes", page.Name, count)
		}
	}
}
