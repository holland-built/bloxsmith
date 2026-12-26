package dashboard

import (
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"net/http/httptest"
	"slices"
	"strings"
	"sync/atomic"
	"testing"

	"bloxsmith/internal/cache"
	"bloxsmith/internal/rest"
)

func TestInfoRankTopReturnsTheFirstNInRankOrder(t *testing.T) {
	calls := 0
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		calls++
		if r.URL.Path != "/tide/api/data/set/inforank" {
			t.Errorf("unexpected path %s", r.URL.Path)
		}
		_, _ = io.WriteString(w, `{"download_date":"2026-11-12T17:34:56Z","site":[{"domain":"a.example.com","rank":1},{"domain":"b.example.com","rank":2},{"domain":"c.example.com","rank":3}]}`)
	}))
	t.Cleanup(srv.Close)
	s := &Service{Rest: rest.New(srv.URL, rest.NewAuth("k", nil)), Cache: cache.New()}
	res, err := s.InfoRankTop(2)
	if err != nil {
		t.Fatal(err)
	}
	if d := res["domains"].([]string); len(d) != 2 || d[0] != "a.example.com" || d[1] != "b.example.com" {
		t.Fatalf("want the top 2 in order: %v", d)
	}
	if res["date"] != "2026-11-12T17:34:56Z" || res["total"] != 3 {
		t.Fatalf("want the list date and total: %v", res)
	}
	if _, err := s.InfoRankTop(3); err != nil || calls != 1 {
		t.Fatalf("the daily list should be fetched once and reused, got %d fetches", calls)
	}
	if _, err := s.InfoRankTop(0); err == nil {
		t.Fatal("top 0 must be refused")
	}
}

func TestCheckSitesAsksInBatchesOf100(t *testing.T) {
	var calls atomic.Int32
	s, _ := newRestTestService(t, func(w http.ResponseWriter, r *http.Request) {
		calls.Add(1)
		hosts := strings.Split(r.URL.Query().Get("host"), ",")
		if len(hosts) > 100 {
			t.Errorf("batch contains %d domains", len(hosts))
		}
		if slices.Contains(hosts, "site-249.example.com") {
			io.WriteString(w, `{"threat":[{"host":"site-249.example.com","threat_level":100}]}`)
			return
		}
		io.WriteString(w, `{"threat":[]}`)
	})
	ds := make([]string, 250)
	for i := range ds {
		ds[i] = fmt.Sprintf("site-%d.example.com", i)
	}
	risky, unchecked, _ := s.CheckSites(ds)
	if calls.Load() != 3 || len(unchecked) != 0 || len(risky) != 1 || risky[0].Domain != ds[249] || risky[0].Level != 100 {
		t.Fatalf("lookups %d risky %v unchecked %v", calls.Load(), risky, unchecked)
	}
}

func TestAnUnreadableThreatReplyIsNotClean(t *testing.T) {
	for _, body := range []string{
		`{"threat": {}}`,
		`{"threat": [{"host": "a.example.com", "threat_level": "high"}]}`,
		`{"threat": ["a.example.com"]}`,
		`{"record_count": 0}`,
		`{"threat": [{"host": "", "threat_level": 80}]}`,
		`{"threat": [], "record_count": 1}`,
		`{"threat": [], "error": "data unavailable"}`,
		`{"threat": [{"host": "c.example.com", "threat_level": 80}]}`,
	} {
		s, _ := newRestTestService(t, func(w http.ResponseWriter, r *http.Request) { io.WriteString(w, body) })
		_, unchecked, why := s.CheckSites([]string{"a.example.com", "b.example.com"})
		if len(unchecked) != 2 || why == "" {
			t.Errorf("%s: unchecked %v reason %q", body, unchecked, why)
		}
	}
}

func TestSuggestionPlanRequiresAnExistingList(t *testing.T) {
	b := map[string]any{"domains": []any{"A.example.com.", "a.example.com"}, "list": map[string]any{"name": "Office"}}
	if _, err := ParseListPlan(b); err == nil {
		t.Fatal("accepted a new list")
	}
	b["list"] = map[string]any{"id": 5}
	b["drop"] = []any{"old.example.com"}
	p, err := ParseListPlan(b)
	if err != nil || !p.Dry || len(p.Drop) != 0 || !slices.Equal(p.Domains, []string{"a.example.com"}) {
		t.Fatalf("plan %v, %v", p, err)
	}
}

