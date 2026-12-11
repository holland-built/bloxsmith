package lab

import (
	"context"
	"encoding/json"
	"fmt"
	"net/netip"
	"os"
	"regexp"
	"slices"
	"strings"

	"bloxsmith/internal/demo"
)

// Azure reads use the CLI's local sign-in; OpenTofu is the only writer.
type azureCloud struct{}

var azureSubscriptionRE = regexp.MustCompile(`^[a-fA-F0-9]{8}-[a-fA-F0-9]{4}-[a-fA-F0-9]{4}-[a-fA-F0-9]{4}-[a-fA-F0-9]{12}$`)
var azureLocationRE = regexp.MustCompile(`^[a-z][a-z0-9]{1,39}$`)

func (azureCloud) Key() string           { return "azure" }
func (azureCloud) Label() string         { return "Azure" }
func (azureCloud) CLI() (string, string) { return "az", "brew install azure-cli" }
func (azureCloud) SignIn(Half) string    { return "az login" }
func (azureCloud) Clean(in Input) []string {
	var bad []string
	if in.Profile != "" || in.Project != "" {
		bad = append(bad, "Azure uses a subscription, without an AWS profile or Google Cloud project")
	}
	if !azureSubscriptionRE.MatchString(in.Subscription) {
		bad = append(bad, "Enter an Azure subscription ID")
	}
	if !azureLocationRE.MatchString(in.Region) {
		bad = append(bad, "Enter an Azure location like eastus")
	}
	return bad
}

func azureRead(ctx context.Context, e *Engine, scope string, into any, args ...string) error {
	if e.Bin("az") == "" {
		return fmt.Errorf("the Azure command line tool is not installed (brew install azure-cli)")
	}
	if scope != "" {
		args = append(args, "--subscription", scope)
	}
	out, err := e.output(ctx, demo.Cmd{Name: e.Bin("az"), Args: append(args, "--output", "json")})
	if err != nil {
		return err
	}
	if json.Unmarshal([]byte(out), into) != nil || strings.TrimSpace(out) == "null" {
		return fmt.Errorf("Azure gave an answer that could not be read (%s)", strings.Join(args[:2], " "))
	}
	return nil
}

func (azureCloud) Account(ctx context.Context, e *Engine, h Half) (string, error) {
	var a struct {
		ID, TenantID, State string
		User                struct{ Name, Type string }
	}
	// Check the active sign-in before pinning subsequent reads to the saved
	// subscription; a global account switch must stop an old build.
	if err := azureRead(ctx, e, "", &a, "account", "show"); err != nil {
		return "", fmt.Errorf("Azure is not signed in to subscription %s. Run: az login", h.Scope)
	}
	if !strings.EqualFold(a.ID, h.Scope) || a.TenantID == "" || a.User.Name == "" || a.User.Type == "" || a.State != "Enabled" {
		return "", fmt.Errorf("Azure did not confirm an enabled subscription and signed-in identity for %s. Run: az account set --subscription %s", h.Scope, h.Scope)
	}
	return strings.ToLower(a.ID + "/" + a.TenantID + "/" + a.User.Type + "/" + a.User.Name), nil
}

type azureObject struct {
	ID, Name, Type, ResourceGroup string
	Tags                          map[string]string
	AddressSpace                  struct{ AddressPrefixes []string }
	VirtualNetworkPeerings        []struct{ ID string }
}
type azureSubnet struct {
	ID, Name, AddressPrefix                                                                                             string
	AddressPrefixes                                                                                                     []string
	IPConfigurations, PrivateEndpoints, Delegations, ServiceAssociationLinks, ResourceNavigationLinks, ServiceEndpoints []json.RawMessage
	NetworkSecurityGroup, RouteTable, NatGateway                                                                        *struct{ ID string }
}
type azureLink struct {
	ID, Name            string
	Tags                map[string]string
	VirtualNetwork      struct{ ID string }
	RegistrationEnabled bool
}
type azureRecord struct {
	ID, Name, Type string
	TTL            int
	ARecords       []struct{ IPv4Address string }
	CnameRecord    *struct{ Cname string }
}

