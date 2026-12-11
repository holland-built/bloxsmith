package lab

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io/fs"
	"os"
	"path/filepath"
	"slices"
	"strings"
	"testing"

	"bloxsmith/internal/demo"
)

func TestGCPModulePrivateAndOwned(t *testing.T) {
	m := (gcpCloud{}).Module()
	for _, need := range []string{`source = "hashicorp/google"`, `auto_create_subnetworks = false`, `description = var.marker`, `visibility = "private"`, `bloxsmith_build = var.build`, `network_url = google_compute_network.lab.self_link`, `google_dns_record_set`, `output "vpc_id"`, `output "subnet_id"`, `output "zone_id"`} {
		if !strings.Contains(m, need) {
			t.Errorf("module is missing %s", need)
		}
	}
}

// These fixture shapes are from documentation, not a live capture:
// https://docs.cloud.google.com/compute/docs/reference/rest/v1/networks
// https://docs.cloud.google.com/compute/docs/reference/rest/v1/subnetworks
// https://docs.cloud.google.com/dns/docs/reference/v1/managedZones
// https://docs.cloud.google.com/dns/docs/reference/v1/resourceRecordSets
// Provider state ID formats: hashicorp/google 8.12.0 resource documentation.
type gcpFixture struct {
	account, project                                      string
	vars                                                  map[string]string
	live, state                                           map[string]bool
	extraNetworks, extraSubnets, extraZones, extraRecords []map[string]any
	foreign                                               string
	unmarked                                              string
	calls                                                 []string
	lose, failToken, leak                                 bool
	applyCount                                            int
}

var gcpAll = []string{"google_compute_network.lab", "google_compute_subnetwork.lab", "google_dns_managed_zone.lab", "google_dns_record_set.app01", "google_dns_record_set.db01", "google_dns_record_set.app"}

const gcpTestToken = "secret-google-token-123456789"

