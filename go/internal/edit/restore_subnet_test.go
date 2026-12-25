package edit

import (
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
)

func TestRestoreSubnetExactAddressForRestore(t *testing.T) {
	writes := 0
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Content-Type", "application/json")
		if strings.Contains(r.URL.Path, "nextavailablesubnet") {
			t.Error("restore asked for a different free network")
			w.WriteHeader(400)
			return
		}
		if r.Method == "GET" && r.URL.Path == "/api/ddi/v1/ipam/address_block/b-1" {
			w.Write([]byte(`{"result":{"id":"ipam/address_block/b-1","address":"10.0.0.0","cidr":16,"space":"ipam/ip_space/s-1"}}`))
			return
		}
		if r.Method == "GET" {
			w.Write([]byte(`{"results":[]}`))
			return
		}
		writes++
		var b M
		json.NewDecoder(r.Body).Decode(&b)
		if r.Method != "POST" || r.URL.Path != "/api/ddi/v1/ipam/subnet" || b["address"] != "10.0.9.0" || b["space"] != "ipam/ip_space/s-1" {
			t.Errorf("unexpected write %s %s %v", r.Method, r.URL.Path, b)
		}
		b["id"] = "ipam/subnet/new"
		w.WriteHeader(201)
		json.NewEncoder(w).Encode(M{"result": b})
	}))
	defer srv.Close()
	c := newTestClient(srv)
	body := M{"block_id": "ipam/address_block/b-1", "address": "10.0.9.0", "cidr": 24, "name": "old network", "dry": true}
	missing := M{"block_id": "b-1", "cidr": 24, "dry": false}
	if _, status := c.RestoreSubnet(missing); status != 400 || writes != 0 {
		t.Fatal("restore must require the saved address")
	}
	pre, code := c.RestoreSubnet(body)
	if code != 200 || pre["ok"] != true || pre["would_create"].(M)["address"] != "10.0.9.0" || writes != 0 {
		t.Fatalf("preview %d %v writes=%d", code, pre, writes)
	}
	body["dry"] = false
	out, code := c.RestoreSubnet(body)
	if code != 201 || out["ok"] != true || writes != 1 {
		t.Fatalf("apply %d %v writes=%d", code, out, writes)
	}
	body["address"] = "11.0.0.0"
	out, code = c.RestoreSubnet(body)
	if code != 400 || writes != 1 {
		t.Fatalf("outside block: %d %v writes=%d", code, out, writes)
	}
}
