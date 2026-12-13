package server

import (
	"context"
	"encoding/json"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"bloxsmith/internal/demo"
	"bloxsmith/internal/lab"
)

// labTools stands in for the cloud commands and remembers what was asked.
type labTools struct{ ran []string }

func (l *labTools) Run(_ context.Context, c demo.Cmd, line func(string)) error {
	l.ran = append(l.ran, strings.Join(append([]string{filepath.Base(c.Name)}, c.Args...), " "))
	line(`{"Account":"111111111111"}`)
	return nil
}

// A tear down names the account it would change, deletes nothing while it only
// lists, and neither lists nor deletes a lab built in another account. A build
// previewed on another account is refused.
func TestLab_TheAccountIsNamedAndHeld(t *testing.T) {
	d, h := labDeps(t)
	id, _ := d.writeIdentity()
	if res := d.Vault.SetWritable(id, true); res["ok"] != true {
		t.Fatal(res)
	}
	tools := &labTools{}
	d.labRun, d.labBin = tools, func(name string) string { return "/stand-in/" + name }
	store := lab.Store{Dir: filepath.Join(d.StateDir, "lab")}
	for lab1, tenant := range map[string]string{"mine-lab-1a2b3c": id, "other-lab-1a2b3c": "other/-"} {
		if err := store.Save(&lab.Build{ID: lab1, Status: "built", Tenant: tenant, AWS: lab.AWS{Account: "111111111111", Region: "us-east-1", Profile: "lab"}}); err != nil {
			t.Fatal(err)
		}
	}

	rr := labPost(h, "/api/lab/teardown", `{"id":"mine-lab-1a2b3c","dry":true}`)
	var got map[string]any
	_ = json.Unmarshal(rr.Body.Bytes(), &got)
	if rr.Code != 200 || got["account"] != id {
		t.Fatalf("the list did not name its account %q: %d %s", id, rr.Code, rr.Body.String())
	}
	if b, err := store.Load("mine-lab-1a2b3c"); err != nil || b.Status != "built" {
		t.Fatalf("listing changed the lab: %v %v", b, err)
	}

	tools.ran = nil
	for _, body := range []string{`{"id":"other-lab-1a2b3c","dry":true}`, `{"id":"other-lab-1a2b3c"}`} {
		rr := labPost(h, "/api/lab/teardown", body)
		if !strings.Contains(rr.Body.String(), "different Infoblox account") || strings.Contains(rr.Body.String(), `"ok":true`) {
			t.Errorf("%s was not refused: %d %s", body, rr.Code, rr.Body.String())
		}
	}
	if b, err := store.Load("other-lab-1a2b3c"); err != nil || b.Status != "built" || len(tools.ran) != 0 {
		t.Errorf("a refused tear down did something: %v %v %v", b, err, tools.ran)
	}

	d.labPreviews.Store("p-other", labPreviewed{&lab.Preview{}, "other/-", time.Now()})
	if rr := labPost(h, "/api/lab/build", `{"preview":"p-other"}`); rr.Code != 409 || !strings.Contains(rr.Body.String(), "Preview again") {
		t.Errorf("a preview from another account was built: %d %s", rr.Code, rr.Body.String())
	}
}

// With no lab yet the list is empty, not missing, so the page can tell "none"
// from "could not be read".
func TestLab_NoLabsIsAnEmptyList(t *testing.T) {
	d, h := labDeps(t)
	read := func() map[string]any {
		rr := httptest.NewRecorder()
		r := httptest.NewRequest("GET", "/api/lab/state", nil)
		r.RemoteAddr = "127.0.0.1:12345"
		h.ServeHTTP(rr, r)
		got := map[string]any{}
		_ = json.Unmarshal(rr.Body.Bytes(), &got)
		return got
	}
	if got := read(); got["ok"] != true || got["builds"] == nil {
		t.Errorf("no labs: ok=%v builds=%v", got["ok"], got["builds"])
	}
	if err := os.MkdirAll(filepath.Join(d.StateDir, "lab", "builds", "broken-lab-1a2b3c"), 0o700); err != nil {
		t.Fatal(err)
	}
	if got := read(); got["ok"] != false || got["builds"] != nil || got["error"] == nil {
		t.Errorf("an unreadable record: ok=%v builds=%v error=%v", got["ok"], got["builds"], got["error"])
	}
}