func gcpInput() Input {
	in := input()
	in.Cloud, in.Profile, in.Region, in.Project = "gcp", "", "us-central1", "bloxsmith-test"
	return in
}
func gcpSetup(t *testing.T) (*Engine, *grid, *gcpFixture) {
	e, g, _ := setup(t)
	c := &gcpFixture{account: "owner@example.test", project: "bloxsmith-test", live: map[string]bool{}, state: map[string]bool{}}
	e.Run = c
	return e, g, c
}
func (c *gcpFixture) build() *Build {
	in := gcpInput()
	in.Customer = "Acme & Co"
	return &Build{ID: c.vars["build"], Cloud: "gcp", Input: in, CIDR: c.vars["cidr"], AWS: Half{Scope: c.project, Region: in.Region}}
}
func (c *gcpFixture) save(dir string) error {
	var rows []any
	for a, id := range gcpAddresses(c.build()) {
		if c.state[a] {
			p := strings.Split(a, ".")
			rows = append(rows, map[string]any{"mode": "managed", "type": p[0], "name": p[1], "instances": []any{map[string]any{"attributes": map[string]string{"id": id}}}})
		}
	}
	return writeJSON(filepath.Join(dir, "terraform.tfstate"), map[string]any{"version": 4, "resources": rows})
}
func (c *gcpFixture) Run(_ context.Context, cmd demo.Cmd, line func(string)) error {
	a := strings.Join(cmd.Args, " ")
	c.calls = append(c.calls, filepath.Base(cmd.Name)+" "+a)
	say := func(v any) error { raw, _ := json.Marshal(v); line(string(raw)); return nil }
	if filepath.Base(cmd.Name) == "tofu" {
		raw, _ := os.ReadFile(filepath.Join(cmd.Dir, "terraform.tfvars.json"))
		_ = json.Unmarshal(raw, &c.vars)
		switch cmd.Args[0] {
		case "init":
			return nil
		case "apply":
			c.applyCount++
			for _, a := range gcpAll {
				if c.live[a] && !c.state[a] {
					return fmt.Errorf("duplicate %s", a)
				}
				c.live[a] = true
			}
			if c.lose {
				c.lose = false
				line("connection lost")
				return errors.New("failed")
			}
			if c.leak {
				line(gcpTestToken)
				return errors.New("failed")
			}
			for _, a := range gcpAll {
				c.state[a] = true
			}
			return c.save(cmd.Dir)
		case "state":
			for _, a := range gcpAll {
				if c.state[a] {
					line(a)
				}
			}
			return nil
		case "output":
			return say(map[string]any{"vpc_id": map[string]string{"value": gcpNetworkID(c.build())}, "subnet_id": map[string]string{"value": gcpSubnetID(c.build())}, "zone_id": map[string]string{"value": gcpZoneID(c.build())}})
		case "destroy":
			for a := range c.state {
				delete(c.live, a)
				delete(c.state, a)
			}
			return c.save(cmd.Dir)
		default:
			return fmt.Errorf("unexpected tofu %s", a)
		}
	}
	if strings.HasPrefix(a, "config get-value account") {
		line(c.account)
		return nil
	}
	if strings.HasPrefix(a, "config get-value project") {
		line(c.project)
		return nil
	}
	if strings.HasPrefix(a, "auth print-access-token") {
		line(gcpTestToken)
		if c.failToken {
			return errors.New("failed")
		}
		return nil
	}
	if !strings.Contains(a, "--project "+c.project) || !strings.Contains(a, "--format=json") {
		return fmt.Errorf("unscoped command %s", a)
	}
	b := c.build()
	marker := b.Marker()
	prefix := "https://www.googleapis.com/compute/v1/"
	rows := []map[string]any{}
	switch {
	case strings.HasPrefix(a, "compute networks subnets list"):
		rows = append(rows, c.extraSubnets...)
		if c.live[gcpAll[1]] {
			if c.unmarked == "subnet" {
				marker = "someone else's"
			}
			rows = append(rows, map[string]any{"name": b.Input.Name(), "selfLink": prefix + gcpSubnetID(b), "description": marker, "network": prefix + gcpNetworkID(b), "region": "https://www.googleapis.com/compute/v1/projects/" + c.project + "/regions/us-central1", "ipCidrRange": b.CIDR})
		}
	case strings.HasPrefix(a, "compute networks list"):
		rows = append(rows, c.extraNetworks...)
		if c.live[gcpAll[0]] {
			if c.unmarked == "network" {
				marker = "someone else's"
			}
			rows = append(rows, map[string]any{"name": b.Input.Name(), "selfLink": prefix + gcpNetworkID(b), "description": marker, "autoCreateSubnetworks": false})
		}
	case strings.HasPrefix(a, "dns managed-zones list"):
		rows = append(rows, c.extraZones...)
		if c.live[gcpAll[2]] {
			id := b.ID
			if c.unmarked == "zone" {
				id = "other"
			}
			rows = append(rows, map[string]any{"name": b.Input.Name(), "dnsName": b.Input.Zone() + ".", "visibility": "private", "labels": map[string]string{"bloxsmith_build": id}, "privateVisibilityConfig": map[string]any{"networks": []any{map[string]string{"networkUrl": prefix + gcpNetworkID(b)}}}})
		}
	case strings.HasPrefix(a, "dns record-sets list"):
		rows = append(rows, map[string]any{"name": b.Input.Zone() + ".", "type": "SOA", "ttl": 21600, "rrdatas": []string{"ns-cloud. hostmaster. 1 2 3 4 5"}})
		rows = append(rows, c.extraRecords...)
		for _, r := range b.records() {
			if c.live["google_dns_record_set."+r.label] {
				v := r.value
				if r.kind == "CNAME" {
					v += "."
				}
				rows = append(rows, map[string]any{"name": r.label + "." + b.Input.Zone() + ".", "type": r.kind, "ttl": 300, "rrdatas": []string{v}})
			}
		}
	default:
		if !strings.HasPrefix(a, "compute ") || !strings.Contains(a, " list ") {
			return fmt.Errorf("unexpected gcloud %s", a)
		}
		if c.foreign != "" && strings.HasPrefix(a, "compute "+c.foreign+" list") {
			rows = append(rows, map[string]any{"name": "someone-elses", "network": prefix + gcpNetworkID(b)})
		}
	}
	return say(rows)
}
func gcpBuilt(t *testing.T, e *Engine) *Build {
	t.Helper()
	p, err := e.Preview(ctx, gcpInput())
	if err != nil {
		t.Fatal(err)
	}
	b, err := e.Start(ctx, p)
	if err != nil {
		t.Fatal(err)
	}
	return b
}

