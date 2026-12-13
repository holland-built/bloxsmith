package provision

import (
	"encoding/json"
	"fmt"
	"net/http"
	"net/http/httptest"
	"reflect"
	"strconv"
	"strings"
	"sync"
	"testing"
)

// A REVERSE ZONE CAN SERVE MORE THAN ONE SITE.
//
// Reverse zones exist only at /8, /16 and /24, so a /25 site's zone is the whole
// /24 and a /20 site's zone is the whole /16. Deleting it because ONE site is
// going away takes reverse DNS from every other network in that range. These
// tests run the real Decommission against an httptest tenant; nothing here
// touches a real one.

type zoneTenant struct {
	mu sync.Mutex
	// own is what the Site-tagged read answers; others is every other subnet in
	// the tenant, whatever its IP space. reverse is fqdn -> zone id.
	own, others []M
	reverse     map[string]string

	overlapStatus int    // non-zero: the tenant-wide subnet read answers this
	overlapTotal  string // page.total_size for that read; "" is the true count
	overlapCap    int    // non-zero: no page holds more rows than this
	noTotal       bool
	hideOwn       bool // the tenant-wide read leaves the site's own subnets out

	deletes        []string
	overlapFilters []string
}

func subnetRow(id, space, addr string, cidr int) M {
	return M{"id": "ipam/subnet/" + id, "space": "ipam/ip_space/" + space,
		"address": addr, "cidr": cidr, "name": id}
}

func (z *zoneTenant) handler(w http.ResponseWriter, r *http.Request) {
	z.mu.Lock()
	defer z.mu.Unlock()
	w.Header().Set("Content-Type", "application/json")
	answer := func(v any) { _ = json.NewEncoder(w).Encode(v) }
	q := r.URL.Query()

	if r.Method == http.MethodDelete {
		id := strings.TrimPrefix(r.URL.Path, "/api/ddi/v1/")
		for _, d := range z.deletes {
			if d == id { // like Infoblox: what is already gone is a 404
				w.WriteHeader(http.StatusNotFound)
				return
			}
		}
		z.deletes = append(z.deletes, id)
		answer(M{})
		return
	}
	switch {
	case strings.HasSuffix(r.URL.Path, "/ipam/ip_space"):
		answer(M{"results": []any{M{"id": "ipam/ip_space/sp-1", "name": "default"}}})
	case strings.HasSuffix(r.URL.Path, "/dns/view"):
		answer(M{"results": []any{M{"id": "dns/view/v-1", "name": "default"}}})
	case strings.HasSuffix(r.URL.Path, "/dns/auth_zone"):
		fqdn := filterFQDN(q.Get("_filter"))
		if id := z.reverse[fqdn]; id != "" {
			answer(M{"results": []any{M{"id": id, "fqdn": fqdn}}})
			return
		}
		answer(M{"results": []any{}})
	case strings.HasSuffix(r.URL.Path, "/ipam/subnet") && q.Get("_tfilter") != "":
		answer(M{"results": z.own})
	case strings.HasSuffix(r.URL.Path, "/ipam/subnet"):
		z.overlapFilters = append(z.overlapFilters, q.Get("_filter"))
		if z.overlapStatus != 0 {
			w.WriteHeader(z.overlapStatus)
			return
		}
		all := append([]M{}, z.others...)
		if !z.hideOwn {
			all = append(append([]M{}, z.own...), z.others...)
		}
		limit, _ := strconv.Atoi(q.Get("_limit"))
		if z.overlapCap > 0 && limit > z.overlapCap {
			limit = z.overlapCap
		}
		offset, _ := strconv.Atoi(q.Get("_offset"))
		lo := min(offset, len(all))
		body := M{"results": all[lo:min(lo+limit, len(all))]}
		if !z.noTotal {
			total := z.overlapTotal
			if total == "" {
				total = strconv.Itoa(len(all))
			}
			body["page"] = M{"total_size": total}
		}
		answer(body)
	default:
		answer(M{"results": []any{}})
	}
}

