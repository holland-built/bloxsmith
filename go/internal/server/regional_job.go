package server

import (
	"encoding/json"
	"net/http"
	"strings"
	"sync"
	"time"

	"bloxsmith/internal/httpx"
	"bloxsmith/internal/provision"
	"bloxsmith/internal/sse"
)

// regionalJob is one run that makes or deletes regional sites, or one site from
// a template. It goes on after its page is closed, and a reload or a second tab has
// none of the page's own memory of it, so the server keeps what it sent.
type regionalJob struct {
	Running bool              `json:"running"`
	Kind    string            `json:"kind"`              // make or remove
	Regions []string          `json:"regions,omitempty"` // empty for one site
	Site    string            `json:"site,omitempty"`
	Space   string            `json:"space,omitempty"` // "" is the template's own
	Started time.Time         `json:"started"`
	Ended   *time.Time        `json:"ended"`
	Frames  []json.RawMessage `json:"frames"` // what the page was sent, in order
}

// regionalJobs is the last job of each account since Bloxsmith started. Memory
// only: a restart ends the job too.
type regionalJobs struct {
	mu   sync.Mutex
	last map[string]*regionalJob
}

// startRegional lets one real run through at a time. The emit it returns also
// keeps each frame; end must be deferred, so every way out frees the place.
func (d *Deps) startRegional(r *http.Request, job *regionalJob, emit sse.Emit) (kept sse.Emit, end func(), ok bool) {
	if !d.regionalMu.TryLock() {
		emit(map[string]any{"error": regionalGoing, "outcome": "not-sent"})
		return nil, nil, false
	}
	account, unknown := d.requestIdentity(r)
	if unknown != "" || account == "" {
		return emit, d.regionalMu.Unlock, true // no account to show it to
	}
	s := &d.regional
	job.Running = true
	job.Started, job.Frames = time.Now().UTC(), []json.RawMessage{}
	s.mu.Lock()
	if s.last == nil {
		s.last = map[string]*regionalJob{}
	}
	s.last[account] = job
	s.mu.Unlock()
	kept = func(frame map[string]any) {
		if raw, err := json.Marshal(frame); err == nil {
			s.mu.Lock()
			job.Frames = append(job.Frames, raw)
			s.mu.Unlock()
		}
		emit(frame)
	}
	end = func() {
		now := time.Now().UTC()
		s.mu.Lock()
		job.Running, job.Ended = false, &now
		s.mu.Unlock()
		d.regionalMu.Unlock()
	}
	return kept, end, true
}

// ipSpaceName is the chosen IP space as text, or "" when none was chosen.
func ipSpaceName(v any) string {
	if v == nil {
		return ""
	}
	return strings.TrimSpace(provision.PyStr(v))
}

// regionalJobState is the running job, or else the last one, of the account in
// use now. A job on any other account is not mentioned. Only someone who may run
// that job reads what it did, as on its own stream: a teardown's log names the
// file on this computer that a restore needs (provision/decommission.go). Anyone
// else is told that a job is running or has ended, and nothing more. Not
// roleGate, which would write a refusal to the record at every look.
func (d *Deps) regionalJobState(w http.ResponseWriter, r *http.Request) {
	var job any
	demosOn := d.groups().Demos
	if account, unknown := d.requestIdentity(r); unknown == "" {
		d.regional.mu.Lock()
		j := d.regional.last[account]
		// One site's build is Automation's; a job over several regions is Demos'.
		// With Demos off only that one is running is said, because it has the lock.
		if j != nil && j.Site == "" && !demosOn {
			if j.Running {
				job = map[string]any{"running": true, "hidden": true}
			}
		} else if j != nil {
			need := "admin"
			if j.Kind == "make" {
				need = "operator"
			}
			if httpx.RoleAtLeast(d.Guard.ResolveRole(r), need) {
				job = *j // a copy: frames already kept never change
			} else {
				job = map[string]any{"running": j.Running, "hidden": true}
			}
		}
		d.regional.mu.Unlock()
	}
	d.json(w, r, 200, map[string]any{"job": job})
}
