package server

import (
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"net/url"
	"strings"
	"testing"

	"bloxsmith/internal/config"
	"bloxsmith/internal/rest"
)

// newTestDeps wires a minimal Deps whose Rest client points at an
// httptest.Server running the given handler, mirroring the upstream CSP API.
func newTestDeps(t *testing.T, upstream http.HandlerFunc) (*Deps, func()) {
	t.Helper()
	srv := httptest.NewServer(upstream)
	auth := rest.NewAuth("test-key", nil)
	d := &Deps{
		Cfg:  &config.Config{Port: "8080"},
		Rest: rest.New(srv.URL, auth),
	}
	return d, srv.Close
}

func decodeBody(t *testing.T, rr *httptest.ResponseRecorder) map[string]any {
	t.Helper()
	var m map[string]any
	if err := json.Unmarshal(rr.Body.Bytes(), &m); err != nil {
		t.Fatalf("decode response body %q: %v", rr.Body.String(), err)
	}
	return m
}

// --- dnsRecordsGet -----------------------------------------------------------

func TestDNSRecordsGet_DefaultLimit(t *testing.T) {
	var gotLimit string
	calls := 0
	d, closeSrv := newTestDeps(t, func(w http.ResponseWriter, r *http.Request) {
		calls++
		gotLimit = r.URL.Query().Get("_limit")
		w.Write([]byte(`{"results":[]}`))
	})
	defer closeSrv()

	req := httptest.NewRequest("GET", "/api/dns/records?zone=example.com", nil)
	rr := httptest.NewRecorder()
	d.dnsRecordsGet(rr, req)

	if rr.Code != 200 {
		t.Fatalf("status = %d, want 200; body=%s", rr.Code, rr.Body.String())
	}
	// Default is 200; the single upstream fetch always asks for limit+1 = 201.
	if gotLimit != "201" {
		t.Fatalf("upstream _limit = %q, want 201 (default 200 + 1 for truncation probe)", gotLimit)
	}
	if calls != 1 {
		t.Fatalf("upstream calls = %d, want exactly 1", calls)
	}
}

func TestDNSRecordsGet_LimitValidation(t *testing.T) {
	d, closeSrv := newTestDeps(t, func(w http.ResponseWriter, r *http.Request) {
		w.Write([]byte(`{"results":[]}`))
	})
	defer closeSrv()

	bad := []string{"abc", "0", "-5", "5000", "1000"}
	for _, v := range bad {
		req := httptest.NewRequest("GET", "/api/dns/records?zone=example.com&_limit="+v, nil)
		rr := httptest.NewRecorder()
		d.dnsRecordsGet(rr, req)
		if rr.Code != 400 {
			t.Fatalf("_limit=%s: status = %d, want 400; body=%s", v, rr.Code, rr.Body.String())
		}
		body := decodeBody(t, rr)
		if body["error"] != "_limit must be an integer between 1 and 999" {
			t.Fatalf("_limit=%s: error = %v, want the validation message", v, body["error"])
		}
	}

	req := httptest.NewRequest("GET", "/api/dns/records?zone=example.com&_limit=1", nil)
	rr := httptest.NewRecorder()
	d.dnsRecordsGet(rr, req)
	if rr.Code != 200 {
		t.Fatalf("_limit=1: status = %d, want 200; body=%s", rr.Code, rr.Body.String())
	}

	req = httptest.NewRequest("GET", "/api/dns/records?zone=example.com&_limit=999", nil)
	rr = httptest.NewRecorder()
	d.dnsRecordsGet(rr, req)
	if rr.Code != 200 {
		t.Fatalf("_limit=999: status = %d, want 200; body=%s", rr.Code, rr.Body.String())
	}
}

func TestDNSRecordsGet_UpstreamErrorIs502NotEmptySuccess(t *testing.T) {
	d, closeSrv := newTestDeps(t, func(w http.ResponseWriter, r *http.Request) {
		w.WriteHeader(500)
		w.Write([]byte(`{"error":"boom"}`))
	})
	defer closeSrv()

	req := httptest.NewRequest("GET", "/api/dns/records?zone=example.com", nil)
	rr := httptest.NewRecorder()
	d.dnsRecordsGet(rr, req)

	if rr.Code != 502 {
		t.Fatalf("status = %d, want 502 (upstream 500 must NOT become a 200 empty list); body=%s", rr.Code, rr.Body.String())
	}
	body := decodeBody(t, rr)
	if _, has := body["records"]; has {
		t.Fatalf("body has 'records' key on upstream failure, want error-only response: %v", body)
	}
	if body["error"] != "Infoblox request failed" {
		t.Fatalf("error = %v, want 'Infoblox request failed'", body["error"])
	}
}

// TestDNSRecordsGet_UpstreamErrorIssuesExactlyOneRequest is the regression
// test for the double-fetch-on-failure bug: writeUpstreamError used to
// re-issue the identical request via GetStrict to recover the typed error,
// doubling load on an already-failing upstream. pagedFetch must derive the
// 502 body from the single GetPageStrict call it already made.
func TestDNSRecordsGet_UpstreamErrorIssuesExactlyOneRequest(t *testing.T) {
	calls := 0
	d, closeSrv := newTestDeps(t, func(w http.ResponseWriter, r *http.Request) {
		calls++
		w.WriteHeader(500)
		w.Write([]byte(`{"error":"boom"}`))
	})
	defer closeSrv()

	req := httptest.NewRequest("GET", "/api/dns/records?zone=example.com", nil)
	rr := httptest.NewRecorder()
	d.dnsRecordsGet(rr, req)

	if rr.Code != 502 {
		t.Fatalf("status = %d, want 502; body=%s", rr.Code, rr.Body.String())
	}
	// 2, not 1: a failed read is asked once more on purpose (rest.doGet). A
	// re-fetch to recover the error would make it 4.
	if calls != 2 {
		t.Fatalf("upstream calls = %d, want exactly 2 (one retry, no re-fetch to recover the error)", calls)
	}
}

func TestDNSRecordsGet_WithTotal(t *testing.T) {
	var gotLimit string
	calls := 0
	d, closeSrv := newTestDeps(t, func(w http.ResponseWriter, r *http.Request) {
		calls++
		gotLimit = r.URL.Query().Get("_limit")
		w.Write([]byte(`{"results":[{"id":"1","name_in_zone":"a","type":"A","ttl":300,"dns_rdata":{},"comment":"","disabled":false}],"total_count":42}`))
	})
	defer closeSrv()

	req := httptest.NewRequest("GET", "/api/dns/records?zone=example.com&_limit=5", nil)
	rr := httptest.NewRecorder()
	d.dnsRecordsGet(rr, req)

	if rr.Code != 200 {
		t.Fatalf("status = %d, want 200; body=%s", rr.Code, rr.Body.String())
	}
	if gotLimit != "6" {
		t.Fatalf("upstream _limit = %q, want 6 (single fetch always requests limit+1)", gotLimit)
	}
	if calls != 1 {
		t.Fatalf("upstream calls = %d, want exactly 1", calls)
	}
	body := decodeBody(t, rr)
	if total, ok := body["total"].(float64); !ok || int(total) != 42 {
		t.Fatalf("total = %v, want 42", body["total"])
	}
	if limit, ok := body["limit"].(float64); !ok || int(limit) != 5 {
		t.Fatalf("limit = %v, want 5", body["limit"])
	}
	if _, has := body["truncated"]; has {
		t.Fatalf("truncated key present when a total was found, want it omitted: %v", body)
	}
	records, ok := body["records"].([]any)
	if !ok || len(records) != 1 {
		t.Fatalf("records = %v, want 1 row", body["records"])
	}
	row := records[0].(map[string]any)
	for _, k := range []string{"id", "name_in_zone", "type", "ttl", "dns_rdata", "comment", "disabled"} {
		if _, has := row[k]; !has {
			t.Fatalf("record row missing key %q: %v", k, row)
		}
	}
}

