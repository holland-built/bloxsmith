package provision

import (
	"encoding/json"
	"fmt"
	"net/http"
	"net/http/httptest"
	"strconv"
	"strings"
	"sync"
	"testing"
)

// EVERY HOST, OR NONE.
//
// planHosts read ONE page of 1000 hosts and filtered it locally, so on a tenant
// holding more than that, this site's hosts past row 1000 were never seen, never
// deleted, and the teardown returned a normal success with them still holding
// addresses on the customer's network. The export written before the first
// delete carried the same short list.
//
// SCOPE. These tests pin the WALK and what the teardown does with it. They do
// not prove anything about the DELETEs themselves (decommission_incomplete_test
// covers those) or about the export format (export_test).
//
// Every test drives the real Decommission() or QuerySiteLive() through a fake
// tenant that honours _limit/_offset the way the API does. A direct call to
// readAllHosts would stay green if either call site were left on the old
// single-page read, which is the bug.
//
// NO TEST HERE TOUCHES A REAL TENANT.

// pagingTenant serves `hosts` in _limit/_offset pages and records every host
// query it answered, so a test can assert the walk really paged.
type pagingTenant struct {
	mu      sync.Mutex
	hosts   []any
	queries []string
	deletes []string

	// failPage, when >= 0, makes that page index return 500.
	failPage int
	// totalSize overrides page.total_size; "" means report len(hosts).
	totalSize string
	// alwaysFull makes every page return a full page regardless of offset — a
	// tenant that never ends, for the page-cap guard.
	alwaysFull bool
}

func siteHost(i int) map[string]any {
	return map[string]any{"id": fmt.Sprintf("ipam/host/site-%d", i),
		"name":      fmt.Sprintf("gw%d.site-test.example.com", i),
		"addresses": []any{map[string]any{"address": fmt.Sprintf("10.20.0.%d", i)}}}
}

func otherHost(i int) map[string]any {
	return map[string]any{"id": fmt.Sprintf("ipam/host/other-%d", i),
		"name": fmt.Sprintf("h%d.elsewhere.example.com", i)}
}

func (f *pagingTenant) handler() http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Content-Type", "application/json")
		if r.Method == "DELETE" {
			f.mu.Lock()
			f.deletes = append(f.deletes, strings.TrimPrefix(r.URL.Path, "/api/ddi/v1/"))
			f.mu.Unlock()
			w.Write([]byte(`{"result":{}}`))
			return
		}
		switch {
		case strings.HasSuffix(r.URL.Path, "/ipam/host"):
			q := r.URL.Query()
			f.mu.Lock()
			f.queries = append(f.queries, r.URL.RawQuery)
			f.mu.Unlock()
			limit, _ := strconv.Atoi(q.Get("_limit"))
			offset, _ := strconv.Atoi(q.Get("_offset"))
			// Chosen by offset, not by request count, so the page stays broken
			// when rest asks for it a second time.
			if f.failPage >= 0 && offset == f.failPage*limit {
				w.WriteHeader(500)
				w.Write([]byte(`{"error":"host read failed"}`))
				return
			}
			var batch []any
			if f.alwaysFull {
				for i := 0; i < limit; i++ {
					batch = append(batch, otherHost(offset+i))
				}
			} else {
				for i := offset; i < offset+limit && i < len(f.hosts); i++ {
					batch = append(batch, f.hosts[i])
				}
			}
			total := f.totalSize
			if total == "" {
				total = strconv.Itoa(len(f.hosts))
			}
			b, _ := json.Marshal(map[string]any{
				"results": batch, "page": map[string]any{"total_size": total}})
			w.Write(b)
		case strings.HasSuffix(r.URL.Path, "/ipam/ip_space"):
			w.Write([]byte(`{"results":[{"id":"ipam/ip_space/sp-1","name":"default"}]}`))
		case strings.HasSuffix(r.URL.Path, "/dns/view"):
			w.Write([]byte(`{"results":[{"id":"dns/view/v-1","name":"default"}]}`))
		case strings.HasSuffix(r.URL.Path, "/ipam/subnet"):
			w.Write([]byte(`{"results":[{"id":"ipam/subnet/sn-1","address":"10.20.0.0","cidr":24,"name":"test-net"}]}`))
		default:
			w.Write([]byte(`{"results":[]}`))
		}
	}
}

func manyHosts(n int) []any {
	rows := make([]any, 0, n+1)
	for i := 0; i < n; i++ {
		rows = append(rows, otherHost(i))
	}
	return append(rows, siteHost(1))
}

func (f *pagingTenant) snapshot() (queries, deletes []string) {
	f.mu.Lock()
	defer f.mu.Unlock()
	return append([]string{}, f.queries...), append([]string{}, f.deletes...)
}

// THE BUG. The site's only host is row 2501 of 2501.
func TestQuerySiteLive_SeesHostsPastTheFirstPage(t *testing.T) {
	f := &pagingTenant{hosts: manyHosts(2500), failPage: -1}
	srv := httptest.NewServer(f.handler())
	defer srv.Close()

	live, err := newTestEngine(srv).QuerySiteLive("test", "default", "default", "site-test.example.com")
	if err != nil {
		t.Fatalf("QuerySiteLive() error = %v, want nil", err)
	}
	subnets := getList(live, "subnets")
	if len(subnets) != 1 {
		t.Fatalf("subnets = %v, want 1", subnets)
	}
	hosts := getList(asMap(subnets[0]), "hosts")
	if len(hosts) != 1 {
		t.Fatalf("hosts in subnet = %v, want the one on page 3", hosts)
	}

	drift := DetectDrift(M{"hosts": []any{M{"hostname": "gw1"}}}, live, "test")
	for _, d := range getList(drift, "drifts") {
		if strings.Contains(pyStr(asMap(d)["message"]), "not found in any subnet") {
			t.Fatalf("drift claims a host is missing that is present on a later page: %v", d)
		}
	}
}
