package edit

import (
	"context"
	"net/http"
	"net/http/httptest"
	"strings"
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
	const row = `{"results":[{"id":"dns/record/886f1c7e-06d6-43c2-a30b-02c8d5010d45","type":"A","rdata":{"address":"192.0.2.10"}}]}`
	const other = `{"results":[{"id":"dns/record/r2","type":"A","rdata":{"address":"192.0.2.99"}}]}`
	const noID = `{"results":[{"type":"A","rdata":{"address":"192.0.2.10"}}]}`
	const item = `{"result":{"id":"dns/record/886f1c7e-06d6-43c2-a30b-02c8d5010d45","type":"A","ttl":300,"comment":"lab","disabled":false,"tags":{"made_by":"bloxsmith","site":"ams"},"absolute_name_spec":"www.example.test.","rdata":{"address":"192.0.2.10"}}}`
	const theirs = `{"result":{"id":"dns/record/886f1c7e-06d6-43c2-a30b-02c8d5010d45","type":"A","rdata":{"address":"192.0.2.10"}}}`
	const none = `{"results":[]}`
	for _, tc := range []struct {
		name          string
		before, after string
		item          string
		extra         M
		err           error
		ok            bool
	}{
		{"made", none, row, item, nil, rest.ErrWriteUnclear, true},
		{"not there", none, none, item, nil, rest.ErrWriteUnclear, false},
		{"another value only", other, other, item, nil, rest.ErrWriteUnclear, false},
		{"not known before", "", row, item, nil, rest.ErrWriteUnclear, false},
		{"cannot be read after", none, "", item, nil, rest.ErrWriteUnclear, false},
		{"form turned down", none, row, item, nil, rest.ErrFormDiffers, false},
		{"someone else added it", none, row, theirs, nil, rest.ErrWriteUnclear, false},
		{"no id", none, noID, item, nil, rest.ErrWriteUnclear, false},
		{"the item cannot be read", none, row, "", nil, rest.ErrWriteUnclear, false},
		{"same ttl and comment", none, row, item, M{"ttl": 300, "comment": "lab"}, rest.ErrWriteUnclear, true},
		{"another ttl", none, row, item, M{"ttl": 600}, rest.ErrWriteUnclear, false},
		{"another comment", none, row, item, M{"comment": "mine"}, rest.ErrWriteUnclear, false},
		{"asked for off, made on", none, row, item, M{"disabled": true}, rest.ErrWriteUnclear, false},
		{"same tags", none, row, item, M{"tags": map[string]any{"site": "ams"}}, rest.ErrWriteUnclear, true},
		{"another tag", none, row, item, M{"tags": map[string]any{"site": "nyc"}}, rest.ErrWriteUnclear, false},
		{"reverse record asked for", none, row, item, M{"create_ptr": true}, rest.ErrWriteUnclear, false},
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
				if strings.HasSuffix(r.URL.Path, "/dns/record/886f1c7e-06d6-43c2-a30b-02c8d5010d45") {
					body = tc.item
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
			body := M{"zone_id": "dns/auth_zone/z1", "name_in_zone": "www", "type": "A", "value": "192.0.2.10", "dry": false}
			for k, v := range tc.extra {
				body[k] = v
			}
			res, status := c.DNSRecordCreate(body)
			if f.posts != 1 {
				t.Fatalf("want one add, got %d", f.posts)
			}
			if resultOK(res) != tc.ok {
				t.Fatalf("ok = %v, want %v: %d %v", resultOK(res), tc.ok, status, res)
			}
			if tc.ok && asMap(res["record"])["absolute_name_spec"] != "www.example.test." {
				t.Fatalf("want the whole record, got %v", res)
			}
		})
	}
}
