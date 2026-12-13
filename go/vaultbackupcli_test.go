package main

import (
	"archive/tar"
	"bytes"
	"compress/gzip"
	"os"
	"path/filepath"
	"slices"
	"testing"
)

// BACKUP AND RESTORE — the tests that matter are the refusals.
//
// A round trip that works is the easy half and it is tested first. The half that
// actually decides whether this feature is safe is what happens when it is
// pointed at the wrong thing: a state dir that is not there, a target that
// already holds a live install, a command line with the confirmation missing,
// and an archive that is not what it claims to be. Every one of those, done
// wrong, destroys the tenant keys this whole product exists to hold — so each
// gets a test that fails if the guard is removed, not merely a comment saying
// the guard is there.

// fakeStateDir builds a state directory shaped like a real one: the encrypted
// vault, the audit log, a saved view in its subdirectory, and a binary file
// (the brand logo) so a text-only round trip cannot pass by accident.
func fakeStateDir(t *testing.T) string {
	t.Helper()
	dir := t.TempDir()
	write := func(rel string, b []byte) {
		t.Helper()
		p := filepath.Join(dir, rel)
		if err := os.MkdirAll(filepath.Dir(p), 0o700); err != nil {
			t.Fatal(err)
		}
		if err := os.WriteFile(p, b, 0o600); err != nil {
			t.Fatal(err)
		}
	}
	// Real-shaped: the {v, salt, data} envelope vault.go writes, not a
	// placeholder — so a change that started parsing the file instead of copying
	// its bytes would still be exercised against something it could parse.
	write("vault.json", []byte(`{"v":2,"salt":"YWJjZGVmZ2hpamtsbW5vcA==",`+
		`"data":"gAAAAABn0000000000000000000000000000000000000000000000000000"}`))
	write("audit_log.jsonl", []byte("{\"event\":\"boot\",\"seq\":1}\n{\"event\":\"unlock\",\"seq\":2}\n"))
	write("brand.json", []byte(`{"title":"Acme NOC"}`))
	write("alert_state.json", []byte(`{"snoozed":{}}`))
	write("views/by-site.json", []byte(`{"name":"by-site","filters":[]}`))
	write("teardown-exports/ams-2026.json", []byte(`{"objects":[]}`))
	// Bytes that are not valid UTF-8 and include a NUL: a gzip/tar path that
	// mangled binary content would show up here and nowhere else.
	write("logo.png", []byte{0x89, 'P', 'N', 'G', 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0xff, 0xfe, 0x42})
	return dir
}

// snapshot reads every file under dir into a path -> content map, for a
// byte-level comparison of two directories.
func snapshot(t *testing.T, dir string) map[string][]byte {
	t.Helper()
	out := map[string][]byte{}
	err := filepath.Walk(dir, func(p string, fi os.FileInfo, err error) error {
		if err != nil || fi.IsDir() {
			return err
		}
		rel, err := filepath.Rel(dir, p)
		if err != nil {
			return err
		}
		b, err := os.ReadFile(p)
		if err != nil {
			return err
		}
		out[filepath.ToSlash(rel)] = b
		return nil
	})
	if err != nil {
		t.Fatal(err)
	}
	return out
}

