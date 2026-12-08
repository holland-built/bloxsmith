package lab

import (
	"context"
	"encoding/json"
	"fmt"
	"os"
	"os/exec"
	"path/filepath"
	"slices"
	"strings"

	"bloxsmith/internal/demo"
)

// The AWS half runs on this machine: the aws CLI reads, OpenTofu writes. The
// person's AWS sign-in is their own local profile; no key is ever stored.

const mainTF = `terraform {
  required_providers {
    aws = { source = "hashicorp/aws", version = "~> 6.0" }
  }
}

variable "region" { type = string }
variable "build" { type = string }
variable "name" { type = string }
variable "zone" { type = string }
variable "cidr" { type = string }
variable "app_ip" { type = string }
variable "db_ip" { type = string }

provider "aws" {
  region = var.region
  default_tags { tags = { bloxsmith_build = var.build } }
}

resource "aws_vpc" "lab" {
  cidr_block           = var.cidr
  enable_dns_support   = true
  enable_dns_hostnames = true
  tags                 = { Name = var.name }
}

resource "aws_subnet" "lab" {
  vpc_id     = aws_vpc.lab.id
  cidr_block = var.cidr
  tags       = { Name = var.name }
}

resource "aws_route53_zone" "lab" {
  name = var.zone
  vpc { vpc_id = aws_vpc.lab.id }
}

resource "aws_route53_record" "app01" {
  zone_id = aws_route53_zone.lab.zone_id
  name    = "app01.${var.zone}"
  type    = "A"
  ttl     = 300
  records = [var.app_ip]
}

resource "aws_route53_record" "db01" {
  zone_id = aws_route53_zone.lab.zone_id
  name    = "db01.${var.zone}"
  type    = "A"
  ttl     = 300
  records = [var.db_ip]
}

resource "aws_route53_record" "app" {
  zone_id = aws_route53_zone.lab.zone_id
  name    = "app.${var.zone}"
  type    = "CNAME"
  ttl     = 300
  records = ["app01.${var.zone}"]
}

output "vpc_id" { value = aws_vpc.lab.id }
output "subnet_id" { value = aws_subnet.lab.id }
output "zone_id" { value = aws_route53_zone.lab.zone_id }
`

// FindBin looks for a tool on PATH and in the places installers use.
func FindBin(name string) string {
	if p, err := exec.LookPath(name); err == nil {
		return p
	}
	home, _ := os.UserHomeDir()
	for _, d := range []string{filepath.Join(home, ".local/bin"), "/opt/homebrew/bin", "/usr/local/bin"} {
		p := filepath.Join(d, name)
		if st, err := os.Stat(p); err == nil && !st.IsDir() && st.Mode()&0o111 != 0 {
			return p
		}
	}
	return ""
}

// SignIn is the command that fixes a missing AWS sign-in.
func SignIn(profile, region string) string {
	return "aws login --profile " + profile + " --region " + region
}

// output runs one command and returns what it printed.
func (e *Engine) output(ctx context.Context, c demo.Cmd) (string, error) {
	var out, errs []string
	c.Errs = func(l string) { errs = append(errs, l) }
	err := e.Run.Run(ctx, c, func(l string) { out = append(out, l) })
	text := strings.Join(out, "\n") // stdout alone, so JSON stays whole
	if err != nil {
		tail := append(append([]string{}, out...), errs...)
		if len(tail) > 6 {
			tail = tail[len(tail)-6:]
		}
		return text, fmt.Errorf("%s failed: %s", filepath.Base(c.Name), strings.TrimSpace(strings.Join(tail, " ")))
	}
	return text, nil
}

// aws runs one read with the chosen profile and decodes its JSON. The CLI
// follows every page itself.
func (e *Engine) aws(ctx context.Context, profile, region string, into any, args ...string) error {
	bin := e.Bin("aws")
	if bin == "" {
		return fmt.Errorf("the AWS command line tool is not installed")
	}
	out, err := e.output(ctx, demo.Cmd{Name: bin, Args: append(args, "--profile", profile, "--region", region, "--output", "json")})
	if err != nil {
		return err
	}
	if json.Unmarshal([]byte(out), into) != nil {
		return fmt.Errorf("AWS gave an answer that could not be read (%s %s)", args[0], args[1])
	}
	return nil
}

