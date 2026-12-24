package labcleanup

import (
	"context"
	"encoding/json"
	"fmt"
	"os"
	"strings"

	demo "bloxsmith/internal/democleanup"
)

type gcpCloud struct{}

func (gcpCloud) Key() string   { return "gcp" }
func (gcpCloud) Label() string { return "Google Cloud" }
func gcpRead(ctx context.Context, e *Engine, h Half, into any, args ...string) error {
	bin := e.Bin("gcloud")
	if bin == "" {
		return fmt.Errorf("the Google Cloud command line tool is not installed")
	}
	args = append(args, "--project", h.Scope, "--format=json", "--quiet")
	if h.Account != "" {
		args = append(args, "--account", h.Account)
	}
	out, err := e.output(ctx, demo.Cmd{Name: bin, Args: args})
	if err != nil {
		return err
	}
	if json.Unmarshal([]byte(out), into) != nil || strings.TrimSpace(out) == "null" {
		return fmt.Errorf("Google Cloud gave an answer that could not be read")
	}
	return nil
}

func (gcpCloud) Account(ctx context.Context, e *Engine, h Half) (string, error) {
	if e.Bin("gcloud") == "" {
		return "", fmt.Errorf("the Google Cloud command line tool is not installed")
	}
	get := func(key string) (string, error) {
		out, err := e.output(ctx, demo.Cmd{Name: e.Bin("gcloud"), Args: []string{"config", "get-value", key, "--quiet"}})
		out = strings.TrimSpace(out)
		if err != nil || out == "" || out == "(unset)" {
			return "", fmt.Errorf("Google Cloud has no active %s. Run gcloud auth login and gcloud config set project %s", key, h.Scope)
		}
		return out, nil
	}
	account, err := get("account")
	if err != nil {
		return "", err
	}
	project, err := get("project")
	if err != nil {
		return "", err
	}
	if project != h.Scope {
		return "", fmt.Errorf("Google Cloud is using project %s, but this lab uses %s. Run gcloud config set project %s", project, h.Scope, h.Scope)
	}
	if h.Account != "" && h.Account != account {
		return "", fmt.Errorf("Google Cloud is signed in to a different account; this lab belongs to %s", h.Account)
	}
	return account, nil
}

// JSON fields follow the Compute and Cloud DNS REST documentation. The CLI
// returns the resource objects directly and follows pagination itself.
type gcpNetwork struct {
	Name, SelfLink, Description string
	AutoCreateSubnetworks       bool
	Peerings                    []json.RawMessage
}
type gcpSubnet struct {
	Name, SelfLink, Description, Network, Region, IPCidrRange string
	SecondaryIPRanges                                         []struct{ IPCidrRange string }
}
type gcpZone struct {
	Name, DNSName, Visibility string
	Labels                    map[string]string
	PrivateVisibilityConfig   struct{ Networks []struct{ NetworkURL string } }
}
type gcpRecord struct {
	Name, Type string
	TTL        int
	RRDatas    []string
}
type gcpSnapshot struct {
	networks []gcpNetwork
	subnets  []gcpSubnet
	zones    []gcpZone
}

func gcpID(id string) string {
	if i := strings.Index(id, "projects/"); i >= 0 {
		return id[i:]
	}
	return id
}
func gcpNetworkID(b *Build) string {
	return "projects/" + b.AWS.Scope + "/global/networks/" + b.Input.Name()
}
func gcpSubnetID(b *Build) string {
	return "projects/" + b.AWS.Scope + "/regions/" + b.AWS.Region + "/subnetworks/" + b.Input.Name()
}
func gcpZoneID(b *Build) string { return "projects/" + b.AWS.Scope + "/managedZones/" + b.Input.Name() }

func gcpList(ctx context.Context, e *Engine, h Half) (gcpSnapshot, error) {
	s := gcpSnapshot{}
	for _, q := range []struct {
		args []string
		into any
	}{
		{[]string{"compute", "networks", "list"}, &s.networks},
		{[]string{"compute", "networks", "subnets", "list"}, &s.subnets},
		{[]string{"dns", "managed-zones", "list"}, &s.zones},
	} {
		if err := gcpRead(ctx, e, h, q.into, q.args...); err != nil {
			return s, err
		}
	}
	if s.networks == nil || s.subnets == nil || s.zones == nil {
		return s, fmt.Errorf("Google Cloud gave an incomplete resource list")
	}
	return s, nil
}

