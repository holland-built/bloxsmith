// Package sitelists keeps each account's safety list for Risky names and
// Block this website. It also holds daily website suggestions.
package sitelists

import (
	"encoding/json"
	"errors"
	"os"
	"path/filepath"
	"slices"
	"sync"
)

const MaxNeverAdd = 5000

var ErrFull = errors.New("The never-add list already has 5,000 names. Remove one before adding another.")

type settings map[string]map[string]json.RawMessage

// Watch identifies a list and the ranking that supplies its daily proposal.
// Added holds only sites the watch added, the only ones it may drop.
type Watch struct {
	ListID   int       `json:"list_id"`
	ListName string    `json:"list_name"`
	Use      string    `json:"use"` // inforank, network, both or either
	Top      int       `json:"top"`
	Added    []string  `json:"added,omitempty"`
	Checked  string    `json:"checked,omitempty"` // when the last proposal was worked out
	Proposal *Proposal `json:"proposal,omitempty"`
}

// Proposal is one day's suggested change. Nothing in it is done until the
// owner approves it.
type Proposal struct {
	At        string           `json:"at"`
	Since     string           `json:"since,omitempty"` // the proposal before this one, "" for the first
	Add       []string         `json:"add"`
	Drop      []string         `json:"drop"`
	Risky     []map[string]any `json:"risky,omitempty"`
	Unchecked int              `json:"unchecked,omitempty"`
	Reason    string           `json:"reason,omitempty"`
	Error     string           `json:"error,omitempty"`
}

// State is the file. Every change is a whole-file atomic save.
type State struct {
	path string
	mu   sync.Mutex
}

// Open uses site_lists.json in stateDir.
func Open(stateDir string) *State {
	return &State{path: filepath.Join(stateDir, "site_lists.json")}
}

// Never treat unreadable exclusions as an empty list.
func (s *State) load(tenant string) (settings, []string, error) {
	data := settings{}
	sites := []string{}
	raw, err := os.ReadFile(s.path)
	if err != nil && !errors.Is(err, os.ErrNotExist) {
		return nil, nil, err
	}
	if err == nil {
		if err := json.Unmarshal(raw, &data); err != nil {
			return nil, nil, err
		}
		if data == nil {
			return nil, nil, errors.New("invalid site lists")
		}
	}
	if saved := data[tenant]["never_add"]; saved != nil {
		if err := json.Unmarshal(saved, &sites); err != nil {
			return nil, nil, err
		}
	}
	return data, sites, nil
}

func (s *State) NeverAdd(tenant string) ([]string, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	_, sites, err := s.load(tenant)
	return sites, err
}

// ChangeNeverAdd adds a canonical domain or removes an exact saved name.
func (s *State) ChangeNeverAdd(tenant, site string, add bool) ([]string, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	data, sites, err := s.load(tenant)
	if err != nil {
		return nil, err
	}
	if add {
		if !slices.Contains(sites, site) {
			if len(sites) >= MaxNeverAdd {
				return nil, ErrFull
			}
			sites = append(sites, site)
			slices.Sort(sites)
		}
	} else {
		sites = slices.DeleteFunc(sites, func(name string) bool { return name == site })
	}
	if sites == nil {
		sites = []string{}
	}
	if data[tenant] == nil {
		data[tenant] = map[string]json.RawMessage{}
	}
	data[tenant]["never_add"], err = json.Marshal(sites)
	if err != nil {
		return nil, err
	}
	return sites, s.save(data)
}

// save writes the file atomically: temp file, fsync, rename.
func (s *State) save(m settings) error {
	if err := os.MkdirAll(filepath.Dir(s.path), 0o755); err != nil {
		return err
	}
	b, err := json.MarshalIndent(m, "", "  ")
	if err != nil {
		return err
	}
	f, err := os.CreateTemp(filepath.Dir(s.path), ".site_lists-*")
	if err != nil {
		return err
	}
	tmp := f.Name()
	defer os.Remove(tmp)
	if _, err := f.Write(b); err != nil {
		f.Close()
		return err
	}
	if err := f.Sync(); err != nil {
		f.Close()
		return err
	}
	if err := f.Close(); err != nil {
		return err
	}
	return os.Rename(tmp, s.path)
}

// loadWatches decodes only this account's watches. Never overwrite a damaged file.
func (s *State) loadWatches(tenant string) (settings, map[string]Watch, error) {
	data, _, err := s.load(tenant)
	if err != nil {
		return nil, nil, err
	}
	ws := map[string]Watch{}
	if raw := data[tenant]["watches"]; raw != nil {
		if err := json.Unmarshal(raw, &ws); err != nil {
			return nil, nil, err
		}
		if ws == nil {
			return nil, nil, errors.New("invalid watches")
		}
	}
	return data, ws, nil
}

func (s *State) Watches(tenant string) (map[string]Watch, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	_, ws, err := s.loadWatches(tenant)
	return ws, err
}

// UpdateWatch changes one watch without overwriting the latest never-add list.
func (s *State) UpdateWatch(tenant, listID string, fn func(Watch, bool) (Watch, bool, error)) error {
	s.mu.Lock()
	defer s.mu.Unlock()
	data, ws, err := s.loadWatches(tenant)
	if err != nil {
		return err
	}
	cur, had := ws[listID]
	next, keep, err := fn(cur, had)
	if err != nil {
		return err
	}
	if keep {
		ws[listID] = next
	} else {
		delete(ws, listID)
	}
	if data[tenant] == nil {
		data[tenant] = map[string]json.RawMessage{}
	}
	data[tenant]["watches"], err = json.Marshal(ws)
	if err != nil {
		return err
	}
	return s.save(data)
}
