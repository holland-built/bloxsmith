// Package store ports server.py's file-backed local state stores that live on
// the same mounted volume as the vault: saved views (server.py:2676-2749),
// the alert-snooze store (2641-2674), and the first-seen tracker (2461-2639).
// Each is a plain JSON file (or, for views, one JSON file per view under a
// views/ subdir), written via a temp-file + rename for atomicity — the same
// shapes the Python app reads and writes, so state migrates unchanged.
package store

import (
	"encoding/json"
	"log"
	"os"
	"path/filepath"
	"regexp"
	"sort"
	"strings"
	"sync"
	"time"
)

// Store binds all three stores to one state directory (dir of vault.json).
type Store struct {
	stateDir string
	viewsDir string

	alertMu  sync.Mutex // ALERT_STATE_FILE (server.py:2642 _alert_lock)
	fsMu     sync.Mutex // FIRST_SEEN_FILE  (server.py:2472 _first_seen_lock)
	budgetMu sync.Mutex // ai_budget.json — no Python precedent, new in this port

	// The first-seen records as this process last read or wrote them, and the
	// size and modification time the file had then. Guarded by fsMu. See FirstSeen.
	fsMem   map[string]map[string]float64
	fsStamp fileStamp
	// When the last whole read of each account's feed was made. Kept in memory
	// only: what it guards against is an older read out of a cache, and those
	// do not outlive the process either.
	fsRead map[string]float64
}

// fileStamp is what os.Stat says about a file, enough to tell that someone
// other than this process has written it since.
type fileStamp struct {
	size int64
	mod  time.Time
}

func stampOf(path string) (fileStamp, bool) {
	st, err := os.Stat(path)
	if err != nil {
		return fileStamp{}, false
	}
	return fileStamp{st.Size(), st.ModTime()}, true
}

// New builds a Store rooted at stateDir. VIEWS_DIR is stateDir/views
// (server.py:2680); alert + first-seen files sit directly in stateDir.
func New(stateDir string) *Store {
	return &Store{stateDir: stateDir, viewsDir: filepath.Join(stateDir, "views")}
}

func (s *Store) alertFile() string     { return filepath.Join(s.stateDir, "alert_state.json") }
func (s *Store) firstSeenFile() string { return filepath.Join(s.stateDir, "first_seen.json") }
func (s *Store) aiBudgetFile() string  { return filepath.Join(s.stateDir, "ai_budget.json") }

func now() float64 { return float64(time.Now().UnixNano()) / 1e9 }

// atomicWriteJSON is the temp-file + os.Rename pattern server.py uses for
// _first_seen_save / _alert_save / view_write.
func atomicWriteJSON(path string, v any) error {
	if err := os.MkdirAll(filepath.Dir(path), 0o755); err != nil {
		return err
	}
	b, err := json.Marshal(v)
	if err != nil {
		return err
	}
	tmp := path + ".tmp"
	if err := os.WriteFile(tmp, b, 0o600); err != nil {
		return err
	}
	return os.Rename(tmp, path)
}

// ── saved views (server.py:2676-2749) ────────────────────────────────────────

var viewSanitize = regexp.MustCompile(`[^A-Za-z0-9._-]`)

// viewPath ports _view_path (server.py:2682): sanitize to a flat filename so no
// "/" or ".." can escape viewsDir. Empty / "." / ".." -> "" (invalid).
func (s *Store) viewPath(name string) string {
	safe := viewSanitize.ReplaceAllString(strings.TrimSpace(name), "_")
	if len(safe) > 120 {
		safe = safe[:120]
	}
	if safe == "" || safe == "." || safe == ".." {
		return ""
	}
	return filepath.Join(s.viewsDir, safe+".json")
}