func (gcpCloud) Module() string { return gcpTF }
func (gcpCloud) Vars(b *Build) map[string]string {
	v := commonVars(b)
	v["project"], v["marker"] = b.AWS.Scope, b.Marker()
	return v
}
func (gcpCloud) Env(ctx context.Context, e *Engine, b *Build) ([]string, []string, error) {
	if _, err := (gcpCloud{}).Account(ctx, e, b.AWS); err != nil {
		return nil, nil, err
	}
	out, err := e.output(ctx, demo.Cmd{Name: e.Bin("gcloud"), Args: []string{"auth", "print-access-token", "--account", b.AWS.Account, "--project", b.AWS.Scope, "--quiet"}})
	token := strings.TrimSpace(out)
	if err != nil || token == "" || strings.ContainsAny(token, " \r\n\t") {
		return nil, nil, fmt.Errorf("Google Cloud credentials are unavailable. Run gcloud auth login")
	}
	return []string{"GOOGLE_OAUTH_ACCESS_TOKEN=" + token, "GOOGLE_PROJECT=" + b.AWS.Scope}, []string{token}, nil
}
func gcpFind(s gcpSnapshot, b *Build) (found, []string) {
	var f found
	var bad []string
	for _, n := range s.networks {
		if n.Name != b.Input.Name() {
			continue
		}
		if n.Description != b.Marker() || n.AutoCreateSubnetworks || gcpID(n.SelfLink) != gcpNetworkID(b) {
			bad = append(bad, "Google Cloud network "+n.Name+" is not marked as this build's")
			continue
		}
		f.vpc = gcpID(n.SelfLink)
	}
	for _, n := range s.subnets {
		if n.Name != b.Input.Name() || gcpID(n.SelfLink) != gcpSubnetID(b) {
			continue
		}
		if n.Description != b.Marker() || gcpID(n.Network) != gcpNetworkID(b) || n.IPCidrRange != b.CIDR || len(n.SecondaryIPRanges) != 0 {
			bad = append(bad, "Google Cloud subnet "+n.Name+" is not marked as this build's or its range changed")
			continue
		}
		f.subnet = gcpID(n.SelfLink)
	}
	for _, z := range s.zones {
		if z.Name != b.Input.Name() {
			continue
		}
		if z.Labels["bloxsmith_build"] != b.ID || z.Visibility != "private" || strings.TrimSuffix(z.DNSName, ".") != b.Input.Zone() || len(z.PrivateVisibilityConfig.Networks) != 1 || gcpID(z.PrivateVisibilityConfig.Networks[0].NetworkURL) != gcpNetworkID(b) {
			bad = append(bad, "Google Cloud DNS zone "+z.Name+" is not marked as this build's or its network changed")
			continue
		}
		f.zone = gcpZoneID(b)
	}
	return f, bad
}
func (gcpCloud) Find(ctx context.Context, e *Engine, b *Build) (found, error) {
	s, err := gcpList(ctx, e, b.AWS)
	if err != nil {
		return found{}, err
	}
	f, bad := gcpFind(s, b)
	if len(bad) > 0 {
		return f, fmt.Errorf("%s", strings.Join(bad, "; "))
	}
	return f, nil
}
func (gcpCloud) Owned(ctx context.Context, e *Engine, b *Build) (found, []string, error) {
	s, err := gcpList(ctx, e, b.AWS)
	if err != nil {
		return found{}, nil, err
	}
	f, bad := gcpFind(s, b)
	return f, bad, nil
}
func gcpRecords(ctx context.Context, e *Engine, b *Build) ([]gcpRecord, error) {
	var rr []gcpRecord
	err := gcpRead(ctx, e, b.AWS, &rr, "dns", "record-sets", "list", "--zone", b.Input.Name())
	if err == nil && rr == nil {
		err = fmt.Errorf("Google Cloud gave no DNS record list")
	}
	return rr, err
}
func gcpRecordLabel(b *Build, rr gcpRecord) string {
	for _, r := range b.records() {
		if strings.TrimSuffix(rr.Name, ".") == r.label+"."+b.Input.Zone() && rr.Type == r.kind && rr.TTL == 300 && len(rr.RRDatas) == 1 && strings.TrimSuffix(rr.RRDatas[0], ".") == r.value {
			return r.label
		}
	}
	return ""
}
func gcpAddresses(b *Build) map[string]string {
	m := map[string]string{"google_compute_network.lab": gcpNetworkID(b), "google_compute_subnetwork.lab": gcpSubnetID(b), "google_dns_managed_zone.lab": gcpZoneID(b)}
	for _, r := range b.records() {
		m["google_dns_record_set."+r.label] = gcpZoneID(b) + "/rrsets/" + r.label + "." + b.Input.Zone() + "./" + r.kind
	}
	return m
}

