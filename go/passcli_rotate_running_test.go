package main

import (
	"io"
	"net"
	"os"
	"path/filepath"
	"strings"
	"testing"

	"bloxsmith/internal/vault"
)

// A RUNNING SERVER HOLDS THE OLD KEY. These two tests cover both ends of the
// same accident: rotate refuses to start while a server is up, and a server that
// was up anyway cannot write the old passphrase back afterwards.

func TestRotateIsNotUndoneByAServerStillHoldingTheOldKey(t *testing.T) {
	const oldPass, newPass = "old-passphrase-9", "brand-new-passphrase-9"
	path := newSealedVault(t, oldPass, "Alpha")

	server := vault.New(path)
	if err := server.Unlock(oldPass); err != nil {
		t.Fatal(err)
	}
	if result := rotateVault(path, oldPass, newPass, realVerify); !result.ok {
		t.Fatalf("rotate did not succeed: %s", result.msg)
	}
	after := digest(t, path)

	res := server.SetAxur("axur-not-real")
	if res["ok"] != false {
		t.Errorf("the server's stale copy reported a successful save: %v", res)
	}
	if msg, _ := res["error"].(string); !strings.Contains(msg, "changed on disk") {
		t.Errorf("the error does not say what happened: %q", msg)
	}
	if digest(t, path) != after {
		t.Error("the server's stale copy rewrote the rotated vault")
	}
	if err := vault.New(path).Unlock(newPass); err != nil {
		t.Errorf("the NEW passphrase no longer opens the vault: %v", err)
	}
	if err := vault.New(path).Unlock(oldPass); err == nil {
		t.Error("the OLD passphrase opens the vault again")
	}
}

func TestRotateRefusesWhileAServerIsUp(t *testing.T) {
	// No real keychain and no real service .env: `security` is a stub that finds
	// nothing, and HOME is a temp dir.
	bin, home := t.TempDir(), t.TempDir()
	if err := os.WriteFile(filepath.Join(bin, "security"), []byte("#!/bin/sh\nexit 44\n"), 0o755); err != nil {
		t.Fatal(err)
	}
	t.Setenv("PATH", bin)
	t.Setenv("HOME", home)
	t.Setenv("XDG_CONFIG_HOME", filepath.Join(home, ".config"))

	const oldPass, newPass = "old-passphrase-8", "brand-new-passphrase-8"
	path := newSealedVault(t, oldPass, "Alpha")
	t.Setenv("VAULT_DIR", filepath.Dir(path))
	t.Setenv("VAULT_PASSPHRASE", oldPass)
	t.Setenv("VAULT_PASSPHRASE_FILE", "")

	asked := false
	realRead := readPassphrase
	readPassphrase = func(string) (string, error) { asked = true; return newPass, nil }
	t.Cleanup(func() { readPassphrase = realRead })

	ln, err := net.Listen("tcp", "127.0.0.1:0")
	if err != nil {
		t.Fatal(err)
	}
	defer ln.Close()
	_, port, _ := net.SplitHostPort(ln.Addr().String())
	t.Setenv("HOST", "127.0.0.1")
	t.Setenv("PORT", port)

	before := digest(t, path)
	stderr, code := captureStderr(t, func() int { return runPassCLI([]string{"rotate", "--vault", path}) })
	if code != 1 {
		t.Errorf("rotate with a server up exit %d, want 1", code)
	}
	if !strings.Contains(stderr, "Stop it first") {
		t.Errorf("the refusal does not say to stop the server: %q", stderr)
	}
	if asked {
		t.Error("rotate asked for a new passphrase before refusing")
	}
	if digest(t, path) != before {
		t.Error("a refused rotate changed the vault")
	}
	if names := dirNames(t, filepath.Dir(path)); len(names) != 1 {
		t.Errorf("a refused rotate left files behind: %v", names)
	}

	// The same command goes through once nothing is listening, so the refusal
	// above came from the server and not from the setup.
	ln.Close()
	if code := runPassCLI([]string{"rotate", "--vault", path}); code != 0 {
		t.Fatalf("rotate with no server up exit %d, want 0", code)
	}
	if err := vault.New(path).Unlock(newPass); err != nil {
		t.Errorf("the new passphrase does not open the vault: %v", err)
	}
}

func captureStderr(t *testing.T, fn func() int) (string, int) {
	t.Helper()
	r, w, err := os.Pipe()
	if err != nil {
		t.Fatal(err)
	}
	real := os.Stderr
	os.Stderr = w
	defer func() { os.Stderr = real }()
	code := fn()
	w.Close()
	b, _ := io.ReadAll(r)
	return string(b), code
}