func TestDNSRecordsGet_NoTotalTruncated(t *testing.T) {
	d, closeSrv := newTestDeps(t, func(w http.ResponseWriter, r *http.Request) {
		// Serves 3 rows regardless of the requested _limit: the first
		// (no-total) probe fetch asks for limit+1=3, gets 3 back -> truncated.
		rows := `{"id":"1","name_in_zone":"a","type":"A","ttl":1,"dns_rdata":{},"comment":"","disabled":false}`
		w.Write([]byte(`{"results":[` + rows + `,` + rows + `,` + rows + `]}`))
	})
	defer closeSrv()

	req := httptest.NewRequest("GET", "/api/dns/records?zone=example.com&_limit=2", nil)
	rr := httptest.NewRecorder()
	d.dnsRecordsGet(rr, req)

	body := decodeBody(t, rr)
	if body["truncated"] != true {
		t.Fatalf("truncated = %v, want true", body["truncated"])
	}
	records := body["records"].([]any)
	if len(records) != 2 {
		t.Fatalf("records = %d rows, want exactly 2 (the requested limit, extra probe row dropped)", len(records))
	}
	if _, has := body["total"]; has {
		t.Fatalf("total present when none was found upstream, want it omitted (never invent a total): %v", body)
	}
}

func TestDNSRecordsGet_NoTotalNotTruncated(t *testing.T) {
	d, closeSrv := newTestDeps(t, func(w http.ResponseWriter, r *http.Request) {
		row := `{"id":"1","name_in_zone":"a","type":"A","ttl":1,"dns_rdata":{},"comment":"","disabled":false}`
		w.Write([]byte(`{"results":[` + row + `]}`))
	})
	defer closeSrv()

	req := httptest.NewRequest("GET", "/api/dns/records?zone=example.com&_limit=2", nil)
	rr := httptest.NewRecorder()
	d.dnsRecordsGet(rr, req)

	body := decodeBody(t, rr)
	if body["truncated"] != false {
		t.Fatalf("truncated = %v, want false", body["truncated"])
	}
	records := body["records"].([]any)
	if len(records) != 1 {
		t.Fatalf("records = %d rows, want 1", len(records))
	}
}

func TestDNSRecordsGet_CountKeyIsNotTrusted(t *testing.T) {
	// "count" alone is not a recognized total key (it commonly means "rows in
	// this page", not the collection total) -> falls back to truncated.
	calls := 0
	d, closeSrv := newTestDeps(t, func(w http.ResponseWriter, r *http.Request) {
		calls++
		row := `{"id":"1","name_in_zone":"a","type":"A","ttl":1,"dns_rdata":{},"comment":"","disabled":false}`
		w.Write([]byte(`{"results":[` + row + `,` + row + `,` + row + `],"count":3}`))
	})
	defer closeSrv()

	req := httptest.NewRequest("GET", "/api/dns/records?zone=example.com&_limit=2", nil)
	rr := httptest.NewRecorder()
	d.dnsRecordsGet(rr, req)

	body := decodeBody(t, rr)
	if _, has := body["total"]; has {
		t.Fatalf("total present from a bare 'count' key, want it rejected: %v", body)
	}
	if body["truncated"] != true {
		t.Fatalf("truncated = %v, want true (fell back since 'count' isn't trusted)", body["truncated"])
	}
	if calls != 1 {
		t.Fatalf("upstream calls = %d, want exactly 1", calls)
	}
}

func TestDNSRecordsGet_TotalSmallerThanRowsIsRejected(t *testing.T) {
	// A candidate total less than the rows actually returned is definitionally
	// not a collection total -> rejected, falls back to truncated.
	d, closeSrv := newTestDeps(t, func(w http.ResponseWriter, r *http.Request) {
		row := `{"id":"1","name_in_zone":"a","type":"A","ttl":1,"dns_rdata":{},"comment":"","disabled":false}`
		w.Write([]byte(`{"results":[` + row + `,` + row + `,` + row + `],"total_count":1}`))
	})
	defer closeSrv()

	req := httptest.NewRequest("GET", "/api/dns/records?zone=example.com&_limit=2", nil)
	rr := httptest.NewRecorder()
	d.dnsRecordsGet(rr, req)

	body := decodeBody(t, rr)
	if _, has := body["total"]; has {
		t.Fatalf("total present despite total_count(1) < rows returned(3), want it rejected: %v", body)
	}
	if body["truncated"] != true {
		t.Fatalf("truncated = %v, want true", body["truncated"])
	}
}

// --- ipamAddressesGet ---------------------------------------------------------

func TestIPAMAddressesGet_DefaultLimit(t *testing.T) {
	var gotLimit string
	calls := 0
	d, closeSrv := newTestDeps(t, func(w http.ResponseWriter, r *http.Request) {
		calls++
		gotLimit = r.URL.Query().Get("_limit")
		w.Write([]byte(`{"results":[]}`))
	})
	defer closeSrv()

	req := httptest.NewRequest("GET", "/api/ipam/addresses?subnet=abc", nil)
	rr := httptest.NewRecorder()
	d.ipamAddressesGet(rr, req)

	if rr.Code != 200 {
		t.Fatalf("status = %d, want 200; body=%s", rr.Code, rr.Body.String())
	}
	if gotLimit != "201" {
		t.Fatalf("upstream _limit = %q, want 201", gotLimit)
	}
	if calls != 1 {
		t.Fatalf("upstream calls = %d, want exactly 1", calls)
	}
}

func TestIPAMAddressesGet_LimitValidation(t *testing.T) {
	d, closeSrv := newTestDeps(t, func(w http.ResponseWriter, r *http.Request) {
		w.Write([]byte(`{"results":[]}`))
	})
	defer closeSrv()

	bad := []string{"abc", "0", "-5", "5000", "1000"}
	for _, v := range bad {
		req := httptest.NewRequest("GET", "/api/ipam/addresses?subnet=abc&_limit="+v, nil)
		rr := httptest.NewRecorder()
		d.ipamAddressesGet(rr, req)
		if rr.Code != 400 {
			t.Fatalf("_limit=%s: status = %d, want 400; body=%s", v, rr.Code, rr.Body.String())
		}
		body := decodeBody(t, rr)
		if body["error"] != "_limit must be an integer between 1 and 999" {
			t.Fatalf("_limit=%s: error = %v, want the validation message", v, body["error"])
		}
	}

	req := httptest.NewRequest("GET", "/api/ipam/addresses?subnet=abc&_limit=1", nil)
	rr := httptest.NewRecorder()
	d.ipamAddressesGet(rr, req)
	if rr.Code != 200 {
		t.Fatalf("_limit=1: status = %d, want 200; body=%s", rr.Code, rr.Body.String())
	}

	req = httptest.NewRequest("GET", "/api/ipam/addresses?subnet=abc&_limit=999", nil)
	rr = httptest.NewRecorder()
	d.ipamAddressesGet(rr, req)
	if rr.Code != 200 {
		t.Fatalf("_limit=999: status = %d, want 200; body=%s", rr.Code, rr.Body.String())
	}
}

