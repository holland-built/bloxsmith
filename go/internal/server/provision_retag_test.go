package server

import (
	"fmt"
	"io"
	"net/http"
	"net/http/httptest"
	"strings"
	"sync/atomic"
	"testing"
)

// Tags on one address block (POST /api/retag/block): one block, picked by its
// exact address and size in one IP space. Anything that could match many is
// refused before a single PATCH.

func retagRequest() *http.Request {
	r := httptest.NewRequest("POST", "/api/retag/block", nil)
	r.RemoteAddr = "127.0.0.1:12345" // loopback -> SameOrigin -> admin role
	return r
}

// retagUpstream answers the IP space read and the block lookup with `blocks`
// matches, and every PATCH with patchStatus. patches counts the PATCHes.
func retagUpstream(blocks, patchStatus int, patches *atomic.Int32) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		path := r.URL.Path
		w.Header().Set("Content-Type", "application/json")
		switch {
		case r.Method == "PATCH":
			patches.Add(1)
			w.WriteHeader(patchStatus)
			io.WriteString(w, `{"result":{}}`)
		case strings.HasSuffix(path, "/ipam/ip_space"):
			io.WriteString(w, `{"results":[{"id":"ipam/ip_space/sp-1","name":"default"}]}`)
		case strings.HasSuffix(path, "/ipam/address_block"):
			rows := []string{}
			for i := 1; i <= blocks; i++ {
				rows = append(rows, fmt.Sprintf(`{"id":"ipam/address_block/b-%d","address":"10.1.0.0","cidr":16}`, i))
			}
			io.WriteString(w, `{"results":[`+strings.Join(rows, ",")+`]}`)
		default:
			w.WriteHeader(500)
			fmt.Fprintf(w, `{"error":"unexpected upstream call %s %s"}`, r.Method, path)
		}
	}
}

func oneBlock(extra map[string]any) map[string]any {
	b := map[string]any{"ip_space": "default", "address": "10.1.0.0", "cidr": float64(16), "status": "reserved", "dry": "0",
		"block_id": "ipam/address_block/b-1"}
	for k, v := range extra {
		b[k] = v
	}
	return b
}

func TestRetagBlock_OneBlockIsChangedAndAudited(t *testing.T) {
	var patches atomic.Int32
	d, logPath := newResidualDeps(t, retagUpstream(1, 200, &patches))
	rr := httptest.NewRecorder()
	d.retagBlock(rr, retagRequest(), oneBlock(nil))
	if rr.Code != 200 || patches.Load() != 1 {
		t.Fatalf("= %d after %d PATCHes: %s", rr.Code, patches.Load(), rr.Body.String())
	}
	if detail := uaOnly(t, logPath, "retag-block", "one block was re-tagged"); detail["count"] != float64(1) || detail["block"] != "10.1.0.0/16" {
		t.Fatalf("audit = %v", detail)
	}
	uaNone(t, logPath, "retag-block-error", "nothing failed")
}

func TestRetagBlock_DryRunChangesNothing(t *testing.T) {
	var patches atomic.Int32
	d, logPath := newResidualDeps(t, retagUpstream(1, 200, &patches))
	rr := httptest.NewRecorder()
	d.retagBlock(rr, retagRequest(), oneBlock(map[string]any{"dry": true}))
	if rr.Code != 200 || patches.Load() != 0 || !strings.Contains(rr.Body.String(), "10.1.0.0/16") {
		t.Fatalf("= %d after %d PATCHes: %s", rr.Code, patches.Load(), rr.Body.String())
	}
	uaNone(t, logPath, "retag-block", "a preview changes nothing")
}

// A template, a site, a missing address or size, and an address that matches
// two blocks are all refused, and nothing is written.
func TestRetagBlock_AnythingThatCouldMatchManyIsRefused(t *testing.T) {
	for name, tc := range map[string]struct {
		blocks int
		body   map[string]any
		code   int
	}{
		"template":     {1, oneBlock(map[string]any{"template": "regional"}), 400},
		"site":         {1, oneBlock(map[string]any{"site": "branch"}), 400},
		"no address":   {1, oneBlock(map[string]any{"address": ""}), 400},
		"no size":      {1, oneBlock(map[string]any{"cidr": nil}), 400},
		"two matches":  {2, oneBlock(nil), 409},
		"dry, two too": {2, oneBlock(map[string]any{"dry": true}), 409},
	} {
		var patches atomic.Int32
		d, logPath := newResidualDeps(t, retagUpstream(tc.blocks, 200, &patches))
		rr := httptest.NewRecorder()
		d.retagBlock(rr, retagRequest(), tc.body)
		if rr.Code != tc.code || patches.Load() != 0 {
			t.Fatalf("%s: = %d after %d PATCHes: %s", name, rr.Code, patches.Load(), rr.Body.String())
		}
		uaNone(t, logPath, "retag-block", name+": nothing was changed")
	}
}

