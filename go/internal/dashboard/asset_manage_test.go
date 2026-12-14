package dashboard

import (
	"context"
	"encoding/json"
	"fmt"
	"net/http"
	"net/http/httptest"
	"reflect"
	"strings"
	"sync/atomic"
	"testing"
	"time"

	"bloxsmith/internal/cache"
	"bloxsmith/internal/mcp"
	"bloxsmith/internal/rest"
)

func assetManageFake(t *testing.T, handler http.HandlerFunc) *Service {
	t.Helper()
	srv := httptest.NewServer(handler)
	t.Cleanup(srv.Close)
	return &Service{Mcp: mcp.New(srv.URL+"/mcp", func() string { return "Token test" }), Rest: rest.New(srv.URL, rest.NewAuth("test", nil)), Cache: cache.New()}
}

func assetManageReply(w http.ResponseWriter, rows []map[string]any) {
	_ = json.NewEncoder(w).Encode(map[string]any{"result": map[string]any{"data": rows}})
}

func TestAssetManagePreviewResolvesAndLeavesOut(t *testing.T) {
	s := assetManageFake(t, func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Path != "/api/cubejs/v1/query" {
			w.WriteHeader(403)
			return
		}
		var wire struct{ Query string }
		_ = json.NewDecoder(r.Body).Decode(&wire)
		var q struct {
			Dimensions []string
			Filters    []struct {
				Member string
				Values []string
			}
		}
		_ = json.Unmarshal([]byte(wire.Query), &q)
		want := []string{assetsCube + ".cqid", assetsCube + ".name", assetsCube + ".managed", assetsCube + ".source_table", assetsCube + ".composite_id"}
		if !reflect.DeepEqual(q.Dimensions, want) || len(q.Filters) != 1 || q.Filters[0].Member != assetsCube+".cqid" {
			t.Errorf("resolve query=%s", wire.Query)
		}
		assetManageReply(w, []map[string]any{{"cqid": "one", "name": "Laptop", "managed": false, "source_table": "devices", "composite_id": "doc-1"}, {"cqid": "two", "managed": true, "source_table": "devices", "composite_id": "doc-2"}})
	})
	p, err := s.PreviewAssetChange(context.Background(), "manage", []string{"one", "two", "gone", "one"})
	if err != nil {
		t.Fatal(err)
	}
	if len(p.Assets) != 1 || p.Assets[0].DocumentID != "cloud_discovery/devices/doc-1" || len(p.LeftOut) != 2 || p.SelectedCount != 3 {
		t.Fatalf("plan=%+v", p)
	}
	if p.LeftOut[0].Reason != "already managed" || p.LeftOut[1].Reason != "not found in the current inventory" {
		t.Fatalf("left out=%+v", p.LeftOut)
	}
	tooMany := make([]string, 101)
	for i := range tooMany {
		tooMany[i] = "x"
	}
	if _, err = s.PreviewAssetChange(context.Background(), "manage", tooMany); err == nil {
		t.Fatal("101 selections accepted")
	}
}

func TestAssetManageWireAndThreeConsecutiveChecks(t *testing.T) {
	reads, writes := 0, 0
	s := assetManageFake(t, func(w http.ResponseWriter, r *http.Request) {
		switch r.URL.Path {
		case "/api/assets/v1/manage":
			writes++
			var body map[string]any
			_ = json.NewDecoder(r.Body).Decode(&body)
			want := map[string]any{"documents": []any{map[string]any{"id": "cloud_discovery/devices/doc-1"}}}
			if r.Method != "POST" || r.URL.RawQuery != "synchronous=true" || !reflect.DeepEqual(body, want) {
				t.Errorf("wire=%s %s %#v", r.Method, r.URL.String(), body)
			}
			_, _ = w.Write([]byte(`{}`))
		case "/api/cubejs/v1/query":
			reads++
			// Two matches, a mismatch, then three matches: an isolated match is insufficient.
			managed := reads != 3
			assetManageReply(w, []map[string]any{{"cqid": "one", "managed": managed}})
		default:
			w.WriteHeader(403)
		}
	})
	p := &AssetChangePlan{Action: "manage", Assets: []ManagedAsset{{Cqid: "one", DocumentID: "cloud_discovery/devices/doc-1"}}}
	for _, key := range []string{"assets|list", "visibility-counts|tenant", "chart|asset", "chartvalues|managed", "unrelated|read"} {
		s.Cache.Set(key, "old")
	}
	r := s.applyAssetChange(context.Background(), p, time.Second, time.Millisecond)
	if !r.OK || r.Checks != 3 || reads != 6 || writes != 1 || r.ChangedCount != 1 {
		t.Fatalf("result=%+v reads=%d writes=%d", r, reads, writes)
	}
	for _, key := range []string{"assets|list", "visibility-counts|tenant", "chart|asset", "chartvalues|managed"} {
		if _, ok := s.Cache.Get(key); ok {
			t.Errorf("pre-change answer still cached: %s", key)
		}
	}
	if _, ok := s.Cache.Get("unrelated|read"); !ok {
		t.Error("unrelated cached read was dropped")
	}
}