func azureLists(ctx context.Context, e *Engine, scope string) (groups, networks, zones []azureObject, err error) {
	for _, q := range []struct {
		into *[]azureObject
		args []string
	}{
		{&groups, []string{"group", "list"}},
		{&networks, []string{"network", "vnet", "list"}},
		{&zones, []string{"network", "private-dns", "zone", "list"}},
	} {
		if err = azureRead(ctx, e, scope, q.into, q.args...); err != nil {
			return
		}
		if *q.into == nil {
			err = fmt.Errorf("Azure gave no %s list", strings.Join(q.args, " "))
			return
		}
	}
	return
}
func azureGroupID(scope, name string) string {
	return "/subscriptions/" + scope + "/resourceGroups/" + name
}
func azureIDs(b *Build) found {
	group := azureGroupID(b.AWS.Scope, b.Input.Name())
	vpc := group + "/providers/Microsoft.Network/virtualNetworks/" + b.Input.Name()
	return found{group: group, vpc: vpc, subnet: vpc + "/subnets/" + b.Input.Name(), zone: group + "/providers/Microsoft.Network/privateDnsZones/" + b.Input.Zone()}
}
func azureOwn(o azureObject, id, build string) bool {
	return strings.EqualFold(o.ID, id) && o.Tags["bloxsmith_build"] == build
}
func azurePrefixes(v azureObject) ([]netip.Prefix, error) {
	var out []netip.Prefix
	for _, s := range v.AddressSpace.AddressPrefixes {
		p, err := netip.ParsePrefix(s)
		if err != nil {
			return nil, fmt.Errorf("Azure VNet %s listed an unreadable address range", v.Name)
		}
		out = append(out, p)
	}
	return out, nil
}
func (azureCloud) Taken(ctx context.Context, e *Engine, in Input, name, zone string) ([]netip.Prefix, error) {
	groups, networks, zones, err := azureLists(ctx, e, in.Subscription)
	if err != nil {
		return nil, err
	}
	for _, g := range groups {
		if strings.EqualFold(g.Name, name) {
			return nil, fmt.Errorf("Azure already has a resource group named %s; this lab needs a new dedicated group", name)
		}
	}
	var used []netip.Prefix
	for _, v := range networks {
		if strings.EqualFold(v.Name, name) {
			return nil, fmt.Errorf("Azure already has a VNet named %s", name)
		}
		prefixes, err := azurePrefixes(v)
		if err != nil {
			return nil, err
		}
		used = append(used, prefixes...)
	}
	for _, z := range zones {
		if strings.EqualFold(z.Name, zone) {
			return nil, fmt.Errorf("Azure already has a private DNS zone named %s", zone)
		}
	}
	var locations []struct{ Name string }
	if err := azureRead(ctx, e, in.Subscription, &locations, "account", "list-locations"); err != nil {
		return nil, err
	}
	if !slices.ContainsFunc(locations, func(l struct{ Name string }) bool { return l.Name == in.Region }) {
		return nil, fmt.Errorf("Azure location %s is not available to this subscription", in.Region)
	}
	return used, nil
}
func (azureCloud) Recheck(ctx context.Context, e *Engine, b *Build) error {
	groups, networks, zones, err := azureLists(ctx, e, b.AWS.Scope)
	if err != nil {
		return err
	}
	ids := azureIDs(b)
	for _, g := range groups {
		if strings.EqualFold(g.Name, b.Input.Name()) && !azureOwn(g, ids.group, b.ID) {
			return fmt.Errorf("Azure resource group %s is not marked as this build's", g.Name)
		}
	}
	for _, v := range networks {
		if azureOwn(v, ids.vpc, b.ID) {
			continue
		}
		if strings.EqualFold(v.Name, b.Input.Name()) {
			return fmt.Errorf("Azure VNet %s is not marked as this build's", v.Name)
		}
		prefixes, err := azurePrefixes(v)
		if err != nil {
			return err
		}
		for _, p := range prefixes {
			if p.Overlaps(mustPrefix(b.CIDR)) {
				return fmt.Errorf("overlap: Azure VNet %s now uses %s", v.Name, p)
			}
		}
	}
	for _, z := range zones {
		if strings.EqualFold(z.Name, b.Input.Zone()) && !azureOwn(z, ids.zone, b.ID) {
			return fmt.Errorf("Azure private DNS zone %s is not marked as this build's", z.Name)
		}
	}
	return nil
}
func azureSubnets(ctx context.Context, e *Engine, b *Build) ([]azureSubnet, error) {
	var rows []azureSubnet
	err := azureRead(ctx, e, b.AWS.Scope, &rows, "network", "vnet", "subnet", "list", "--resource-group", b.Input.Name(), "--vnet-name", b.Input.Name())
	if err == nil && rows == nil {
		err = fmt.Errorf("Azure gave no subnet list")
	}
	return rows, err
}
func azureLinks(ctx context.Context, e *Engine, b *Build) ([]azureLink, error) {
	var rows []azureLink
	err := azureRead(ctx, e, b.AWS.Scope, &rows, "network", "private-dns", "link", "vnet", "list", "--resource-group", b.Input.Name(), "--zone-name", b.Input.Zone())
	if err == nil && rows == nil {
		err = fmt.Errorf("Azure gave no DNS link list")
	}
	return rows, err
}
func azureRecords(ctx context.Context, e *Engine, b *Build) ([]azureRecord, error) {
	var rows []azureRecord
	err := azureRead(ctx, e, b.AWS.Scope, &rows, "network", "private-dns", "record-set", "list", "--resource-group", b.Input.Name(), "--zone-name", b.Input.Zone())
	if err == nil && rows == nil {
		err = fmt.Errorf("Azure gave no DNS record list")
	}
	return rows, err
}
func azureSubnetMatches(s azureSubnet, b *Build) bool {
	prefixes := s.AddressPrefixes
	if s.AddressPrefix != "" {
		prefixes = append(append([]string{}, prefixes...), s.AddressPrefix)
	}
	return strings.EqualFold(s.ID, azureIDs(b).subnet) && len(prefixes) == 1 && prefixes[0] == b.CIDR
}
func azureRecordAddress(label string) string {
	if label == "app" {
		return "azurerm_private_dns_cname_record.app"
	}
	return "azurerm_private_dns_a_record." + label
}
func azureMayOwn(b *Build, label, addr string, have map[string]bool) bool {
	return have[addr] || (b.AWS.Intent && (!b.AWS.Failed || slices.Contains(b.AWS.Seen, label)))
}
func azureWritten(b *Build, rr azureRecord) string {
	kind := rr.Type[strings.LastIndex(rr.Type, "/")+1:]
	for _, r := range b.records() {
		if rr.Name != r.label || !strings.EqualFold(kind, r.kind) || rr.TTL != 300 {
			continue
		}
		if r.kind == "A" && len(rr.ARecords) == 1 && rr.ARecords[0].IPv4Address == r.value {
			return r.label
		}
		if r.kind == "CNAME" && rr.CnameRecord != nil && strings.TrimSuffix(rr.CnameRecord.Cname, ".") == r.value {
			return r.label
		}
	}
	return ""
}
func azureLinkOurs(l azureLink, b *Build) bool {
	ids := azureIDs(b)
	return strings.EqualFold(l.ID, ids.zone+"/virtualNetworkLinks/"+b.Input.Name()) && l.Tags["bloxsmith_build"] == b.ID && strings.EqualFold(l.VirtualNetwork.ID, ids.vpc) && !l.RegistrationEnabled
}
func (azureCloud) Find(ctx context.Context, e *Engine, b *Build) (found, error) {
	var f found
	groups, networks, zones, err := azureLists(ctx, e, b.AWS.Scope)
	if err != nil {
		return f, err
	}
	ids := azureIDs(b)
	for _, g := range groups {
		if azureOwn(g, ids.group, b.ID) {
			f.group = g.ID
		}
	}
	// Never adopt resources from a group that this build cannot prove it made.
	if f.group == "" {
		return f, nil
	}
	for _, v := range networks {
		if azureOwn(v, ids.vpc, b.ID) {
			f.vpc = v.ID
		}
	}
	for _, z := range zones {
		if azureOwn(z, ids.zone, b.ID) {
			f.zone = z.ID
		}
	}
	if f.vpc != "" {
		subs, err := azureSubnets(ctx, e, b)
		if err != nil {
			return f, err
		}
		for _, s := range subs {
			if azureSubnetMatches(s, b) {
				f.subnet = s.ID
			}
		}
	}
	return f, nil
}
func (c azureCloud) Owned(ctx context.Context, e *Engine, b *Build) (found, []string, error) {
	f, err := c.Find(ctx, e, b)
	if err != nil {
		return f, nil, err
	}
	groups, networks, zones, err := azureLists(ctx, e, b.AWS.Scope)
	if err != nil {
		return f, nil, err
	}
	ids := azureIDs(b)
	var bad []string
	for _, q := range []struct {
		rows          []azureObject
		id, own, what string
	}{{groups, ids.group, f.group, "resource group"}, {networks, ids.vpc, f.vpc, "VNet"}, {zones, ids.zone, f.zone, "private DNS zone"}} {
		for _, o := range q.rows {
			if strings.EqualFold(o.ID, q.id) && !strings.EqualFold(o.ID, q.own) {
				bad = append(bad, "Azure "+q.what+" "+o.ID+" is no longer marked as this build's")
			}
		}
	}
	return f, bad, nil
}
func (azureCloud) Foreign(ctx context.Context, e *Engine, b *Build, f found, have map[string]bool) ([]string, error) {
	var bad []string
	allowed := map[string]bool{}
	add := func(id string) {
		if id != "" {
			allowed[strings.ToLower(id)] = true
		}
	}
	add(f.vpc)
	add(f.zone)
	if f.vpc != "" {
		subs, err := azureSubnets(ctx, e, b)
		if err != nil {
			return nil, err
		}
		for _, sub := range subs {
			ours := azureSubnetMatches(sub, b) && azureMayOwn(b, "subnet", "azurerm_subnet.lab", have)
			if !ours {
				bad = append(bad, "Azure subnet "+sub.ID)
				continue
			}
			add(sub.ID)
			if len(sub.IPConfigurations)+len(sub.PrivateEndpoints)+len(sub.Delegations)+len(sub.ServiceAssociationLinks)+len(sub.ResourceNavigationLinks)+len(sub.ServiceEndpoints) > 0 || sub.NetworkSecurityGroup != nil || sub.RouteTable != nil || sub.NatGateway != nil {
				bad = append(bad, "Azure subnet "+sub.ID+" holds foreign resources or connections")
			}
		}
		var networks []azureObject
		if err := azureRead(ctx, e, b.AWS.Scope, &networks, "network", "vnet", "list"); err != nil {
			return nil, err
		}
		for _, v := range networks {
			if strings.EqualFold(v.ID, f.vpc) {
				for _, p := range v.VirtualNetworkPeerings {
					bad = append(bad, "Azure VNet peering "+p.ID)
				}
			}
		}
	}
	if f.zone != "" {
		records, err := azureRecords(ctx, e, b)
		if err != nil {
			return nil, err
		}
		for _, rr := range records {
			kind := rr.Type[strings.LastIndex(rr.Type, "/")+1:]
			if rr.Name == "@" && strings.EqualFold(kind, "SOA") {
				add(rr.ID)
				continue
			}
			label := azureWritten(b, rr)
			if label == "" || !azureMayOwn(b, label, azureRecordAddress(label), have) {
				bad = append(bad, "Azure DNS record "+rr.Name+" ("+kind+")")
				continue
			}
			add(rr.ID)
		}
		links, err := azureLinks(ctx, e, b)
		if err != nil {
			return nil, err
		}
		for _, link := range links {
			if !azureLinkOurs(link, b) {
				bad = append(bad, "Azure DNS VNet link "+link.ID)
			} else {
				add(link.ID)
			}
		}
	}
	if f.group != "" {
		var resources []azureObject
		if err := azureRead(ctx, e, b.AWS.Scope, &resources, "resource", "list", "--resource-group", b.Input.Name()); err != nil {
			return nil, err
		}
		if resources == nil {
			return nil, fmt.Errorf("Azure gave no resource group contents")
		}
		for _, r := range resources {
			if !allowed[strings.ToLower(r.ID)] {
				bad = append(bad, "Azure resource "+r.ID+" in the lab's resource group")
			}
		}
	}
	return bad, nil
}
func (c azureCloud) Reconcile(ctx context.Context, e *Engine, b *Build, run func(...string) (string, error)) error {
	if err := azureStateSafe(b); err != nil {
		return err
	}
	f, bad, err := c.Owned(ctx, e, b)
	if err != nil {
		return err
	}
	if len(bad) != 0 {
		return fmt.Errorf("%s", strings.Join(bad, "; "))
	}
	have, err := inState(b, run)
	if err != nil {
		return err
	}
	imports := [][2]string{{"azurerm_resource_group.lab", f.group}, {"azurerm_virtual_network.lab", f.vpc}, {"azurerm_private_dns_zone.lab", f.zone}}
	if f.subnet != "" {
		if !azureMayOwn(b, "subnet", "azurerm_subnet.lab", have) {
			return fmt.Errorf("Azure subnet %s is not one this build can show it made", f.subnet)
		}
		imports = append(imports, [2]string{"azurerm_subnet.lab", f.subnet})
	}
	if f.zone != "" {
		records, err := azureRecords(ctx, e, b)
		if err != nil {
			return err
		}
		for _, rr := range records {
			label := azureWritten(b, rr)
			if label != "" && azureMayOwn(b, label, azureRecordAddress(label), have) {
				imports = append(imports, [2]string{azureRecordAddress(label), rr.ID})
				continue
			}
			if rr.Name == "app01" || rr.Name == "db01" || rr.Name == "app" {
				return fmt.Errorf("Azure DNS record %s is not one this build can show it made", rr.Name)
			}
		}
		links, err := azureLinks(ctx, e, b)
		if err != nil {
			return err
		}
		for _, l := range links {
			if azureLinkOurs(l, b) {
				imports = append(imports, [2]string{"azurerm_private_dns_zone_virtual_network_link.lab", l.ID})
			} else if l.Name == b.Input.Name() {
				return fmt.Errorf("Azure DNS link %s is not marked as this build's", l.Name)
			}
		}
	}
	for _, im := range imports {
		if im[1] != "" && !have[im[0]] {
			if _, err := run("import", "-input=false", "-no-color", im[0], im[1]); err != nil {
				return err
			}
		}
	}
	return nil
}
func (c azureCloud) StateOurs(ctx context.Context, e *Engine, b *Build, run func(...string) (string, error)) error {
	if err := azureStateSafe(b); err != nil {
		return err
	}
	f, bad, err := c.Owned(ctx, e, b)
	if err != nil {
		return err
	}
	have, err := inState(b, run)
	if err != nil {
		return err
	}
	foreign, err := c.Foreign(ctx, e, b, f, have)
	if err != nil {
		return err
	}
	bad = append(bad, foreign...)
	if len(bad) > 0 {
		return fmt.Errorf("Azure contains something this build cannot show it made: %s", strings.Join(bad, "; "))
	}
	return nil
}
func (c azureCloud) NoteRecords(ctx context.Context, e *Engine, b *Build) {
	b.AWS.Failed = true
	f, err := c.Find(ctx, e, b)
	if err != nil {
		return
	}
	if f.subnet != "" && !slices.Contains(b.AWS.Seen, "subnet") {
		b.AWS.Seen = append(b.AWS.Seen, "subnet")
	}
	if f.zone == "" {
		return
	}
	records, err := azureRecords(ctx, e, b)
	if err != nil {
		return
	}
	for _, rr := range records {
		if l := azureWritten(b, rr); l != "" && !slices.Contains(b.AWS.Seen, l) {
			b.AWS.Seen = append(b.AWS.Seen, l)
		}
	}
}

