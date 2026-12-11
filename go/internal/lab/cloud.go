package lab

import (
	"context"
	"encoding/json"
	"fmt"
	"net/netip"
	"net/url"
	"path/filepath"
	"strings"

	"bloxsmith/internal/demo"
)

// Cloud owns cloud-specific reads, credentials, generated resources and safety checks.
type Cloud interface {
	Key() string
	Label() string
	Clean(Input) []string
	CLI() (string, string)
	SignIn(Half) string
	Account(context.Context, *Engine, Half) (string, error)
	Taken(context.Context, *Engine, Input, string, string) ([]netip.Prefix, error)
	Recheck(context.Context, *Engine, *Build) error
	Module() string
	Vars(*Build) map[string]string
	Env(context.Context, *Engine, *Build) ([]string, []string, error)
	Adopt(*Build, map[string]string)
	Find(context.Context, *Engine, *Build) (found, error)
	Owned(context.Context, *Engine, *Build) (found, []string, error)
	Foreign(context.Context, *Engine, *Build, found, map[string]bool) ([]string, error)
	Reconcile(context.Context, *Engine, *Build, func(...string) (string, error)) error
	Items(*Build) []string
	Links(Input, string) map[string]string
	Reserved() string
	StateOurs(context.Context, *Engine, *Build, func(...string) (string, error)) error
	NoteRecords(context.Context, *Engine, *Build)
}

func cloudOf(key string) (Cloud, error) {
	switch key {
	case "", "aws":
		return awsCloud{}, nil
	case "azure":
		return azureCloud{}, nil
	case "gcp":
		return gcpCloud{}, nil
	}
	return nil, fmt.Errorf("Choose AWS, Azure or Google Cloud")
}

func inputHalf(in Input) Half {
	h := Half{Profile: in.Profile, Region: in.Region}
	switch in.Cloud {
	case "azure":
		h.Scope = in.Subscription
		h.Group = in.Name()
	case "gcp":
		h.Scope = in.Project
	}
	return h
}
func cloudState(b *Build) string {
	c, err := cloudOf(b.Cloud)
	if err != nil {
		return ""
	}
	return filepath.Join(b.Folder, c.Key(), "terraform.tfstate")
}
func commonVars(b *Build) map[string]string {
	vars := map[string]string{"region": b.AWS.Region, "build": b.ID, "name": b.Input.Name(), "zone": b.Input.Zone(), "cidr": b.CIDR}
	for _, it := range plan(b.Input, mustPrefix(b.CIDR)) {
		switch it.Name {
		case "app01." + b.Input.Zone():
			vars["app_ip"] = it.Value
		case "db01." + b.Input.Zone():
			vars["db_ip"] = it.Value
		}
	}
	return vars
}

type awsCloud struct{}