// ViewsList ports views_list (server.py:2689): name + saved_at + folder only.
//
// The returned error distinguishes "I could not read the views directory"
// from "there are no saved views". A missing viewsDir is a genuine first
// run (no view has ever been saved) and returns an empty list with a nil
// error, exactly as before. Any other ReadDir failure, or a per-file
// read/decode failure, is NOT swallowed into that same empty list — it is
// reported via the returned error so the caller can tell "empty" apart from
// "we couldn't check" instead of presenting a read failure as "none saved".
func (s *Store) ViewsList() (map[string]any, error) {
	out := []map[string]any{}
	ents, err := os.ReadDir(s.viewsDir)
	if err != nil {
		if os.IsNotExist(err) {
			return map[string]any{"views": out}, nil
		}
		return nil, err
	}
	names := make([]string, 0, len(ents))
	for _, e := range ents {
		if strings.HasSuffix(e.Name(), ".json") {
			names = append(names, e.Name())
		}
	}
	sort.Strings(names)
	for _, fn := range names {
		b, err := os.ReadFile(filepath.Join(s.viewsDir, fn))
		if err != nil {
			return nil, err
		}
		var v map[string]any
		if jerr := json.Unmarshal(b, &v); jerr != nil {
			return nil, jerr
		}
		name := str(v, "name")
		if name == "" {
			name = strings.TrimSuffix(fn, ".json")
		}
		out = append(out, map[string]any{
			"name": name, "saved_at": v["saved_at"], "folder": str(v, "folder"),
		})
	}
	return map[string]any{"views": out}, nil
}

// ViewRead ports view_read (server.py:2707): the full stored blob or nil.
func (s *Store) ViewRead(name string) map[string]any {
	p := s.viewPath(name)
	if p == "" {
		return nil
	}
	b, err := os.ReadFile(p)
	if err != nil {
		return nil
	}
	var v map[string]any
	if json.Unmarshal(b, &v) != nil {
		return nil
	}
	return v
}

// ViewWrite ports view_write (server.py:2718): validate + persist an opaque
// blob. Returns (payload, httpStatus).
func (s *Store) ViewWrite(blob map[string]any) (map[string]any, int) {
	name := strings.TrimSpace(str(blob, "name"))
	if name == "" {
		return map[string]any{"ok": false, "error": "name required"}, 400
	}
	p := s.viewPath(name)
	if p == "" {
		return map[string]any{"ok": false, "error": "invalid name"}, 400
	}
	savedAt := str(blob, "saved_at")
	if savedAt == "" {
		savedAt = time.Now().UTC().Format("2006-01-02T15:04:05Z")
	}
	rec := map[string]any{
		"name":     str(blob, "name"),
		"widgets":  orDefault(blob["widgets"], map[string]any{}),
		"order":    orDefault(blob["order"], []any{}),
		"layout":   orDefault(blob["layout"], map[string]any{}),
		"folder":   str(blob, "folder"),
		"saved_at": savedAt,
	}
	// A saved chart's picks; the server handler has already checked them.
	if c, ok := blob["chart"]; ok {
		rec["chart"] = c
	}
	if err := atomicWriteJSON(p, rec); err != nil {
		return map[string]any{"ok": false, "error": "internal error"}, 500
	}
	return map[string]any{"ok": true, "name": rec["name"]}, 200
}

// ViewDelete ports view_delete (server.py:2743): true if a file was removed.
func (s *Store) ViewDelete(name string) bool {
	p := s.viewPath(name)
	if p == "" {
		return false
	}
	if _, err := os.Stat(p); err != nil {
		return false
	}
	return os.Remove(p) == nil
}

// ── alert snooze store (server.py:2641-2674) ─────────────────────────────────

func (s *Store) alertLoad() map[string]float64 {
	m := map[string]float64{}
	b, err := os.ReadFile(s.alertFile())
	if err != nil {
		return m
	}
	_ = json.Unmarshal(b, &m)
	return m
}

// Snooze ports snooze (server.py:2657): snooze a category for `minutes`.
func (s *Store) Snooze(category string, minutes int) error {
	s.alertMu.Lock()
	defer s.alertMu.Unlock()
	d := s.alertLoad()
	d[category] = now() + float64(minutes)*60
	return atomicWriteJSON(s.alertFile(), d)
}

// ActiveSnoozes ports active_snoozes (server.py:2669): still-active entries.
func (s *Store) ActiveSnoozes() map[string]float64 {
	s.alertMu.Lock()
	defer s.alertMu.Unlock()
	d := s.alertLoad()
	n := now()
	out := map[string]float64{}
	for k, v := range d {
		if v > n {
			out[k] = v
		}
	}
	return out
}

// ── first-seen record ────────────────────────────────────────────────────────
//
// When Bloxsmith first noticed a problem Infoblox gives no start time for. One
// rule: a complete read starts a record for each problem it shows, and ends the
// record of each one it shows fixed or gone. A partial or failed read changes
// nothing. There is no grace period: a read that says fixed is believed.