// State is required as well as the live marker: descriptions can be copied.
// No untracked Google resource is ever imported or adopted after a lost reply.
func (gcpCloud) Reconcile(ctx context.Context, e *Engine, b *Build, run func(...string) (string, error)) error {
	have, err := inState(b, run)
	if err != nil {
		return err
	}
	expected := gcpAddresses(b)
	for address := range have {
		if expected[address] == "" {
			return fmt.Errorf("Google Cloud state contains an unexpected resource %s", address)
		}
	}
	var state struct {
		Resources []struct {
			Mode, Type, Name, Module string
			Instances                []struct {
				Attributes struct {
					ID string `json:"id"`
				}
			}
		}
	}
	raw, err := os.ReadFile(cloudState(b))
	if err == nil {
		if json.Unmarshal(raw, &state) != nil {
			return fmt.Errorf("Google Cloud state could not be read")
		}
		for _, r := range state.Resources {
			address := r.Type + "." + r.Name
			if r.Mode == "data" {
				continue
			}
			if r.Module != "" || expected[address] == "" || len(r.Instances) != 1 || gcpID(r.Instances[0].Attributes.ID) != expected[address] {
				return fmt.Errorf("Google Cloud state does not prove ownership of %s", address)
			}
		}
	} else if !os.IsNotExist(err) {
		return err
	}
	f, bad, err := (gcpCloud{}).Owned(ctx, e, b)
	if err != nil {
		return err
	}
	if len(bad) > 0 {
		return fmt.Errorf("%s", strings.Join(bad, "; "))
	}
	for address, id := range map[string]string{"google_compute_network.lab": f.vpc, "google_compute_subnetwork.lab": f.subnet, "google_dns_managed_zone.lab": f.zone} {
		if id != "" && !have[address] {
			return fmt.Errorf("Google Cloud %s exists without ownership proof in this build's state; nothing was adopted", address)
		}
	}
	if f.zone != "" {
		rr, err := gcpRecords(ctx, e, b)
		if err != nil {
			return err
		}
		for _, row := range rr {
			for _, r := range b.records() {
				if strings.TrimSuffix(row.Name, ".") == r.label+"."+b.Input.Zone() && row.Type == r.kind && (gcpRecordLabel(b, row) == "" || !have["google_dns_record_set."+r.label]) {
					return fmt.Errorf("Google Cloud DNS record %s has no matching ownership proof in state", row.Name)
				}
			}
		}
	}
	return nil
}