// A state file can be changed outside this app. Never let its resource IDs
// expand a destroy beyond the exact resources this module makes.
func azureStateSafe(b *Build) error {
	raw, err := os.ReadFile(cloudState(b))
	if os.IsNotExist(err) {
		return nil
	}
	if err != nil {
		return err
	}
	var state struct {
		Resources []struct {
			Mode, Module, Type, Name string
			Instances                []struct{ Attributes struct{ ID string } }
		}
	}
	if err := json.Unmarshal(raw, &state); err != nil {
		return fmt.Errorf("Azure saved state could not be read")
	}
	ids := azureIDs(b)
	expected := map[string]string{
		"azurerm_resource_group.lab":                        ids.group,
		"azurerm_virtual_network.lab":                       ids.vpc,
		"azurerm_subnet.lab":                                ids.subnet,
		"azurerm_private_dns_zone.lab":                      ids.zone,
		"azurerm_private_dns_zone_virtual_network_link.lab": ids.zone + "/virtualNetworkLinks/" + b.Input.Name(),
		"azurerm_private_dns_a_record.app01":                ids.zone + "/A/app01",
		"azurerm_private_dns_a_record.db01":                 ids.zone + "/A/db01",
		"azurerm_private_dns_cname_record.app":              ids.zone + "/CNAME/app",
	}
	for _, r := range state.Resources {
		address := r.Type + "." + r.Name
		id, ok := expected[address]
		if !ok || r.Module != "" || (r.Mode != "" && r.Mode != "managed") || len(r.Instances) > 1 {
			return fmt.Errorf("Azure saved state contains an unexpected resource: %s", address)
		}
		for _, instance := range r.Instances {
			if !strings.EqualFold(instance.Attributes.ID, id) {
				return fmt.Errorf("Azure saved state points outside this lab: %s", address)
			}
		}
	}
	return nil
}

