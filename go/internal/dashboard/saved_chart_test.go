package dashboard

import (
	"encoding/json"
	"reflect"
	"strings"
	"testing"
)

// A saved chart may replace a built-in panel, but only one Build a chart
// draws exactly (panel_sources.go Builder "exact"), and only on its own page.
func TestValidSavedChart_Replaces(t *testing.T) {
	chart := func(tab string, replaces any) map[string]any {
		c := map[string]any{"v": float64(1), "title": "Queries by day", "tab": tab,
			"picks": map[string]any{"count": "dns", "split": "none", "window": "7d", "over": "day", "top": float64(0)}}
		if replaces != nil {
			c["replaces"] = replaces
		}
		return c
	}
	got, err := ValidSavedChart("__chart_k3x9q2m7", chart("dns", "dns-query-volume-7d"))
	if err != nil || got["replaces"] != "dns-query-volume-7d" {
		t.Fatalf("an exact panel on its own page: %v, %v", got, err)
	}
	if got, err := ValidSavedChart("__chart_k3x9q2m7", chart("dns", nil)); err != nil {
		t.Fatalf("no replaces: %v", err)
	} else if _, ok := got["replaces"]; ok {
		t.Fatalf("replaces appeared from nowhere: %v", got)
	}
	for name, c := range map[string]map[string]any{
		"a copy-only panel":          chart("overview", "dns-hero"),
		"a panel it can't redraw":    chart("dns", "dns-zones"),
		"the right panel, wrong tab": chart("overview", "dns-query-volume-7d"),
		"a panel that doesn't exist": chart("dns", "dns-nothing"),
		"not a string":               chart("dns", float64(3)),
	} {
		if _, err := ValidSavedChart("__chart_k3x9q2m7", c); err == nil {
			t.Errorf("%s: accepted", name)
		}
	}
}

func TestValidSavedChart_Appearance(t *testing.T) {
	base := func() map[string]any {
		return map[string]any{"v": float64(1), "title": "Queries", "tab": "dns", "picks": map[string]any{"count": "dns", "split": "domain", "window": "7d", "over": "none", "top": float64(10)}}
	}
	for _, show := range []string{"bar", "sideways", "line", "area", "donut", "table"} {
		c := base()
		c["show"] = show
		c["colour"] = float64(8)
		got, err := ValidSavedChart("__chart_abcdefgh", c)
		if err != nil || got["show"] != show || got["colour"] != float64(8) {
			t.Errorf("valid appearance lost: %v, %v", got, err)
		}
	}
	for _, item := range []struct {
		key   string
		value any
	}{{"show", "pie"}, {"show", 2}, {"colour", float64(9)}, {"colour", float64(0)}, {"colour", 1.5}, {"colour", "2"}, {"colour", nil}} {
		c := base()
		c[item.key] = item.value
		if _, err := ValidSavedChart("__chart_abcdefgh", c); err == nil || !strings.Contains(err.Error(), item.key) {
			t.Errorf("%s=%v: want clear error, got %v", item.key, item.value, err)
		}
	}
	c := base()
	got, err := ValidSavedChart("__chart_abcdefgh", c)
	if err != nil {
		t.Fatal(err)
	}
	b, _ := json.Marshal(got)
	var decoded map[string]any
	json.Unmarshal(b, &decoded)
	if !reflect.DeepEqual(c, decoded) {
		t.Errorf("old chart changed: %v", decoded)
	}
}
