package lab

import (
	"errors"
	"slices"
	"strings"
	"testing"
)

// Apply would put the tag back on a subnet that lost it, and teardown would
// then delete it. Resume stops first.
func TestResumeStopsWhenAStateResourceIsNoLongerOurs(t *testing.T) {
	for name, tc := range map[string]struct {
		made   int
		change func(*cloud)
		want   string
	}{
		"subnet untagged": {2, func(c *cloud) { c.untagged["subnet"] = true }, "subnet-1"},
		"record changed":  {4, func(c *cloud) { c.values["app01"] = "10.9.9.9" }, "app01"},
	} {
		e, _, c, b := halfBuilt(t, tc.made)
		tc.change(c)
		c.calls = nil
		_, err := e.Resume(ctx, b.ID)
		if err == nil || !strings.Contains(err.Error(), tc.want) || strings.Contains(strings.Join(c.calls, "\n"), " apply ") {
			t.Errorf("%s: applied anyway: %v", name, err)
		}
	}
}

// Nothing is created inside a zone or network that lost the build's mark.
func TestResumeAddsNothingUnderAnUnmarkedParent(t *testing.T) {
	for _, parent := range []string{"zone_auth", "network"} {
		e, g, _ := setup(t)
		p, _ := e.Preview(ctx, input())
		e.May = func() error {
			if slices.Contains(g.writes, "POST "+parent) {
				return errors.New("stop")
			}
			return nil
		}
		b, _ := e.Start(ctx, p)
		g.of(parent)[0]["comment"] = "edited"
		e.May, g.writes = func() error { return nil }, nil
		if _, err := e.Resume(ctx, b.ID); err == nil || len(g.writes) != 0 {
			t.Errorf("%s: created under it: %v %v", parent, err, g.writes)
		}
	}
}