func (azureCloud) Vars(b *Build) map[string]string { return commonVars(b) }
func (c azureCloud) Env(ctx context.Context, e *Engine, b *Build) ([]string, []string, error) {
	account, err := c.Account(ctx, e, b.AWS)
	if err != nil {
		return nil, nil, err
	}
	if account != b.AWS.Account {
		return nil, nil, fmt.Errorf("the Azure signed-in identity changed; sign back in to the account that made this lab")
	}
	return []string{"ARM_SUBSCRIPTION_ID=" + b.AWS.Scope, "ARM_USE_CLI=true"}, nil, nil
}
func (azureCloud) Adopt(b *Build, o map[string]string) {
	b.AWS.VPC, b.AWS.Subnet, b.AWS.Zone, b.AWS.Group = o["vpc_id"], o["subnet_id"], o["zone_id"], o["group_id"]
}
func (azureCloud) Items(b *Build) []string {
	return []string{"Azure resource group " + b.Input.Name(), "Azure VNet " + b.Input.Name(), "Azure subnet " + b.CIDR, "Azure private DNS zone " + b.Input.Zone(), "Azure DNS VNet link " + b.Input.Name(), "Azure DNS records app01, db01 and app"}
}
func (azureCloud) Links(in Input, _ string) map[string]string {
	base := "https://portal.azure.com/#resource" + azureGroupID(in.Subscription, in.Name())
	return map[string]string{"subnets": base + "/providers/Microsoft.Network/virtualNetworks/" + in.Name() + "/subnets", "route53": base + "/providers/Microsoft.Network/privateDnsZones/" + in.Zone() + "/overview"}
}
func (azureCloud) Reserved() string {
	return "Azure reserves the first four and the last address of each subnet; Grid reservations do not make these assignable in Azure."
}
func (azureCloud) Module() string { return azureTF }

