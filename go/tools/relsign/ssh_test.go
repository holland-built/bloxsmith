package main

import (
	"crypto/ed25519"
	"crypto/rand"
	"encoding/base64"
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	"testing"
)

// The installers check checksums.txt.sshsig with ssh-keygen, so the only proof
// that sshSignature is right is ssh-keygen accepting it — and refusing it for
// the wrong key or edited content.
func TestSSHSignatureVerifiesWithSSHKeygen(t *testing.T) {
	if _, err := exec.LookPath("ssh-keygen"); err != nil {
		t.Skip("ssh-keygen not installed")
	}
	pub, priv, _ := ed25519.GenerateKey(rand.Reader)
	dir := t.TempDir()
	msg := []byte("abc123  bloxsmith_9.9.9_macOS_universal.tar.gz\n")
	sigPath := filepath.Join(dir, "checksums.txt.sshsig")
	if err := os.WriteFile(sigPath, []byte(sshSignature(priv, msg, "bloxsmith-release")), 0o600); err != nil {
		t.Fatal(err)
	}
	signers := func(p ed25519.PublicKey) string {
		path := filepath.Join(dir, "allowed_signers")
		line := "bloxsmith-release-signing ssh-ed25519 " + base64.StdEncoding.EncodeToString(sshPublicBlob(p)) + "\n"
		if err := os.WriteFile(path, []byte(line), 0o600); err != nil {
			t.Fatal(err)
		}
		return path
	}
	verify := func(allowed string, body []byte) error {
		cmd := exec.Command("ssh-keygen", "-Y", "verify", "-f", allowed, "-I", "bloxsmith-release-signing",
			"-n", "bloxsmith-release", "-s", sigPath)
		cmd.Stdin = strings.NewReader(string(body))
		return cmd.Run()
	}

	if err := verify(signers(pub), msg); err != nil {
		t.Fatalf("ssh-keygen rejected a genuine signature: %v", err)
	}
	if verify(signers(pub), append(msg, 'x')) == nil {
		t.Fatal("ssh-keygen accepted the signature over edited content")
	}
	other, _, _ := ed25519.GenerateKey(rand.Reader)
	if verify(signers(other), msg) == nil {
		t.Fatal("ssh-keygen accepted the signature for a different key")
	}
}
