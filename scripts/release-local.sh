#!/usr/bin/env bash
# release-local.sh: build, sign and publish a Bloxsmith release from this Mac.
#
#   bash scripts/release-local.sh vX.Y.Z      # real release to GitHub
#   bash scripts/release-local.sh --dry-run   # build + sign with a throwaway key into go/dist, no GitHub
#
# GitHub only stores the files. The build runs here with goreleaser and
# go/.goreleaser.local.yaml, and checksums.txt is signed with the Ed25519 key in
# the macOS Keychain (service bloxsmith-release-signing, account ed25519, value:
# the 128-hex-character private key that `relsign keygen` prints). Its public
# half must be in go/release-key-new.pub and pinned in both installers, which
# go/signing_test.go checks.
#
# Order of a real release, and why:
#   1. refuse unless the tree is clean and exactly origin/master
#   2. refuse unless the Keychain key matches go/release-key-new.pub, BEFORE
#      anything is built or uploaded
#   3. rebuild the UI; refuse if go/web is stale
#   4. goreleaser uploads everything to a DRAFT release (not public, not latest)
#   5. sign checksums.txt twice (.ed25519 for the app, .sshsig for the
#      installers), verify both, upload them, check the draft's checksums.txt is
#      byte-for-byte the one signed
#   6. publish the draft, which creates the tag at the built commit
# If anything fails before step 6, nothing is public; the draft stays for a look
# (gh release delete vX.Y.Z removes it).
#
# The private key is only ever in a 0600 file inside a private temp folder that
# is removed on exit. It is never printed or passed on a command line.
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$ROOT"

REPO_SLUG="holland-built/bloxsmith"
NAMESPACE="bloxsmith-release"
SIGNER_ID="bloxsmith-release-signing"
START=$SECONDS

die()  { echo "release-local: $*" >&2; exit 1; }
step() { printf '\n== [%3ds] %s\n' "$((SECONDS - START))" "$*"; }

DRY=no
VERSION=""
case "${1:-}" in
  --dry-run) DRY=yes ;;
  v[0-9]*)   VERSION="$1" ;;
  *) die "usage: release-local.sh vX.Y.Z | --dry-run" ;;
esac
if [ "$DRY" = no ]; then
  printf '%s' "$VERSION" | grep -Eq '^v[0-9]+\.[0-9]+\.[0-9]+(-[0-9A-Za-z.-]+)?$' \
    || die "version must look like v1.2.3, got '$VERSION'"
fi

umask 077
# One release at a time on this Mac: two runs of the same version could both
# pass the "already exists" checks before either creates its draft.
# A fixed path, not TMPDIR, so every run on this Mac sees the same lock.
mkdir -p "$HOME/Library/Caches"
LOCK="$HOME/Library/Caches/bloxsmith-release.lock"
mkdir "$LOCK" 2>/dev/null || die "another release is already running (remove $LOCK if it is left over from a crash)"
WORK="$(mktemp -d "${TMPDIR:-/tmp}/bloxsmith-release.XXXXXX")"
trap 'rm -rf "$WORK"; rmdir "$LOCK" 2>/dev/null' EXIT

# --- tools --------------------------------------------------------------------
step "checking tools"
for t in git go goreleaser goversioninfo npm ssh-keygen; do
  command -v "$t" >/dev/null 2>&1 || die "$t is not on PATH"
done
if [ "$DRY" = no ]; then
  command -v gh >/dev/null 2>&1 || die "gh is not on PATH"
  command -v security >/dev/null 2>&1 || die "security (macOS Keychain tool) is not on PATH"
fi
( cd go && go build -o "$WORK/relsign" ./tools/relsign ) || die "could not build go/tools/relsign"
RELSIGN="$WORK/relsign"