// Provider fields and resource IDs follow the azurerm 5.16.0 documentation.
const azureTF = `terraform {
  required_providers {
    azurerm = { source = "hashicorp/azurerm", version = "= 5.16.0" }
  }
}
variable "region" { type = string }
variable "build" { type = string }
variable "name" { type = string }
variable "zone" { type = string }
variable "cidr" { type = string }
variable "app_ip" { type = string }
variable "db_ip" { type = string }
provider "azurerm" {
  features {
    resource_group { prevent_deletion_if_contains_resources = true }
  }
}
resource "azurerm_resource_group" "lab" {
  name     = var.name
  location = var.region
  tags     = { bloxsmith_build = var.build }
}
resource "azurerm_virtual_network" "lab" {
  name                = var.name
  location            = azurerm_resource_group.lab.location
  resource_group_name = azurerm_resource_group.lab.name
  address_space       = [var.cidr]
  tags                = { bloxsmith_build = var.build }
}
resource "azurerm_subnet" "lab" {
  name                 = var.name
  resource_group_name  = azurerm_resource_group.lab.name
  virtual_network_name = azurerm_virtual_network.lab.name
  address_prefixes     = [var.cidr]
}
resource "azurerm_private_dns_zone" "lab" {
  name                = var.zone
  resource_group_name = azurerm_resource_group.lab.name
  tags                = { bloxsmith_build = var.build }
}
resource "azurerm_private_dns_zone_virtual_network_link" "lab" {
  name                 = var.name
  private_dns_zone_id  = azurerm_private_dns_zone.lab.id
  virtual_network_id   = azurerm_virtual_network.lab.id
  registration_enabled = false
  tags                 = { bloxsmith_build = var.build }
}
resource "azurerm_private_dns_a_record" "app01" {
  name                = "app01"
  private_dns_zone_id = azurerm_private_dns_zone.lab.id
  ttl                 = 300
  records             = [var.app_ip]
}
resource "azurerm_private_dns_a_record" "db01" {
  name                = "db01"
  private_dns_zone_id = azurerm_private_dns_zone.lab.id
  ttl                 = 300
  records             = [var.db_ip]
}
resource "azurerm_private_dns_cname_record" "app" {
  name                = "app"
  private_dns_zone_id = azurerm_private_dns_zone.lab.id
  ttl                 = 300
  record              = "app01.${var.zone}"
}
output "group_id" { value = azurerm_resource_group.lab.id }
output "vpc_id" { value = azurerm_virtual_network.lab.id }
output "subnet_id" { value = azurerm_subnet.lab.id }
output "zone_id" { value = azurerm_private_dns_zone.lab.id }
`
