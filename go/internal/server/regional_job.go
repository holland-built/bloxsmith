package server

import (
	"encoding/json"
	"net/http"
	"strings"
	"sync"
	"time"

	"bloxsmith/internal/provision"
	"bloxsmith/internal/sse"
)

// regionalJob is one run that makes or deletes regional sites, or deletes one
// site. It goes on after its page is closed, and a reload or a second tab has
// none of the page's own memory of it, so the server keeps what it sent.
type regionalJob struct {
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
		job.Ended = &now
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
// use now. A job on any other account is not mentioned.
func (d *Deps) regionalJobState(w http.ResponseWriter, r *http.Request) {
	var job any
	if account, unknown := d.requestIdentity(r); unknown == "" {
		d.regional.mu.Lock()
		if j := d.regional.last[account]; j != nil {
			job = *j // a copy: frames already kept never change
		}
		d.regional.mu.Unlock()
	}
	d.json(w, r, 200, map[string]any{"job": job})
}