func (e *Engine) awsAccount(ctx context.Context, profile, region string) (string, error) {
	var who struct{ Account string }
	if err := e.aws(ctx, profile, region, &who, "sts", "get-caller-identity"); err != nil {
		return "", fmt.Errorf("AWS is not signed in. Run: %s", SignIn(profile, region))
	}
	if who.Account == "" {
		return "", fmt.Errorf("AWS did not say which account this is")
	}
	return who.Account, nil
}

type awsVPC struct {
	VpcId     string
	CidrBlock string
	IsDefault bool
	Tags      []struct{ Key, Value string }
	Assoc     []struct{ CidrBlock string } `json:"CidrBlockAssociationSet"`
}

func (v awsVPC) tag(k string) string {
	for _, t := range v.Tags {
		if t.Key == k {
			return t.Value
		}
	}
	return ""
}

type awsZone struct{ Id, Name string }

func (z awsZone) id() string { return strings.TrimPrefix(z.Id, "/hostedzone/") }

func (e *Engine) vpcs(ctx context.Context, profile, region string) ([]awsVPC, error) {
	var r struct{ Vpcs []awsVPC }
	err := e.aws(ctx, profile, region, &r, "ec2", "describe-vpcs")
	if err == nil && r.Vpcs == nil {
		err = fmt.Errorf("AWS gave no VPC list")
	}
	return r.Vpcs, err
}

func (e *Engine) hostedZones(ctx context.Context, profile, region string) ([]awsZone, error) {
	var r struct{ HostedZones []awsZone }
	err := e.aws(ctx, profile, region, &r, "route53", "list-hosted-zones")
	if err == nil && r.HostedZones == nil {
		err = fmt.Errorf("AWS gave no DNS zone list")
	}
	return r.HostedZones, err
}

// ownZone is the private zone tagged for this build, or "".
func (e *Engine) ownZone(ctx context.Context, b *Build) (string, error) {
	zones, err := e.hostedZones(ctx, b.AWS.Profile, b.AWS.Region)
	if err != nil {
		return "", err
	}
	for _, z := range zones {
		if strings.TrimSuffix(z.Name, ".") != b.Input.Zone() {
			continue
		}
		var r struct {
			ResourceTagSet struct{ Tags []struct{ Key, Value string } }
		}
		if err := e.aws(ctx, b.AWS.Profile, b.AWS.Region, &r, "route53", "list-tags-for-resource", "--resource-type", "hostedzone", "--resource-id", z.id()); err != nil {
			return "", err
		}
		for _, t := range r.ResourceTagSet.Tags {
			if t.Key == "bloxsmith_build" && t.Value == b.ID {
				return z.id(), nil
			}
		}
	}
	return "", nil
}

// found is what AWS holds that is tagged for this build, whatever the state
// file says.
type found struct{ vpc, subnet, zone string }

func (e *Engine) findAWS(ctx context.Context, b *Build) (found, error) {
	var f found
	vpcs, err := e.vpcs(ctx, b.AWS.Profile, b.AWS.Region)
	if err != nil {
		return f, err
	}
	for _, v := range vpcs {
		if v.tag("bloxsmith_build") == b.ID {
			f.vpc = v.VpcId
		}
	}
	var subs struct {
		Subnets []struct {
			SubnetId string
			Tags     []struct{ Key, Value string }
		}
	}
	if err := e.aws(ctx, b.AWS.Profile, b.AWS.Region, &subs, "ec2", "describe-subnets", "--filters", "Name=tag:bloxsmith_build,Values="+b.ID); err != nil {
		return f, err
	}
	if len(subs.Subnets) > 0 {
		f.subnet = subs.Subnets[0].SubnetId
	}
	f.zone, err = e.ownZone(ctx, b)
	return f, err
}

// labRecord is one DNS record the build writes in AWS.
type labRecord struct{ label, kind, value string }

func (b *Build) records() []labRecord {
	z := b.Input.Zone()
	var app, db string
	for _, it := range plan(b.Input, mustPrefix(b.CIDR)) {
		switch it.Name {
		case "app01." + z:
			app = it.Value
		case "db01." + z:
			db = it.Value
		}
	}
	return []labRecord{{"app01", "A", app}, {"db01", "A", db}, {"app", "CNAME", "app01." + z}}
}

