package labcleanup

import (
	"context"
	"encoding/json"
	"fmt"
	"path/filepath"

	demo "bloxsmith/internal/democleanup"
)

// Cloud owns cloud-specific reads, credentials, generated resources and safety checks.
type Cloud interface {
	Key() string
	Label() string
	Account(context.Context, *Engine, Half) (string, error)
	Module() string
	Vars(*Build) map[string]string
	Env(context.Context, *Engine, *Build) ([]string, []string, error)
	Find(context.Context, *Engine, *Build) (found, error)
	Owned(context.Context, *Engine, *Build) (found, []string, error)
	Foreign(context.Context, *Engine, *Build, found, map[string]bool) ([]string, error)
	Reconcile(context.Context, *Engine, *Build, func(...string) (string, error)) error
	Items(*Build) []string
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

func (awsCloud) Key() string   { return "aws" }
func (awsCloud) Label() string { return "AWS" }
func (awsCloud) Account(ctx context.Context, e *Engine, h Half) (string, error) {
	return e.awsAccount(ctx, h.Profile, h.Region)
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
func (awsCloud) Items(b *Build) []string { return awsItems(b) }
