package demo

import (
	"context"
	"os"
	"path/filepath"
	"strings"
	"testing"
)

func writeNetState(t *testing.T, d *Demo, resources string) {
	t.Helper()
	_ = os.MkdirAll(d.Store.netDir(), 0o700)
	if err := os.WriteFile(filepath.Join(d.Store.netDir(), "terraform.tfstate"), []byte(`{"version":4,"resources":[`+resources+`]}`), 0o600); err != nil {
		t.Fatal(err)
	}
}

func taggedSpace7() *fakeAPI {
	return &fakeAPI{askSpaces: true, get: func(path string, _ map[string]string) (any, int, error) {
		if path == "/api/ddi/v1/ipam/ip_space" {
			return map[string]any{"results": []any{map[string]any{"id": "ipam/ip_space/7",
				"tags": map[string]any{"bloxsmith_demo_owner": "jsmith@example.com"}}}}, 200, nil
		}
		return map[string]any{}, 200, nil
	}}
}

// Review 2-2: the state holds the demo subnet (in a space Set up made), so
// the build keeps the subnet's own space whoever builds. A fresh lookup for
// another person would move, and so replace, the live network.
func TestBuildKeepsTheLiveSubnetsSpace(t *testing.T) {
	run := stopAtVM()
	d := newDemo(t, run, taggedSpace7())
	writeNetState(t, d, `{"type":"bloxone_ipam_subnet","name":"demo","instances":[{"attributes":{"id":"ipam/subnet/1","space":"ipam/ip_space/A"}}]}`)
	_, _ = d.Build(context.Background(), func(Event) {})
	if s := netApply(run.seen); !argPair(s, "space_id=ipam/ip_space/A") {
		t.Fatalf("network apply = %q, want the live subnet's own space", s)
	}
}

// Review 2-2: a live run records its network's space, and a build that
// would put the network in another space is refused.
func TestBuildRefusesToMoveALiveRunsSpace(t *testing.T) {
	run := stopAtVM()
	d := newDemo(t, run, taggedSpace7())
	live := &Run{Change: "c-20261029-150000", Created: d.Now(), Status: "ready", Subnet: d.Cfg.Subnet, Gateway: d.Cfg.Gateway, Space: "ipam/ip_space/A"}
	if err := d.Store.Save(live); err != nil {
		t.Fatal(err)
	}
	if _, err := d.Build(context.Background(), func(Event) {}); err == nil || netApply(run.seen) != "" {
		t.Fatalf("moved a live run's network to another space: %v %q", err, netApply(run.seen))
	}
}

// Review 2-3: a same-named space with no owner tag that this state does not
// hold may be someone else's, so the Demo server does not use it. A space
// Terraform makes is tagged with its owner; an existing one's tags are left.
func TestBuildRefusesAnUntaggedSpaceAndTagsNewOnes(t *testing.T) {
	tf := Code("net")["main.tf"]
	if !strings.Contains(tf, "bloxsmith_demo_owner = var.space_owner") || !strings.Contains(tf, "ignore_changes") {
		t.Fatalf("the network Terraform does not tag a new space with its owner:\n%s", tf)
	}
	api := &fakeAPI{askSpaces: true, get: func(path string, _ map[string]string) (any, int, error) {
		if path == "/api/ddi/v1/ipam/ip_space" {
			return map[string]any{"results": []any{map[string]any{"id": "ipam/ip_space/7"}}}, 200, nil
		}
		return map[string]any{}, 200, nil
	}}
	run := stopAtVM()
	d := newDemo(t, run, api)
	if Ready(d.Preflight(context.Background())) {
		t.Fatal("preflight passed with an untagged space of the same name")
	}
	if _, err := d.Build(context.Background(), func(Event) {}); err == nil || netApply(run.seen) != "" {
		t.Fatalf("built in an untagged space: %v", err)
	}
	run2 := stopAtVM()
	d2 := newDemo(t, run2, &fakeAPI{get: func(string, map[string]string) (any, int, error) { return map[string]any{}, 200, nil }})
	_, _ = d2.Build(context.Background(), func(Event) {})
	if !argPair(netApply(run2.seen), "space_owner=jsmith@example.com") {
		t.Fatalf("network apply = %q, want space_owner", netApply(run2.seen))
	}
}