const (
	firstSeenSep    = "\x00"         // "{account}\x00{feed}\x00{item id}"
	firstSeenTouchS = 24 * 3600      // "last" is saved at most this often
	firstSeenKeepS  = 30 * 24 * 3600 // a record whole reads have been unsure of for this long is dropped
)

// SeenFeed is what one read says about one kind of problem. Open holds the ids
// of the items that have it, and Unsure those the read could not tell for
// certain, whose records are left alone. Whole is false for a read that failed
// or came back short. ReadAt is when Infoblox was asked, in Unix seconds: a read
// older than the last whole one of its feed is an earlier answer shown again,
// and changes nothing.
type SeenFeed struct {
	Name         string
	Open, Unsure []string
	Whole        bool
	ReadAt       float64
}

// firstSeenLoad reads the persisted first-seen history. Its second return
// value distinguishes "no history exists yet" (a genuine first run — the
// caller should proceed with a fresh, empty map, exactly as before) from "the
// file exists but couldn't be read or decoded" (a real failure — the caller
// must NOT treat that as equivalent to "nothing has ever been seen").
func (s *Store) firstSeenLoad() (m map[string]map[string]float64, ok bool) {
	b, err := os.ReadFile(s.firstSeenFile())
	if err != nil {
		if os.IsNotExist(err) {
			return map[string]map[string]float64{}, true
		}
		log.Printf("store: first_seen.json unreadable (%v) — treating history as unknown, not empty; ages are shown as unknown rather than reset to now", err)
		return nil, false
	}
	m = map[string]map[string]float64{}
	if err := json.Unmarshal(b, &m); err != nil {
		log.Printf("store: first_seen.json corrupt (%v) — treating history as unknown, not empty; ages are shown as unknown rather than reset to now", err)
		return nil, false
	}
	return m, true
}

// FirstSeen brings one Infoblox account's records up to date and gives the time
// each open problem was first seen, by feed and then id. A problem with no
// record is left out: its age is not known. `account` is the Portal account's
// own id, so a new key or token for it finds the same records and another
// account never does.
//
// It writes the file at most once, and only when a record started, ended, aged
// out, or was last saved as seen a day ago. A history that cannot be read is
// never written over: every age is then unknown until it can be read again.
func (s *Store) FirstSeen(account string, feeds ...SeenFeed) map[string]map[string]float64 {
	out := make(map[string]map[string]float64, len(feeds))
	for _, f := range feeds {
		out[f.Name] = map[string]float64{}
	}
	if account == "" {
		return out
	}
	s.fsMu.Lock()
	defer s.fsMu.Unlock()

	// What this process last wrote is kept, and used only while the file is as
	// it left it, so an edit from outside is read back in.
	st, exists := stampOf(s.firstSeenFile())
	if s.fsMem == nil || !exists || st.size != s.fsStamp.size || !st.mod.Equal(s.fsStamp.mod) {
		var ok bool
		if s.fsMem, ok = s.firstSeenLoad(); !ok {
			return out
		}
		s.fsStamp = st
	}
	recs := s.fsMem

	n, changed := now(), false
	for _, f := range feeds {
		prefix := account + firstSeenSep + f.Name + firstSeenSep
		if f.Whole && f.ReadAt >= s.fsRead[prefix] {
			if s.fsRead == nil {
				s.fsRead = map[string]float64{}
			}
			s.fsRead[prefix] = f.ReadAt
			listed := map[string]bool{}
			for _, id := range f.Unsure {
				listed[prefix+id] = true
			}
			for _, id := range f.Open {
				key := prefix + id
				if listed[key] {
					continue
				}
				listed[key] = true
				if rec := recs[key]; rec == nil {
					recs[key], changed = map[string]float64{"first": n, "last": n}, true
				} else if n-rec["last"] > firstSeenTouchS {
					rec["last"], changed = n, true
				}
			}
			for key, rec := range recs {
				if strings.HasPrefix(key, prefix) && (!listed[key] || n-rec["last"] > firstSeenKeepS) {
					delete(recs, key)
					changed = true
				}
			}
		}
		for _, id := range f.Open {
			if rec := recs[prefix+id]; rec != nil {
				out[f.Name][id] = rec["first"]
			}
		}
	}
	if !changed {
		return out
	}
	if err := atomicWriteJSON(s.firstSeenFile(), recs); err != nil {
		log.Printf("store: failed to persist first_seen.json: %v", err)
		s.fsMem = nil // read the file back next time
		return out
	}
	s.fsStamp, _ = stampOf(s.firstSeenFile())
	return out
}