// teardown runs the site teardown and returns its result, its step log, and the
// reverse zones it DELETEd.
func (z *zoneTenant) teardown(t *testing.T, dry bool) (M, string, []string) {
	t.Helper()
	srv := httptest.NewServer(http.HandlerFunc(z.handler))
	defer srv.Close()
	e := newTestEngine(srv).WithExport(&ExportWriter{Dir: t.TempDir(), Version: "test"})
	var steps []string
	out, err := e.NewSiteDecommissioner(teardownCfg(dry), collectSteps(&steps)).Decommission()
	if err != nil {
		t.Fatalf("Decommission() error = %v, want a completed teardown. deletes: %v", err, z.deletes)
	}
	zones := []string{}
	for _, d := range z.deletes {
		if strings.HasPrefix(d, "dns/auth_zone/") {
			zones = append(zones, d)
		}
	}
	return out, strings.Join(steps, "\n"), zones
}

// wantKept checks that zone id was not deleted, and that the result and the step
// log both name it and say why.
func wantKept(t *testing.T, out M, log string, deleted []string, fqdn, why string) {
	t.Helper()
	if len(deleted) != 0 {
		t.Fatalf("deleted reverse zone(s) %v, want %s kept", deleted, fqdn)
	}
	if got := asList(out["reverse_zones_deleted"]); len(got) != 0 {
		t.Fatalf("reverse_zones_deleted = %v, want none", got)
	}
	kept := asList(out["reverse_zones_kept"])
	if len(kept) != 1 || asMap(kept[0])["fqdn"] != fqdn {
		t.Fatalf("reverse_zones_kept = %v, want exactly %s", kept, fqdn)
	}
	if reason := pyStr(asMap(kept[0])["reason"]); !strings.Contains(reason, why) {
		t.Fatalf("kept reason = %q, want it to mention %q", reason, why)
	}
	if !strings.Contains(log, "Keeping reverse DNS zone: "+fqdn) || !strings.Contains(log, why) {
		t.Fatalf("step log does not say %s was kept because of %q:\n%s", fqdn, why, log)
	}
}

const (
	zone24 = "0.20.10.in-addr.arpa."
	zone16 = "20.10.in-addr.arpa."
)

func TestTeardownKeepsAReverseZoneAnotherNetworkUses(t *testing.T) {
	cases := []struct {
		name         string
		own, foreign M
		zone, why    string
	}{
		{"other half of the /24", subnetRow("own", "sp-1", "10.20.0.0", 25),
			subnetRow("theirs", "sp-1", "10.20.0.128", 25), zone24, "10.20.0.128/25"},
		{"elsewhere in the /16", subnetRow("own", "sp-1", "10.20.16.0", 20),
			subnetRow("theirs", "sp-1", "10.20.200.0", 24), zone16, "10.20.200.0/24"},
		{"another IP space", subnetRow("own", "sp-1", "10.20.0.0", 25),
			subnetRow("theirs", "sp-2", "10.20.0.0", 25), zone24, "another IP space"},
		{"a larger network around the zone", subnetRow("own", "sp-1", "10.20.0.0", 25),
			subnetRow("theirs", "sp-2", "10.0.0.0", 8), zone24, "10.0.0.0/8"},
	}
	for _, c := range cases {
		t.Run(c.name, func(t *testing.T) {
			z := &zoneTenant{own: []M{c.own}, others: []M{c.foreign}, reverse: map[string]string{c.zone: "dns/auth_zone/rz"}}
			out, log, deleted := z.teardown(t, false)
			wantKept(t, out, log, deleted, c.zone, c.why)
			if got := len(asList(out["subnets_deleted"])); got != 1 {
				t.Fatalf("subnets_deleted = %d, want the site's own subnet still deleted", got)
			}
			// The read must not be narrowed to this site's IP space.
			for _, f := range z.overlapFilters {
				if strings.Contains(f, "space") {
					t.Fatalf("overlap read is limited to an IP space: %s", f)
				}
			}
		})
	}
}

func TestTeardownPlansASharedReverseZoneOnce(t *testing.T) {
	z := &zoneTenant{own: []M{subnetRow("a", "sp-1", "10.20.0.0", 25), subnetRow("b", "sp-1", "10.20.0.128", 27)},
		reverse: map[string]string{zone24: "dns/auth_zone/rz"}}
	out, _, deleted := z.teardown(t, false)
	if !reflect.DeepEqual(deleted, []string{"dns/auth_zone/rz"}) {
		t.Fatalf("reverse zone DELETEs = %v, want exactly one", deleted)
	}
	if got := len(asList(out["subnets_deleted"])); got != 2 {
		t.Fatalf("subnets_deleted = %d, want 2", got)
	}
}