func TestVaultBackupRestoreRoundTripIsByteIdentical(t *testing.T) {
	src := fakeStateDir(t)
	want := snapshot(t, src)
	archive := filepath.Join(t.TempDir(), "backup.tar.gz")

	if code := runVaultBackupCLI([]string{archive, "--state-dir", src}); code != 0 {
		t.Fatalf("vault-backup exit %d, want 0", code)
	}

	// The archive itself must not be readable by anyone but its owner: it is the
	// vault, in a directory an operator is far more likely to leave lying around.
	fi, err := os.Stat(archive)
	if err != nil {
		t.Fatal(err)
	}
	if got := fi.Mode().Perm(); got != 0o600 {
		t.Errorf("archive mode %04o, want 0600", got)
	}

	dst := filepath.Join(t.TempDir(), "restored")
	if code := runVaultRestoreCLI([]string{archive, "--confirm", "restore", "--state-dir", dst}); code != 0 {
		t.Fatalf("vault-restore exit %d, want 0", code)
	}

	got := snapshot(t, dst)
	if len(got) != len(want) {
		t.Fatalf("restored %d files, backed up %d\n  got:  %v\n  want: %v",
			len(got), len(want), keys(got), keys(want))
	}
	for name, wantBytes := range want {
		gotBytes, ok := got[name]
		if !ok {
			t.Errorf("%s is missing after restore", name)
			continue
		}
		if !bytes.Equal(gotBytes, wantBytes) {
			t.Errorf("%s differs after the round trip:\n  got  %q\n  want %q", name, gotBytes, wantBytes)
		}
	}

	// The one file whose permissions are forced rather than copied.
	vfi, err := os.Stat(filepath.Join(dst, "vault.json"))
	if err != nil {
		t.Fatal(err)
	}
	if got := vfi.Mode().Perm(); got != 0o600 {
		t.Errorf("restored vault.json mode %04o, want 0600", got)
	}
}

func keys(m map[string][]byte) []string {
	out := make([]string, 0, len(m))
	for k := range m {
		out = append(out, k)
	}
	return out
}

// A .env in the state dir usually holds the auto-unlock passphrase. Putting it
// in the archive next to the vault it opens would make encrypting that vault
// decorative — the single most valuable line in this file if it ever regresses.
func TestVaultBackupLeavesEnvBehind(t *testing.T) {
	src := fakeStateDir(t)
	if err := os.WriteFile(filepath.Join(src, ".env"), []byte("VAULT_PASSPHRASE=hunter2\n"), 0o600); err != nil {
		t.Fatal(err)
	}
	archive := filepath.Join(t.TempDir(), "backup.tar.gz")
	if code := runVaultBackupCLI([]string{archive, "--state-dir", src}); code != 0 {
		t.Fatalf("vault-backup exit %d, want 0", code)
	}
	for _, name := range archiveNames(t, archive) {
		if name == ".env" {
			t.Fatal(".env was included in the backup — the auto-unlock passphrase is now " +
				"sitting in plaintext inside the same archive as the vault it opens")
		}
	}
	// And the passphrase must not be anywhere in the decompressed stream either,
	// under any name.
	if bytes.Contains(archiveBody(t, archive), []byte("hunter2")) {
		t.Fatal("the passphrase from .env appears in the archive body")
	}
}

func TestVaultBackupOnMissingStateDirFailsCleanly(t *testing.T) {
	missing := filepath.Join(t.TempDir(), "no-such-state-dir")
	archive := filepath.Join(t.TempDir(), "backup.tar.gz")

	if code := runVaultBackupCLI([]string{archive, "--state-dir", missing}); code == 0 {
		t.Fatal("vault-backup succeeded against a state dir that does not exist")
	}
	// It must not leave an empty-but-valid archive behind. That file would look
	// exactly like a good backup to the operator about to destroy the original.
	if _, err := os.Stat(archive); err == nil {
		t.Fatal("a backup file was created for a state dir that does not exist")
	}
}

func TestVaultBackupRefusesToOverwriteWithoutForce(t *testing.T) {
	src := fakeStateDir(t)
	archive := filepath.Join(t.TempDir(), "backup.tar.gz")
	existing := []byte("an older, good backup")
	if err := os.WriteFile(archive, existing, 0o600); err != nil {
		t.Fatal(err)
	}

	if code := runVaultBackupCLI([]string{archive, "--state-dir", src}); code == 0 {
		t.Fatal("vault-backup overwrote an existing archive without --force")
	}
	if b, err := os.ReadFile(archive); err != nil || !bytes.Equal(b, existing) {
		t.Fatal("the existing archive was modified by a refused backup")
	}
	if code := runVaultBackupCLI([]string{archive, "--state-dir", src, "--force"}); code != 0 {
		t.Fatalf("vault-backup --force exit %d, want 0", code)
	}
	if b, _ := os.ReadFile(archive); bytes.Equal(b, existing) {
		t.Fatal("--force did not overwrite the archive")
	}
}

