// Package sitelists keeps each account's safety list for Risky names and
// Block this website. Older files may also contain watches. Leave them intact.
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