# The pinned public keys: the new one from go/release-key-new.pub, and the SSH
# forms exactly as install.sh pins them (old + new), so the .sshsig check below
# is the check a fresh install will run.
NEW_PUB="$(grep -Ev '^[[:space:]]*(#|$)' go/release-key-new.pub | head -1 | tr -d '[:space:]' || true)"
OLD_SSH="$(sed -n 's/^SIG_SSH_PUBKEY="\(ssh-ed25519 [^"]*\)"$/\1/p' scripts/install.sh | head -1)"
NEW_SSH="$(sed -n 's/^SIG_SSH_PUBKEY_NEW="\([^"]*\)"$/\1/p' scripts/install.sh | head -1)"
[ -n "$OLD_SSH" ] || die "could not read SIG_SSH_PUBKEY from scripts/install.sh"

# --- git state, tag and workflow (real release only) --------------------------
if [ "$DRY" = no ]; then
  step "checking git state"
  [ -z "$(git status --porcelain)" ] || { git status --short; die "working tree is not clean"; }
  git fetch -q origin master --tags
  [ "$(git rev-parse HEAD)" = "$(git rev-parse origin/master)" ] \
    || die "HEAD $(git rev-parse --short HEAD) is not origin/master $(git rev-parse --short origin/master); check out origin/master first"
  # A local tag left by an earlier failed run is fine if it is on this commit.
  if git rev-parse -q --verify "refs/tags/$VERSION" >/dev/null \
     && [ "$(git rev-parse "$VERSION^{commit}")" != "$(git rev-parse HEAD)" ]; then
    die "local tag $VERSION points at another commit"
  fi
  [ -z "$(git ls-remote --tags origin "refs/tags/$VERSION")" ] || die "tag $VERSION already exists on GitHub"
  # List every release, drafts included, so a network or sign-in error stops
  # here instead of reading as "no such release".
  RELEASES="$(gh release list --repo "$REPO_SLUG" --limit 200 --json tagName,isDraft,isLatest \
    -q '.[] | "\(.tagName) \(.isDraft) \(.isLatest)"')" || die "could not list releases on GitHub (gh signed in?)"
  printf '%s\n' "$RELEASES" | awk '{print $1}' | grep -qx "$VERSION" && die "a release (or draft) named $VERSION already exists"
  # A draft still being uploaded can carry a placeholder tag, so match names too.
  NAMES="$(gh api "repos/$REPO_SLUG/releases?per_page=100" -q '.[] | .name, .tag_name')" \
    || die "could not list releases on GitHub (gh signed in?)"
  printf '%s\n' "$NAMES" | grep -qx "$VERSION" && die "a release (or draft) named $VERSION already exists on GitHub"
  LATEST="$(printf '%s\n' "$RELEASES" | awk '$3 == "true" {print $1}' | head -1)"
  [ -n "$LATEST" ] || die "could not find the latest published release"
  # A lower version would be signed and published, and only the app's own
  # downgrade guard would stop it.
  [ "$(printf '%s\n%s\n' "${LATEST#v}" "${VERSION#v}" | sort -V | tail -1)" = "${VERSION#v}" ] && [ "$LATEST" != "$VERSION" ] \
    || die "$VERSION is not newer than the latest release $LATEST"
  # Installed copies trust the new key only once they run a build that has it.
  # The latest published release must already carry this key, or every copy
  # already installed would refuse this release and every one after it.
  LATEST_KEY="$(gh api "repos/$REPO_SLUG/contents/go/release-key-new.pub?ref=$LATEST" -q .content 2>/dev/null \
    | base64 -d 2>/dev/null | grep -Ev '^[[:space:]]*(#|$)' | head -1 | tr -d '[:space:]' || true)"
  [ -n "$NEW_PUB" ] && [ "$LATEST_KEY" = "$NEW_PUB" ] \
    || die "the latest release $LATEST does not carry the new key yet; installed copies would refuse this release. Check that the newest release on GitHub was built from a commit that has go/release-key-new.pub filled in."

  # Publishing creates the tag, and release.yml runs on every v* tag. Both
  # pipelines would then write assets to the same release, and CI's rebuilt
  # archives would no longer match the checksums.txt signed here.
  wf_state="$(gh api "repos/$REPO_SLUG/actions/workflows/release.yml" -q .state 2>/dev/null || echo unknown)"
  case "$wf_state" in
    active) die "the GitHub Release workflow (release.yml) is still active and would rebuild this tag; disable it first: gh workflow disable release.yml --repo $REPO_SLUG" ;;
    unknown) die "could not read the state of release.yml on GitHub (gh signed in?)" ;;
  esac

  step "checking the signing key in the Keychain"
  [ -n "$NEW_PUB" ] || die "go/release-key-new.pub has no key line; the app would not trust this release"
  [ -n "$NEW_SSH" ] || die "SIG_SSH_PUBKEY_NEW in scripts/install.sh is empty; installs would refuse this release"
  security find-generic-password -s bloxsmith-release-signing -a ed25519 -w > "$WORK/key" 2>/dev/null \
    || die "no Keychain item (service bloxsmith-release-signing, account ed25519)"
  KEY_PUB="$("$RELSIGN" pubforms -key "@$WORK/key" | awk '/^hex /{print $2}')" \
    || die "the Keychain value is not a 64-byte Ed25519 private key in hex"
  [ "$KEY_PUB" = "$NEW_PUB" ] || die "the Keychain key's public half ($KEY_PUB) is not go/release-key-new.pub ($NEW_PUB)"
  KEY_SSH="$("$RELSIGN" pubforms -key "@$WORK/key" | sed -n 's/^ssh //p')"
  [ "$KEY_SSH" = "$NEW_SSH" ] || die "install.sh SIG_SSH_PUBKEY_NEW does not match the Keychain key"
  ( cd go && go test -count=1 -run 'TestNewReleaseKeyPinnedEverywhere|TestInstallShPEMKeyMatchesTheCompiledInKey|TestReleaseSigningKeyIsUsable' . >/dev/null ) \
    || die "the new key is not pinned consistently (go test -run TestNewReleaseKeyPinnedEverywhere for details)"
  VERIFY_PUB="$NEW_PUB"
  ALLOWED_NEW="$NEW_SSH"
else
  step "dry run: making a throwaway test key (never the real one)"
  "$RELSIGN" keygen > "$WORK/pair"
  awk '/^private /{print $2}' "$WORK/pair" > "$WORK/key"
  VERIFY_PUB="$(awk '/^public /{print $2}' "$WORK/pair")"
  ALLOWED_NEW="$("$RELSIGN" pubforms -pub "$VERIFY_PUB" | sed -n 's/^ssh //p')"
  echo "test public key: $VERIFY_PUB"
fi

# --- UI -----------------------------------------------------------------------
step "rebuilding the UI and checking go/web"
( cd ui && npm ci --no-audit --no-fund >/dev/null && npm run build >/dev/null ) || die "UI build failed"
# Same rule as check-ui-dist.sh: go/web must be exactly ui/dist, so old files cannot grow the program past the updater's limit.
stale="$(diff -r -x .DS_Store ui/dist go/web 2>&1 || true)"
[ -z "$stale" ] || { echo "$stale"; die "go/web is stale; run: bash scripts/check-ui-dist.sh --fix, commit, merge, then release"; }
if [ "$DRY" = no ]; then
  [ -z "$(git status --porcelain)" ] || { git status --short; die "the UI build changed tracked files"; }
fi

# --- build --------------------------------------------------------------------
# Staged into go/ because goreleaser globs reject ../ paths (see .goreleaser.yaml).
cp scripts/install.sh scripts/install.ps1 LICENSE NOTICE.md go/

if [ "$DRY" = yes ]; then
  step "goreleaser (snapshot, nothing published)"
  ( cd go && goreleaser release --snapshot --clean --config .goreleaser.local.yaml ) > "$WORK/goreleaser.log" 2>&1 \
    || { tail -40 "$WORK/goreleaser.log"; die "goreleaser failed"; }
else
  step "goreleaser (uploads to a DRAFT release $VERSION)"
  # goreleaser reads the version from a tag on HEAD. This local tag is the same
  # commit GitHub tags on publish, so it never needs removing.
  git rev-parse -q --verify "refs/tags/$VERSION" >/dev/null || git tag "$VERSION"
  ( cd go && GITHUB_TOKEN="$(gh auth token)" goreleaser release --clean --config .goreleaser.local.yaml ) \
    > "$WORK/goreleaser.log" 2>&1 || { tail -40 "$WORK/goreleaser.log"; die "goreleaser failed"; }
fi
DIST="$ROOT/go/dist"
[ -s "$DIST/checksums.txt" ] || die "goreleaser produced no dist/checksums.txt"

# --- sign and verify ----------------------------------------------------------
step "signing checksums.txt"
"$RELSIGN" sign -key "@$WORK/key" -in "$DIST/checksums.txt" -out "$DIST/checksums.txt.ed25519"
"$RELSIGN" sshsign -key "@$WORK/key" -n "$NAMESPACE" -in "$DIST/checksums.txt" -out "$DIST/checksums.txt.sshsig"

step "verifying both signatures"
# What the app checks (go/apply.go): raw Ed25519 against the compiled-in key.
"$RELSIGN" verify -pub "$VERIFY_PUB" -in "$DIST/checksums.txt" -sig "$DIST/checksums.txt.ed25519"
# What the installers check: ssh-keygen against the allowed_signers they build.
printf '%s %s\n%s %s\n' "$SIGNER_ID" "$OLD_SSH" "$SIGNER_ID" "$ALLOWED_NEW" > "$WORK/allowed_signers"
ssh-keygen -Y verify -f "$WORK/allowed_signers" -I "$SIGNER_ID" -n "$NAMESPACE" \
  -s "$DIST/checksums.txt.sshsig" < "$DIST/checksums.txt" \
  || die "the ssh signature does not verify the way install.sh checks it"

if [ "$DRY" = yes ]; then
  step "dry run finished, nothing sent to GitHub"
  ( cd "$DIST" && ls -1 -- *.tar.gz *.zip checksums.txt* 2>/dev/null )
  echo "also attached on a real release: install.sh install.ps1 version.json"
  echo "total: $((SECONDS - START))s"
  exit 0
fi

# --- upload, cross-check, publish ---------------------------------------------
step "uploading signatures to the draft"
gh release upload "$VERSION" --repo "$REPO_SLUG" --clobber \
  "$DIST/checksums.txt.ed25519" "$DIST/checksums.txt.sshsig"

step "checking the draft before publishing"
mkdir "$WORK/check"
gh release download "$VERSION" --repo "$REPO_SLUG" -p checksums.txt -D "$WORK/check"
cmp -s "$WORK/check/checksums.txt" "$DIST/checksums.txt" \
  || die "the draft's checksums.txt is not the file that was signed; draft left unpublished"
assets="$(gh release view "$VERSION" --repo "$REPO_SLUG" --json assets -q '.assets[].name')"
V="${VERSION#v}"
for need in checksums.txt checksums.txt.ed25519 checksums.txt.sshsig version.json install.sh install.ps1 \
            "bloxsmith_${V}_macOS_universal.tar.gz" "bloxsmith_${V}_linux_amd64.tar.gz" \
            "bloxsmith_${V}_linux_arm64.tar.gz" "bloxsmith_${V}_windows_amd64.zip"; do
  printf '%s\n' "$assets" | grep -qxF "$need" || die "the draft is missing $need; left unpublished"
done

step "publishing $VERSION"
gh release edit "$VERSION" --repo "$REPO_SLUG" --draft=false
git fetch -q origin --tags
echo "published https://github.com/$REPO_SLUG/releases/tag/$VERSION in $((SECONDS - START))s"