type recordSet struct {
	Name, Type      string
	TTL             int
	ResourceRecords []struct{ Value string }
}

func (e *Engine) recordSets(ctx context.Context, b *Build, zone string) ([]recordSet, error) {
	var res struct{ ResourceRecordSets []recordSet }
	err := e.aws(ctx, b.AWS.Profile, b.AWS.Region, &res, "route53", "list-resource-record-sets", "--hosted-zone-id", zone)
	if err == nil && res.ResourceRecordSets == nil {
		err = fmt.Errorf("AWS gave no DNS record list")
	}
	return res.ResourceRecordSets, err
}

// asWritten is the label of the build's record that rr matches exactly, or "".
func (b *Build) asWritten(rr recordSet) string {
	for _, r := range b.records() {
		if strings.TrimSuffix(rr.Name, ".") == r.label+"."+b.Input.Zone() && rr.Type == r.kind && rr.TTL == 300 &&
			len(rr.ResourceRecords) == 1 && strings.TrimSuffix(rr.ResourceRecords[0].Value, ".") == r.value {
			return r.label
		}
	}
	return ""
}

// mayOwn says whether a record that matches exactly can be the build's: the
// state file holds it, or the apply that was to write it never reported back.
// After a failed apply only what was seen right then counts, so a name someone
// adds later is theirs.
func (b *Build) mayOwn(label string, inState map[string]bool) bool {
	switch {
	case inState["aws_route53_record."+label]:
		return true
	case !b.AWS.Intent:
		return false
	case b.AWS.Failed:
		return slices.Contains(b.AWS.Seen, label)
	}
	return true
}

// inState is what the build's state file tracks.
func inState(b *Build, run func(...string) (string, error)) (map[string]bool, error) {
	have := map[string]bool{}
	if _, err := os.Stat(filepath.Join(b.Folder, "aws", "terraform.tfstate")); err != nil {
		return have, nil
	}
	out, err := run("state", "list", "-no-color")
	if err != nil {
		return nil, err
	}
	for _, l := range strings.Fields(out) {
		have[l] = true
	}
	return have, nil
}

// noteRecords writes down, right after a failed apply, which records are there.
func (e *Engine) noteRecords(ctx context.Context, b *Build) {
	b.AWS.Failed = true
	zone, err := e.ownZone(ctx, b)
	if err != nil || zone == "" {
		return
	}
	sets, err := e.recordSets(ctx, b, zone)
	if err != nil {
		return
	}
	for _, rr := range sets {
		if l := b.asWritten(rr); l != "" && !slices.Contains(b.AWS.Seen, l) {
			b.AWS.Seen = append(b.AWS.Seen, l)
		}
	}
}

// owned checks that every thing the state file or the record names is still
// marked as this build's, and looks for a zone that never got its mark. It
// returns what to look inside and what is wrong.
func (e *Engine) owned(ctx context.Context, b *Build) (found, []string, error) {
	f, err := e.findAWS(ctx, b)
	if err != nil {
		return f, nil, err
	}
	state := filepath.Join(b.Folder, "aws", "terraform.tfstate")
	id := func(typ, attr, recorded string) string {
		if v := demo.StateAttr(state, typ, attr); v != "" {
			return v
		}
		return recorded
	}
	p, r := b.AWS.Profile, b.AWS.Region
	var bad []string
	lost := func(what, id string) {
		bad = append(bad, "AWS "+what+" "+id+" is no longer tagged as this build's")
	}
	if v := id("aws_vpc", "id", b.AWS.VPC); v != "" && v != f.vpc {
		vpcs, err := e.vpcs(ctx, p, r)
		if err != nil {
			return f, nil, err
		}
		if slices.ContainsFunc(vpcs, func(x awsVPC) bool { return x.VpcId == v }) {
			lost("VPC", v)
			f.vpc = v
		}
	}
	if v := id("aws_subnet", "id", b.AWS.Subnet); v != "" && v != f.subnet {
		var res struct{ Subnets []struct{ SubnetId string } }
		if err := e.aws(ctx, p, r, &res, "ec2", "describe-subnets", "--filters", "Name=subnet-id,Values="+v); err != nil {
			return f, nil, err
		}
		if len(res.Subnets) > 0 {
			lost("subnet", v)
			f.subnet = v
		}
	}
	zones, err := e.hostedZones(ctx, p, r)
	if err != nil {
		return f, nil, err
	}
	stateZone := id("aws_route53_zone", "zone_id", b.AWS.Zone)
	for _, z := range zones {
		if z.id() == f.zone {
			continue
		}
		if z.id() == stateZone {
			lost("DNS zone", z.id())
			f.zone = z.id()
			continue
		}
		if f.vpc == "" || !strings.EqualFold(strings.TrimSuffix(z.Name, "."), b.Input.Zone()) {
			continue
		}
		var res struct{ VPCs []struct{ VPCId string } }
		if err := e.aws(ctx, p, r, &res, "route53", "get-hosted-zone", "--id", z.id()); err != nil {
			return f, nil, err
		}
		for _, v := range res.VPCs {
			if v.VPCId == f.vpc {
				bad = append(bad, "AWS DNS zone "+b.Input.Zone()+" ("+z.id()+") is on this lab's VPC but not tagged as this build's. Delete it in Route 53 if it is not wanted")
			}
		}
	}
	return f, bad, nil
}