func TestGCPPreviewReadsOnlyAndOverlap(t *testing.T) {
	e, g, c := gcpSetup(t)
	g.add("network", "network", "10.20.0.0/24", "network_view", "default")
	c.extraSubnets = []map[string]any{{"name": "existing", "ipCidrRange": "10.20.1.0/24", "secondaryIpRanges": []any{map[string]string{"ipCidrRange": "10.20.2.0/24"}}}}
	p, err := e.Preview(ctx, gcpInput())
	if err != nil {
		t.Fatal(err)
	}
	if p.CIDR != "10.20.3.0/24" {
		t.Fatal(p.CIDR)
	}
	if len(g.writes) != 0 {
		t.Fatal(g.writes)
	}
	for _, call := range c.calls {
		if strings.HasPrefix(call, "tofu ") {
			t.Fatal(call)
		}
	}
}
func TestGCPPreviewNameAndZoneClashes(t *testing.T) {
	for _, kind := range []string{"network", "subnet", "zone"} {
		t.Run(kind, func(t *testing.T) {
			e, _, c := gcpSetup(t)
			row := map[string]any{"name": gcpInput().Name(), "dnsName": gcpInput().Zone() + ".", "ipCidrRange": "10.30.0.0/24"}
			switch kind {
			case "network":
				c.extraNetworks = []map[string]any{row}
			case "subnet":
				c.extraSubnets = []map[string]any{row}
			case "zone":
				c.extraZones = []map[string]any{row}
			}
			if _, err := e.Preview(ctx, gcpInput()); err == nil || !strings.Contains(err.Error(), "already has") {
				t.Fatal(err)
			}
		})
	}
}
func TestGCPBuildReadBackAndOwnTeardown(t *testing.T) {
	e, _, c := gcpSetup(t)
	b := gcpBuilt(t, e)
	if b.Cloud != "gcp" || b.AWS.Scope != "bloxsmith-test" {
		t.Fatal(b)
	}
	read, _, err := e.ReadBack(ctx, b.ID)
	if err != nil {
		t.Fatal(err)
	}
	if !read["cloud"].OK {
		t.Fatal(read)
	}
	p, err := e.Plan(ctx, b.ID)
	if err != nil || len(p.Left) != 0 {
		t.Fatalf("%+v %v", p, err)
	}
	b, err = e.Teardown(ctx, b.ID)
	if err != nil {
		t.Fatal(err)
	}
	if b.Status != "removed" || len(c.live) != 0 {
		t.Fatalf("%s %v", b.Status, c.live)
	}
}
func TestGCPLostReplyNeverDuplicatesOrAdopts(t *testing.T) {
	e, _, c := gcpSetup(t)
	c.lose = true
	p, err := e.Preview(ctx, gcpInput())
	if err != nil {
		t.Fatal(err)
	}
	b, err := e.Start(ctx, p)
	if err == nil {
		t.Fatal("expected lost reply")
	}
	_, err = e.Resume(ctx, b.ID)
	if err == nil || !strings.Contains(err.Error(), "ownership proof") {
		t.Fatal(err)
	}
	if c.applyCount != 1 {
		t.Fatalf("applied %d times", c.applyCount)
	}
	for _, call := range c.calls {
		if strings.Contains(call, "tofu import") || strings.Contains(call, "tofu destroy") {
			t.Fatal(call)
		}
	}
	_, err = e.Teardown(ctx, b.ID)
	if err == nil {
		t.Fatal("untracked resources removed")
	}
	if len(c.live) != 6 {
		t.Fatal(c.live)
	}
}
func TestGCPForeignAndUnmarkedRefused(t *testing.T) {
	for _, kind := range []string{"network", "subnet", "zone", "record", "instances", "firewall-rules", "routers", "vpn-gateways", "target-vpn-gateways", "forwarding-rules"} {
		t.Run(kind, func(t *testing.T) {
			e, _, c := gcpSetup(t)
			b := gcpBuilt(t, e)
			switch kind {
			case "network", "subnet", "zone":
				c.unmarked = kind
			case "record":
				c.extraRecords = []map[string]any{{"name": "other." + b.Input.Zone() + ".", "type": "TXT", "ttl": 300, "rrdatas": []string{"someone else"}}}
			default:
				c.foreign = kind
			}
			_, err := e.Teardown(ctx, b.ID)
			if err == nil {
				t.Fatal("foreign resource accepted")
			}
			if len(c.live) != 6 {
				t.Fatal(c.live)
			}
			for _, call := range c.calls {
				if strings.Contains(call, "tofu destroy") {
					t.Fatal(call)
				}
			}
		})
	}
}
func TestGCPChangedIdentityStopsBeforeWrites(t *testing.T) {
	for _, kind := range []string{"account", "project"} {
		t.Run(kind, func(t *testing.T) {
			e, g, c := gcpSetup(t)
			b := gcpBuilt(t, e)
			before := len(g.writes)
			if kind == "account" {
				c.account = "other@example.test"
			} else {
				c.project = "other-project"
			}
			if _, err := e.Teardown(ctx, b.ID); err == nil {
				t.Fatal("changed identity accepted")
			}
			if len(g.writes) != before {
				t.Fatal(g.writes)
			}
		})
	}
}
func TestGCPCredentialsNeverSavedOrShown(t *testing.T) {
	for _, kind := range []string{"token", "apply"} {
		t.Run(kind, func(t *testing.T) {
			e, _, c := gcpSetup(t)
			c.failToken = kind == "token"
			c.leak = kind == "apply"
			p, err := e.Preview(ctx, gcpInput())
			if err != nil {
				t.Fatal(err)
			}
			_, err = e.Start(ctx, p)
			if err == nil || strings.Contains(err.Error(), gcpTestToken) {
				t.Fatalf("unsafe error: %v", err)
			}
			if err := filepath.WalkDir(e.Store.Dir, func(p string, d fs.DirEntry, err error) error {
				if err != nil {
					return err
				}
				if !d.IsDir() {
					raw, err := os.ReadFile(p)
					if err != nil {
						return err
					}
					if strings.Contains(string(raw), gcpTestToken) {
						return fmt.Errorf("secret in %s", p)
					}
				}
				return nil
			}); err != nil {
				t.Fatal(err)
			}
		})
	}
}
func TestGCPRejectsStatePointingAtDifferentResource(t *testing.T) {
	e, _, c := gcpSetup(t)
	b := gcpBuilt(t, e)
	raw, err := os.ReadFile(cloudState(b))
	if err != nil {
		t.Fatal(err)
	}
	raw = []byte(strings.ReplaceAll(string(raw), gcpNetworkID(b), "projects/other-project/global/networks/valuable"))
	if err := os.WriteFile(cloudState(b), raw, 0600); err != nil {
		t.Fatal(err)
	}
	b, err = e.Teardown(ctx, b.ID)
	if err == nil || !strings.Contains(strings.Join(b.Left, " "), "ownership") {
		t.Fatalf("%v: %v", err, b.Left)
	}
	if slices.Contains(c.calls, "tofu destroy -auto-approve -input=false -no-color") {
		t.Fatal("destroyed")
	}
}