func TestVaultRestoreRefusesWithoutConfirm(t *testing.T) {
	archive := goodArchive(t)
	dst := filepath.Join(t.TempDir(), "restored")

	for _, args := range [][]string{
		{archive, "--state-dir", dst},                         // no --confirm at all
		{archive, "--confirm", "yes", "--state-dir", dst},     // the wrong word
		{archive, "--confirm", "RESTORE", "--state-dir", dst}, // right word, wrong case
	} {
		if code := runVaultRestoreCLI(args); code == 0 {
			t.Fatalf("vault-restore ran with args %v — the confirmation gate did nothing", args)
		}
		if _, err := os.Stat(dst); err == nil {
			t.Fatalf("args %v: a refused restore created %s", args, dst)
		}
	}
}

func TestVaultRestoreRefusesNonEmptyDirWithoutForce(t *testing.T) {
	archive := goodArchive(t)
	dst := t.TempDir()
	live := filepath.Join(dst, "vault.json")
	original := []byte(`{"v":2,"salt":"THE-LIVE-ONE","data":"do-not-lose-me"}`)
	if err := os.WriteFile(live, original, 0o600); err != nil {
		t.Fatal(err)
	}

	if code := runVaultRestoreCLI([]string{archive, "--confirm", "restore", "--state-dir", dst}); code == 0 {
		t.Fatal("vault-restore overwrote a non-empty state dir without --force")
	}
	if b, err := os.ReadFile(live); err != nil || !bytes.Equal(b, original) {
		t.Fatal("the live vault.json was replaced by a restore that was supposed to refuse")
	}

	if code := runVaultRestoreCLI([]string{archive, "--confirm", "restore", "--state-dir", dst, "--force"}); code != 0 {
		t.Fatalf("vault-restore --force exit %d, want 0", code)
	}
	if b, _ := os.ReadFile(live); bytes.Equal(b, original) {
		t.Fatal("--force did not replace the live vault.json")
	}
}

// The vault being replaced is moved aside, not deleted: restoring the wrong
// archive over a live vault must not also be the end of the tenant keys.
func TestVaultRestoreForceKeepsTheReplacedVaultAsideAsPreRestore(t *testing.T) {
	archive := goodArchive(t)
	dst := t.TempDir()
	live := filepath.Join(dst, "vault.json")
	original := []byte(`{"v":2,"salt":"THE-LIVE-ONE","data":"do-not-lose-me"}`)
	if err := os.WriteFile(live, original, 0o600); err != nil {
		t.Fatal(err)
	}
	if code := runVaultRestoreCLI([]string{archive, "--confirm", "restore", "--state-dir", dst, "--force"}); code != 0 {
		t.Fatalf("vault-restore --force exit %d, want 0", code)
	}
	kept, err := os.ReadFile(live + ".pre-restore")
	if err != nil || !bytes.Equal(kept, original) {
		t.Fatalf("the replaced vault.json was not kept as vault.json.pre-restore: %v", err)
	}
	if info, err := os.Stat(live + ".pre-restore"); err != nil || info.Mode().Perm() != 0o600 {
		t.Fatalf("the kept copy holds every tenant key and must stay 0600: %v %v", info, err)
	}
}