func (gcpCloud) Foreign(ctx context.Context, e *Engine, b *Build, f found, have map[string]bool) ([]string, error) {
	var bad []string
	s, err := gcpList(ctx, e, b.AWS)
	if err != nil {
		return nil, err
	}
	for address, id := range map[string]string{"google_compute_network.lab": f.vpc, "google_compute_subnetwork.lab": f.subnet, "google_dns_managed_zone.lab": f.zone} {
		if id != "" && !have[address] {
			bad = append(bad, "Google Cloud "+address+" has no ownership proof in state")
		}
	}
	if f.vpc != "" {
		var routes []struct{ Name, Network, RouteType, DestRange string }
		if err := gcpRead(ctx, e, b.AWS, &routes, "compute", "routes", "list"); err != nil {
			return nil, err
		}
		if routes == nil {
			return nil, fmt.Errorf("Google Cloud gave no route list")
		}
		for _, r := range routes {
			if gcpID(r.Network) == f.vpc && !(r.RouteType == "SUBNET" && r.DestRange == b.CIDR) {
				bad = append(bad, "Google Cloud route "+r.Name)
			}
		}
		for _, n := range s.networks {
			if gcpID(n.SelfLink) == f.vpc && len(n.Peerings) > 0 {
				bad = append(bad, "Google Cloud network has peerings")
			}
		}
		for _, n := range s.subnets {
			if gcpID(n.Network) == f.vpc && gcpID(n.SelfLink) != f.subnet {
				bad = append(bad, "Google Cloud subnet "+n.Name)
			}
		}
		for _, z := range s.zones {
			for _, n := range z.PrivateVisibilityConfig.Networks {
				if gcpID(n.NetworkURL) == f.vpc && z.Name != b.Input.Name() {
					bad = append(bad, "Google Cloud DNS zone "+z.Name)
				}
			}
		}
		// These resources can depend on a VPC without appearing in its subnet list.
		for _, kind := range []string{"instances", "firewall-rules", "routers", "vpn-gateways", "target-vpn-gateways", "forwarding-rules"} {
			var rows []struct {
				Name, Network     string
				NetworkInterfaces []struct{ Network string }
			}
			if err := gcpRead(ctx, e, b.AWS, &rows, "compute", kind, "list"); err != nil {
				return nil, err
			}
			if rows == nil {
				return nil, fmt.Errorf("Google Cloud gave no %s list", kind)
			}
			for _, row := range rows {
				attached := gcpID(row.Network) == f.vpc
				for _, ni := range row.NetworkInterfaces {
					attached = attached || gcpID(ni.Network) == f.vpc
				}
				if attached {
					bad = append(bad, "Google Cloud "+kind+" "+row.Name)
				}
			}
		}
	}
	if f.zone != "" {
		rr, err := gcpRecords(ctx, e, b)
		if err != nil {
			return nil, err
		}
		for _, row := range rr {
			apex := strings.TrimSuffix(row.Name, ".") == b.Input.Zone() && (row.Type == "NS" || row.Type == "SOA")
			label := gcpRecordLabel(b, row)
			if !apex && (label == "" || !have["google_dns_record_set."+label]) {
				bad = append(bad, "Google Cloud DNS record "+row.Name+" ("+row.Type+")")
			}
		}
	}
	return bad, nil
}

func (gcpCloud) Items(b *Build) []string {
	return []string{"Google Cloud DNS names app, db01 and app01 in " + b.Input.Zone(), "Google Cloud private DNS zone " + b.Input.Zone() + idPart(b.AWS.Zone), "Google Cloud subnet " + b.CIDR + idPart(b.AWS.Subnet), "Google Cloud network " + b.Input.Name() + idPart(b.AWS.VPC)}
}

const gcpTF = `terraform {
  required_providers {
    google = { source = "hashicorp/google", version = "~> 8.12" }
  }
}
variable "project" { type = string }
variable "region" { type = string }
variable "build" { type = string }
variable "marker" { type = string }
variable "name" { type = string }
variable "zone" { type = string }
variable "cidr" { type = string }
variable "app_ip" { type = string }
variable "db_ip" { type = string }
provider "google" {
  project = var.project
  region = var.region
}
resource "google_compute_network" "lab" {
  name = var.name
  description = var.marker
  auto_create_subnetworks = false
  delete_default_routes_on_create = true
}
resource "google_compute_subnetwork" "lab" {
  name = var.name
  description = var.marker
  ip_cidr_range = var.cidr
  region = var.region
  network = google_compute_network.lab.id
}
resource "google_dns_managed_zone" "lab" {
  name = var.name
  dns_name = "${var.zone}."
  description = var.marker
  visibility = "private"
  labels = { bloxsmith_build = var.build }
  private_visibility_config {
    networks { network_url = google_compute_network.lab.self_link }
  }
}
resource "google_dns_record_set" "app01" {
  name = "app01.${var.zone}."
  type = "A"
  ttl = 300
  managed_zone = google_dns_managed_zone.lab.name
  rrdatas = [var.app_ip]
}
resource "google_dns_record_set" "db01" {
  name = "db01.${var.zone}."
  type = "A"
  ttl = 300
  managed_zone = google_dns_managed_zone.lab.name
  rrdatas = [var.db_ip]
}
resource "google_dns_record_set" "app" {
  name = "app.${var.zone}."
  type = "CNAME"
  ttl = 300
  managed_zone = google_dns_managed_zone.lab.name
  rrdatas = ["app01.${var.zone}."]
}
output "vpc_id" { value = google_compute_network.lab.id }
output "subnet_id" { value = google_compute_subnetwork.lab.id }
output "zone_id" { value = google_dns_managed_zone.lab.id }
`