func TestGCPRejectsMalformedRegionAndMixedSettings(t *testing.T) {
	for _, region := range []string{"invalid1", "us-east-1", "us-central1-a"} {
		in := gcpInput()
		in.Region = region
		if _, err := Clean(in); err == nil {
			t.Fatalf("accepted %s", region)
		}
	}
	in := gcpInput()
	in.Profile = "aws"
	if _, err := Clean(in); err == nil {
		t.Fatal("accepted AWS profile")
	}
}

func TestGCPForeignRouteRefused(t *testing.T) {
	e, _, c := gcpSetup(t)
	b := gcpBuilt(t, e)
	c.foreign = "routes"
	if _, err := e.Teardown(ctx, b.ID); err == nil {
		t.Fatal("foreign static route was accepted")
	}
	if len(c.live) != 6 {
		t.Fatal(c.live)
	}
}

func TestGCPPreflightWithoutCustomer(t *testing.T) {
	e, _, _ := gcpSetup(t)
	in := gcpInput()
	in.Customer = ""
	for _, check := range e.PreflightInput(ctx, in) {
		if !check.OK {
			t.Fatalf("%s: %s", check.Says, check.Fix)
		}
	}
}

func TestGCPPreflightRejectsExpiredToken(t *testing.T) {
	e, _, c := gcpSetup(t)
	c.failToken = true
	for _, check := range e.PreflightInput(ctx, gcpInput()) {
		if strings.Contains(check.Says, "signed in") {
			if check.OK {
				t.Fatal("expired credentials reported signed in")
			}
			return
		}
	}
	t.Fatal("missing sign-in check")
}