// A restore is all-or-nothing. --force replaces what the archive names and
// leaves everything else alone, which is a real limitation the help text
// promises; if that ever silently became a wipe, an operator would lose the
// files they were relying on it to keep.
func TestVaultRestoreForceLeavesUnrelatedFilesAlone(t *testing.T) {
	archive := goodArchive(t)
	dst := t.TempDir()
	unrelated := filepath.Join(dst, "operator-notes.txt")
	if err := os.WriteFile(unrelated, []byte("keep me"), 0o600); err != nil {
		t.Fatal(err)
	}
	if code := runVaultRestoreCLI([]string{archive, "--confirm", "restore", "--state-dir", dst, "--force"}); code != 0 {
		t.Fatalf("vault-restore --force exit %d, want 0", code)
	}
	if b, err := os.ReadFile(unrelated); err != nil || string(b) != "keep me" {
		t.Fatalf("--force removed a file the archive did not name: %v", err)
	}
}

// PATH TRAVERSAL. The archive is rejected whole — not sanitised, not partially
// applied. Both halves are asserted: nothing lands outside the target, and
// nothing from the archive lands inside it either.
func TestVaultRestoreRejectsPathTraversal(t *testing.T) {
	for _, entry := range []string{
		"../escaped.json",
		"views/../../escaped.json",
		"/etc/escaped.json",
	} {
		t.Run(entry, func(t *testing.T) {
			outside := t.TempDir()
			archive := filepath.Join(outside, "evil.tar.gz")
			writeTarGz(t, archive, []tarEntry{
				{name: "vault.json", body: []byte(`{"v":2}`)},
				{name: entry, body: []byte("owned")},
			})

			dst := filepath.Join(outside, "state")
			if code := runVaultRestoreCLI([]string{archive, "--confirm", "restore", "--state-dir", dst}); code == 0 {
				t.Fatalf("vault-restore accepted an archive containing %q", entry)
			}
			// The benign entry that came BEFORE the malicious one must not have
			// survived: a rejection that still applied the first half would leave
			// a state dir the operator believes was restored.
			if _, err := os.Stat(filepath.Join(dst, "vault.json")); err == nil {
				t.Error("the archive was partially applied despite being rejected")
			}
			if _, err := os.Stat(filepath.Join(outside, "escaped.json")); err == nil {
				t.Error("a file was written outside the target directory")
			}
			// And no staging directory was left behind.
			if entries, err := os.ReadDir(dst); err == nil && len(entries) > 0 {
				t.Errorf("the target directory is not empty after a rejected restore: %v", entries)
			}
		})
	}
}

// The other half of the traversal problem: a symlink entry needs no ".." to
// write outside the root.
func TestVaultRestoreRejectsSymlinkEntry(t *testing.T) {
	outside := t.TempDir()
	archive := filepath.Join(outside, "evil.tar.gz")
	writeTarGz(t, archive, []tarEntry{
		{name: "sneaky", link: "/etc", typeflag: tar.TypeSymlink},
	})
	dst := filepath.Join(outside, "state")
	if code := runVaultRestoreCLI([]string{archive, "--confirm", "restore", "--state-dir", dst}); code == 0 {
		t.Fatal("vault-restore accepted an archive containing a symlink entry")
	}
}

func TestVaultRestoreRejectsAnArchiveThatIsNotOne(t *testing.T) {
	dir := t.TempDir()
	notGzip := filepath.Join(dir, "notes.txt")
	if err := os.WriteFile(notGzip, []byte("this is not a backup"), 0o600); err != nil {
		t.Fatal(err)
	}
	dst := filepath.Join(dir, "state")
	if code := runVaultRestoreCLI([]string{notGzip, "--confirm", "restore", "--state-dir", dst}); code == 0 {
		t.Fatal("vault-restore accepted a file that is not a gzip archive")
	}
}

// --- helpers -------------------------------------------------------------

