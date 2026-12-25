package provision

import (
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	"bloxsmith/internal/rest"
)

// newTestEngine wires an Engine to a rest.Client pointed at the given
// httptest server, mirroring edit package's newTestClient helper.
func newTestEngine(srv *httptest.Server) *Engine {
	auth := rest.NewAuth("test-key", func() string { return "" })
	return New(rest.New(srv.URL, auth))
}

// The address and size are masked before they are looked up, so 10.0.1.5/24
// finds the block stored at 10.0.1.0/24 (finding B-F1), and a bad size refuses.
func TestFindBlockForRetag_MasksTheAddressAndRefusesABadSize(t *testing.T) {
	var filter string
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		filter = r.URL.Query().Get("_filter")
		w.Header().Set("Content-Type", "application/json")
		w.Write([]byte(`{"results":[{"id":"ipam/address_block/b-1","address":"10.0.1.0","cidr":24}]}`))
	}))
	t.Cleanup(srv.Close)
	e := newTestEngine(srv)
	got, err := e.FindBlockForRetag("ipam/ip_space/sp-1", "10.0.1.5", float64(24))
	if err != nil || len(got) != 1 || filter != `space=="ipam/ip_space/sp-1" and address=="10.0.1.0" and cidr==24` {
		t.Fatalf("got %v, %v; filter %q", got, err, filter)
	}
	filter = ""
	for _, cidr := range []any{nil, "", "x"} {
		if _, err := e.FindBlockForRetag("ipam/ip_space/sp-1", "10.0.1.0", cidr); err == nil || filter != "" {
			t.Fatalf("cidr %v: err %v, filter %q", cidr, err, filter)
		}
	}
}

func TestRetagBlock_AcceptedPatchIsUnknown(t *testing.T) {
	for _, tc := range []struct {
		st      int
		unknown bool
	}{{202, true}, {200, false}, {201, false}, {204, false}} {
		srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) { w.WriteHeader(tc.st) }))
		t.Cleanup(srv.Close)
		out, err := newTestEngine(srv).RetagBlock(M{"id": "ipam/address_block/b-1", "address": "10.0.0.0", "cidr": 16}, "available", false)
		if err != nil {
			t.Fatalf("status %d: %v", tc.st, err)
		}
		if (out["unconfirmed"] == true) != tc.unknown {
			t.Fatalf("status %d: out = %v", tc.st, out)
		}
	}
}

func TestFailedWrite_OnlyAClearRefusalSaysFailed(t *testing.T) {
	for _, st := range []int{400, 401, 403, 404, 409} {
		if got := failedWrite("retag block", "x", st).Error(); !strings.HasPrefix(got, "Failed to retag block x: status") {
			t.Fatalf("%d = %q", st, got)
		}
	}
	for _, st := range []int{0, 500, 502, 503, 504, 200, 202, 204} {
		if got := failedWrite("retag block", "x", st).Error(); !strings.HasPrefix(got, "No clear answer to retag block x") {
			t.Fatalf("%d = %q", st, got)
		}
	}
}