// foreign lists what sits in the lab's VPC or zone that the build did not make.
func (e *Engine) foreign(ctx context.Context, b *Build, f found, have map[string]bool) ([]string, error) {
	var out []string
	p, r := b.AWS.Profile, b.AWS.Region
	if f.vpc != "" {
		inVPC := "Name=vpc-id,Values=" + f.vpc
		for _, q := range []struct {
			cmd, key, id, filter, what string
		}{
			{"describe-network-interfaces", "NetworkInterfaces", "NetworkInterfaceId", inVPC, "network interface"},
			{"describe-subnets", "Subnets", "SubnetId", inVPC, "subnet"},
			{"describe-security-groups", "SecurityGroups", "GroupId", inVPC, "security group"},
			{"describe-route-tables", "RouteTables", "RouteTableId", inVPC, "route table"},
			{"describe-internet-gateways", "InternetGateways", "InternetGatewayId", "Name=attachment.vpc-id,Values=" + f.vpc, "internet gateway"},
			{"describe-vpc-endpoints", "VpcEndpoints", "VpcEndpointId", inVPC, "VPC endpoint"},
		} {
			var res map[string]any
			if err := e.aws(ctx, p, r, &res, "ec2", q.cmd, "--filters", q.filter); err != nil {
				return nil, err
			}
			rows, ok := res[q.key].([]any)
			if !ok {
				return nil, fmt.Errorf("AWS gave no %s list", q.what)
			}
			for _, row := range rows {
				m, _ := row.(map[string]any)
				id := s(m, q.id)
				// What AWS makes with every VPC, and the build's own subnet.
				if id == f.subnet || s(m, "GroupName") == "default" || mainTable(m) {
					continue
				}
				out = append(out, "AWS "+q.what+" "+id+" in "+f.vpc)
			}
		}
	}
	if f.zone != "" {
		sets, err := e.recordSets(ctx, b, f.zone)
		if err != nil {
			return nil, err
		}
		for _, rr := range sets {
			apex := strings.TrimSuffix(rr.Name, ".") == b.Input.Zone() && (rr.Type == "NS" || rr.Type == "SOA")
			if l := b.asWritten(rr); !apex && (l == "" || !b.mayOwn(l, have)) {
				out = append(out, "AWS DNS record "+strings.TrimSuffix(rr.Name, ".")+" ("+rr.Type+")")
			}
		}
	}
	return out, nil
}

func mainTable(m map[string]any) bool {
	as, _ := m["Associations"].([]any)
	for _, a := range as {
		am, _ := a.(map[string]any)
		if am["Main"] == true {
			return true
		}
	}
	return false
}