// goodArchive produces a real backup of a real fake state dir, via the real
// command. Hand-authoring the tar would only prove the reader agrees with
// whoever typed the fixture, and would keep passing after the writer drifted.
func goodArchive(t *testing.T) string {
	t.Helper()
	archive := filepath.Join(t.TempDir(), "backup.tar.gz")
	if code := runVaultBackupCLI([]string{archive, "--state-dir", fakeStateDir(t)}); code != 0 {
		t.Fatalf("building the fixture archive failed with exit %d", code)
	}
	return archive
}

type tarEntry struct {
	name     string
	body     []byte
	link     string
	typeflag byte
}

func writeTarGz(t *testing.T, dest string, entries []tarEntry) {
	t.Helper()
	f, err := os.Create(dest)
	if err != nil {
		t.Fatal(err)
	}
	defer f.Close()
	gz := gzip.NewWriter(f)
	tw := tar.NewWriter(gz)
	for _, e := range entries {
		flag := e.typeflag
		if flag == 0 {
			flag = tar.TypeReg
		}
		hdr := &tar.Header{
			Name: e.name, Mode: 0o600, Typeflag: flag,
			Size: int64(len(e.body)), Linkname: e.link,
		}
		if flag != tar.TypeReg {
			hdr.Size = 0
		}
		if err := tw.WriteHeader(hdr); err != nil {
			t.Fatal(err)
		}
		if flag == tar.TypeReg {
			if _, err := tw.Write(e.body); err != nil {
				t.Fatal(err)
			}
		}
	}
	if err := tw.Close(); err != nil {
		t.Fatal(err)
	}
	if err := gz.Close(); err != nil {
		t.Fatal(err)
	}
}

func archiveNames(t *testing.T, archive string) []string {
	t.Helper()
	f, err := os.Open(archive)
	if err != nil {
		t.Fatal(err)
	}
	defer f.Close()
	gz, err := gzip.NewReader(f)
	if err != nil {
		t.Fatal(err)
	}
	defer gz.Close()
	var names []string
	tr := tar.NewReader(gz)
	for {
		hdr, err := tr.Next()
		if err != nil {
			break
		}
		names = append(names, hdr.Name)
	}
	return names
}

func archiveBody(t *testing.T, archive string) []byte {
	t.Helper()
	f, err := os.Open(archive)
	if err != nil {
		t.Fatal(err)
	}
	defer f.Close()
	gz, err := gzip.NewReader(f)
	if err != nil {
		t.Fatal(err)
	}
	defer gz.Close()
	var buf bytes.Buffer
	if _, err := buf.ReadFrom(gz); err != nil {
		t.Fatal(err)
	}
	return buf.Bytes()
}

// A --force run that fails must leave the archive it was going to replace
// exactly as it was. It used to truncate that file before reading a single byte
// of state and then delete it on the way out, so one unreadable file in the state
// dir cost the operator their last good backup.
//
// Run with the destination both outside and INSIDE the state dir, because inside
// is the case where the old archive and the temporary file are also candidates
// for being archived themselves.
func TestVaultBackupFailedForceKeepsTheOldArchive(t *testing.T) {
	if os.Geteuid() == 0 {
		t.Skip("root can read a 0000 file, so the failure this needs cannot be staged")
	}
	for _, inside := range []bool{false, true} {
		src := fakeStateDir(t)
		destDir := t.TempDir()
		if inside {
			destDir = src
		}
		archive := filepath.Join(destDir, "backup.tar.gz")
		if code := runVaultBackupCLI([]string{archive, "--state-dir", src}); code != 0 {
			t.Fatalf("inside=%v: first backup exit %d, want 0", inside, code)
		}
		good, err := os.ReadFile(archive)
		if err != nil {
			t.Fatal(err)
		}
		before := dirNames(t, destDir)

		// Sorts last, so the archive is well under way when the read fails.
		blocked := filepath.Join(src, "zz-unreadable")
		if err := os.WriteFile(blocked, []byte("x"), 0o000); err != nil {
			t.Fatal(err)
		}
		if inside {
			before = append(before, "zz-unreadable")
		}

		if code := runVaultBackupCLI([]string{archive, "--state-dir", src, "--force"}); code != 1 {
			t.Fatalf("inside=%v: failing --force run exit %d, want 1", inside, code)
		}
		after, err := os.ReadFile(archive)
		if err != nil {
			t.Fatalf("inside=%v: the last good backup is gone: %v", inside, err)
		}
		if !bytes.Equal(after, good) {
			t.Errorf("inside=%v: the last good backup was changed by a failed run", inside)
		}
		if got := dirNames(t, destDir); !slices.Equal(got, before) {
			t.Errorf("inside=%v: files left behind: got %v, want %v", inside, got, before)
		}
	}
}

