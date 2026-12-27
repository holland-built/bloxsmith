# SHIP.md — release playbook for Bloxsmith

Repo: `github.com/holland-built/bloxsmith`. Run `/release` from anywhere in the repo.

**This file is the detail. The repo-root `SHIP.md` is the steps** — and it is the
only one `/release` executes (it resolves `$REPO_ROOT/SHIP.md`). Read that one to
ship; read this one to understand what shipping does.

Changes go through a pull request, and the release comes after it merges. The
root `SHIP.md` has the environments and the steps, from the UI rebuild to the release.

**Why the UI rebuild comes first.** The Go binary embeds `go/web` (`go:embed all:web`
in `go/embed.go`), so a release built without it ships the *previous* UI while every
local check passes. `scripts/check-ui-dist.sh` fails if any file in `ui/dist` is
missing from `go/web` or differs, and `scripts/release-local.sh` runs the same check
and refuses to release on a stale `go/web`. `go/web` must match `ui/dist` exactly; `check-ui-dist.sh --fix` takes old hashed files out with git.

**What is no longer published.** Releases are GitHub release files only. A new release
publishes no Docker image to ghcr.io, no Homebrew tap update, no SBOM and no cosign
or Sigstore signature. The image and the tap still exist at their last version, and
the README's **Moving from Docker or Homebrew** tells their users how to switch.
`docker-compose.yml`, `go/Dockerfile.goreleaser` and `go/.goreleaser.yaml` are kept
in the repo but nothing publishes from them. The GitHub Actions workflows (`ci`,
`release`, `mcp-drift`, `security-scan`, `upstream-sync`) are disabled on GitHub
and their files are kept.

## Guards

Kept identical to the root `SHIP.md`'s copy. Both lists previously named different
things and neither contained the other; worse, this one named `.env.*` and
`secrets/` as guarded when `.gitignore` covered only `.env` — a promise the repo
did not keep until 2026-08-11.

Never committed — enforced by `.gitignore`, not by remembering. Check any one of
them with `git check-ignore -v <path>`:
- `.env`, and `.env.*` — except `.env.example`, the tracked template
- `secrets/`
- `vault.json` — the encrypted tenant key store
- `.vault-passphrase`

Never touched by a release, and outside the repo, so git cannot see them anyway:
- `~/Library/LaunchAgents/*.plist` — the machine-local service definition
- `/tmp/bloxsmith-dev` — the dev binary `scripts/dev-serve.sh` builds and owns

## Release
The app is a self-updating Go binary (embedded UI, `bloxsmith update` / in-app
"Update now"). A release publishes the files the installers and the self-update
download, and nothing else:

- one archive per system: `macOS_universal.tar.gz`, `linux_amd64.tar.gz`,
  `linux_arm64.tar.gz`, `windows_amd64.zip`, each with the executable,
  `LICENSE` and `NOTICE.md`
- `checksums.txt`, and its two signatures: `checksums.txt.ed25519` (checked by the
  app) and `checksums.txt.sshsig` (checked by the installers)
- `version.json`, `install.sh` and `install.ps1`

### How to cut one

From a clean checkout of `origin/master`, on the maintainer's Mac:

```bash
# move to exactly what is on GitHub, with nothing changed locally
git fetch origin --tags && git switch --detach origin/master
# build, sign and publish
bash scripts/release-local.sh vX.Y.Z
```

`bash scripts/release-local.sh --dry-run` builds and signs with a throwaway key into
`go/dist` and sends nothing to GitHub.

It builds with goreleaser and `go/.goreleaser.local.yaml`, and signs with the Ed25519
key in this Mac's Keychain (service `bloxsmith-release-signing`, account `ed25519`).
GitHub only stores the files. Before anything is public it checks, and stops on the
first failure:

1. Only one release runs at a time on this Mac.
2. The tools it needs are installed (`git`, `go`, `goreleaser`, `goversioninfo`,
   `npm`, `ssh-keygen`, `gh`, `security`).