func TestIPAMAddressesGet_UpstreamErrorIs502NotEmptySuccess(t *testing.T) {
	d, closeSrv := newTestDeps(t, func(w http.ResponseWriter, r *http.Request) {
		w.WriteHeader(500)
		w.Write([]byte(`{"error":"boom"}`))
	})
	defer closeSrv()

	req := httptest.NewRequest("GET", "/api/ipam/addresses?subnet=abc", nil)
	rr := httptest.NewRecorder()
	d.ipamAddressesGet(rr, req)

	if rr.Code != 502 {
		t.Fatalf("status = %d, want 502; body=%s", rr.Code, rr.Body.String())
	}
	body := decodeBody(t, rr)
	if _, has := body["addresses"]; has {
		t.Fatalf("body has 'addresses' key on upstream failure: %v", body)
	}
}

func TestIPAMAddressesGet_WithTotal(t *testing.T) {
	d, closeSrv := newTestDeps(t, func(w http.ResponseWriter, r *http.Request) {
		w.Write([]byte(`{"results":[{"id":"1","address":"10.0.0.1","name":"host1","comment":"","state":"used"}],"page_info":{"total_size":7}}`))
	})
	defer closeSrv()

	req := httptest.NewRequest("GET", "/api/ipam/addresses?subnet=abc&_limit=10", nil)
	rr := httptest.NewRecorder()
	d.ipamAddressesGet(rr, req)

	body := decodeBody(t, rr)
	if total, ok := body["total"].(float64); !ok || int(total) != 7 {
		t.Fatalf("total = %v, want 7 (from nested page_info)", body["total"])
	}
	if _, has := body["truncated"]; has {
		t.Fatalf("truncated present with a total found: %v", body)
	}
	addrs := body["addresses"].([]any)
	row := addrs[0].(map[string]any)
	for _, k := range []string{"id", "address", "name", "comment", "state"} {
		if _, has := row[k]; !has {
			t.Fatalf("address row missing key %q: %v", k, row)
		}
	}
}

func TestIPAMAddressesGet_NoTotalTruncated(t *testing.T) {
	d, closeSrv := newTestDeps(t, func(w http.ResponseWriter, r *http.Request) {
		row := `{"id":"1","address":"10.0.0.1","name":"h","comment":"","state":"used"}`
		w.Write([]byte(`{"results":[` + strings.Join([]string{row, row, row}, ",") + `]}`))
	})
	defer closeSrv()

	req := httptest.NewRequest("GET", "/api/ipam/addresses?subnet=abc&_limit=2", nil)
	rr := httptest.NewRecorder()
	d.ipamAddressesGet(rr, req)

	body := decodeBody(t, rr)
	if body["truncated"] != true {
		t.Fatalf("truncated = %v, want true", body["truncated"])
	}
	addrs := body["addresses"].([]any)
	if len(addrs) != 2 {
		t.Fatalf("addresses = %d rows, want 2", len(addrs))
	}
}

func TestIPAMAddressesGet_NoTotalNotTruncated(t *testing.T) {
	calls := 0
	d, closeSrv := newTestDeps(t, func(w http.ResponseWriter, r *http.Request) {
		calls++
		row := `{"id":"1","address":"10.0.0.1","name":"h","comment":"","state":"used"}`
		w.Write([]byte(`{"results":[` + row + `]}`))
	})
	defer closeSrv()

	req := httptest.NewRequest("GET", "/api/ipam/addresses?subnet=abc&_limit=2", nil)
	rr := httptest.NewRecorder()
	d.ipamAddressesGet(rr, req)

	body := decodeBody(t, rr)
	if body["truncated"] != false {
		t.Fatalf("truncated = %v, want false", body["truncated"])
	}
	if calls != 1 {
		t.Fatalf("upstream calls = %d, want exactly 1", calls)
	}
}

func TestIPAMAddressesGet_CountKeyIsNotTrusted(t *testing.T) {
	// "count" alone is not a recognized total key -> falls back to truncated.
	d, closeSrv := newTestDeps(t, func(w http.ResponseWriter, r *http.Request) {
		row := `{"id":"1","address":"10.0.0.1","name":"h","comment":"","state":"used"}`
		w.Write([]byte(`{"results":[` + strings.Join([]string{row, row, row}, ",") + `],"count":3}`))
	})
	defer closeSrv()

	req := httptest.NewRequest("GET", "/api/ipam/addresses?subnet=abc&_limit=2", nil)
	rr := httptest.NewRecorder()
	d.ipamAddressesGet(rr, req)

	body := decodeBody(t, rr)
	if _, has := body["total"]; has {
		t.Fatalf("total present from a bare 'count' key, want it rejected: %v", body)
	}
	if body["truncated"] != true {
		t.Fatalf("truncated = %v, want true", body["truncated"])
	}
}

// TestIPAMAddressesGet_UpstreamErrorIssuesExactlyOneRequest mirrors the DNS
// records regression test above for the ipamAddressesGet handler.
func TestIPAMAddressesGet_UpstreamErrorIssuesExactlyOneRequest(t *testing.T) {
	calls := 0
	d, closeSrv := newTestDeps(t, func(w http.ResponseWriter, r *http.Request) {
		calls++
		w.WriteHeader(500)
		w.Write([]byte(`{"error":"boom"}`))
	})
	defer closeSrv()

	req := httptest.NewRequest("GET", "/api/ipam/addresses?subnet=abc", nil)
	rr := httptest.NewRecorder()
	d.ipamAddressesGet(rr, req)

	if rr.Code != 502 {
		t.Fatalf("status = %d, want 502; body=%s", rr.Code, rr.Body.String())
	}
	// 2, not 1: a failed read is asked once more on purpose (rest.doGet). A
	// re-fetch to recover the error would make it 4.
	if calls != 2 {
		t.Fatalf("upstream calls = %d, want exactly 2 (one retry, no re-fetch to recover the error)", calls)
	}
}

func TestIPAMAddressesGet_UpstreamErrorMessageSurfaced(t *testing.T) {
	d, closeSrv := newTestDeps(t, func(w http.ResponseWriter, r *http.Request) {
		w.WriteHeader(400)
		w.Write([]byte(`{"error":"bad filter syntax"}`))
	})
	defer closeSrv()

	req := httptest.NewRequest("GET", "/api/ipam/addresses?subnet=abc", nil)
	rr := httptest.NewRecorder()
	d.ipamAddressesGet(rr, req)

	if rr.Code != 502 {
		t.Fatalf("status = %d, want 502; body=%s", rr.Code, rr.Body.String())
	}
	body := decodeBody(t, rr)
	if body["upstream"] != "bad filter syntax" {
		t.Fatalf(`upstream = %v, want "bad filter syntax"`, body["upstream"])
	}
	if status, ok := body["status"].(float64); !ok || int(status) != 400 {
		t.Fatalf("status field = %v, want 400", body["status"])
	}
}

func TestIPAMAddressesGet_UpstreamErrorUnrecognisedShapeOmitsField(t *testing.T) {
	d, closeSrv := newTestDeps(t, func(w http.ResponseWriter, r *http.Request) {
		w.WriteHeader(400)
		w.Write([]byte(`{"reason_code":"E1234","context":{"foo":"bar"}}`))
	})
	defer closeSrv()

	req := httptest.NewRequest("GET", "/api/ipam/addresses?subnet=abc", nil)
	rr := httptest.NewRecorder()
	d.ipamAddressesGet(rr, req)

	body := decodeBody(t, rr)
	if _, has := body["upstream"]; has {
		t.Fatalf("upstream key present for an unrecognised body shape, want omitted: %v", body)
	}
}

