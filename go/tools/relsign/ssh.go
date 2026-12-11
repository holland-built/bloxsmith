package main

import (
	"crypto/ed25519"
	"crypto/sha512"
	"encoding/base64"
	"encoding/binary"
	"encoding/hex"
	"flag"
	"fmt"
	"os"
	"strings"
)

// privateKey reads and length-checks a private key flag value.
func privateKey(s string) ed25519.PrivateKey {
	priv := readKey(s)
	if len(priv) != ed25519.PrivateKeySize {
		die("private key is %d bytes, want %d", len(priv), ed25519.PrivateKeySize)
	}
	return ed25519.PrivateKey(priv)
}

// sshString is the SSH wire encoding of a byte string: uint32 length + bytes.
func sshString(b []byte) []byte {
	return append(binary.BigEndian.AppendUint32(nil, uint32(len(b))), b...)
}

// sshPublicBlob is an Ed25519 public key in SSH wire format.
func sshPublicBlob(pub ed25519.PublicKey) []byte {
	return append(sshString([]byte("ssh-ed25519")), sshString(pub)...)
}

// sshSignature builds the armored signature `ssh-keygen -Y sign -n ns` writes,
// following OpenSSH's PROTOCOL.sshsig: Ed25519 over a SHA-512 of the message.
func sshSignature(priv ed25519.PrivateKey, message []byte, ns string) string {
	const magic = "SSHSIG"
	digest := sha512.Sum512(message)

	var signed []byte
	signed = append(signed, magic...)
	signed = append(signed, sshString([]byte(ns))...)
	signed = append(signed, sshString(nil)...) // reserved
	signed = append(signed, sshString([]byte("sha512"))...)
	signed = append(signed, sshString(digest[:])...)
	rawSig := ed25519.Sign(priv, signed)

	var blob []byte
	blob = append(blob, magic...)
	blob = binary.BigEndian.AppendUint32(blob, 1) // format version
	blob = append(blob, sshString(sshPublicBlob(priv.Public().(ed25519.PublicKey)))...)
	blob = append(blob, sshString([]byte(ns))...)
	blob = append(blob, sshString(nil)...)
	blob = append(blob, sshString([]byte("sha512"))...)
	blob = append(blob, sshString(append(sshString([]byte("ssh-ed25519")), sshString(rawSig)...))...)

	enc := base64.StdEncoding.EncodeToString(blob)
	var b strings.Builder
	b.WriteString("-----BEGIN SSH SIGNATURE-----\n")
	for len(enc) > 70 {
		b.WriteString(enc[:70] + "\n")
		enc = enc[70:]
	}
	b.WriteString(enc + "\n-----END SSH SIGNATURE-----\n")
	return b.String()
}

func sshsign(args []string) {
	fs := flag.NewFlagSet("sshsign", flag.ExitOnError)
	key := fs.String("key", "", "private key, hex or @file")
	in := fs.String("in", "", "file to sign")
	out := fs.String("out", "", "signature file to write (armored SSHSIG)")
	ns := fs.String("n", "bloxsmith-release", "namespace; must match the verifier's -n")
	fs.Parse(args)
	if *key == "" || *in == "" || *out == "" {
		usage()
	}
	priv := privateKey(*key)
	body, err := os.ReadFile(*in)
	if err != nil {
		die("read %s: %v", *in, err)
	}
	if err := os.WriteFile(*out, []byte(sshSignature(priv, body, *ns)), 0o644); err != nil {
		die("write %s: %v", *out, err)
	}
	fmt.Printf("ssh-signed %s -> %s (namespace %s)\n", *in, *out, *ns)
}

// pubforms prints the public key in each form something pins it in: hex
// (go/release-key-new.pub), ssh (SIG_SSH_PUBKEY* in install.sh and install.ps1)
// and PEM (SIG_PUBKEY_PEM* in install.sh). With -key it derives the public half,
// so the private key never has to be shown to get them.
func pubforms(args []string) {
	fs := flag.NewFlagSet("pubforms", flag.ExitOnError)
	key := fs.String("key", "", "private key, hex or @file")
	pubFlag := fs.String("pub", "", "public key, hex or @file")
	fs.Parse(args)
	var pub ed25519.PublicKey
	switch {
	case *key != "":
		pub = privateKey(*key).Public().(ed25519.PublicKey)
	case *pubFlag != "":
		pk := readKey(*pubFlag)
		if len(pk) != ed25519.PublicKeySize {
			die("public key is %d bytes, want %d", len(pk), ed25519.PublicKeySize)
		}
		pub = ed25519.PublicKey(pk)
	default:
		usage()
	}
	// Ed25519 SubjectPublicKeyInfo: a fixed 12-byte DER prefix, then the key.
	spki := append([]byte{0x30, 0x2a, 0x30, 0x05, 0x06, 0x03, 0x2b, 0x65, 0x70, 0x03, 0x21, 0x00}, pub...)
	fmt.Printf("hex %s\n", hex.EncodeToString(pub))
	fmt.Printf("ssh ssh-ed25519 %s\n", base64.StdEncoding.EncodeToString(sshPublicBlob(pub)))
	fmt.Printf("pem -----BEGIN PUBLIC KEY-----\n%s\n-----END PUBLIC KEY-----\n", base64.StdEncoding.EncodeToString(spki))
}