3. The working tree is clean and is exactly `origin/master`.
4. The version looks like `vX.Y.Z`, no tag or release (drafts included) has that
   name yet, and it is newer than the latest release.
5. The latest published release already carries the current signing key, so
   installed copies will trust the new one.
6. The `release.yml` workflow is disabled on GitHub, so it cannot rebuild the tag.
7. The Keychain key matches `go/release-key-new.pub` and the key pinned in
   `scripts/install.sh`, and the key tests in `go/signing_test.go` pass.
8. A fresh UI build matches `go/web`.

Then it uploads everything to a draft release, signs `checksums.txt` both ways,
verifies both signatures the way the app and the installers will, uploads them,
checks the draft's `checksums.txt` is the file that was signed and that every
expected file is there, and only then publishes. Publishing creates the tag. If
anything fails before that, nothing is public and the draft stays for a look
(`gh release delete vX.Y.Z` removes it).

## Enterprise deploy hardening

- **Verify the checksum and signature**: the installer and `bloxsmith update` do both
  automatically against the release's `checksums.txt` and fail closed on a mismatch.
  The public key is built into the program (`go/signing.go`) and pinned in both
  installer scripts. See **Code signing** in the [README](../README.md).
- **Pin a version**: `install.sh --version vX.Y.Z` installs that release.
- **Updating.** The Go binary self-updates: the top bar shows an Update button with the new version, which
  downloads the release archive, verifies its checksum and signature, swaps the binary
  in one step and restarts (a stepped window shows check, download, verify, apply,
  restart). `bloxsmith update` does the download, verify and swap without a window,
  but restarts nothing: a server already running keeps the old binary until you
  restart it (`bloxsmith service restart`, or stop and start it).
- **Rollback:** manual only. Reinstall the older version with
  `install.sh --version vX.Y.Z`; your keys and settings are kept.

## How the update check works

The server checks GitHub Releases for `holland-built/bloxsmith` **only when
asked** — there is no background timer, so an idle server makes no requests at
all. `GET /api/update/check` is the check; the dashboard calls it on page load
and every 6 hours per open tab, and `bloxsmith update` calls it from the command
line. The browser never contacts GitHub directly — the server does the check and
the browser just reads the result.

The answer is remembered in memory for **30 minutes (±3 minutes)** so repeat page
loads do not each spend a request against GitHub's unauthenticated limit of 60
requests/hour, which is shared by every machine behind the same public IP. The
response says which it is: `cached` (true/false) and `checkedAt` (when GitHub was
actually contacted). A failed check reports `error` and is never replaced by the
last good answer — "the check failed" and "you are up to date" are different
answers and render differently. Applying an update always fetches fresh; the
cache is on the check only. The cache is per process — restarting the server
clears it.

`GET /api/vault/status` also embeds an `update` object, but only
`{current, checkDisabled, selfUpdate}` in it carry information; its `latest`,
`available` and `url` are always empty/false placeholders because that endpoint
does no network call. `/api/update/check` is the only source of a real answer.

`DISABLE_UPDATE_CHECK=1` stops `GET /api/update/check` contacting GitHub. It
returns the running version plus `checkDisabled: true` and no `latest` —
**deliberately not the same as "you are on the newest version"**, since nothing
was looked up; the dashboard then shows no update UI at all. Honest scope: this
switches off the automatic/browser-driven check only. Explicitly running
`bloxsmith update`, or `POST /api/update/apply`, still contacts GitHub — those
are direct operator requests to update, not background polling.

## SBOMs and cosign signatures

Releases up to v3.244.0 also carried SBOM files (`*.sbom.json`), and some older
ones a cosign signature. Releases from v3.245.0 on have neither, and the Docker image
on ghcr.io stays at the last version it was published for. To list what a release is built from, read `go/go.mod` and
`ui/package-lock.json` at that tag, or run `syft` on the downloaded archive.