func TestIPAMAddressesGet_UpstreamErrorMessageTruncated(t *testing.T) {
	long := strings.Repeat("x", 300)
	d, closeSrv := newTestDeps(t, func(w http.ResponseWriter, r *http.Request) {
		w.WriteHeader(400)
		w.Write([]byte(`{"error":"` + long + `"}`))
	})
	defer closeSrv()

	req := httptest.NewRequest("GET", "/api/ipam/addresses?subnet=abc", nil)
	rr := httptest.NewRecorder()
	d.ipamAddressesGet(rr, req)

	body := decodeBody(t, rr)
	got, ok := body["upstream"].(string)
	if !ok {
		t.Fatalf("upstream = %v, want a string", body["upstream"])
	}
	if len(got) != 200 {
		t.Fatalf("upstream length = %d, want truncated to 200", len(got))
	}
}

func TestIPAMAddressesGet_RawUpstreamBodyNeverInResponse(t *testing.T) {
	const marker = "TOTALLY-DISTINCTIVE-UPSTREAM-MARKER-XYZ"
	d, closeSrv := newTestDeps(t, func(w http.ResponseWriter, r *http.Request) {
		w.WriteHeader(400)
		w.Write([]byte(`{"error":"bad filter","debug":"` + marker + `","stack":"internal trace ` + marker + `"}`))
	})
	defer closeSrv()

	req := httptest.NewRequest("GET", "/api/ipam/addresses?subnet=abc", nil)
	rr := httptest.NewRecorder()
	d.ipamAddressesGet(rr, req)

	if strings.Contains(rr.Body.String(), marker) {
		t.Fatalf("raw upstream body leaked into HTTP response: %s", rr.Body.String())
	}
}

func TestIPAMAddressesGet_SuccessShapeUnchanged(t *testing.T) {
	d, closeSrv := newTestDeps(t, func(w http.ResponseWriter, r *http.Request) {
		w.Write([]byte(`{"results":[{"id":"1","address":"10.0.0.1","name":"host1","comment":"","state":"used"}],"total_count":1}`))
	})
	defer closeSrv()

	req := httptest.NewRequest("GET", "/api/ipam/addresses?subnet=abc&_limit=5", nil)
	rr := httptest.NewRecorder()
	d.ipamAddressesGet(rr, req)

	if rr.Code != 200 {
		t.Fatalf("status = %d, want 200; body=%s", rr.Code, rr.Body.String())
	}
	body := decodeBody(t, rr)
	wantKeys := map[string]bool{"addresses": true, "total": true, "limit": true}
	for k := range body {
		if !wantKeys[k] {
			t.Fatalf("unexpected key %q in success response, want only addresses/total/limit: %v", k, body)
		}
	}
	for k := range wantKeys {
		if _, has := body[k]; !has {
			t.Fatalf("missing expected key %q: %v", k, body)
		}
	}
	if _, has := body["upstream"]; has {
		t.Fatalf("upstream key present on a successful response: %v", body)
	}
	if _, has := body["error"]; has {
		t.Fatalf("error key present on a successful response: %v", body)
	}
}

// TestIPAMAddressesGet_FilterFieldIsParent pins the corrected upstream filter
// field (empirically confirmed against live CSP: "subnet" 400s with "Unknown
// field: subnet"; "parent" returns 200 with real rows) so a future edit can't
// silently regress it back to the broken field.
func TestIPAMAddressesGet_FilterFieldIsParent(t *testing.T) {
	var gotFilter string
	d, closeSrv := newTestDeps(t, func(w http.ResponseWriter, r *http.Request) {
		gotFilter = r.URL.Query().Get("_filter")
		w.Write([]byte(`{"results":[]}`))
	})
	defer closeSrv()

	req := httptest.NewRequest("GET", "/api/ipam/addresses?subnet=abc", nil)
	rr := httptest.NewRecorder()
	d.ipamAddressesGet(rr, req)

	if rr.Code != 200 {
		t.Fatalf("status = %d, want 200; body=%s", rr.Code, rr.Body.String())
	}
	want := `parent=="abc"`
	if gotFilter != want {
		t.Fatalf("_filter = %q, want %q (upstream field must be 'parent', not 'subnet')", gotFilter, want)
	}
}

// --- extractUpstreamMessage array error shapes --------------------------------

// TestIPAMAddressesGet_UpstreamArrayErrorShapeSurfaced covers CSP's actual
// error shape for a bad filter: {"error":[{"message":"..."}]}, an ARRAY of
// objects rather than a single object or string. Before this fix the
// extractor only handled a top-level string or one level down inside an
// object, so this shape found nothing and the 502 body omitted "upstream"
// entirely — the reason the real cause had to be dug out of the server log.
func TestIPAMAddressesGet_UpstreamArrayErrorShapeSurfaced(t *testing.T) {
	d, closeSrv := newTestDeps(t, func(w http.ResponseWriter, r *http.Request) {
		w.WriteHeader(400)
		w.Write([]byte(`{"error":[{"message":"Unknown field: subnet"}]}`))
	})
	defer closeSrv()

	req := httptest.NewRequest("GET", "/api/ipam/addresses?subnet=abc", nil)
	rr := httptest.NewRecorder()
	d.ipamAddressesGet(rr, req)

	if rr.Code != 502 {
		t.Fatalf("status = %d, want 502; body=%s", rr.Code, rr.Body.String())
	}
	body := decodeBody(t, rr)
	if body["upstream"] != "Unknown field: subnet" {
		t.Fatalf(`upstream = %v, want "Unknown field: subnet"`, body["upstream"])
	}
}

// TestIPAMAddressesGet_UpstreamErrorsArrayVariantSurfaced covers the plural
// "errors" key variant of the same array shape.
func TestIPAMAddressesGet_UpstreamErrorsArrayVariantSurfaced(t *testing.T) {
	d, closeSrv := newTestDeps(t, func(w http.ResponseWriter, r *http.Request) {
		w.WriteHeader(400)
		w.Write([]byte(`{"errors":[{"message":"Unknown field: subnet"}]}`))
	})
	defer closeSrv()

	req := httptest.NewRequest("GET", "/api/ipam/addresses?subnet=abc", nil)
	rr := httptest.NewRecorder()
	d.ipamAddressesGet(rr, req)

	if rr.Code != 502 {
		t.Fatalf("status = %d, want 502; body=%s", rr.Code, rr.Body.String())
	}
	body := decodeBody(t, rr)
	if body["upstream"] != "Unknown field: subnet" {
		t.Fatalf(`upstream = %v, want "Unknown field: subnet"`, body["upstream"])
	}
}

// TestIPAMAddressesGet_UpstreamArrayErrorNonObjectFirstElementOmitsField
// covers an array whose first element is not an object (e.g. a bare string) —
// it must be treated as unrecognised and omit "upstream" rather than panic on
// the failed type assertion.
func TestIPAMAddressesGet_UpstreamArrayErrorNonObjectFirstElementOmitsField(t *testing.T) {
	d, closeSrv := newTestDeps(t, func(w http.ResponseWriter, r *http.Request) {
		w.WriteHeader(400)
		w.Write([]byte(`{"error":["Unknown field: subnet"]}`))
	})
	defer closeSrv()

	req := httptest.NewRequest("GET", "/api/ipam/addresses?subnet=abc", nil)
	rr := httptest.NewRecorder()
	d.ipamAddressesGet(rr, req)

	if rr.Code != 502 {
		t.Fatalf("status = %d, want 502; body=%s", rr.Code, rr.Body.String())
	}
	body := decodeBody(t, rr)
	if _, has := body["upstream"]; has {
		t.Fatalf("upstream key present for a non-object first array element, want omitted: %v", body)
	}
}

