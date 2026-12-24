package server

import (
	"net/http"
	"path/filepath"
	"testing"

	"bloxsmith/internal/audit"
	"bloxsmith/internal/config"
	"bloxsmith/internal/httpx"
	"bloxsmith/internal/rest"
	"bloxsmith/internal/vault"
)

const demoJoinToken = "JOINTOKEN-abcdefghijklmnopqrstuvwxyz.ibjt"

func demoDeps(t *testing.T) *Deps {
	t.Helper()
	v := vault.New(filepath.Join(t.TempDir(), "vault.json"))
	if err := v.Init("correct-horse-battery-staple"); err != nil {
		t.Fatalf("vault init: %v", err)
	}
	return &Deps{
		Cfg:      &config.Config{Port: "8080", VaultMode: true},
		Vault:    v,
		Auth:     rest.NewAuth("", v.ActiveKey),
		Rest:     rest.New("http://127.0.0.1:1", rest.NewAuth("", v.ActiveKey)),
		Guard:    &httpx.Guard{Port: "8080", Host: "localhost", MutatingPaths: httpx.DefaultMutatingPaths()},
		StateDir: t.TempDir(),
		Static:   http.NotFoundHandler(),
		Audit:    audit.New(filepath.Join(t.TempDir(), "audit.jsonl"), "v-test", "test", audit.Options{TrustDir: t.TempDir()}),
	}
}

const demoChange = "c-20261101-100000"