func TestRetagBlock_RefusedPatchIsAuditedAsAnError(t *testing.T) {
	var patches atomic.Int32
	d, logPath := newResidualDeps(t, retagUpstream(1, 403, &patches))
	rr := httptest.NewRecorder()
	d.retagBlock(rr, retagRequest(), oneBlock(nil))
	if rr.Code == 200 || patches.Load() != 1 {
		t.Fatalf("= %d after %d PATCHes: %s", rr.Code, patches.Load(), rr.Body.String())
	}
	if detail := uaOnly(t, logPath, "retag-block-error", "the PATCH was refused"); !strings.Contains(fmt.Sprint(detail["error"]), "Failed to retag block") {
		t.Fatalf("audit = %v", detail)
	}
	uaNone(t, logPath, "retag-block", "the retag did not happen")
}

func TestRetagBlock_AcceptedPatchIsNotReportedAsChanged(t *testing.T) {
	var patches atomic.Int32
	d, logPath := newResidualDeps(t, retagUpstream(1, 202, &patches))
	rr := httptest.NewRecorder()
	d.retagBlock(rr, retagRequest(), oneBlock(nil))
	if rr.Code != 502 || !strings.Contains(rr.Body.String(), "may or may not") {
		t.Fatalf("= %d: %s", rr.Code, rr.Body.String())
	}
	if detail := uaOnly(t, logPath, "retag-block", "the block is unknown"); detail["count"] != float64(0) || detail["unconfirmed"] != float64(1) {
		t.Fatalf("audit = %v", detail)
	}
}

// A failed READ of the IP space must 502, never masquerade as "not found".
func TestRetagBlock_UpstreamErrorIs502NotBadIPSpace(t *testing.T) {
	d, _ := newResidualDeps(t, func(w http.ResponseWriter, r *http.Request) {
		w.WriteHeader(500)
		w.Write([]byte(`{"error":"boom"}`))
	})
	rr := httptest.NewRecorder()
	d.retagBlock(rr, retagRequest(), oneBlock(nil))
	if rr.Code != 502 || decodeBody(t, rr)["error"] != "Infoblox request failed" {
		t.Fatalf("= %d: %s", rr.Code, rr.Body.String())
	}
}

func TestRetagBlock_GenuineEmptySpace_Returns400NotFound(t *testing.T) {
	d, _ := newResidualDeps(t, func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Content-Type", "application/json")
		w.Write([]byte(`{"results":[]}`))
	})
	rr := httptest.NewRecorder()
	d.retagBlock(rr, retagRequest(), oneBlock(map[string]any{"ip_space": "missing-space"}))
	if rr.Code != 400 || decodeBody(t, rr)["error"] != "IP space not found: missing-space" {
		t.Fatalf("= %d: %s", rr.Code, rr.Body.String())
	}
}

// The preview names every tag the change sets or clears, so returning a block
// to the pool shows its Site reset and Location, Provisioned and Decommissioned
// cleared, not only Status.
func TestRetagBlock_PreviewListsEveryTagItSets(t *testing.T) {
	var patches atomic.Int32
	d, _ := newResidualDeps(t, retagUpstream(1, 200, &patches))
	rr := httptest.NewRecorder()
	d.retagBlock(rr, retagRequest(), oneBlock(map[string]any{"dry": true, "status": "available"}))
	changed, _ := decodeBody(t, rr)["changed"].([]any)
	if rr.Code != 200 || len(changed) != 1 || patches.Load() != 0 {
		t.Fatalf("= %d after %d PATCHes: %s", rr.Code, patches.Load(), rr.Body.String())
	}
	sets, _ := changed[0].(map[string]any)["sets"].(map[string]any)
	want := map[string]any{"Status": "available", "Site": "unassigned", "Location": "", "Provisioned": "", "Decommissioned": ""}
	if fmt.Sprint(sets) != fmt.Sprint(want) || changed[0].(map[string]any)["id"] != "ipam/address_block/b-1" {
		t.Fatalf("preview = %v, want sets %v and the block id", changed[0], want)
	}
}

// Apply writes only to the block the preview showed. With no id, with the
// block gone, or with another block now at that address, nothing is written.
func TestRetagBlock_ApplyRefusesAnyBlockThePreviewDidNotShow(t *testing.T) {
	for name, tc := range map[string]struct {
		blocks int
		id     any
		code   int
	}{
		"no preview id":          {1, nil, 400},
		"block gone":             {0, "ipam/address_block/b-1", 409},
		"another block, same at": {1, "ipam/address_block/b-old", 409},
	} {
		var patches atomic.Int32
		d, logPath := newResidualDeps(t, retagUpstream(tc.blocks, 200, &patches))
		body := oneBlock(nil)
		if tc.id == nil {
			delete(body, "block_id")
		} else {
			body["block_id"] = tc.id
		}
		rr := httptest.NewRecorder()
		d.retagBlock(rr, retagRequest(), body)
		if rr.Code != tc.code || patches.Load() != 0 {
			t.Fatalf("%s: = %d after %d PATCHes: %s", name, rr.Code, patches.Load(), rr.Body.String())
		}
		uaNone(t, logPath, "retag-block", name+": nothing was changed")
	}
}
