package provision

import (
	"net/http"
	"net/http/httptest"
	"testing"
)

func TestRollback_ResidualSaysWhichAreUnknown(t *testing.T) {
	for _, tc := range []struct {
		st      int
		unknown bool
	}{{202, true}, {500, true}, {403, false}, {409, false}} {
		srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) { w.WriteHeader(tc.st) }))
		t.Cleanup(srv.Close)
		e := newTestEngine(srv)
		block := M{"blocks_created": []any{M{"id": "ipam/address_block/b1", "address": "10.0.0.0", "cidr": 16}}}
		(&BlockProvisioner{e: e, emit: func(M) {}}).rollback(block)
		for name, m := range map[string]M{"block": block} {
			row := asMap(getList(m, "rollback_residual")[0])
			if (row["unknown"] == true) != tc.unknown {
				t.Fatalf("%s, status %d: residual = %v", name, tc.st, row)
			}
		}
	}
}

func TestBlockProvision_UnknownCreateIsNotNothingCreated(t *testing.T) {
	for _, tc := range []struct {
		st      int
		outcome string
	}{{503, "unknown"}, {202, "unknown"}, {403, "not_needed"}} {
		e, f := newBlockAPIHarness(t)
		f.postStatus = tc.st
		out, err := e.NewBlockProvisioner(rollbackBlockConfig(false), func(M) {}).Provision(false)
		if err == nil || asMap(out["rollback"])["outcome"] != tc.outcome {
			t.Fatalf("status %d: err %v, rollback %v", tc.st, err, out["rollback"])
		}
	}
}
