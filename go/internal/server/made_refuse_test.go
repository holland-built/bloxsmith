package server

import (
	"bytes"
	"context"
	"encoding/json"
	"log"
	"net/http"
	"net/http/httptest"
	"os"
	"strings"
	"testing"
	"time"

	"bloxsmith/internal/runs"
)

// A delete that is refused says why in plain words, writes one log line and
// one made-delete audit row with ok:false and the reason (owner, 2026-12-09:
// "i keep doing the same thing over and over again"). A refused delete was
// silent before: the person ended back on the same screen with nothing said.

// postReal sends a delete request, optionally with a changed request, and
// returns the answer and the log lines written meanwhile.
func postReal(t *testing.T, d *Deps, body map[string]any, tweak func(*http.Request) *http.Request) (int, map[string]any, string) {
	t.Helper()
	var buf bytes.Buffer
	log.SetOutput(&buf)
	defer log.SetOutput(os.Stderr)
	raw, _ := json.Marshal(body)
	r := httptest.NewRequest("POST", "/api/made/delete", strings.NewReader(string(raw)))
	r.RemoteAddr = "127.0.0.1:12345"
	if tweak != nil {
		r = tweak(r)
	}
	rr := httptest.NewRecorder()
	d.body(d.madeDelete)(rr, r)
	return rr.Code, decodeBody(t, rr), buf.String()
}

func refusedAuditRows(t *testing.T, f *madeFake) []map[string]any {
	t.Helper()
	rows := []map[string]any{}
	for _, e := range auditEntries(t, f.auditPath, "made-delete") {
		det, _ := e["detail"].(map[string]any)
		if det["ok"] == false {
			rows = append(rows, det)
		}
	}
	return rows
}

func wantRefusal(t *testing.T, name string, code int, res map[string]any, logs string, f *madeFake, wantCode int, wantWords string) {
	t.Helper()
	why := anyStr(res["error"])
	if code != wantCode || !strings.Contains(why, wantWords) {
		t.Fatalf("%s: %d %q, want %d with %q", name, code, why, wantCode, wantWords)
	}
	if !strings.Contains(logs, "[made-delete] refused") || !strings.Contains(logs, why) {
		t.Fatalf("%s: log = %q, want one refused line with the reason", name, logs)
	}
	rows := refusedAuditRows(t, f)
	if len(rows) != 1 || rows[0]["error"] != why {
		t.Fatalf("%s: audit rows with ok:false = %v, want one with the reason", name, rows)
	}
	if len(f.wrote()) != 0 {
		t.Fatalf("%s: wrote %v", name, f.wrote())
	}
}

func TestMadeRefuse_AConfirmThatChangedSaysSoAndPointsToDeleteAgain(t *testing.T) {
	d, f := blockWorld(t, false)
	code, res, logs := postReal(t, d, map[string]any{"kind": "address_block", "id": blockID, "dry": false, "confirm": "stale"}, nil)
	wantRefusal(t, "stale confirm", code, res, logs, f, 409, "Check again to see it as it is now.")
}

func TestMadeRefuse_ABlockedDeleteSaysWhatIsInside(t *testing.T) {
	d, f := blockWorld(t, false)
	pre := previewBlock(t, d)
	f.kids = map[string][]any{"ipam/subnet": {map[string]any{"id": "ipam/subnet/s1"}}}
	code, res, logs := postReal(t, d, map[string]any{"kind": "address_block", "id": blockID, "dry": false, "confirm": pre["confirm"]}, nil)
	wantRefusal(t, "blocked", code, res, logs, f, 409, "1 network(s)")
}

func TestMadeRefuse_AnItemMadeOnAnotherAccountSaysSo(t *testing.T) {
	d, f := blockWorld(t, false)
	if err := d.ledger().Add(runs.Run{ID: runs.NewID(time.Now()), Source: "address", Tenant: "another/-", Created: "2026-11-13T10:00:00Z", Status: runs.Built,
		Objects: []runs.Object{{ID: blockID, Kind: "address_block", State: runs.Created, Look: lookOf("address_block", blockObj)}}}); err != nil {
		t.Fatal(err)
	}
	code, res, logs := postReal(t, d, map[string]any{"kind": "address_block", "id": blockID, "dry": false, "confirm": "x"}, nil)
	wantRefusal(t, "another account", code, res, logs, f, 409, "another Infoblox account")
}

func TestMadeRefuse_AnItemTheServerCannotReadSaysSo(t *testing.T) {
	d, f := blockWorld(t, false)
	f.objStatus = map[string]int{blockID: 500}
	code, res, logs := postReal(t, d, map[string]any{"kind": "address_block", "id": blockID, "dry": false, "confirm": "x"}, nil)
	wantRefusal(t, "unreadable", code, res, logs, f, 502, "could not read it from Infoblox")
}

func TestMadeRefuse_ABadIDSaysSo(t *testing.T) {
	d, f := blockWorld(t, false)
	code, res, logs := postReal(t, d, map[string]any{"kind": "address_block", "id": "not an id", "dry": false, "confirm": "x"}, nil)
	wantRefusal(t, "bad id", code, res, logs, f, 400, "not a valid ID")
}

func TestMadeRefuse_AnUnknownAccountSaysSo(t *testing.T) {
	d, f := blockWorld(t, false)
	code, res, logs := postReal(t, d, map[string]any{"kind": "address_block", "id": blockID, "dry": false, "confirm": "x"}, func(r *http.Request) *http.Request {
		return r.WithContext(context.WithValue(r.Context(), pinnedIDKey, pinnedID{unknown: "no Infoblox API key was active"}))
	})
	wantRefusal(t, "unknown account", code, res, logs, f, 409, "cannot tell which Infoblox account")
}

func TestMadeRefuse_ACallerWithoutTheRoleIsToldSo(t *testing.T) {
	d, f := blockWorld(t, false)
	code, res, logs := postReal(t, d, map[string]any{"kind": "address_block", "id": blockID, "dry": false, "confirm": "x"}, func(r *http.Request) *http.Request {
		r.RemoteAddr = "203.0.113.9:4000"
		return r
	})
	wantRefusal(t, "no role", code, res, logs, f, 403, "do not have permission")
}

// A check (not a delete) that is refused is an answer, not an event: nothing is logged.
func TestMadeRefuse_ACheckIsNotLoggedOrAudited(t *testing.T) {
	d, f := blockWorld(t, false)
	var buf bytes.Buffer
	log.SetOutput(&buf)
	defer log.SetOutput(os.Stderr)
	f.kids = map[string][]any{"ipam/subnet": {map[string]any{"id": "ipam/subnet/s1"}}}
	previewBlock(t, d)
	if strings.Contains(buf.String(), "[made-delete]") || len(refusedAuditRows(t, f)) != 0 {
		t.Fatalf("a check wrote a refusal: log %q, audit %v", buf.String(), refusedAuditRows(t, f))
	}
}