func TestAssetManageTimeoutNeverClaimsUnknownStatus(t *testing.T) {
	for _, value := range []any{nil, "unknown", false} {
		t.Run(fmt.Sprint(value), func(t *testing.T) {
			var reads atomic.Int32
			s := assetManageFake(t, func(w http.ResponseWriter, r *http.Request) {
				if r.URL.Path == "/api/assets/v1/manage" {
					_, _ = w.Write([]byte(`{}`))
					return
				}
				if r.URL.Path != "/api/cubejs/v1/query" {
					w.WriteHeader(403)
					return
				}
				reads.Add(1)
				assetManageReply(w, []map[string]any{{"cqid": "one", "managed": value}})
			})
			p := &AssetChangePlan{Action: "manage", Assets: []ManagedAsset{{Cqid: "one", DocumentID: "cloud_discovery/devices/one"}}}
			started := time.Now()
			out := s.applyAssetChange(context.Background(), p, 25*time.Millisecond, time.Millisecond)
			if out.OK || out.Outcome != "unverified" || out.NotConfirmedCount != 1 || out.ChangedCount != 0 || out.Checks != 0 || reads.Load() < 3 || time.Since(started) > time.Second {
				t.Fatalf("timeout result=%+v reads=%d", out, reads.Load())
			}
		})
	}
}

func TestAssetManageDuplicateReadCannotVerify(t *testing.T) {
	for _, values := range [][]any{{nil, true}, {true, nil}, {true, true}} {
		s := assetManageFake(t, func(w http.ResponseWriter, r *http.Request) {
			if r.URL.Path == "/api/assets/v1/manage" {
				w.WriteHeader(200)
				return
			}
			if r.URL.Path != "/api/cubejs/v1/query" {
				w.WriteHeader(403)
				return
			}
			assetManageReply(w, []map[string]any{{"cqid": "one", "managed": values[0]}, {"cqid": "one", "managed": values[1]}})
		})
		out := s.applyAssetChange(context.Background(), &AssetChangePlan{Action: "manage", Assets: []ManagedAsset{{Cqid: "one", DocumentID: "cloud_discovery/devices/one"}}}, 20*time.Millisecond, time.Millisecond)
		if out.OK || out.ChangedCount != 0 || out.NotConfirmedCount != 1 || out.Checks != 0 {
			t.Fatalf("duplicate managed=%v was verified: %+v", values, out)
		}
	}
}

func TestAssetManagePartialProofSurvivesLaterReadFailure(t *testing.T) {
	reads := 0
	s := assetManageFake(t, func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Path == "/api/assets/v1/manage" {
			w.WriteHeader(200)
			return
		}
		if r.URL.Path != "/api/cubejs/v1/query" {
			w.WriteHeader(403)
			return
		}
		reads++
		if reads > 3 {
			w.WriteHeader(403)
			return
		}
		assetManageReply(w, []map[string]any{{"cqid": "one", "managed": true}, {"cqid": "two", "managed": false}})
	})
	p := &AssetChangePlan{Action: "manage", Assets: []ManagedAsset{{Cqid: "one", DocumentID: "cloud_discovery/devices/one"}, {Cqid: "two", DocumentID: "cloud_discovery/devices/two"}}}
	out := s.applyAssetChange(context.Background(), p, 40*time.Millisecond, time.Millisecond)
	if out.OK || out.Outcome != "unverified" || out.ChangedCount != 1 || out.NotConfirmedCount != 1 || out.Checks != 0 || len(out.Changed) != 1 || out.Changed[0].Cqid != "one" {
		t.Fatalf("lost proven partial change: %+v", out)
	}
}

