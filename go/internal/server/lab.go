package server

import (
	"context"
	"crypto/rand"
	"encoding/hex"
	"encoding/json"
	"fmt"
	"net/http"
	"path/filepath"
	"strings"
	"time"

	"bloxsmith/internal/demo"
	"bloxsmith/internal/httpx"
	"bloxsmith/internal/lab"
)

// Build a lab (internal/lab): one customer's network and DNS in a NIOS Grid and
// in one cloud. Preview and the reads change nothing; build, resume and teardown are
// on the write lock's list, and ask it again before every step.
func (d *Deps) registerLabRoutes(mux router) {
	mux.HandleFunc("GET /api/lab/state", d.labState)
	mux.HandleFunc("GET /api/lab/grid", d.labGrid)
	mux.HandleFunc("GET /api/lab/preflight", d.labPreflight)
	mux.HandleFunc("GET /api/lab/check", d.labCheck)
	mux.HandleFunc("POST /api/lab/preview", d.body(d.labPreview))
	mux.HandleFunc("POST /api/lab/build", d.body(d.labBuild))
	mux.HandleFunc("POST /api/lab/resume", d.body(d.labResume))
	mux.HandleFunc("POST /api/lab/teardown", d.body(d.labTeardown))
}

// previewLife is how long a preview can still be built from.
const previewLife = 10 * time.Minute

type labPreviewed struct {
	p      *lab.Preview
	tenant string
	at     time.Time
}

// labEngine binds an engine to this request's pinned account. why is set when
// there is no API key to work with.
func (d *Deps) labEngine(r *http.Request) (*lab.Engine, string) {
	c, auth := d.restFor(r).PinResolved()
	tenant, unknown := d.requestIdentity(r)
	why := ""
	switch {
	case auth == "":
		why = "No Infoblox API key is active. Unlock the vault first."
	case !strings.HasPrefix(auth, "Token "):
		why = "A portal account switch is active. Switch back to the API key."
	case strings.TrimSpace(d.StateDir) == "":
		why = "This install has no state folder to keep labs in."
	case unknown != "":
		why = unknown
	}
	run := d.labRun
	if run == nil {
		run = demo.ExecRunner{}
	}
	bin := d.labBin
	if bin == nil {
		bin = lab.FindBin
	}
	wapi := d.labWAPI
	if wapi == "" {
		wapi = lab.WAPIBase(c.BaseURL())
	}
	return &lab.Engine{
		Store: lab.Store{Dir: filepath.Join(d.StateDir, "lab")}, CSP: c, Run: run, Bin: bin,
		WAPIURL: wapi, Auth: auth, Account: tenant, Now: time.Now,
		// Asked again before every write: the role, and that this account is
		// still marked writable.
		May: func() error {
			if !httpx.RoleAtLeast(d.Guard.ResolveRole(r), "operator") {
				return fmt.Errorf("operator role required")
			}
			if d.Vault == nil || !d.Vault.WriteAllowed(tenant) {
				return fmt.Errorf("this account is read-only. Turn on Allow changes in Settings, then try again")
			}
			return nil
		},
	}, why
}

// labReady refuses a request without the role or a usable key.
func (d *Deps) labReady(w http.ResponseWriter, r *http.Request) (*lab.Engine, bool) {
	if !d.roleGate(r, "operator") {
		d.json(w, r, 403, map[string]any{"ok": false, "error": "operator required"})
		return nil, false
	}
	e, why := d.labEngine(r)
	if why != "" {
		d.json(w, r, 409, map[string]any{"ok": false, "error": why})
		return nil, false
	}
	return e, true
}

func labFail(d *Deps, w http.ResponseWriter, r *http.Request, err error) {
	d.json(w, r, 409, map[string]any{"ok": false, "error": err.Error()})
}

func (d *Deps) labState(w http.ResponseWriter, r *http.Request) {
	e, why := d.labEngine(r)
	builds, err := e.Store.List()
	out := map[string]any{"ok": err == nil, "settings": e.Store.Settings(), "reservations": lab.Reservations,
		"why": why, "tenant": e.Account}
	if err != nil {
		out["error"] = "The record of what was built cannot be read: " + err.Error()
	}
	running := lab.Running()
	for _, b := range builds {
		b.Running = running && (b.Status == "building" || b.Status == "removing")
	}
	if err == nil && builds == nil {
		builds = []*lab.Build{} // none yet, which is not the same as unread
	}
	out["builds"] = builds
	if why == "" {
		ctx, cancel := context.WithTimeout(r.Context(), 45*time.Second)
		defer cancel()
		spaces, err := e.Spaces(ctx)
		if err != nil {
			out["spacesError"] = "Infoblox did not answer the IP space list."
			d.logExc("lab spaces", err)
		}
		out["spaces"] = spaces
	}
	d.json(w, r, 200, out)
}

func (d *Deps) labGrid(w http.ResponseWriter, r *http.Request) {
	e, ok := d.labReady(w, r)
	if !ok {
		return
	}
	ctx, cancel := context.WithTimeout(r.Context(), 60*time.Second)
	defer cancel()
	g, err := e.Grid(ctx, r.URL.Query().Get("space"))
	if err != nil {
		labFail(d, w, r, err)
		return
	}
	d.json(w, r, 200, map[string]any{"ok": true, "grid": g})
}