func TestSuggestionPreviewAndApply(t *testing.T) {
	for _, scenario := range []string{"risk", "risk accepted", "lookup failed", "unchecked accepted", "policy added", "policy unknown", "list changed", "sites changed", "threat changed", "missing fingerprint", "drop changed", "not custom", "incomplete list", "write refused"} {
		t.Run(scenario, func(t *testing.T) {
			l := map[string]any{"id": 5, "type": "custom_list", "name": "Office", "items": []any{"old.example.com"}, "policies": []any{"Lab", "Office"}}
			switch scenario {
			case "policy unknown":
				delete(l, "policies")
			case "not custom":
				l["type"] = "feed"
			case "incomplete list":
				l["item_count"] = 3
			}
			writes := 0
			class := "Scam"
			s, _ := newRestTestService(t, func(w http.ResponseWriter, r *http.Request) {
				switch {
				case r.Method == "GET" && r.URL.Path == "/tide/api/data/threats/state/host":
					if scenario == "lookup failed" || scenario == "unchecked accepted" {
						w.WriteHeader(403)
						return
					}
					fmt.Fprintf(w, `{"threat":[{"host":"a.example.com","threat_level":80,"class":%q},{"host":"b.example.com","threat_level":0}]}`, class)
					return
				case r.Method == "GET" && r.URL.Path == atcfw+"/named_lists/5":
				case r.Method == "PATCH" && r.URL.Path == atcfw+"/named_lists/5/items":
					writes++
					if scenario == "write refused" {
						w.WriteHeader(403)
						return
					}
					var b map[string]any
					json.NewDecoder(r.Body).Decode(&b)
					l["items"] = append(asSlice(l["items"]), itemsOf(b["inserted_items_described"])...)
				default:
					t.Errorf("unexpected %s %s", r.Method, r.URL.Path)
					w.WriteHeader(400)
					return
				}
				json.NewEncoder(w).Encode(map[string]any{"results": l})
			})
			p := ListPlan{ListID: 5, Dry: true, Domains: []string{"a.example.com", "b.example.com", "old.example.com"}}
			want := []string{"b.example.com"}
			switch scenario {
			case "risk accepted", "threat changed":
				p.RiskyOK = []string{"a.example.com"}
				want = p.Domains[:2]
			case "lookup failed":
				want = []string{}
			case "unchecked accepted":
				p.UncheckedOK = []string{"a.example.com"}
				want = p.Domains[:1]
			}
			pre, status := s.ApplyList(p)
			if scenario == "not custom" || scenario == "incomplete list" {
				if status == 200 || writes != 0 {
					t.Fatalf("unsafe preview: %v", pre)
				}
				return
			}
			if status != 200 || writes != 0 || !slices.Equal(pre["to_add"].([]string), want) {
				t.Fatalf("preview %d %v, writes %d", status, pre, writes)
			}
			if scenario == "policy unknown" {
				if pre["policies_known"] != false {
					t.Fatal("missing policies counted as known")
				}
			} else if !slices.Equal(pre["other_policies"].([]string), []string{"Lab", "Office"}) {
				t.Fatal(pre)
			}
			p.Dry = false
			p.Fingerprint = pre["fingerprint"].(string)
			stale := true
			switch scenario {
			case "policy added":
				l["policies"] = []any{"Lab", "Office", "Guests"}
			case "list changed":
				l["items"] = []any{"new.example.com"}
			case "sites changed":
				p.Domains = append(p.Domains, "new.example.com")
			case "threat changed":
				class = "Malware"
			case "missing fingerprint":
				p.Fingerprint = ""
			case "drop changed":
				p.Drop = []string{"old.example.com"}
			default:
				stale = false
			}
			res, status := s.ApplyList(p)
			switch {
			case stale:
				if status != 409 || writes != 0 {
					t.Fatalf("stale apply %d %v, writes %d", status, res, writes)
				}
			case scenario == "write refused":
				if res["outcome"] != "refused" || len(res["to_add"].([]string)) != 0 {
					t.Fatal(res)
				}
			default:
				if status != 200 || res["ok"] != true || !slices.Equal(res["to_add"].([]string), want) || len(asSlice(l["items"])) != 1+len(want) {
					t.Fatalf("apply %d %v, list %v", status, res, l)
				}
			}
		})
	}
}
