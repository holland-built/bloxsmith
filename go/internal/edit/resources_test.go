package edit

import (
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
)

func inventoryServer(t *testing.T, writes *[]string) *httptest.Server {
	t.Helper()
	subnets := `{"id":"ipam/subnet/theirs","space":"ipam/ip_space/sp-2","address":"10.0.5.0","cidr":24}`
	inv := map[string]string{
		"ipam/ip_space":      `{"id":"ipam/ip_space/sp-1","name":"corp"},{"id":"ipam/ip_space/sp-2","name":"lab"}`,
		"ipam/address_block": `{"id":"ipam/address_block/block-1","space":"ipam/ip_space/sp-1","address":"10.0.0.0","cidr":8}`,
		"ipam/subnet":        subnets,
		"ipam/range":         `{"id":"ipam/range/r-1","space":"ipam/ip_space/sp-1","start":"10.1.0.10","end":"10.1.0.50"}`,
		"dhcp/fixed_address": `{"id":"dhcp/fixed_address/f-1","ip_space":"ipam/ip_space/sp-1","address":"10.1.0.60"}`,
	}
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Content-Type", "application/json")
		q := r.URL.Query()
		switch {
		case r.Method == http.MethodGet && q.Get("_order_by") != "":
			rows := inv[strings.TrimPrefix(r.URL.Path, "/api/ddi/v1/")]
			if q.Get("_offset") != "0" {
				rows = ""
			}
			w.Write([]byte(`{"results":[` + rows + `]}`))
		default:
			*writes = append(*writes, r.Method+" "+r.URL.Path)
			w.WriteHeader(201)
			w.Write([]byte(`{"result":{"id":"x"}}`))
		}
	}))
	t.Cleanup(srv.Close)
	return srv
}

func TestCreates_RefuseWhatIsAlreadyInUse(t *testing.T) {
	cases := []struct {
		name string
		call func(*Client, bool) (M, int)
		want string
	}{
		{"block over its own space's subnet", func(c *Client, dry bool) (M, int) {
			return c.BlockCreate(M{"address": "10.0.4.0", "cidr": 22.0, "space": "ipam/ip_space/sp-2", "dry": dry})
		}, "10.0.4.0/22 is not free: a network in lab already uses 10.0.5.0/24"},
		{"range over a reservation", func(c *Client, dry bool) (M, int) {
			return c.RangeCreate(M{"start": "10.1.0.55", "end": "10.1.0.70", "space": "ipam/ip_space/sp-1", "dry": dry})
		}, "10.1.0.55 to 10.1.0.70 is not free: a reservation in corp already uses 10.1.0.60"},
		{"host inside a DHCP range", func(c *Client, dry bool) (M, int) {
			return c.HostCreate(M{"name": "web", "addresses": []any{M{"address": "10.1.0.20", "space": "ipam/ip_space/sp-1"}}, "dry": dry})
		}, "10.1.0.20 is not free: a DHCP range in corp already uses 10.1.0.10 to 10.1.0.50"},
	}
	for _, tc := range cases {
		for _, dry := range []bool{true, false} {
			var writes []string
			res, status := tc.call(newTestClient(inventoryServer(t, &writes)), dry)
			if status != 409 || !strings.Contains(pyStr(res["error"]), tc.want) {
				t.Fatalf("%s dry=%v: = %d %v, want 409 naming %q", tc.name, dry, status, res, tc.want)
			}
			if len(writes) != 0 {
				t.Fatalf("%s dry=%v: wrote %v, want nothing", tc.name, dry, writes)
			}
		}
	}
}

// A block of the same space around a new block is containment, not a clash.
func TestBlockCreate_InsideItsOwnSpaceBlockIsFree(t *testing.T) {
	var writes []string
	res, status := newTestClient(inventoryServer(t, &writes)).BlockCreate(
		M{"address": "10.9.0.0", "cidr": 16.0, "space": "ipam/ip_space/sp-1", "dry": true})
	if status != 200 || res["checked"] == nil {
		t.Fatalf("= %d %v, want a preview with checked counts", status, res)
	}
}

// Overlap only with something in ANOTHER IP space is not a clash: each create
// goes ahead, in the preview and live, and the preview carries the warning.
func TestCreates_AnotherSpaceOnlyIsOfferedWithAWarning(t *testing.T) {
	cases := []struct {
		name   string
		call   func(*Client, bool) (M, int)
		object string
	}{
		{"block over another space's subnet", func(c *Client, dry bool) (M, int) {
			return c.BlockCreate(M{"address": "10.0.4.0", "cidr": 22.0, "space": "ipam/ip_space/sp-1", "dry": dry})
		}, "10.0.5.0/24"},
		{"range over another space's range and reservation", func(c *Client, dry bool) (M, int) {
			return c.RangeCreate(M{"start": "10.1.0.45", "end": "10.1.0.65", "space": "ipam/ip_space/sp-2", "dry": dry})
		}, "10.1.0.10 to 10.1.0.50"},
		{"host inside another space's DHCP range", func(c *Client, dry bool) (M, int) {
			return c.HostCreate(M{"name": "web", "addresses": []any{M{"address": "10.1.0.20", "space": "ipam/ip_space/sp-2"}}, "dry": dry})
		}, "10.1.0.10 to 10.1.0.50"},
	}
	for _, tc := range cases {
		for _, dry := range []bool{true, false} {
			var writes []string
			res, status := tc.call(newTestClient(inventoryServer(t, &writes)), dry)
			if status != 200 && status != 201 {
				t.Fatalf("%s dry=%v: = %d %v, want it to go ahead", tc.name, dry, status, res)
			}
			if !dry {
				if len(writes) != 1 || !strings.HasPrefix(writes[0], "POST ") {
					t.Fatalf("%s: writes = %v, want the create", tc.name, writes)
				}
				continue
			}
			ws, _ := res["warnings"].([]any)
			if len(ws) == 0 || asMap(ws[0])["object"] != tc.object && asMap(ws[len(ws)-1])["object"] != tc.object {
				t.Fatalf("%s: warnings = %v, want %s named", tc.name, res["warnings"], tc.object)
			}
			if asMap(res["checked"])["shared"] != 1 {
				t.Fatalf("%s: checked = %v, want shared 1", tc.name, res["checked"])
			}
		}
	}
}