func (d *Deps) labPreflight(w http.ResponseWriter, r *http.Request) {
	e, ok := d.labReady(w, r)
	if !ok {
		return
	}
	ctx, cancel := context.WithTimeout(r.Context(), 60*time.Second)
	defer cancel()
	q := r.URL.Query()
	d.json(w, r, 200, map[string]any{"ok": true, "checks": e.PreflightInput(ctx, lab.Input{Settings: lab.Settings{Space: q.Get("space"), Profile: q.Get("profile"), Region: q.Get("region"), Cloud: q.Get("cloud"), Subscription: q.Get("subscription"), Project: q.Get("project")}})})
}

func (d *Deps) labPreview(w http.ResponseWriter, r *http.Request, body map[string]any) {
	e, ok := d.labReady(w, r)
	if !ok {
		return
	}
	var in lab.Input
	raw, _ := json.Marshal(body)
	if err := json.Unmarshal(raw, &in); err != nil {
		d.json(w, r, 400, map[string]any{"ok": false, "error": "the form could not be read"})
		return
	}
	ctx, cancel := context.WithTimeout(r.Context(), 90*time.Second)
	defer cancel()
	p, err := e.Preview(ctx, in)
	if err != nil {
		labFail(d, w, r, err)
		return
	}
	if err := e.Store.Remember(p.Input.Settings); err != nil {
		d.logExc("lab settings", err)
	}
	id := newLabPreviewID()
	d.labPreviews.Store(id, labPreviewed{p, e.Account, time.Now()})
	d.json(w, r, 200, map[string]any{"ok": true, "preview": id, "plan": p, "account": e.Account})
}

// labBuild builds exactly one previewed plan, once.
func (d *Deps) labBuild(w http.ResponseWriter, r *http.Request, body map[string]any) {
	e, ok := d.labReady(w, r)
	if !ok {
		return
	}
	v, found := d.labPreviews.LoadAndDelete(str(body, "preview"))
	seen, _ := v.(labPreviewed)
	if !found || time.Since(seen.at) > previewLife || seen.tenant != e.Account {
		labFail(d, w, r, fmt.Errorf("that preview is out of date. Preview again"))
		return
	}
	// The build keeps going if the browser closes.
	b, err := e.Start(context.WithoutCancel(r.Context()), seen.p)
	d.labDone(w, r, "lab-build", "lab-build-error", b, err)
}

func (d *Deps) labResume(w http.ResponseWriter, r *http.Request, body map[string]any) {
	e, ok := d.labReady(w, r)
	if !ok {
		return
	}
	b, err := e.Resume(context.WithoutCancel(r.Context()), str(body, "id"))
	d.labDone(w, r, "lab-resume", "lab-resume-error", b, err)
}

// labTeardown: "dry": true lists what would go; otherwise it removes it.
func (d *Deps) labTeardown(w http.ResponseWriter, r *http.Request, body map[string]any) {
	e, ok := d.labReady(w, r)
	if !ok {
		return
	}
	if body["dry"] == true {
		ctx, cancel := context.WithTimeout(r.Context(), 90*time.Second)
		defer cancel()
		plan, err := e.Plan(ctx, str(body, "id"))
		if err != nil {
			labFail(d, w, r, err)
			return
		}
		d.json(w, r, 200, map[string]any{"ok": true, "dry_run": true, "plan": plan, "account": e.Account})
		return
	}
	b, err := e.Teardown(context.WithoutCancel(r.Context()), str(body, "id"))
	d.labDone(w, r, "lab-teardown", "lab-teardown-error", b, err)
}

func (d *Deps) labDone(w http.ResponseWriter, r *http.Request, done, failed string, b *lab.Build, err error) {
	detail := map[string]any{}
	if b != nil {
		detail = map[string]any{"build": b.ID, "network": b.CIDR, "status": b.Status}
	}
	out := map[string]any{"ok": err == nil, "build": b}
	status := 200
	if err != nil {
		detail["error"], out["error"] = err.Error(), err.Error()
		if b == nil {
			status = 409
		}
	}
	if err != nil {
		d.auditAppend(failed, httpx.Actor(r), detail)
	} else {
		d.auditAppend(done, httpx.Actor(r), detail)
	}
	d.json(w, r, status, out)
}

func (d *Deps) labCheck(w http.ResponseWriter, r *http.Request) {
	e, ok := d.labReady(w, r)
	if !ok {
		return
	}
	ctx, cancel := context.WithTimeout(r.Context(), 90*time.Second)
	defer cancel()
	seen, links, err := e.ReadBack(ctx, r.URL.Query().Get("id"))
	if err != nil {
		labFail(d, w, r, err)
		return
	}
	d.json(w, r, 200, map[string]any{"ok": true, "seen": seen, "links": links})
}

func newLabPreviewID() string {
	b := make([]byte, 16)
	_, _ = rand.Read(b)
	return hex.EncodeToString(b)
}
