# BUILD.md — building & releasing the Go single binary

Bloxsmith ships as one static Go binary that embeds its frontend (`go:embed all:web`)
and cross-compiles to every OS from a single `goreleaser` run. This file documents
the distribution layer (Phase 2 of `plans/030-go-single-binary-migration.md`).

## Prerequisites

- Go toolchain (see `go/go.mod` — currently `go 1.26.9`).
- goreleaser v2: `go install github.com/goreleaser/goreleaser/v2@latest`, or your
  package manager's copy.

All commands run **from the `go/` directory** (the configs live at `go/.goreleaser.yaml` and
`go/.goreleaser.local.yaml`
because the module and the embedded `web/` assets both live here).

## Local test build (NO publish)

```bash
# go into the Go folder
cd go
# build every platform locally without publishing anything
goreleaser build --snapshot --clean
```

Produces, under `go/dist/`, cross-compiled binaries for:
- macOS **universal** (darwin amd64+arm64 merged, `replace: true`)
- windows/amd64
- linux/amd64 and linux/arm64

The version is stamped via ldflags `-X main.version={{ .Version }}`; in snapshot
mode it reads `<X.Y.Z+1>-snapshot-<commit>` (incpatch of the last semver tag).
Verify a produced binary:

```bash
# print the version built into the program
./dist/bloxsmith_darwin_all/bloxsmith --version
# start it on port 8099 in the background
PORT=8099 ./dist/bloxsmith_darwin_all/bloxsmith &
# the "current" field should match that version
curl -s localhost:8099/api/update/check
# the built-in web page should load
curl -s localhost:8099/ | head
```

To build exactly what a release would contain, signed with a throwaway key and sent
nowhere, run `bash scripts/release-local.sh --dry-run` from the repo root. The files
land in `go/dist`.

## Real release (publishes)

Releases are built, signed and published from the maintainer's Mac, from a clean
checkout of `origin/master`, with one command run from the repo root:

```bash
# build with go/.goreleaser.local.yaml, sign with the Keychain key, publish
bash scripts/release-local.sh vX.Y.Z
```

`docs/SHIP.md` lists what it checks before anything is public. GitHub only stores
the files; the GitHub Actions workflows are disabled. A release contains:
- per-OS archives (`.tar.gz`, Windows `.zip`), each with the `templates` folder,
  `LICENSE` and `NOTICE.md`
- `checksums.txt`, signed as `checksums.txt.ed25519` (checked by the app) and
  `checksums.txt.sshsig` (checked by the installers)
- `version.json` and both installers (`install.sh`, `install.ps1`)

No Docker image, Homebrew formula, SBOM or cosign signature is published any more.
`go/.goreleaser.yaml` and `go/Dockerfile.goreleaser` still describe those and are
kept only for reference.

**Windows**: no winget. Windows users run `install.ps1` from the release or download
the `_windows_amd64.zip` directly.

## What a real release needs (not for `--snapshot`)

- `gh` signed in with write access to this repo; the script passes its token to
  goreleaser to create the draft release and upload the files.
- The Ed25519 signing key in the macOS Keychain (service `bloxsmith-release-signing`,
  account `ed25519`). Its public half must match `go/release-key-new.pub` and the key
  pinned in `scripts/install.sh`.
- `goversioninfo` on PATH, for the Windows program details.
- Binary code signing (Apple notarization, Windows Authenticode) stays deliberately
  deferred. The programs are checksum-verified and Ed25519-signed, not signed by
  Apple or Microsoft.
