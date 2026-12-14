package dashboard

import (
	"context"
	"encoding/json"
	"fmt"
	"net/http"
	"reflect"
	"sync"
	"sync/atomic"
	"testing"
	"time"

	"bloxsmith/internal/cache"
)

func TestAssetManageReviewCancellationKeepsVerificationBudget(t *testing.T) {
	ctx, cancel := context.WithCancel(context.Background())
	defer cancel()
	// The fake server's handler runs on its own goroutine, so the count is atomic.
	var reads atomic.Int32
	s := assetManageFake(t, func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Path == "/api/assets/v1/manage" {
			cancel()
			w.WriteHeader(200)
			return
		}
		if r.URL.Path != "/api/cubejs/v1/query" {
			w.WriteHeader(403)
			return
		}
		reads.Add(1)
		assetManageReply(w, []map[string]any{{"cqid": "one", "managed": false}})
	})
	p := &AssetChangePlan{Action: "manage", Assets: []ManagedAsset{{Cqid: "one", DocumentID: "cloud_discovery/devices/one"}}}
	start := time.Now()
	out := s.applyAssetChange(ctx, p, 50*time.Millisecond, time.Millisecond)
	if reads.Load() < 3 || out.Outcome != "unverified" || time.Since(start) > time.Second {
		t.Fatalf("verification stopped with the browser or exceeded its budget: reads=%d result=%+v elapsed=%s", reads.Load(), out, time.Since(start))
	}
}

func TestAssetManageReviewLaterMismatchRevokesConfirmation(t *testing.T) {
	var reads atomic.Int32
	s := assetManageFake(t, func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Path == "/api/assets/v1/manage" {
			w.WriteHeader(200)
			return
		}
		if r.URL.Path != "/api/cubejs/v1/query" {
			w.WriteHeader(403)
			return
		}
		n := reads.Add(1)
		assetManageReply(w, []map[string]any{{"cqid": "one", "managed": n <= 3}, {"cqid": "two", "managed": false}})
	})
	p := &AssetChangePlan{Action: "manage", Assets: []ManagedAsset{{Cqid: "one", DocumentID: "cloud_discovery/devices/one"}, {Cqid: "two", DocumentID: "cloud_discovery/devices/two"}}}
	out := s.applyAssetChange(context.Background(), p, 50*time.Millisecond, time.Millisecond)
	if reads.Load() < 4 || out.ChangedCount != 0 || len(out.Changed) != 0 || out.NotConfirmedCount != 2 {
		t.Fatalf("later mismatch retained an old confirmation: reads=%d result=%+v", reads.Load(), out)
	}
}

func TestAssetManageReviewDuplicateRecordsLeaveOutOnlyAmbiguousAsset(t *testing.T) {
	// Enough duplicate records to exceed both the old len(ids)+1 cap and a
	// normal Cube page. The final, valid asset must still be read.
	all := make([]map[string]any, 1002)
	for i := range all {
		all[i] = map[string]any{"cqid": "one", "name": "ambiguous", "managed": false, "source_table": "devices", "composite_id": fmt.Sprint(i)}
	}
	all[len(all)-1] = map[string]any{"cqid": "two", "name": "valid", "managed": false, "source_table": "devices", "composite_id": "valid"}
	s := assetManageFake(t, func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Path != "/api/cubejs/v1/query" {
			w.WriteHeader(403)
			return
		}
		var wire struct{ Query string }
		_ = json.NewDecoder(r.Body).Decode(&wire)
		var q struct{ Limit, Offset int }
		_ = json.Unmarshal([]byte(wire.Query), &q)
		if q.Limit <= 0 {
			t.Error("resolver must page with an explicit limit")
			w.WriteHeader(400)
			return
		}
		assetManageReply(w, all[min(q.Offset, len(all)):min(q.Offset+q.Limit, len(all))])
	})
	p, err := s.PreviewAssetChange(context.Background(), "manage", []string{"one", "two"})
	if err != nil {
		t.Fatalf("one ambiguous asset failed the entire preview: %v", err)
	}
	if len(p.Assets) != 1 || p.Assets[0].Cqid != "two" || len(p.LeftOut) != 1 || p.LeftOut[0].Cqid != "one" || p.LeftOut[0].Reason != "the inventory returned more than one record for this device" {
		t.Fatalf("duplicate records hid another asset or lacked a reason: %+v", p)
	}
}

func TestAssetManageReviewInventoryDefaultsToAll(t *testing.T) {
	for _, setting := range [][]string{nil, {""}, {"all"}, {"true"}, {"false"}} {
		t.Run(fmt.Sprint(setting), func(t *testing.T) {
			want := "all"
			if len(setting) > 0 && setting[0] != "" {
				want = setting[0]
			}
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
				if len(q.Dimensions) == 6 && managed != want {
					t.Errorf("list scope=%s want %s", managed, want)
				}
				if len(q.Dimensions) > 0 {
					assetManageReply(w, []map[string]any{})
					return
				}
				n := map[string]int{"all": 2061, "true": 1860, "false": 201}[managed]
				assetManageReply(w, []map[string]any{{"assetsCount": n}})
			})
			out := s.FetchAssetInventory(context.Background(), "", "", "", "", 0, "", setting...)
			if out["managed"] != want || out["total"] != map[string]int{"all": 2061, "true": 1860, "false": 201}[want] {
				t.Fatalf("inventory scope=%v total=%v want %s", out["managed"], out["total"], want)
			}
		})
	}
}

func TestAssetManageReviewVisibilityInvalidationFencesOldRead(t *testing.T) {
	fake := visTenantFull()
	entered, release, done := make(chan struct{}), make(chan struct{}), make(chan struct{})
	var once sync.Once
	fake.Fail = func(r *http.Request) (int, string) {
		once.Do(func() { close(entered); <-release })
		return 0, ""
	}
	s := fake.service(t)
	key := cache.Key("visibility-counts", s.Rest.TenantTag(), nil, false)
	s.Cache.Set("unrelated|read", "keep")
	go func() { defer close(done); s.VisibilityCounts(context.Background()) }()
	<-entered
	s.Cache.InvalidatePrefix("visibility-counts|")
	close(release)
	<-done
	if _, ok := s.Cache.Get(key); ok {
		t.Error("pre-change visibility counts were cached after invalidation")
	}
	if v, ok := s.Cache.Get("unrelated|read"); !ok || v != "keep" {
		t.Error("unrelated cached read was lost")
	}
	want := s.VisibilityCounts(context.Background())
	if got, ok := s.Cache.Get(key); !ok || !reflect.DeepEqual(got, want) {
		t.Error("fresh complete visibility counts were not cached")
	}
}
