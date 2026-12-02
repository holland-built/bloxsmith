package edit

import (
	"context"
	"net/http"
	"net/http/httptest"
	"strings"
	"sync"
	"testing"

	"bloxsmith/internal/rest"
)

// fakeMCPWrites plays the MCP side of every PATCH: the approval ended with err
// (unclear, or a form that differed). Other writes go to the API.
type fakeMCPWrites struct {
	err     error
	mu      sync.Mutex
	patches int
}

func (f *fakeMCPWrites) Read(context.Context, string, string, map[string]string, string) (any, bool, string) {
	return nil, false, "not used"
}

func (f *fakeMCPWrites) Write(_ context.Context, _, method, _ string, _ any, _ map[string]string,
	_ func(string) (any, int, error)) (any, int, error, bool, string) {
	if method != http.MethodPatch {
		return nil, 0, nil, false, "api"
	}
	f.mu.Lock()
	f.patches++
	f.mu.Unlock()
	return nil, 0, f.err, true, ""
}

func mcpWriteClient(srv *httptest.Server, f *fakeMCPWrites) *Client {
	auth := rest.NewAuth("test-key", func() string { return "" })
	return New(rest.New(srv.URL, auth).WithRouter(f).WithMCPWrites(context.Background()))
}

// An MCP tagging PATCH whose outcome is unclear, or whose form was turned
// down, is never sent again: a second PATCH right after could make the change
// twice, or approve what was just refused.
func TestSubnetTagging_MCPPatchIsNotResent(t *testing.T) {
	for _, err := range []error{rest.ErrWriteUnclear, rest.ErrFormDiffers} {
		var writes []string
		srv := inventoryServer(t, &writes)
		f := &fakeMCPWrites{err: err}
		res, status := mcpWriteClient(srv, f).SubnetCreate(M{"block_id": "ipam/address_block/block-1", "cidr": 24.0, "dry": false})
		if f.patches != 1 {
			t.Fatalf("%v: want one PATCH, got %d", err, f.patches)
		}
		if resultOK(res) || status < 400 {
			t.Fatalf("%v: must not read as done: %d %v", err, status, res)
		}
		for _, w := range writes {
			if strings.HasPrefix(w, "PATCH") {
				t.Fatalf("%v: the API must not send it either: %v", err, writes)
			}
		}
	}
}