// The foreign networks sit just outside the zone on both sides, so this also
// fails if the overlap test is too greedy.
func TestTeardownStillDeletesAReverseZoneOnlyThisSiteUses(t *testing.T) {
	z := &zoneTenant{own: []M{subnetRow("own", "sp-1", "10.20.0.0", 25)},
		others:  []M{subnetRow("below", "sp-1", "10.19.255.0", 24), subnetRow("above", "sp-1", "10.20.1.0", 24)},
		reverse: map[string]string{zone24: "dns/auth_zone/rz"}}
	out, _, deleted := z.teardown(t, false)
	if !reflect.DeepEqual(deleted, []string{"dns/auth_zone/rz"}) {
		t.Fatalf("reverse zone DELETEs = %v, want the site's own zone deleted", deleted)
	}
	if kept, ok := out["reverse_zones_kept"].([]any); !ok || len(kept) != 0 {
		t.Fatalf("reverse_zones_kept = %v, want an empty list", out["reverse_zones_kept"])
	}
}

func TestTeardownKeepsAReverseZoneItCouldNotCheck(t *testing.T) {
	cases := map[string]func(*zoneTenant){
		"read fails":                  func(z *zoneTenant) { z.overlapStatus = 500 },
		"fewer rows than the total":   func(z *zoneTenant) { z.overlapTotal = "7" },
		"a network with no address":   func(z *zoneTenant) { z.others = []M{{"id": "ipam/subnet/bad", "space": "x"}} },
		"own network missing from it": func(z *zoneTenant) { z.hideOwn = true },
	}
	for name, breakIt := range cases {
		t.Run(name, func(t *testing.T) {
			z := &zoneTenant{own: []M{subnetRow("own", "sp-1", "10.20.0.0", 25)},
				reverse: map[string]string{zone24: "dns/auth_zone/rz"}}
			breakIt(z)
			out, log, deleted := z.teardown(t, false)
			wantKept(t, out, log, deleted, zone24, "could not check")
		})
	}
}

// A server may hand out fewer rows than asked for. The foreign network is last,
// so stopping at the first short page would miss it, total or no total.
func TestTeardownOverlapCheckReadsPastAShortPage(t *testing.T) {
	for _, noTotal := range []bool{false, true} {
		t.Run(fmt.Sprintf("noTotal=%v", noTotal), func(t *testing.T) {
			z := &zoneTenant{own: []M{subnetRow("own", "sp-1", "10.20.0.0", 25)},
				others:     []M{subnetRow("far", "sp-1", "10.99.0.0", 24), subnetRow("theirs", "sp-1", "10.20.0.128", 25)},
				reverse:    map[string]string{zone24: "dns/auth_zone/rz"},
				overlapCap: 1, noTotal: noTotal}
			out, log, deleted := z.teardown(t, false)
			wantKept(t, out, log, deleted, zone24, "10.20.0.128/25")
		})
	}
}

func TestTeardownDryRunReportsTheSameReverseZonePlan(t *testing.T) {
	tenant := func() *zoneTenant {
		return &zoneTenant{
			own:     []M{subnetRow("a", "sp-1", "10.20.0.0", 25), subnetRow("b", "sp-1", "10.30.0.0", 25), subnetRow("c", "sp-1", "10.30.0.128", 27)},
			others:  []M{subnetRow("theirs", "sp-1", "10.20.0.128", 25)},
			reverse: map[string]string{zone24: "dns/auth_zone/shared", "0.30.10.in-addr.arpa.": "dns/auth_zone/ours"}}
	}
	preview := tenant()
	dry, _, _ := preview.teardown(t, true)
	if len(preview.deletes) != 0 {
		t.Fatalf("the dry run deleted %v", preview.deletes)
	}
	live, _, deleted := tenant().teardown(t, false)
	if !reflect.DeepEqual(deleted, []string{"dns/auth_zone/ours"}) {
		t.Fatalf("reverse zone DELETEs = %v, want only dns/auth_zone/ours", deleted)
	}
	for _, key := range []string{"reverse_zones_deleted", "reverse_zones_kept"} {
		if len(asList(dry[key])) != 1 || !reflect.DeepEqual(dry[key], live[key]) {
			t.Errorf("%s: dry run says %v, the real run %v; want the same single zone", key, dry[key], live[key])
		}
	}
}