// The other half: a --force run that works replaces the old archive, tightens
// its mode, and neither the old archive nor the temporary file ends up inside.
func TestVaultBackupForceReplacesWithAnArchiveThatOpens(t *testing.T) {
	src := fakeStateDir(t)
	want := snapshot(t, src)
	archive := filepath.Join(src, "backup.tar.gz")
	if err := os.WriteFile(archive, []byte("an older backup"), 0o644); err != nil {
		t.Fatal(err)
	}

	if code := runVaultBackupCLI([]string{archive, "--state-dir", src, "--force"}); code != 0 {
		t.Fatalf("vault-backup --force exit %d, want 0", code)
	}
	fi, err := os.Stat(archive)
	if err != nil {
		t.Fatal(err)
	}
	if got := fi.Mode().Perm(); got != 0o600 {
		t.Errorf("replaced archive mode %04o, want 0600", got)
	}

	dst := filepath.Join(t.TempDir(), "restored")
	if code := runVaultRestoreCLI([]string{archive, "--confirm", "restore", "--state-dir", dst}); code != 0 {
		t.Fatalf("vault-restore exit %d, want 0", code)
	}
	got := snapshot(t, dst)
	if len(got) != len(want) {
		t.Fatalf("restored %v, want %v", keys(got), keys(want))
	}
	for name := range want {
		if !bytes.Equal(got[name], want[name]) {
			t.Errorf("%s differs after the round trip", name)
		}
	}
}

// The archive is renamed into place, and a rename replaces whatever has that
// name. A link must keep pointing at the real file, and something that is not a
// file at all (/dev/null, a directory) must be refused rather than replaced.
func TestVaultBackupForceOnALinkAndOnADirectory(t *testing.T) {
	src, dir := fakeStateDir(t), t.TempDir()
	real := filepath.Join(dir, "real.tar.gz")
	link := filepath.Join(dir, "latest.tar.gz")
	if err := os.WriteFile(real, []byte("an older backup"), 0o600); err != nil {
		t.Fatal(err)
	}
	if err := os.Symlink(real, link); err != nil {
		t.Skipf("symlinks are not available here: %v", err)
	}
	if code := runVaultBackupCLI([]string{link, "--state-dir", src, "--force"}); code != 0 {
		t.Fatalf("vault-backup --force through a link exit %d, want 0", code)
	}
	if fi, err := os.Lstat(link); err != nil || fi.Mode()&os.ModeSymlink == 0 {
		t.Error("the link was replaced by a file")
	}
	if len(archiveNames(t, real)) == 0 {
		t.Error("the file the link points at was not replaced by a readable archive")
	}

	sub := filepath.Join(dir, "sub")
	if err := os.Mkdir(sub, 0o700); err != nil {
		t.Fatal(err)
	}
	if code := runVaultBackupCLI([]string{sub, "--state-dir", src, "--force"}); code != 1 {
		t.Errorf("vault-backup --force onto a directory exit %d, want 1", code)
	}
	if fi, err := os.Stat(sub); err != nil || !fi.IsDir() {
		t.Error("the directory is gone")
	}
}

