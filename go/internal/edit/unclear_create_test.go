package edit

import (
	"context"
	"net/http"
	"net/http/httptest"
	"testing"

	"bloxsmith/internal/rest"
)

// unclearCreate plays an MCP that is asked to add a record and never says
// whether it did.
type unclearCreate struct {
	fakeMCPWrites
	posts int
}

func (f *unclearCreate) Write(_ context.Context, _, _, _ string, _ any, _ map[string]string,
	_ func(string) (any, int, error)) (any, int, error, bool, string) {
	f.posts++
	return nil, 0, f.err, true, ""
}

// Seen live 2026-12-28: the MCP made the record and Bloxsmith said it could not
// confirm it. The zone is asked again: there now and not before means made.
func TestDNSRecordCreate_UnclearAddIsLookedUp(t *testing.T) {
	const row = `{"results":[{"id":"dns/record/r1","type":"A","rdata":{"address":"192.0.2.10"}}]}`
	const other = `{"results":[{"id":"dns/record/r2","type":"A","rdata":{"address":"192.0.2.99"}}]}`
	const none = `{"results":[]}`
	for _, tc := range []struct {
		name          string
		before, after string
		err           error
		ok            bool
	}{
		{"made", none, row, rest.ErrWriteUnclear, true},
		{"not there", none, none, rest.ErrWriteUnclear, false},
		{"another value only", other, other, rest.ErrWriteUnclear, false},
		{"not known before", "", row, rest.ErrWriteUnclear, false},
		{"cannot be read after", none, "", rest.ErrWriteUnclear, false},
		{"form turned down", none, row, rest.ErrFormDiffers, false},
	} {
		t.Run(tc.name, func(t *testing.T) {
			f := &unclearCreate{fakeMCPWrites: fakeMCPWrites{err: tc.err}}
			srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
				if r.Method != http.MethodGet {
					t.Errorf("the API must not make the change too: %s %s", r.Method, r.URL.Path)
				}
				body := tc.before
				if f.posts > 0 {
					body = tc.after
				}
				if body == "" {
					w.WriteHeader(http.StatusForbidden)
					return
				}
				_, _ = w.Write([]byte(body))
			}))
			defer srv.Close()
			auth := rest.NewAuth("test-key", func() string { return "" })
			c := New(rest.New(srv.URL, auth).WithRouter(f).WithMCPWrites(context.Background()))
			res, status := c.DNSRecordCreate(M{"zone_id": "dns/auth_zone/z1", "name_in_zone": "www", "type": "A", "value": "192.0.2.10", "dry": false})
			if f.posts != 1 {
				t.Fatalf("want one add, got %d", f.posts)
			}
			if resultOK(res) != tc.ok {
				t.Fatalf("ok = %v, want %v: %d %v", resultOK(res), tc.ok, status, res)
			}
			if tc.ok && asMap(res["record"])["id"] != "dns/record/r1" {
				t.Fatalf("want the record's id, got %v", res)
			}
		})
	}
}