func TestAssetManageRejectsMalformedResolution(t *testing.T) {
	for _, rows := range [][]map[string]any{
		{{"cqid": "other", "managed": false}},
		{{"cqid": "one", "managed": false}, {"cqid": "one", "managed": false}},
	} {
		s := assetManageFake(t, func(w http.ResponseWriter, r *http.Request) {
			if r.URL.Path != "/api/cubejs/v1/query" {
				w.WriteHeader(403)
				return
			}
			assetManageReply(w, rows)
		})
		p, err := s.PreviewAssetChange(context.Background(), "manage", []string{"one"})
		if rows[0]["cqid"] == "other" {
			if err == nil {
				t.Fatal("unrequested resolver response accepted")
			}
		} else if err != nil || len(p.Assets) != 0 || len(p.LeftOut) != 1 || p.LeftOut[0].Reason != "the inventory returned more than one record for this device" {
			t.Fatalf("ambiguous asset must be left out with a reason: plan=%+v err=%v", p, err)
		}
	}
}

func TestAssetManageUnmanageAndRefusal(t *testing.T) {
	for _, status := range []int{200, 403} {
		writes := 0
		s := assetManageFake(t, func(w http.ResponseWriter, r *http.Request) {
			if r.URL.Path == "/api/assets/v1/unmanage" {
				writes++
				if r.URL.RawQuery != "synchronous=true" {
					t.Error(r.URL.String())
				}
				w.WriteHeader(status)
				return
			}
			if r.URL.Path != "/api/cubejs/v1/query" {
				w.WriteHeader(403)
				return
			}
			assetManageReply(w, []map[string]any{{"cqid": "one", "managed": false}})
		})
		out := s.applyAssetChange(context.Background(), &AssetChangePlan{Action: "unmanage", Assets: []ManagedAsset{{Cqid: "one", Managed: true, DocumentID: "cloud_discovery/devices/one"}}}, time.Second, time.Millisecond)
		if writes != 1 || (status == 200 && (!out.OK || out.VerifiedCount != 1)) || (status == 403 && (out.Outcome != "rejected" || out.ChangedCount != 0)) {
			t.Fatalf("status=%d result=%+v", status, out)
		}
	}
}

func TestAssetManagedInventoryKeepsSixDimensionsAndJoinsByCqid(t *testing.T) {
	for _, filter := range []string{"true", "false", "all"} {
		t.Run(filter, func(t *testing.T) {
			s := assetManageFake(t, func(w http.ResponseWriter, r *http.Request) {
				if r.URL.Path != "/api/cubejs/v1/query" {
					w.WriteHeader(403)
					return
				}
				var wire struct{ Query string }
				_ = json.NewDecoder(r.Body).Decode(&wire)
				var q struct {
					Dimensions []string
					Filters    []struct {
						Member string
						Values []string
					}
				}
				_ = json.Unmarshal([]byte(wire.Query), &q)
				managed := "all"
				for _, f := range q.Filters {
					if f.Member == assetsCube+".managed" {
						managed = f.Values[0]
					}
				}
				switch len(q.Dimensions) {
				case 0:
					n := 8
					if managed == "true" {
						n = 5
					}
					if managed == "false" {
						n = 3
					}
					assetManageReply(w, []map[string]any{{"assetsCount": n}})
				case 6:
					if !reflect.DeepEqual(q.Dimensions, assetListDims) || strings.Contains(wire.Query, "source_table") || managed != filter {
						t.Errorf("list query=%s", wire.Query)
					}
					assetManageReply(w, []map[string]any{{"cqid": "one", "name": "first"}, {"cqid": "two", "name": "second"}})
				case 2:
					if len(q.Filters) != 1 || q.Filters[0].Member != assetsCube+".cqid" || !reflect.DeepEqual(q.Filters[0].Values, []string{"one", "two"}) {
						t.Errorf("status query=%s", wire.Query)
					}
					assetManageReply(w, []map[string]any{{"cqid": "two", "managed": false}, {"cqid": "one", "managed": true}})
				default:
					t.Errorf("unexpected query=%s", wire.Query)
					w.WriteHeader(400)
				}
			})
			out := s.FetchAssetInventory(context.Background(), "", "", "", "", 0, "", filter)
			rows := out["rows"].([]any)
			if asMap(rows[0])["managed"] != true || asMap(rows[1])["managed"] != false || !reflect.DeepEqual(out["counts"], map[string]any{"managed": 5, "unmanaged": 3, "all": 8}) {
				t.Fatalf("inventory=%+v", out)
			}
			want := 8
			if filter == "true" {
				want = 5
			}
			if filter == "false" {
				want = 3
			}
			if out["total"] != want {
				t.Fatalf("total=%v want %d", out["total"], want)
			}
		})
	}
}