func dirNames(t *testing.T, dir string) []string {
	t.Helper()
	entries, err := os.ReadDir(dir)
	if err != nil {
		t.Fatal(err)
	}
	var names []string
	for _, e := range entries {
		names = append(names, e.Name())
	}
	return names
}

// The finished archive's name lives in its folder. If that cannot be flushed the
// archive must stay, and the backup must not be reported as failed.
func TestVaultBackupKeepsTheArchiveWhenItsFolderCannotBeFlushed(t *testing.T) {
	old := syncFolder
	t.Cleanup(func() { syncFolder = old })
	dest := filepath.Join(t.TempDir(), "backup.tar.gz")
	flushed := ""
	syncFolder = func(dir string) error { flushed = dir; return os.ErrPermission }

	if _, _, _, err := writeStateArchive(fakeStateDir(t), dest); err != nil {
		t.Fatalf("a finished archive was reported as failed: %v", err)
	}
	if flushed != filepath.Dir(dest) {
		t.Errorf("flushed %q, want the archive's folder %q", flushed, filepath.Dir(dest))
	}
	if _, err := os.Stat(dest); err != nil {
		t.Errorf("the finished archive is gone: %v", err)
	}
}

// Each of these used to replace a good archive, or the vault, and report success.
func TestVaultBackupForceRefusesWhatWouldLoseData(t *testing.T) {
	oldBackup := func(t *testing.T) string {
		p := filepath.Join(t.TempDir(), "backup.tar.gz")
		if err := os.WriteFile(p, []byte("the last good backup"), 0o600); err != nil {
			t.Fatal(err)
		}
		return p
	}

	t.Run("an empty state directory", func(t *testing.T) {
		dest := oldBackup(t)
		if code := runVaultBackupCLI([]string{dest, "--state-dir", t.TempDir(), "--force"}); code == 0 {
			t.Error("exit 0 for a backup of nothing")
		}
		if b, _ := os.ReadFile(dest); string(b) != "the last good backup" {
			t.Errorf("the old backup was replaced: %q", b)
		}
	})

	t.Run("a state directory that lost its vault", func(t *testing.T) {
		src, dest := fakeStateDir(t), oldBackup(t)
		if err := os.Remove(filepath.Join(src, "vault.json")); err != nil {
			t.Fatal(err)
		}
		if code := runVaultBackupCLI([]string{dest, "--state-dir", src, "--force"}); code == 0 {
			t.Error("exit 0 for a backup without the vault over an older one")
		}
		if b, _ := os.ReadFile(dest); string(b) != "the last good backup" {
			t.Errorf("the old backup was replaced: %q", b)
		}
		if code := runVaultBackupCLI([]string{filepath.Join(t.TempDir(), "new.tar.gz"), "--state-dir", src}); code != 0 {
			t.Errorf("exit %d for a new file, want 0", code)
		}
	})

	t.Run("the vault itself", func(t *testing.T) {
		src := fakeStateDir(t)
		want := snapshot(t, src)
		if code := runVaultBackupCLI([]string{filepath.Join(src, "vault.json"), "--state-dir", src, "--force"}); code == 0 {
			t.Error("exit 0 for a backup over the vault")
		}
		if got := snapshot(t, src); !bytes.Equal(got["vault.json"], want["vault.json"]) || len(got) != len(want) {
			t.Error("the vault was changed")
		}
	})

	t.Run("a linked state directory is followed", func(t *testing.T) {
		src, dest := fakeStateDir(t), oldBackup(t)
		link := filepath.Join(t.TempDir(), "state")
		if err := os.Symlink(src, link); err != nil {
			t.Skipf("symlinks are not available here: %v", err)
		}
		if code := runVaultBackupCLI([]string{dest, "--state-dir", link, "--force"}); code != 0 {
			t.Fatalf("exit %d, want 0", code)
		}
		if names := archiveNames(t, dest); !slices.Contains(names, "vault.json") {
			t.Errorf("the vault is not in the archive: %v", names)
		}
	})
}
