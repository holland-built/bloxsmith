package dashboard

import "testing"

// Tag shapes as the Portal returns them; every name and ID is made up (subnets carry
// external_provider/<cloud>: "true" plus discovery_<cloud>/* tags; zones carry
// external_provider_<connection name>/* tags, where the connection name is
// whatever the admin typed, so the cloud is read from the tag's shape).

func TestCloudOfSubnet(t *testing.T) {
	cases := []struct {
		name, cloud, detail string
		row                 map[string]any
	}{
		{"aws", "AWS", "Zone us-east-1a · subnet-0123456789abcdef0", map[string]any{
			"tags": map[string]any{"external_provider/aws": "true", "discovery_aws/availability_zone": "us-east-1a",
				"discovery_aws/subnet_id": "subnet-0123456789abcdef0", "discovery_aws/provider_id": "exampleprovider"},
			"discovery_metadata": map[string]any{"discoverer": "Amazon Web Services"}}},
		{"azure", "Azure", "Subscription 11111111-2222-3333-4444-555555555555 · resource group team-a-rg", map[string]any{
			"tags": map[string]any{"external_provider/azure": "true", "discovery_azure/location": ""},
			"discovery_metadata": map[string]any{"discoverer": "Microsoft Azure",
				"id": "/subscriptions/11111111-2222-3333-4444-555555555555/resourceGroups/team-a-rg/providers/Microsoft.Network/virtualNetworks/vnet-eastus-5/subnets/snet-eastus-1"}}},
		{"gcp", "GCP", "Project example-project · region us-west1", map[string]any{
			"tags": map[string]any{"external_provider/gcp": "true",
				"discovery_gcp/self_link": "https://www.googleapis.com/compute/v1/projects/example-project/regions/us-west1/subnetworks/team-a-subnet1",
				"discovery_gcp/region":    "https://www.googleapis.com/compute/v1/projects/example-project/regions/us-west1"}}},
		{"discoverer only", "Azure", "", map[string]any{"discovery_metadata": map[string]any{"discoverer": "Microsoft Azure"}}},
		{"nios import", "", "", map[string]any{"tags": map[string]any{"nios/grid_name": "grid-a", "nios_ea/Site": "HQ"},
			"discovery_metadata": map[string]any{"discoverer": "Network Insight"}}},
		{"no tags", "", "", map[string]any{}},
	}
	for _, c := range cases {
		cloud, detail := cloudOfSubnet(c.row)
		if cloud != c.cloud || detail != c.detail {
			t.Errorf("%s: got (%q, %q), want (%q, %q)", c.name, cloud, detail, c.cloud, c.detail)
		}
	}
}

func TestCloudOfZone(t *testing.T) {
	cases := []struct {
		name, cloud, detail string
		tags                map[string]any
	}{
		{"aws, own connection name", "AWS", "Hosted zone Z0000000000EXAMPLE01", map[string]any{
			"external_provider_team_b_aws/caller_reference": "22222222-3333-4444-5555-666666666666",
			"external_provider_team_b_aws/nameservers":      `["ns-1001.awsdns-01.co.uk","ns-1002.awsdns-02.org"]`,
			"external_provider_team_b_aws/zone_id":          "Z0000000000EXAMPLE01"}},
		{"aws, name servers only", "AWS", "Hosted zone Z0000000000EXAMPLE02", map[string]any{
			"external_provider_x/nameservers": `["ns-1003.awsdns-03.com"]`,
			"external_provider_x/zone_id":     "Z0000000000EXAMPLE02"}},
		{"azure private zone", "Azure", "Subscription 11111111-2222-3333-4444-555555555555 · resource group team-b-rg", map[string]any{
			"external_provider_Azure_main/resource_record_set_count": "2",
			"external_provider_Azure_main/zone_id":                   "/subscriptions/11111111-2222-3333-4444-555555555555/resourceGroups/team-b-rg/providers/Microsoft.Network/privateDnsZones/azr.example.private"}},
		{"gcp", "GCP", "Project example-project", map[string]any{
			"external_provider_GCP_main/nameservers": `["ns-gcp-private.googledomains.com."]`,
			"external_provider_GCP_main/project_id":  "example-project",
			"external_provider_GCP_main/zone_id":     "1234567890123456789"}},
		{"microsoft AD is not a cloud", "", "", map[string]any{
			"external_provider/msad":          "true",
			"external_provider_conn1/zone_id": "conn1_lab.example"}},
		{"cloudflare is not one of the three", "", "", map[string]any{
			"external_provider_example_cf/nameservers": `["amber.ns.cloudflare.com"]`,
			"external_provider_example_cf/zone_id":     "0123456789abcdef0123456789abcdef"}},
		{"oci tag", "OCI", "", map[string]any{"external_provider/oci": "true"}},
		{"plain zone", "", "", map[string]any{"Owner": "network-team", "nios/grid_name": "x"}},
	}
	for _, c := range cases {
		cloud, detail := cloudOfZone(c.tags)
		if cloud != c.cloud || detail != c.detail {
			t.Errorf("%s: got (%q, %q), want (%q, %q)", c.name, cloud, detail, c.cloud, c.detail)
		}
	}
}

