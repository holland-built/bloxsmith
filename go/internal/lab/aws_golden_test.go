package lab

import (
	"context"
	"encoding/json"
	"os"
	"path/filepath"
	"strings"
	"testing"

	"bloxsmith/internal/demo"
)

type goldenCommand struct {
	Name    string
	Args    []string
	EnvKeys []string
}
type goldenRunner struct {
	inner demo.Runner
	calls []goldenCommand
}

func (r *goldenRunner) Run(ctx context.Context, cmd demo.Cmd, line func(string)) error {
	c := goldenCommand{Name: cmd.Name, Args: append([]string{}, cmd.Args...), EnvKeys: []string{}}
	for _, v := range cmd.Env {
		c.EnvKeys = append(c.EnvKeys, strings.SplitN(v, "=", 2)[0])
	}
	r.calls = append(r.calls, c)
	return r.inner.Run(ctx, cmd, line)
}

// Captured from the AWS implementation before the cloud interface was added.
// Only the randomly generated build id is replaced; commands and file bytes
// otherwise match exactly, including environment key order and whitespace.
func TestAWSGolden(t *testing.T) {
	e, _, c := setup(t)
	r := &goldenRunner{inner: c}
	e.Run = r
	b := built(t, e)
	module, err := os.ReadFile(filepath.Join(b.Folder, "aws", "main.tf"))
	if err != nil {
		t.Fatal(err)
	}
	vars, err := os.ReadFile(filepath.Join(b.Folder, "aws", "terraform.tfvars.json"))
	if err != nil {
		t.Fatal(err)
	}
	if _, err := e.Teardown(ctx, b.ID); err != nil {
		t.Fatal(err)
	}
	raw, err := json.MarshalIndent(struct {
		Commands []goldenCommand
		Module   string
		Vars     string
	}{r.calls, string(module), string(vars)}, "", "  ")
	if err != nil {
		t.Fatal(err)
	}
	raw = []byte(strings.ReplaceAll(string(raw), b.ID, "BUILD-ID"))
	path := filepath.Join("testdata", "aws.golden.json")
	want, err := os.ReadFile(path)
	if err != nil {
		t.Fatal(err)
	}
	if string(raw) != string(want) {
		t.Fatal("AWS commands or generated file bytes changed from the pre-refactor golden")
	}
}