// tofu prepares the build's folder and returns a function that runs OpenTofu
// there, signed in with the profile's current temporary credentials.
func (e *Engine) tofu(ctx context.Context, b *Build) (func(args ...string) (string, error), error) {
	bin := e.Bin("tofu")
	if bin == "" {
		bin = e.Bin("terraform")
	}
	if bin == "" {
		return nil, fmt.Errorf("OpenTofu is not installed (brew install opentofu)")
	}
	var cr struct{ AccessKeyId, SecretAccessKey, SessionToken string }
	out, err := e.output(ctx, demo.Cmd{Name: e.Bin("aws"), Args: []string{"configure", "export-credentials", "--profile", b.AWS.Profile, "--region", b.AWS.Region, "--format", "process"}})
	if err != nil || json.Unmarshal([]byte(out), &cr) != nil || cr.AccessKeyId == "" {
		// Never the output: it may hold a credential.
		return nil, fmt.Errorf("AWS is not signed in. Run: %s", SignIn(b.AWS.Profile, b.AWS.Region))
	}
	dir := filepath.Join(b.Folder, "aws")
	if err := os.MkdirAll(dir, 0o700); err != nil {
		return nil, err
	}
	vars := map[string]string{"region": b.AWS.Region, "build": b.ID, "name": b.Input.Name(), "zone": b.Input.Zone(), "cidr": b.CIDR}
	for _, it := range plan(b.Input, mustPrefix(b.CIDR)) {
		switch it.Name {
		case "app01." + b.Input.Zone():
			vars["app_ip"] = it.Value
		case "db01." + b.Input.Zone():
			vars["db_ip"] = it.Value
		}
	}
	if err := os.WriteFile(filepath.Join(dir, "main.tf"), []byte(mainTF), 0o600); err != nil {
		return nil, err
	}
	if err := writeJSON(filepath.Join(dir, "terraform.tfvars.json"), vars); err != nil {
		return nil, err
	}
	cache := filepath.Join(e.Store.Dir, "plugin-cache")
	if err := os.MkdirAll(cache, 0o700); err != nil {
		return nil, err
	}
	env := []string{"TF_IN_AUTOMATION=1", "TF_PLUGIN_CACHE_DIR=" + cache, "AWS_REGION=" + b.AWS.Region,
		"AWS_ACCESS_KEY_ID=" + cr.AccessKeyId, "AWS_SECRET_ACCESS_KEY=" + cr.SecretAccessKey, "AWS_SESSION_TOKEN=" + cr.SessionToken}
	run := func(args ...string) (string, error) {
		out, err := e.output(ctx, demo.Cmd{Name: bin, Args: args, Dir: dir, Env: env})
		for _, f := range []string{"terraform.tfstate", "terraform.tfstate.backup"} {
			_ = os.Chmod(filepath.Join(dir, f), 0o600)
		}
		if err != nil {
			msg := err.Error()
			for _, sec := range []string{cr.AccessKeyId, cr.SecretAccessKey, cr.SessionToken} {
				if len(sec) >= 8 {
					msg = strings.ReplaceAll(msg, sec, "[hidden]")
				}
			}
			return "", fmt.Errorf("%s", msg)
		}
		return out, nil
	}
	if _, err := run("init", "-input=false", "-no-color"); err != nil {
		return nil, err
	}
	return run, nil
}

// reconcile brings into the state file anything AWS made that a lost answer or
// a crash left out of it, so it is never made twice or left behind.
func (e *Engine) reconcile(ctx context.Context, b *Build, run func(...string) (string, error)) error {
	f, err := e.findAWS(ctx, b)
	if err != nil {
		return err
	}
	have, err := inState(b, run)
	if err != nil {
		return err
	}
	imports := [][2]string{{"aws_vpc.lab", f.vpc}, {"aws_subnet.lab", f.subnet}, {"aws_route53_zone.lab", f.zone}}
	if f.zone != "" {
		sets, err := e.recordSets(ctx, b, f.zone)
		if err != nil {
			return err
		}
		for _, rr := range sets {
			name := strings.TrimSuffix(rr.Name, ".")
			l := b.asWritten(rr)
			if l != "" && b.mayOwn(l, have) {
				imports = append(imports, [2]string{"aws_route53_record." + l, f.zone + "_" + name + "_" + rr.Type})
				continue
			}
			for _, r := range b.records() {
				if name == r.label+"."+b.Input.Zone() && rr.Type == r.kind {
					return fmt.Errorf("the DNS record %s is not one this build can show it made. Delete it in Route 53, then try again", name)
				}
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