// TestIPAMAddressesGet_IsTotalSizeNeededParamSent pins that pagedFetch asks
// CSP for the authoritative total (the fix for the "CSP never returns a
// total" mistake — it does, but only when asked).
func TestIPAMAddressesGet_IsTotalSizeNeededParamSent(t *testing.T) {
	var got string
	d, closeSrv := newTestDeps(t, func(w http.ResponseWriter, r *http.Request) {
		got = r.URL.Query().Get("_is_total_size_needed")
		w.Write([]byte(`{"results":[]}`))
	})
	defer closeSrv()

	req := httptest.NewRequest("GET", "/api/ipam/addresses?subnet=abc", nil)
	rr := httptest.NewRecorder()
	d.ipamAddressesGet(rr, req)

	if rr.Code != 200 {
		t.Fatalf("status = %d, want 200; body=%s", rr.Code, rr.Body.String())
	}
	if got != "true" {
		t.Fatalf("_is_total_size_needed = %q, want %q", got, "true")
	}
}

// TestIPAMAddressesGet_PageTotalSizeString covers the real CSP shape:
// page.total_size as a STRING (see pageTotalSize in
// internal/dashboard/ai_tools.go). A total found here must suppress
// truncated entirely, and must come from exactly one upstream request.
func TestIPAMAddressesGet_PageTotalSizeString(t *testing.T) {
	calls := 0
	d, closeSrv := newTestDeps(t, func(w http.ResponseWriter, r *http.Request) {
		calls++
		row := `{"id":"1","address":"10.0.0.1","name":"h","comment":"","state":"used"}`
		w.Write([]byte(`{"results":[` + row + `],"page":{"total_size":"4210"}}`))
	})
	defer closeSrv()

	req := httptest.NewRequest("GET", "/api/ipam/addresses?subnet=abc&_limit=5", nil)
	rr := httptest.NewRecorder()
	d.ipamAddressesGet(rr, req)

	if rr.Code != 200 {
		t.Fatalf("status = %d, want 200; body=%s", rr.Code, rr.Body.String())
	}
	if calls != 1 {
		t.Fatalf("upstream calls = %d, want exactly 1", calls)
	}
	body := decodeBody(t, rr)
	if total, ok := body["total"].(float64); !ok || int(total) != 4210 {
		t.Fatalf("total = %v, want 4210", body["total"])
	}
	if _, has := body["truncated"]; has {
		t.Fatalf("truncated present when page.total_size gave an authoritative total: %v", body)
	}
}

// TestIPAMAddressesGet_PageTotalSizeJunkFallsBackToTruncated covers
// page.total_size present but not a usable integer ("abc", "-3") — each must
// be rejected and fall back to the truncated heuristic, never a bogus total.
// Note "0" is NOT junk — see
// TestIPAMAddressesGet_PageTotalSizeZeroIsAuthoritative below.
func TestIPAMAddressesGet_PageTotalSizeJunkFallsBackToTruncated(t *testing.T) {
	for _, junk := range []string{"abc", "-3"} {
		junk := junk
		t.Run(junk, func(t *testing.T) {
			d, closeSrv := newTestDeps(t, func(w http.ResponseWriter, r *http.Request) {
				row := `{"id":"1","address":"10.0.0.1","name":"h","comment":"","state":"used"}`
				w.Write([]byte(`{"results":[` + strings.Join([]string{row, row, row}, ",") + `],"page":{"total_size":"` + junk + `"}}`))
			})
			defer closeSrv()

			req := httptest.NewRequest("GET", "/api/ipam/addresses?subnet=abc&_limit=2", nil)
			rr := httptest.NewRecorder()
			d.ipamAddressesGet(rr, req)

			body := decodeBody(t, rr)
			if _, has := body["total"]; has {
				t.Fatalf("total_size=%q: total present, want rejected: %v", junk, body)
			}
			if body["truncated"] != true {
				t.Fatalf("total_size=%q: truncated = %v, want true", junk, body["truncated"])
			}
		})
	}
}

// TestIPAMAddressesGet_PageTotalSizeZeroIsAuthoritative covers the case the
// old junk-list test could not detect: a subnet that genuinely holds zero
// addresses. Upstream returns zero rows and page.total_size:"0" — that 0
// must be accepted as an authoritative total (0 >= 0 rows returned), not
// discarded to a bare {"truncated": false} response.
func TestIPAMAddressesGet_PageTotalSizeZeroIsAuthoritative(t *testing.T) {
	d, closeSrv := newTestDeps(t, func(w http.ResponseWriter, r *http.Request) {
		w.Write([]byte(`{"results":[],"page":{"total_size":"0"}}`))
	})
	defer closeSrv()

	req := httptest.NewRequest("GET", "/api/ipam/addresses?subnet=abc&_limit=5", nil)
	rr := httptest.NewRecorder()
	d.ipamAddressesGet(rr, req)

	if rr.Code != 200 {
		t.Fatalf("status = %d, want 200; body=%s", rr.Code, rr.Body.String())
	}
	body := decodeBody(t, rr)
	total, ok := body["total"]
	if !ok {
		t.Fatalf("total missing, want 0 present and authoritative: %v", body)
	}
	if n, ok := total.(float64); !ok || n != 0 {
		t.Fatalf("total = %v, want 0", total)
	}
	if _, has := body["truncated"]; has {
		t.Fatalf("truncated present when page.total_size gave an authoritative total: %v", body)
	}
}

// TestIPAMAddressesGet_PageTotalSizeStringSmallerThanRowsIsRejected mirrors
// TestIPAMAddressesGet_TotalSmallerThanRowsIsRejected for the string-shaped
// page.total_size field.
func TestIPAMAddressesGet_PageTotalSizeStringSmallerThanRowsIsRejected(t *testing.T) {
	d, closeSrv := newTestDeps(t, func(w http.ResponseWriter, r *http.Request) {
		row := `{"id":"1","address":"10.0.0.1","name":"h","comment":"","state":"used"}`
		w.Write([]byte(`{"results":[` + strings.Join([]string{row, row, row}, ",") + `],"page":{"total_size":"1"}}`))
	})
	defer closeSrv()

	req := httptest.NewRequest("GET", "/api/ipam/addresses?subnet=abc&_limit=2", nil)
	rr := httptest.NewRecorder()
	d.ipamAddressesGet(rr, req)

	body := decodeBody(t, rr)
	if _, has := body["total"]; has {
		t.Fatalf("total present despite page.total_size(1) < rows returned(3), want it rejected: %v", body)
	}
	if body["truncated"] != true {
		t.Fatalf("truncated = %v, want true", body["truncated"])
	}
}

// --- ipamSpaces, ipamBlocks, dnsZones, ipamSubnets ---------------------------
//
// These four handlers were migrated from Rest.Get (which swallows any
// upstream error into an indistinguishable empty []any{}) to
// getStrictOrErr/GetStrict, closing the "dead read looks like an empty
// dropdown" bug. Each gets the same three-shape coverage as dnsRecordsGet /
// ipamAddressesGet above: upstream 500 -> 502 (not a 200 empty list),
// genuine empty result -> 200 empty list, and non-empty result -> exact key
// set pinned so a future edit can't silently change the response shape.

func TestIPAMSpaces_UpstreamErrorIs502NotEmptySuccess(t *testing.T) {
	d, closeSrv := newTestDeps(t, func(w http.ResponseWriter, r *http.Request) {
		w.WriteHeader(500)
		w.Write([]byte(`{"error":"boom"}`))
	})
	defer closeSrv()

	req := httptest.NewRequest("GET", "/api/ipam/spaces", nil)
	rr := httptest.NewRecorder()
	d.ipamSpaces(rr, req)

	if rr.Code != 502 {
		t.Fatalf("status = %d, want 502 (upstream 500 must NOT become a 200 empty list); body=%s", rr.Code, rr.Body.String())
	}
	body := decodeBody(t, rr)
	if _, has := body["spaces"]; has {
		t.Fatalf("body has 'spaces' key on upstream failure, want error-only response: %v", body)
	}
	if body["error"] != "Infoblox request failed" {
		t.Fatalf("error = %v, want 'Infoblox request failed'", body["error"])
	}
}

