package demo

import (
	"context"
	"errors"
	"os"
	"path/filepath"
	"strings"
	"testing"
)

func netApply(seen []string) string {
	for _, s := range seen {
		if strings.Contains(s, " apply ") && strings.Contains(s, "subnet=") {
			return s
		}
	}
	return ""
}

func stopAtVM() *fakeRun {
	return &fakeRun{rules: []rule{
		{match: "output -raw ip", out: []string{"10.99.0.2"}},
		{match: "output -raw", out: []string{"id/1"}},
		{match: "last_vmid", out: []string{"VMID=211"}},
		{match: "qm create", err: errors.New("stop here")},
	}}
}

// Review 1: a space lookup that fails must stop the network step. Read as
// "no space", Terraform would plan a new space and replace the live network.
func TestBuildStopsWhenTheSpaceCannotBeChecked(t *testing.T) {
	api := &fakeAPI{askSpaces: true, get: func(path string, _ map[string]string) (any, int, error) {
		if path == "/api/ddi/v1/ipam/ip_space" {
			return nil, 503, nil
		}
		return map[string]any{}, 200, nil
	}}
	run := stopAtVM()
	d := newDemo(t, run, api)
	r, err := d.Build(context.Background(), func(Event) {})
	if err == nil || !strings.Contains(r.Error, "IP space") {
		t.Fatalf("build with an unreadable space list = %v (%+v)", err, r)
	}
	if s := netApply(run.seen); s != "" {
		t.Fatalf("ran %q without knowing whether the space exists", s)
	}
}

// Review 3: a space this app's state already holds keeps its name. The
// build passes that name, never the per-person one, so nothing is renamed.
func TestBuildNeverRenamesASpaceTheStateHolds(t *testing.T) {
	api := &fakeAPI{get: func(string, map[string]string) (any, int, error) { return map[string]any{}, 200, nil }}
	run := stopAtVM()
	d := newDemo(t, run, api)
	_ = os.MkdirAll(d.Store.netDir(), 0o700)
	state := `{"version":4,"resources":[{"type":"bloxone_ipam_ip_space","name":"demo","instances":[{"attributes":{"id":"ipam/ip_space/1","name":"bloxsmith-demo"}}]}]}`
	if err := os.WriteFile(filepath.Join(d.Store.netDir(), "terraform.tfstate"), []byte(state), 0o600); err != nil {
		t.Fatal(err)
	}
	_, _ = d.Build(context.Background(), func(Event) {})
	s := netApply(run.seen)
	if !argPair(s, "space_name=bloxsmith-demo") || !argPair(s, "space_id=") {
		t.Fatalf("network apply = %q, want the state's own space name and no space_id", s)
	}
}

// Review 2: a space with this person's name that is tagged for someone else
// (jsmith@ another company) is never used by the Demo server.
func TestBuildRefusesSomeoneElsesSpace(t *testing.T) {
	api := &fakeAPI{askSpaces: true, get: func(path string, _ map[string]string) (any, int, error) {
		if path == "/api/ddi/v1/ipam/ip_space" {
			return map[string]any{"results": []any{map[string]any{"id": "ipam/ip_space/7",
				"tags": map[string]any{"bloxsmith_demo_owner": "jsmith@partner.example"}}}}, 200, nil
		}
		return map[string]any{}, 200, nil
	}}
	run := stopAtVM()
	d := newDemo(t, run, api)
	d.SpaceOwner = "jsmith@example.com"
	if Ready(d.Preflight(context.Background())) {
		t.Fatal("preflight passed with someone else's space")
	}
	if _, err := d.Build(context.Background(), func(Event) {}); err == nil || netApply(run.seen) != "" {
		t.Fatalf("built in someone else's space: %v %q", err, netApply(run.seen))
	}
}