func (awsCloud) Key() string           { return "aws" }
func (awsCloud) Label() string         { return "AWS" }
func (awsCloud) CLI() (string, string) { return "aws", "brew install awscli" }
func (awsCloud) SignIn(h Half) string  { return SignIn(h.Profile, h.Region) }
func (awsCloud) Clean(in Input) []string {
	var bad []string
	if !profileRe.MatchString(in.Profile) {
		bad = append(bad, "Enter an AWS profile name (letters, numbers, . _ @ -)")
	}
	if !regionRe.MatchString(in.Region) {
		bad = append(bad, "Enter an AWS region like us-east-1")
	}
	if in.Subscription != "" || in.Project != "" {
		bad = append(bad, "AWS uses a profile, without an Azure subscription or Google Cloud project")
	}
	return bad
}
func (awsCloud) Account(ctx context.Context, e *Engine, h Half) (string, error) {
	return e.awsAccount(ctx, h.Profile, h.Region)
}
func (awsCloud) Taken(ctx context.Context, e *Engine, in Input, name, zone string) ([]netip.Prefix, error) {
	var used []netip.Prefix
	var regions struct {
		Regions []struct{ RegionName string }
	}
	if err := e.aws(ctx, in.Profile, in.Region, &regions, "ec2", "describe-regions", "--region-names", in.Region); err != nil || len(regions.Regions) != 1 {
		return nil, fmt.Errorf("AWS region %s is not available to this account", in.Region)
	}
	vpcs, err := e.vpcs(ctx, in.Profile, in.Region)
	if err != nil {
		return nil, err
	}
	for _, v := range vpcs {
		if v.tag("Name") == name {
			return nil, fmt.Errorf("AWS already has a VPC named %s in %s", name, in.Region)
		}
		blocks := []string{v.CidrBlock}
		for _, a := range v.Assoc {
			blocks = append(blocks, a.CidrBlock)
		}
		for _, c := range blocks {
			if pre, err := netip.ParsePrefix(c); err == nil {
				used = append(used, pre)
			}
		}
	}
	hosted, err := e.hostedZones(ctx, in.Profile, in.Region)
	if err != nil {
		return nil, err
	}
	for _, z := range hosted {
		if strings.EqualFold(strings.TrimSuffix(z.Name, "."), zone) {
			return nil, fmt.Errorf("AWS already has a DNS zone named %s", zone)
		}
	}
	return used, nil
}
func (awsCloud) Recheck(ctx context.Context, e *Engine, b *Build) error {
	cidr := mustPrefix(b.CIDR)
	vpcs, err := e.vpcs(ctx, b.AWS.Profile, b.AWS.Region)
	if err != nil {
		return err
	}
	ownVPC := ""
	for _, v := range vpcs {
		if v.tag("bloxsmith_build") == b.ID {
			ownVPC = v.VpcId
			continue
		}
		blocks := []string{v.CidrBlock}
		for _, a := range v.Assoc {
			blocks = append(blocks, a.CidrBlock)
		}
		for _, c := range blocks {
			if pre, err := netip.ParsePrefix(c); err == nil && pre.Overlaps(cidr) {
				return fmt.Errorf("overlap: AWS VPC %s now uses %s. Tear this lab down and preview again", v.VpcId, pre)
			}
		}
	}
	zones, err := e.hostedZones(ctx, b.AWS.Profile, b.AWS.Region)
	if err != nil {
		return err
	}
	own, err := e.ownZone(ctx, b)
	if err != nil {
		return err
	}
	for _, z := range zones {
		if strings.EqualFold(strings.TrimSuffix(z.Name, "."), b.Input.Zone()) && z.id() != own {
			return fmt.Errorf("AWS has a DNS zone %s (%s) that is not tagged as this build's%s. Delete it in Route 53, then try again", b.Input.Zone(), z.id(), idPart(ownVPC))
		}
	}
	return nil
}
func (awsCloud) Module() string                  { return mainTF }
func (awsCloud) Vars(b *Build) map[string]string { return commonVars(b) }
func (awsCloud) Env(ctx context.Context, e *Engine, b *Build) ([]string, []string, error) {
	var cr struct{ AccessKeyId, SecretAccessKey, SessionToken string }
	out, err := e.output(ctx, demo.Cmd{Name: e.Bin("aws"), Args: []string{"configure", "export-credentials", "--profile", b.AWS.Profile, "--region", b.AWS.Region, "--format", "process"}})
	if err != nil || json.Unmarshal([]byte(out), &cr) != nil || cr.AccessKeyId == "" {
		return nil, nil, fmt.Errorf("AWS is not signed in. Run: %s", SignIn(b.AWS.Profile, b.AWS.Region))
	}
	return []string{"AWS_REGION=" + b.AWS.Region, "AWS_ACCESS_KEY_ID=" + cr.AccessKeyId, "AWS_SECRET_ACCESS_KEY=" + cr.SecretAccessKey, "AWS_SESSION_TOKEN=" + cr.SessionToken}, []string{cr.AccessKeyId, cr.SecretAccessKey, cr.SessionToken}, nil
}
func (awsCloud) Adopt(b *Build, o map[string]string) {
	b.AWS.VPC, b.AWS.Subnet, b.AWS.Zone = o["vpc_id"], o["subnet_id"], o["zone_id"]
}
func (awsCloud) Find(ctx context.Context, e *Engine, b *Build) (found, error) {
	return e.findAWS(ctx, b)
}
func (awsCloud) Owned(ctx context.Context, e *Engine, b *Build) (found, []string, error) {
	return e.owned(ctx, b)
}
func (awsCloud) Foreign(ctx context.Context, e *Engine, b *Build, f found, have map[string]bool) ([]string, error) {
	return e.foreign(ctx, b, f, have)
}
func (awsCloud) Reconcile(ctx context.Context, e *Engine, b *Build, run func(...string) (string, error)) error {
	return e.reconcile(ctx, b, run)
}
func (awsCloud) StateOurs(ctx context.Context, e *Engine, b *Build, run func(...string) (string, error)) error {
	return e.awsStateOurs(ctx, b, run)
}
func (awsCloud) NoteRecords(ctx context.Context, e *Engine, b *Build) { e.noteRecords(ctx, b) }
func (awsCloud) Items(b *Build) []string                              { return awsItems(b) }
func (awsCloud) Reserved() string                                     { return "AWS uses .1 to .3" }
func (awsCloud) Links(in Input, name string) map[string]string {
	return map[string]string{"subnets": "https://" + in.Region + ".console.aws.amazon.com/vpcconsole/home?region=" + in.Region + "#subnets:search=" + url.QueryEscape(name), "route53": "https://" + in.Region + ".console.aws.amazon.com/route53/v2/hostedzones"}
}