func TestIPAMSpaces_EmptyResultIs200EmptyList(t *testing.T) {
	d, closeSrv := newTestDeps(t, func(w http.ResponseWriter, r *http.Request) {
		w.Write([]byte(`{"results":[]}`))
	})
	defer closeSrv()

	req := httptest.NewRequest("GET", "/api/ipam/spaces", nil)
	rr := httptest.NewRecorder()
	d.ipamSpaces(rr, req)

	if rr.Code != 200 {
		t.Fatalf("status = %d, want 200 (a genuinely empty result is not an error); body=%s", rr.Code, rr.Body.String())
	}
	body := decodeBody(t, rr)
	spaces, ok := body["spaces"].([]any)
	if !ok || len(spaces) != 0 {
		t.Fatalf("spaces = %v, want an empty list", body["spaces"])
	}
}

func TestIPAMSpaces_SuccessShapeUnchanged(t *testing.T) {
	d, closeSrv := newTestDeps(t, func(w http.ResponseWriter, r *http.Request) {
		w.Write([]byte(`{"results":[{"id":"1","name":"default"}]}`))
	})
	defer closeSrv()

	req := httptest.NewRequest("GET", "/api/ipam/spaces", nil)
	rr := httptest.NewRecorder()
	d.ipamSpaces(rr, req)

	if rr.Code != 200 {
		t.Fatalf("status = %d, want 200; body=%s", rr.Code, rr.Body.String())
	}
	body := decodeBody(t, rr)
	wantKeys := map[string]bool{"spaces": true}
	for k := range body {
		if !wantKeys[k] {
			t.Fatalf("unexpected key %q in success response, want only spaces: %v", k, body)
		}
	}
	spaces := body["spaces"].([]any)
	if len(spaces) != 1 {
		t.Fatalf("spaces = %v, want 1 row", spaces)
	}
	row := spaces[0].(map[string]any)
	wantRowKeys := map[string]bool{"id": true, "name": true}
	for k := range row {
		if !wantRowKeys[k] {
			t.Fatalf("unexpected key %q in space row, want only id/name: %v", k, row)
		}
	}
	for k := range wantRowKeys {
		if _, has := row[k]; !has {
			t.Fatalf("space row missing key %q: %v", k, row)
		}
	}
}

func TestIPAMBlocks_UpstreamErrorIs502NotEmptySuccess(t *testing.T) {
	d, closeSrv := newTestDeps(t, func(w http.ResponseWriter, r *http.Request) {
		w.WriteHeader(500)
		w.Write([]byte(`{"error":"boom"}`))
	})
	defer closeSrv()

	req := httptest.NewRequest("GET", "/api/ipam/blocks", nil)
	rr := httptest.NewRecorder()
	d.ipamBlocks(rr, req)

	if rr.Code != 502 {
		t.Fatalf("status = %d, want 502; body=%s", rr.Code, rr.Body.String())
	}
	body := decodeBody(t, rr)
	if _, has := body["blocks"]; has {
		t.Fatalf("body has 'blocks' key on upstream failure: %v", body)
	}
}

func TestIPAMBlocks_EmptyResultIs200EmptyList(t *testing.T) {
	d, closeSrv := newTestDeps(t, func(w http.ResponseWriter, r *http.Request) {
		w.Write([]byte(`{"results":[]}`))
	})
	defer closeSrv()

	req := httptest.NewRequest("GET", "/api/ipam/blocks", nil)
	rr := httptest.NewRecorder()
	d.ipamBlocks(rr, req)

	if rr.Code != 200 {
		t.Fatalf("status = %d, want 200; body=%s", rr.Code, rr.Body.String())
	}
	body := decodeBody(t, rr)
	blocks, ok := body["blocks"].([]any)
	if !ok || len(blocks) != 0 {
		t.Fatalf("blocks = %v, want an empty list", body["blocks"])
	}
}

func TestIPAMBlocks_SuccessShapeUnchanged(t *testing.T) {
	d, closeSrv := newTestDeps(t, func(w http.ResponseWriter, r *http.Request) {
		w.Write([]byte(`{"results":[{"id":"1","address":"10.0.0.0","cidr":8,"name":"blk","tags":{}}]}`))
	})
	defer closeSrv()

	req := httptest.NewRequest("GET", "/api/ipam/blocks", nil)
	rr := httptest.NewRecorder()
	d.ipamBlocks(rr, req)

	if rr.Code != 200 {
		t.Fatalf("status = %d, want 200; body=%s", rr.Code, rr.Body.String())
	}
	body := decodeBody(t, rr)
	wantKeys := map[string]bool{"blocks": true}
	for k := range body {
		if !wantKeys[k] {
			t.Fatalf("unexpected key %q in success response, want only blocks: %v", k, body)
		}
	}
	blocks := body["blocks"].([]any)
	if len(blocks) != 1 {
		t.Fatalf("blocks = %v, want 1 row", blocks)
	}
	row := blocks[0].(map[string]any)
	wantRowKeys := map[string]bool{"id": true, "address": true, "cidr": true, "name": true, "tags": true}
	for k := range row {
		if !wantRowKeys[k] {
			t.Fatalf("unexpected key %q in block row, want only id/address/cidr/name/tags: %v", k, row)
		}
	}
	for k := range wantRowKeys {
		if _, has := row[k]; !has {
			t.Fatalf("block row missing key %q: %v", k, row)
		}
	}
}

func TestDNSZones_UpstreamErrorIs502NotEmptySuccess(t *testing.T) {
	// The views fetch runs first and fails -> 502, never a 200 with empty
	// views/zones lists.
	d, closeSrv := newTestDeps(t, func(w http.ResponseWriter, r *http.Request) {
		w.WriteHeader(500)
		w.Write([]byte(`{"error":"boom"}`))
	})
	defer closeSrv()

	req := httptest.NewRequest("GET", "/api/dns/zones", nil)
	rr := httptest.NewRecorder()
	d.dnsZones(rr, req)

	if rr.Code != 502 {
		t.Fatalf("status = %d, want 502 (upstream 500 must NOT become a 200 empty list); body=%s", rr.Code, rr.Body.String())
	}
	body := decodeBody(t, rr)
	if _, has := body["views"]; has {
		t.Fatalf("body has 'views' key on upstream failure: %v", body)
	}
	if _, has := body["zones"]; has {
		t.Fatalf("body has 'zones' key on upstream failure: %v", body)
	}
	if body["error"] != "Infoblox request failed" {
		t.Fatalf("error = %v, want 'Infoblox request failed'", body["error"])
	}
}

func TestDNSZones_ZonesFetchUpstreamErrorIs502(t *testing.T) {
	// views succeeds, the second (zones) fetch fails -> still 502, not a
	// 200 with an empty zones list.
	calls := 0
	d, closeSrv := newTestDeps(t, func(w http.ResponseWriter, r *http.Request) {
		calls++
		if strings.Contains(r.URL.Path, "auth_zone") {
			w.WriteHeader(500)
			w.Write([]byte(`{"error":"boom"}`))
			return
		}
		w.Write([]byte(`{"results":[]}`))
	})
	defer closeSrv()

	req := httptest.NewRequest("GET", "/api/dns/zones", nil)
	rr := httptest.NewRecorder()
	d.dnsZones(rr, req)

	if rr.Code != 502 {
		t.Fatalf("status = %d, want 502; body=%s", rr.Code, rr.Body.String())
	}
	// views, then zones asked twice (one retry by design, rest.doGet).
	if calls != 3 {
		t.Fatalf("upstream calls = %d, want exactly 3 (views, then zones and its one retry)", calls)
	}
}

