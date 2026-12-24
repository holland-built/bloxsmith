package labcleanup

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

	demo "bloxsmith/internal/democleanup"
)

// These fixture shapes are from documentation, not a live capture:
// https://docs.cloud.google.com/compute/docs/reference/rest/v1/networks
// https://docs.cloud.google.com/compute/docs/reference/rest/v1/subnetworks
// https://docs.cloud.google.com/dns/docs/reference/v1/managedZones
// https://docs.cloud.google.com/dns/docs/reference/v1/resourceRecordSets
// Provider state ID formats: hashicorp/google 8.12.0 resource documentation.
type gcpFixture struct {
	g                *grid
	account, project string
	vars             map[string]string
	live, state      map[string]bool
	extraRecords     []map[string]any
	foreign          string
	unmarked         string
	calls            []string
	failToken, leak  bool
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
	c.g = g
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
		case "state":
			for _, a := range gcpAll {
				if c.state[a] {
					line(a)
				}
			}
			return nil
		case "destroy":
			if c.leak {
				line(gcpTestToken)
				return errors.New("failed")
			}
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
		if c.live[gcpAll[1]] {
			if c.unmarked == "subnet" {
				marker = "someone else's"
			}
			rows = append(rows, map[string]any{"name": b.Input.Name(), "selfLink": prefix + gcpSubnetID(b), "description": marker, "network": prefix + gcpNetworkID(b), "region": "https://www.googleapis.com/compute/v1/projects/" + c.project + "/regions/us-central1", "ipCidrRange": b.CIDR})
		}
	case strings.HasPrefix(a, "compute networks list"):
		if c.live[gcpAll[0]] {
			if c.unmarked == "network" {
				marker = "someone else's"
			}
			rows = append(rows, map[string]any{"name": b.Input.Name(), "selfLink": prefix + gcpNetworkID(b), "description": marker, "autoCreateSubnetworks": false})
		}
	case strings.HasPrefix(a, "dns managed-zones list"):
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
	c := e.Run.(*gcpFixture)
	b := savedLab(t, e, c.g, gcpInput(), Half{Account: c.account, Scope: c.project})
	b.AWS.VPC, b.AWS.Subnet, b.AWS.Zone = gcpNetworkID(b), gcpSubnetID(b), gcpZoneID(b)
	if err := e.Store.Save(b); err != nil {
		t.Fatal(err)
	}
	for _, a := range gcpAll {
		c.live[a], c.state[a] = true, true
	}
	c.vars = commonVars(b)
	if err := c.save(filepath.Dir(cloudState(b))); err != nil {
		t.Fatal(err)
	}
	return b
}
func TestGCPOwnTeardown(t *testing.T) {
	e, _, c := gcpSetup(t)
	b := gcpBuilt(t, e)
	if b.Cloud != "gcp" || b.AWS.Scope != "bloxsmith-test" {
		t.Fatal(b)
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
	for _, kind := range []string{"token", "destroy"} {
		t.Run(kind, func(t *testing.T) {
			e, _, c := gcpSetup(t)
			b := gcpBuilt(t, e)
			c.failToken = kind == "token"
			c.leak = kind == "destroy"
			_, err := e.Teardown(ctx, b.ID)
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