// The normalisers carry the two new fields to the UI.
func TestNormCarriesCloud(t *testing.T) {
	s := normSubnets([]any{map[string]any{"id": "a", "address": "10.0.0.0", "cidr": 24,
		"tags": map[string]any{"external_provider/aws": "true", "discovery_aws/availability_zone": "us-east-1a"}}})
	if s[0]["cloud"] != "AWS" || s[0]["cloud_detail"] != "Zone us-east-1a" {
		t.Fatalf("subnet cloud = %v / %v", s[0]["cloud"], s[0]["cloud_detail"])
	}
	z := normZones([]any{map[string]any{"id": "z", "fqdn": "a.", "tags": map[string]any{
		"external_provider_GCP_main/project_id": "p1"}}}, nil)
	if z[0]["cloud"] != "GCP" || z[0]["cloud_detail"] != "Project p1" {
		t.Fatalf("zone cloud = %v / %v", z[0]["cloud"], z[0]["cloud_detail"])
	}
}

// Only real AWS name servers (…awsdns-NN.com/.net/.org/.co.uk) mean AWS; a
// name that merely contains "awsdns" does not.
func TestCloudOfZone_AWSNameServersMustBeReal(t *testing.T) {
	for _, ns := range []string{`["ns1.myawsdns.example.com"]`, `["ns-1.awsdns-12.com.evil.net"]`, `["awsdns-12.example.org"]`} {
		if cloud, _ := cloudOfZone(map[string]any{"external_provider_x/nameservers": ns}); cloud != "" {
			t.Errorf("%s: got %q, want blank", ns, cloud)
		}
	}
	for _, ns := range []string{`["ns-1001.awsdns-01.co.uk","ns-1002.awsdns-02.org"]`, `["ns-1004.awsdns-04.net."]`} {
		if cloud, _ := cloudOfZone(map[string]any{"external_provider_x/nameservers": ns}); cloud != "AWS" {
			t.Errorf("%s: got %q, want AWS", ns, cloud)
		}
	}
}

// The hover comes from the same connection that decided the cloud, not from
// whichever connection's tag sorts first.
func TestCloudOfZone_DetailFromTheDecidingConnection(t *testing.T) {
	cloud, detail := cloudOfZone(map[string]any{
		"external_provider/msad":                      "true",
		"external_provider_0ad/zone_id":               "0ad_lab.example",
		"external_provider_team_aws/caller_reference": "ref-1",
		"external_provider_team_aws/zone_id":          "Z111",
	})
	if cloud != "AWS" || detail != "Hosted zone Z111" {
		t.Fatalf("got (%q, %q), want (AWS, Hosted zone Z111)", cloud, detail)
	}
}