func TestDNSZones_EmptyResultIs200EmptyLists(t *testing.T) {
	d, closeSrv := newTestDeps(t, func(w http.ResponseWriter, r *http.Request) {
		w.Write([]byte(`{"results":[]}`))
	})
	defer closeSrv()

	req := httptest.NewRequest("GET", "/api/dns/zones", nil)
	rr := httptest.NewRecorder()
	d.dnsZones(rr, req)

	if rr.Code != 200 {
		t.Fatalf("status = %d, want 200; body=%s", rr.Code, rr.Body.String())
	}
	body := decodeBody(t, rr)
	views, ok := body["views"].([]any)
	if !ok || len(views) != 0 {
		t.Fatalf("views = %v, want an empty list", body["views"])
	}
	zones, ok := body["zones"].([]any)
	if !ok || len(zones) != 0 {
		t.Fatalf("zones = %v, want an empty list", body["zones"])
	}
}

func TestDNSZones_SuccessShapeUnchanged(t *testing.T) {
	d, closeSrv := newTestDeps(t, func(w http.ResponseWriter, r *http.Request) {
		if strings.Contains(r.URL.Path, "auth_zone") {
			w.Write([]byte(`{"results":[{"id":"z1","fqdn":"example.com.","view":"v1"}]}`))
			return
		}
		w.Write([]byte(`{"results":[{"id":"v1","name":"default"}]}`))
	})
	defer closeSrv()

	req := httptest.NewRequest("GET", "/api/dns/zones", nil)
	rr := httptest.NewRecorder()
	d.dnsZones(rr, req)

	if rr.Code != 200 {
		t.Fatalf("status = %d, want 200; body=%s", rr.Code, rr.Body.String())
	}
	body := decodeBody(t, rr)
	wantKeys := map[string]bool{"views": true, "zones": true}
	for k := range body {
		if !wantKeys[k] {
			t.Fatalf("unexpected key %q in success response, want only views/zones: %v", k, body)
		}
	}
	views := body["views"].([]any)
	viewRow := views[0].(map[string]any)
	wantViewKeys := map[string]bool{"id": true, "name": true}
	for k := range viewRow {
		if !wantViewKeys[k] {
			t.Fatalf("unexpected key %q in view row: %v", k, viewRow)
		}
	}
	zones := body["zones"].([]any)
	zoneRow := zones[0].(map[string]any)
	wantZoneKeys := map[string]bool{"id": true, "fqdn": true, "view": true}
	for k := range zoneRow {
		if !wantZoneKeys[k] {
			t.Fatalf("unexpected key %q in zone row: %v", k, zoneRow)
		}
	}
	for k := range wantZoneKeys {
		if _, has := zoneRow[k]; !has {
			t.Fatalf("zone row missing key %q: %v", k, zoneRow)
		}
	}
}

func TestIPAMSubnets_UpstreamErrorIs502NotEmptySuccess(t *testing.T) {
	d, closeSrv := newTestDeps(t, func(w http.ResponseWriter, r *http.Request) {
		w.WriteHeader(500)
		w.Write([]byte(`{"error":"boom"}`))
	})
	defer closeSrv()

	req := httptest.NewRequest("GET", "/api/ipam/subnets", nil)
	rr := httptest.NewRecorder()
	d.ipamSubnets(rr, req)

	if rr.Code != 502 {
		t.Fatalf("status = %d, want 502; body=%s", rr.Code, rr.Body.String())
	}
	body := decodeBody(t, rr)
	if _, has := body["subnets"]; has {
		t.Fatalf("body has 'subnets' key on upstream failure: %v", body)
	}
	if body["error"] != "Infoblox request failed" {
		t.Fatalf("error = %v, want 'Infoblox request failed'", body["error"])
	}
}

func TestIPAMSubnets_EmptyResultIs200EmptyList(t *testing.T) {
	d, closeSrv := newTestDeps(t, func(w http.ResponseWriter, r *http.Request) {
		w.Write([]byte(`{"results":[]}`))
	})
	defer closeSrv()

	req := httptest.NewRequest("GET", "/api/ipam/subnets", nil)
	rr := httptest.NewRecorder()
	d.ipamSubnets(rr, req)

	if rr.Code != 200 {
		t.Fatalf("status = %d, want 200; body=%s", rr.Code, rr.Body.String())
	}
	body := decodeBody(t, rr)
	subnets, ok := body["subnets"].([]any)
	if !ok || len(subnets) != 0 {
		t.Fatalf("subnets = %v, want an empty list", body["subnets"])
	}
}

func TestIPAMSubnets_SuccessShapeUnchanged(t *testing.T) {
	d, closeSrv := newTestDeps(t, func(w http.ResponseWriter, r *http.Request) {
		w.Write([]byte(`{"results":[{"id":"1","address":"10.0.0.0","cidr":24,"name":"sn","utilization":{}}]}`))
	})
	defer closeSrv()

	req := httptest.NewRequest("GET", "/api/ipam/subnets", nil)
	rr := httptest.NewRecorder()
	d.ipamSubnets(rr, req)

	if rr.Code != 200 {
		t.Fatalf("status = %d, want 200; body=%s", rr.Code, rr.Body.String())
	}
	body := decodeBody(t, rr)
	wantKeys := map[string]bool{"subnets": true}
	for k := range body {
		if !wantKeys[k] {
			t.Fatalf("unexpected key %q in success response, want only subnets: %v", k, body)
		}
	}
	subnets := body["subnets"].([]any)
	if len(subnets) != 1 {
		t.Fatalf("subnets = %v, want 1 row", subnets)
	}
	row := subnets[0].(map[string]any)
	wantRowKeys := map[string]bool{"id": true, "address": true, "cidr": true, "name": true, "utilization": true}
	for k := range row {
		if !wantRowKeys[k] {
			t.Fatalf("unexpected key %q in subnet row, want only id/address/cidr/name/utilization: %v", k, row)
		}
	}
	for k := range wantRowKeys {
		if _, has := row[k]; !has {
			t.Fatalf("subnet row missing key %q: %v", k, row)
		}
	}
}

func TestIPAMSubnets_UpstreamErrorMessageSurfaced(t *testing.T) {
	d, closeSrv := newTestDeps(t, func(w http.ResponseWriter, r *http.Request) {
		w.WriteHeader(400)
		w.Write([]byte(`{"error":"bad filter syntax"}`))
	})
	defer closeSrv()

	req := httptest.NewRequest("GET", "/api/ipam/subnets", nil)
	rr := httptest.NewRecorder()
	d.ipamSubnets(rr, req)

	if rr.Code != 502 {
		t.Fatalf("status = %d, want 502; body=%s", rr.Code, rr.Body.String())
	}
	body := decodeBody(t, rr)
	if body["upstream"] != "bad filter syntax" {
		t.Fatalf(`upstream = %v, want "bad filter syntax"`, body["upstream"])
	}
	if status, ok := body["status"].(float64); !ok || int(status) != 400 {
		t.Fatalf("status field = %v, want 400", body["status"])
	}
}

