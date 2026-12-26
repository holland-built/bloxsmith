package dashboard

import (
	"encoding/json"
	"io"
	"net/http"
	"net/http/httptest"
	"reflect"
	"testing"

	"bloxsmith/internal/cache"
	"bloxsmith/internal/rest"
)

func TestSiteOfFoldsNamesIntoSitesAndSkipsInternalOnes(t *testing.T) {
	for in, want := range map[string]string{
		"www.example.com.":       "example.com",
		"mail.example.com":       "example.com",
		"a.b.example.com.":       "example.com",
		"Example.COM.":           "example.com",
		"dhcp-db.example.svc":    "",
		"noa.svc.cluster.local":  "",
		"app-infra-monitor.":     "",
		"4.3.2.10.in-addr.arpa.": "",
	} {
		got, ok := siteOf(in)
		if got != want || ok != (want != "") {
			t.Errorf("siteOf(%q) = %q %v, want %q", in, got, ok, want)
		}
	}
}

// The shape is the live one: counts as strings,
// names with a trailing dot.
func TestBusiestSitesSumsPerSiteBeforeTakingTheTop(t *testing.T) {
	calls := 0
	var asked map[string]any
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		calls++
		_ = json.Unmarshal([]byte(r.URL.Query().Get("query")), &asked)
		_, _ = io.WriteString(w, `{"result":{"data":[
			{"DnsActivityV1.qname":"dhcp-dhcp-db.example.svc.","DnsActivityV1.total_query_count":"1867258"},
			{"DnsActivityV1.qname":"shop.example.com.","DnsActivityV1.total_query_count":"500"},
			{"DnsActivityV1.qname":"www.example.com.","DnsActivityV1.total_query_count":"300"},
			{"DnsActivityV1.qname":"mail.example.com.","DnsActivityV1.total_query_count":"300"},
			{"DnsActivityV1.qname":"example.com.","DnsActivityV1.total_query_count":"100"}]}}`)
	}))
	t.Cleanup(srv.Close)
	s := &Service{Rest: rest.New(srv.URL, rest.NewAuth("k", nil)), Cache: cache.New()}
	res, err := s.BusiestSites(1)
	if err != nil {
		t.Fatal(err)
	}
	// All four public names count even when asking for just one site.
	if d := res["domains"].([]string); !reflect.DeepEqual(d, []string{"example.com"}) {
		t.Fatalf("domains = %v", d)
	}
	if q := res["queries"].([]int64); !reflect.DeepEqual(q, []int64{1200}) {
		t.Fatalf("queries = %v", q)
	}
	if res["total"] != 1 || res["names"] != 5 || res["estimate"] != false {
		t.Fatalf("res = %v", res)
	}
	if asked["limit"] != float64(busiestRows) || asMap(asSlice(asked["timeDimensions"])[0])["dateRange"] != "last 7 days" {
		t.Fatalf("query = %v", asked)
	}
	if _, err := s.BusiestSites(3); err != nil || calls != 1 {
		t.Fatalf("want one query reused, got %d", calls)
	}
	if _, err := s.BusiestSites(0); err == nil {
		t.Fatal("top 0 must be refused")
	}
}

func TestBusiestSitesSaysWhenInfobloxIsDown(t *testing.T) {
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) { w.WriteHeader(502) }))
	t.Cleanup(srv.Close)
	s := &Service{Rest: rest.New(srv.URL, rest.NewAuth("k", nil)), Cache: cache.New()}
	if _, err := s.BusiestSites(10); err == nil {
		t.Fatal("an outage must be an error, not an empty list")
	}
}

func TestNeverAddLeavesOutTheSiteAndAnythingItCovers(t *testing.T) {
	keep, left := NeverAdd(
		[]string{"google.com", "www.facebook.com", "facebook.com.au", "apple.com", "maps.apple.com"},
		[]string{"www.google.com", "Facebook.com."})
	// google.com would cover www.google.com; www.facebook.com is under facebook.com;
	// facebook.com.au is a different site.
	if !reflect.DeepEqual(keep, []string{"facebook.com.au", "apple.com", "maps.apple.com"}) ||
		!reflect.DeepEqual(left, []string{"google.com", "www.facebook.com"}) {
		t.Fatalf("keep %v left %v", keep, left)
	}
}

func TestBusiestContinueWaitNotCached(t *testing.T) {
	waiting := true
	s, _ := newRestTestService(t, func(w http.ResponseWriter, r *http.Request) {
		if waiting {
			_, _ = io.WriteString(w, `{"error":"Continue wait"}`)
		} else {
			_, _ = io.WriteString(w, `{"result":{"data":[{"DnsActivityV1.qname":"example.com","DnsActivityV1.total_query_count":"9"}]}}`)
		}
	})
	if _, err := s.BusiestSites(1); err == nil {
		t.Error("Continue wait returned success")
	}
	waiting = false
	got, err := s.BusiestSites(1)
	if err != nil || len(got["domains"].([]string)) != 1 {
		t.Fatalf("recovered query: %v, %v", got, err)
	}
}
