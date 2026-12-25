// Package sitelists reads existing exclusions for Risky names and the preview
// of a single website. Older files may also contain watches. Leave them intact.
package sitelists

import (
	"encoding/json"
	"errors"
	"os"
	"path/filepath"
)

type State struct{ path string }

func Open(stateDir string) *State {
	return &State{path: filepath.Join(stateDir, "site_lists.json")}
}

// NeverAdd returns an error on unreadable settings. Treating them as empty
// would allow Risky names to block a site the operator excluded.
func (s *State) NeverAdd(tenant string) ([]string, error) {
	raw, err := os.ReadFile(s.path)
	if errors.Is(err, os.ErrNotExist) {
		return nil, nil
	}
	if err != nil {
		return nil, err
	}
	var saved map[string]struct {
		NeverAdd []string `json:"never_add"`
	}
	if err := json.Unmarshal(raw, &saved); err != nil {
		return nil, err
	}
	return saved[tenant].NeverAdd, nil
}
