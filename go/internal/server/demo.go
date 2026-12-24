package server

import (
	"encoding/json"
	"net/http"
	"path/filepath"
	"strings"
	"time"

	demo "bloxsmith/internal/democleanup"
)

func (d *Deps) demoConfig() demo.Config {
	var c demo.Config
	if js := d.Vault.DemoConfig(); js != "" {
		_ = json.Unmarshal([]byte(js), &c)
	}
	return c
}

func (d *Deps) demoStore() demo.Store {
	return demo.Store{Dir: filepath.Join(d.StateDir, "demo")}
}

// demoFor builds a Demo bound to this request's pinned tenant credential. A
// portal account switch (a Bearer token) is refused: Terraform needs an API key.
func (d *Deps) demoFor(r *http.Request) (*demo.Demo, string) {
	c, auth := d.restFor(r).PinResolved()
	key := ""
	if strings.HasPrefix(auth, "Token ") {
		key = strings.TrimPrefix(auth, "Token ")
	}
	why := ""
	switch {
	case auth == "":
		why = "No Infoblox API key is active. Unlock the vault first."
	case key == "":
		why = "A portal account switch is active. Switch back to the API key; Terraform needs a key."
	case strings.TrimSpace(d.StateDir) == "":
		why = "This install has no state folder to keep demo runs in."
	}

	return &demo.Demo{

		Store: d.demoStore(), Run: demo.ExecRunner{}, API: c, Key: key, BaseURL: c.BaseURL(),
		Cfg: d.demoConfig(), Now: time.Now,
	}, why
}
