package lab

import (
	"slices"
	"strings"
	"testing"
)

// A parent block the Grid does not have is made first, once, and is kept.
func TestMissingParentBlockIsMadeFirstAndKept(t *testing.T) {
	e, g, _ := setup(t)
	in := input()
	in.Parent = "10.99.0.0/16"
	p, err := e.Preview(ctx, in)
	if err != nil {
		t.Fatal(err)
	}
	if p.Items[0].Says() != "Parent block 10.99.0.0/16 (new, stays after tear down)" || !p.NewParent || p.CIDR != "10.99.0.0/24" || len(g.writes) != 0 {
		t.Fatalf("preview: %+v %v", p, g.writes)
	}
	g.lose = "networkcontainer" // made, answer lost
	g.onPost = func(typ string) {
		all, _ := e.Store.List()
		if typ == "networkcontainer" && (all[0].Items[0].State != "creating" || !all[0].Items[0].Kept) {
			t.Error("the parent block was sent before the record said so")
		}
	}
	b, err := e.Start(ctx, p)
	if err != nil {
		t.Fatal(err)
	}
	if g.writes[0] != "POST networkcontainer" || len(g.of("networkcontainer")) != 2 || b.Items[0].Ref == "" {
		t.Fatalf("%v %+v", g.writes, b.Items[0])
	}
	// As after a crash: it is found again, not made twice.
	b.Status, b.Items[0].State, b.Items[0].Ref = "building", "creating", ""
	_ = e.Store.Save(b)
	g.writes = nil
	if _, err := e.Resume(ctx, b.ID); err != nil || len(g.writes) != 0 {
		t.Fatalf("resume: %v %v", err, g.writes)
	}
	plan, err := e.Plan(ctx, b.ID)
	if err != nil || slices.ContainsFunc(plan.Removes, func(x string) bool { return strings.Contains(x, "Parent block") }) {
		t.Fatalf("plan: %v %+v", err, plan)
	}
	g.writes = nil
	if b, err = e.Teardown(ctx, b.ID); err != nil || b.Status != "removed" || slices.Contains(g.writes, "DELETE networkcontainer") || len(g.of("networkcontainer")) != 2 {
		t.Fatalf("teardown: %v %v", err, g.writes)
	}
}

// A container cannot be a plain network, or sit inside one.
func TestParentBlockThatIsNotACleanParentIsRefused(t *testing.T) {
	for name, network := range map[string]string{"is a network": "10.99.0.0/16", "inside a network": "10.0.0.0/8"} {
		e, g, _ := setup(t)
		g.add("network", "network", network, "network_view", "default")
		in := input()
		in.Parent = "10.99.0.0/16"
		if _, err := e.Preview(ctx, in); err == nil || !strings.Contains(err.Error(), "plain network") {
			t.Errorf("%s: %v", name, err)
		}
	}
	e, _, _ := setup(t)
	in := input()
	in.Parent = "10.99.0.0/24"
	if _, err := e.Preview(ctx, in); err == nil || !strings.Contains(err.Error(), "bigger") {
		t.Errorf("same size: %v", err)
	}
}

// A parent block that vanishes between Preview and Build is not made unasked.
func TestParentBlockGoneSincePreviewStopsTheBuild(t *testing.T) {
	e, g, _ := setup(t)
	p, err := e.Preview(ctx, input())
	if err != nil {
		t.Fatal(err)
	}
	g.objs = slices.DeleteFunc(g.objs, func(o map[string]any) bool { return o["_type"] == "networkcontainer" })
	if _, err := e.Start(ctx, p); err == nil || len(g.writes) != 0 {
		t.Fatalf("%v %v", err, g.writes)
	}
}