func TestIPAMSpaces_UpstreamErrorIssuesExactlyOneRequest(t *testing.T) {
	calls := 0
	d, closeSrv := newTestDeps(t, func(w http.ResponseWriter, r *http.Request) {
		calls++
		w.WriteHeader(500)
		w.Write([]byte(`{"error":"boom"}`))
	})
	defer closeSrv()

	req := httptest.NewRequest("GET", "/api/ipam/spaces", nil)
	rr := httptest.NewRecorder()
	d.ipamSpaces(rr, req)

	if rr.Code != 502 {
		t.Fatalf("status = %d, want 502; body=%s", rr.Code, rr.Body.String())
	}
	// 2, not 1: a failed read is asked once more on purpose (rest.doGet). A
	// re-fetch to recover the error would make it 4.
	if calls != 2 {
		t.Fatalf("upstream calls = %d, want exactly 2 (one retry, no re-fetch to recover the error)", calls)
	}
}

func TestIPAMSubnets_TotalSmallerThanRowsIsRejected(t *testing.T) {
	// ipamSubnets is not paginated (no pagedFetch, no total/truncated
	// metadata) — a total_count field in the upstream body is simply not
	// part of its response shape at all, regardless of value. Pinning this
	// guards against ipamSubnets accidentally growing pagedFetch's
	// metadata keys via a future edit.
	d, closeSrv := newTestDeps(t, func(w http.ResponseWriter, r *http.Request) {
		w.Write([]byte(`{"results":[{"id":"1","address":"10.0.0.0","cidr":24,"name":"sn","utilization":{}}],"total_count":1}`))
	})
	defer closeSrv()

	req := httptest.NewRequest("GET", "/api/ipam/subnets", nil)
	rr := httptest.NewRecorder()
	d.ipamSubnets(rr, req)

	body := decodeBody(t, rr)
	if _, has := body["total"]; has {
		t.Fatalf("total present, want ipamSubnets response to have no pagination metadata at all: %v", body)
	}
	if _, has := body["truncated"]; has {
		t.Fatalf("truncated present, want ipamSubnets response to have no pagination metadata at all: %v", body)
	}
}

func TestIPAMAddressesGet_TotalSmallerThanRowsIsRejected(t *testing.T) {
	d, closeSrv := newTestDeps(t, func(w http.ResponseWriter, r *http.Request) {
		row := `{"id":"1","address":"10.0.0.1","name":"h","comment":"","state":"used"}`
		w.Write([]byte(`{"results":[` + strings.Join([]string{row, row, row}, ",") + `],"page_info":{"total_size":1}}`))
	})
	defer closeSrv()

	req := httptest.NewRequest("GET", "/api/ipam/addresses?subnet=abc&_limit=2", nil)
	rr := httptest.NewRecorder()
	d.ipamAddressesGet(rr, req)

	body := decodeBody(t, rr)
	if _, has := body["total"]; has {
		t.Fatalf("total present despite total_size(1) < rows returned(3), want it rejected: %v", body)
	}
	if body["truncated"] != true {
		t.Fatalf("truncated = %v, want true", body["truncated"])
	}
}

// --- search and Show more ----------------------------------------------------

// upstreamQuery runs one list request and returns the query the fake CSP saw.
func upstreamQuery(t *testing.T, handler func(*Deps) func(http.ResponseWriter, *http.Request), url string) (int, map[string]string) {
	t.Helper()
	got := map[string]string{}
	d, closeSrv := newTestDeps(t, func(w http.ResponseWriter, r *http.Request) {
		for k := range r.URL.Query() {
			got[k] = r.URL.Query().Get(k)
		}
		w.Write([]byte(`{"results":[]}`))
	})
	defer closeSrv()
	rr := httptest.NewRecorder()
	handler(d)(rr, httptest.NewRequest("GET", url, nil))
	return rr.Code, got
}

func records(d *Deps) func(http.ResponseWriter, *http.Request)   { return d.dnsRecordsGet }
func addresses(d *Deps) func(http.ResponseWriter, *http.Request) { return d.ipamAddressesGet }

func TestDNSRecordsGet_SearchMatchesNameOrValue(t *testing.T) {
	code, q := upstreamQuery(t, records, "/api/dns/records?zone=z1&q=web")
	if code != 200 {
		t.Fatalf("status = %d", code)
	}
	if !strings.Contains(q["_filter"], `(name_in_zone~"web" or dns_rdata~"web")`) {
		t.Fatalf("_filter = %q, want a name-or-value search", q["_filter"])
	}
}

// CSP's ~ is a regular expression and answers 500 to "(" (checked live), so
// anything outside the plain search characters is dropped before it is sent.
func TestDNSRecordsGet_SearchDropsRegexCharacters(t *testing.T) {
	_, q := upstreamQuery(t, records, `/api/dns/records?zone=z1&q=`+url.QueryEscape(`we(b)"* srv`))
	if !strings.Contains(q["_filter"], `name_in_zone~"web srv"`) {
		t.Fatalf("_filter = %q, want the term reduced to \"web srv\"", q["_filter"])
	}
}

func TestDNSRecordsGet_ShowMorePassesTheOffset(t *testing.T) {
	_, q := upstreamQuery(t, records, "/api/dns/records?zone=z1&_offset=200")
	if q["_offset"] != "200" {
		t.Fatalf("upstream _offset = %q, want 200", q["_offset"])
	}
	if code, _ := upstreamQuery(t, records, "/api/dns/records?zone=z1&_offset=-1"); code != 400 {
		t.Fatalf("a negative offset got %d, want 400", code)
	}
}

// A partial match on address answers 500 upstream (checked live), so a full
// IP matches exactly and anything else searches the comment.
func TestIPAMAddressesGet_SearchByIPOrComment(t *testing.T) {
	_, q := upstreamQuery(t, addresses, "/api/ipam/addresses?subnet=s1&q=10.1.2.37")
	if !strings.Contains(q["_filter"], `address=="10.1.2.37"`) {
		t.Fatalf("_filter = %q, want an exact address match", q["_filter"])
	}
	_, q = upstreamQuery(t, addresses, "/api/ipam/addresses?subnet=s1&q=printer")
	if !strings.Contains(q["_filter"], `comment~"printer"`) || strings.Contains(q["_filter"], "address") {
		t.Fatalf("_filter = %q, want a comment search only", q["_filter"])
	}
}

// The apex record has an empty name; re-reading it by name must still filter
// on that name, or a later-page apex record can't be re-checked.
func TestDNSRecordsGet_EmptyNameMeansTheApex(t *testing.T) {
	_, q := upstreamQuery(t, records, "/api/dns/records?zone=z1&name=&type=MX")
	if !strings.Contains(q["_filter"], `name_in_zone==""`) {
		t.Fatalf("_filter = %q, want name_in_zone==\"\"", q["_filter"])
	}
}

// Infoblox keeps who holds an address in "names", so the list reads it there.
func TestIPAMAddressesGet_NamesTheHolder(t *testing.T) {
	d, closeSrv := newTestDeps(t, func(w http.ResponseWriter, r *http.Request) {
		w.Write([]byte(`{"results":[{"id":"1","address":"10.0.0.1","names":[{"name":"printer-2f","type":"user"},{"name":"printer-2f","type":"dns"}]},{"id":"2","address":"10.0.0.2","names":[]}]}`))
	})
	defer closeSrv()
	rr := httptest.NewRecorder()
	d.ipamAddressesGet(rr, httptest.NewRequest("GET", "/api/ipam/addresses?subnet=abc", nil))
	rows, _ := decodeBody(t, rr)["addresses"].([]any)
	if len(rows) != 2 || getMap(rows[0])["name"] != "printer-2f" || getMap(rows[1])["name"] != "" {
		t.Fatalf("rows = %v, want the holder's name, then none", rows)
	}
}