// ── AI token budget (new in this port — no Python precedent) ─────────────────
//
// WHY THIS EXISTS. The provider's daily token cap is real but never shows up
// anywhere except the text of a 429 error, and this server is only one of
// possibly several things spending against the same key. Two honesty rules
// follow directly from that and are enforced here, not just in package ai:
//
//  1. LimitTokens is a pointer, not an int with omitempty. A real daily cap
//     of 0 is nonsensical, so an int would work in practice — but a pointer
//     makes "never told a limit" a distinct, unrepresentable-as-zero state
//     instead of relying on that coincidence. Nothing is ever written here
//     except a number that arrived in an actual 429 body.
//  2. Tokens is this server's own running count, not the account's. It is
//     reset by calendar day (UTC) so a stale day's spend is never reported
//     as today's — see aiBudgetToday.

// aiBudgetState is the on-disk shape of ai_budget.json.
type aiBudgetState struct {
	Day         string `json:"day"`
	Tokens      int    `json:"tokens"`
	LimitTokens *int   `json:"limit_tokens,omitempty"`
	LimitSeenAt string `json:"limit_seen_at,omitempty"`
}

// aiBudgetToday is today's UTC calendar date, the key the whole file rolls
// over on. Using UTC (not local time) matches the provider's own reset clock.
func aiBudgetToday() string { return time.Now().UTC().Format("2006-01-02") }

func (s *Store) aiBudgetLoad() aiBudgetState {
	var b aiBudgetState
	raw, err := os.ReadFile(s.aiBudgetFile())
	if err != nil {
		return aiBudgetState{}
	}
	_ = json.Unmarshal(raw, &b)
	return b
}

// AddTokens accumulates n tokens (this server's own chat-completion usage)
// onto today's running count and persists it, rolling a stale persisted day
// over to zero first so yesterday's total is never carried into today's.
// Returns the day's total after the add and the day it was counted against.
func (s *Store) AddTokens(n int) (tokensToday int, day string) {
	s.budgetMu.Lock()
	defer s.budgetMu.Unlock()

	b := s.aiBudgetLoad()
	today := aiBudgetToday()
	if b.Day != today {
		// The limit value itself is a property of the plan, not of the day,
		// so it survives the rollover — only the spend count resets.
		b = aiBudgetState{Day: today, LimitTokens: b.LimitTokens, LimitSeenAt: b.LimitSeenAt}
	}
	b.Tokens += n
	if err := atomicWriteJSON(s.aiBudgetFile(), b); err != nil {
		log.Printf("store: failed to persist ai_budget.json: %v", err)
	}
	return b.Tokens, b.Day
}

// RecordLimit persists a daily token cap read verbatim out of a provider 429
// body. Never call this with a guessed or default value — see the package
// doc comment above.
func (s *Store) RecordLimit(limit int) {
	s.budgetMu.Lock()
	defer s.budgetMu.Unlock()

	b := s.aiBudgetLoad()
	today := aiBudgetToday()
	if b.Day != today {
		b = aiBudgetState{Day: today}
	}
	l := limit
	b.LimitTokens = &l
	b.LimitSeenAt = time.Now().UTC().Format(time.RFC3339)
	if err := atomicWriteJSON(s.aiBudgetFile(), b); err != nil {
		log.Printf("store: failed to persist ai_budget.json: %v", err)
	}
}

// Status is a read-only snapshot — unlike AddTokens/RecordLimit it never
// writes, so a plain status check can't itself race a concurrent query's
// accumulation. hasLimit is false, and limitTokens meaningless, until a 429
// body has actually stated a cap.
func (s *Store) Status() (tokensToday int, day string, limitTokens int, hasLimit bool) {
	s.budgetMu.Lock()
	defer s.budgetMu.Unlock()

	b := s.aiBudgetLoad()
	today := aiBudgetToday()
	tokens := b.Tokens
	if b.Day != today {
		// A stale file (server idle since a previous UTC day) must report
		// zero, not yesterday's leftover count, for a day it never wrote.
		tokens = 0
	}
	if b.LimitTokens != nil {
		return tokens, today, *b.LimitTokens, true
	}
	return tokens, today, 0, false
}

// ── helpers ──────────────────────────────────────────────────────────────────

func str(m map[string]any, k string) string {
	if v, ok := m[k].(string); ok {
		return v
	}
	return ""
}

func orDefault(v, def any) any {
	if v == nil {
		return def
	}
	return v
}
