package labcleanup

import (
	"context"
	"errors"
	"runtime"
	"strings"
	"sync/atomic"
	"testing"

	demo "bloxsmith/internal/democleanup"
)

// halfBuilt is a build whose AWS apply made the first n things and failed.
func halfBuilt(t *testing.T, n int) (*Engine, *grid, *cloud, *Build) {
	t.Helper()
	e, g, c := setup(t)
	b := built(t, e)
	for _, a := range tofuAll[n:] {
		delete(c.state, a)
		delete(c.live, a)
	}
	b.AWS.Failed = true
	if n < 3 {
		b.AWS.Zone = ""
	}
	if err := e.Store.Save(b); err != nil {
		t.Fatal(err)
	}
	fixtureState(t, e, b)
	return e, g, c, b
}

// A name someone else added after a failed build is not the build's, even
// with the value the build would have written.
func TestARecordAddedAfterAFailedBuildIsNotAdopted(t *testing.T) {
	for _, value := range []string{"", "10.9.9.9"} {
		e, _, c, b := halfBuilt(t, 3)
		c.live["aws_route53_record.app01"] = true
		c.values["app01"] = value
		got, err := e.Teardown(ctx, b.ID)
		if err == nil || !c.live["aws_route53_record.app01"] || !c.live["aws_route53_zone.lab"] || !strings.Contains(strings.Join(got.Left, " "), "app01") {
			t.Errorf("%q: removed someone else's record: %v %v %v", value, err, got.Left, c.live)
		}
	}
}

// What is in the state file is destroyed only while AWS still marks it ours.
func TestTeardownStopsWhenOwnershipIsGone(t *testing.T) {
	for name, change := range map[string]func(*cloud){
		"vpc untagged":    func(c *cloud) { c.untagged["vpc"] = true },
		"subnet untagged": func(c *cloud) { c.untagged["subnet"] = true },
		"zone untagged":   func(c *cloud) { c.untagged["zone"] = true },
		"record changed":  func(c *cloud) { c.values["db01"] = "10.9.9.9" },
	} {
		e, _, c := setup(t)
		b := built(t, e)
		change(c)
		c.calls = nil
		_, err := e.Teardown(ctx, b.ID)
		if err == nil || len(c.live) != len(tofuAll) || strings.Contains(strings.Join(c.calls, "\n"), "destroy") {
			t.Errorf("%s: destroyed anyway: %v %v", name, err, c.live)
		}
	}
}

func TestPermissionIsAskedAfterTheLookup(t *testing.T) {
	e, g, _ := setup(t)
	b := built(t, e)
	var blocked atomic.Bool
	e.May = func() error {
		if blocked.Load() {
			return errors.New("read-only")
		}
		return nil
	}
	g.onGet = func(typ string) {
		if typ == "record:cname" {
			blocked.Store(true)
		}
	}
	if _, err := e.Teardown(ctx, b.ID); err == nil || len(g.writes) != 0 {
		t.Fatalf("deleted after the switch went off: %v %v", err, g.writes)
	}
}

// Something still there without the marker is left and said, not forgotten.
func TestTeardownKeepsAnUnmarkedItemAndWhatHoldsIt(t *testing.T) {
	e, g, _ := setup(t)
	b := built(t, e)
	g.of("record:a")[0]["comment"] = "edited"
	plan, err := e.Plan(ctx, b.ID)
	if err != nil || !strings.Contains(strings.Join(plan.Left, " "), "no longer marked") {
		t.Fatalf("plan: %v %+v", err, plan)
	}
	b, err = e.Teardown(ctx, b.ID)
	said := strings.Join(b.Left, " ")
	if err == nil || b.Status != "remove-failed" || len(g.of("zone_auth")) != 1 || len(g.of("network")) != 1 || !strings.Contains(said, "no longer marked") {
		t.Fatalf("%v %s %s", err, b.Status, said)
	}
	for _, it := range b.Items {
		if it.Name == "app01.acme-co-lab.test" && it.State != "made" {
			t.Fatalf("marked %s", it.State)
		}
	}
}

// A zone made but never tagged is found by the VPC it is attached to.
func TestAnUntaggedZoneOnTheLabVPCIsReported(t *testing.T) {
	e, _, c, b := halfBuilt(t, 2)
	c.orphanZone = true
	plan, err := e.Plan(ctx, b.ID)
	if err != nil || !strings.Contains(strings.Join(plan.Left, " "), "Z9") {
		t.Fatalf("plan: %v %+v", err, plan)
	}
	got, err := e.Teardown(ctx, b.ID)
	if err == nil || !c.live["aws_vpc.lab"] || !strings.Contains(strings.Join(got.Left, " "), "Z9") {
		t.Fatalf("%v %v %v", err, got.Left, c.live)
	}
}

// A warning on stderr does not break the JSON.
func TestWarningsDoNotBreakTheJSON(t *testing.T) {
	e, _, c := setup(t)
	c.warn = true
	built(t, e)

	if runtime.GOOS == "windows" {
		return
	}
	var out, errs []string
	err := demo.ExecRunner{}.Run(context.Background(), demo.Cmd{Name: "/bin/sh", Args: []string{"-c", "echo warning >&2; echo '{}'"}, Errs: func(l string) { errs = append(errs, l) }},
		func(l string) { out = append(out, l) })
	if err != nil || strings.Join(out, "|") != "{}" || strings.Join(errs, "|") != "warning" {
		t.Fatalf("%v out=%v errs=%v", err, out, errs)
	}
}
