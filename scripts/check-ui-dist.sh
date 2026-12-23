#!/usr/bin/env bash
# check-ui-dist.sh — the same "UI dist up to date" check CI runs, before you push.
# Rebuilds ui/dist and fails if any built file is missing from go/web or differs.
#   bash scripts/check-ui-dist.sh          # check only
#   bash scripts/check-ui-dist.sh --fix    # copy ui/dist into go/web when stale
set -uo pipefail
ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$ROOT" || exit 1
[ -d ui/node_modules ] || ( cd ui && npm ci ) || exit 1
( cd ui && npm run build >/dev/null ) || { echo "check-ui-dist: UI build failed" >&2; exit 1; }
# go/web must be exactly ui/dist. Old hashed files once piled up to 6,000 and
# pushed the program past the updater's 200 MB limit (v3.254.0). An open tab
# that asks for a removed file reloads once (ui/src/main.jsx).
stale=$(diff -r -x .DS_Store ui/dist go/web 2>&1 || true)
[ -z "$stale" ] && { echo "check-ui-dist: go/web is up to date"; exit 0; }
echo "$stale"
if [ "${1:-}" = --fix ]; then
  cp -R ui/dist/* go/web/ || { echo "check-ui-dist: copy into go/web failed" >&2; exit 1; }
  # Old hashed files leave through git (git rm), so each stays in history.
  ( cd go/web && git ls-files -- assets ) | while read -r f; do
    [ -e "ui/dist/$f" ] || printf 'go/web/%s\0' "$f"
  done | xargs -0 -r git rm -q --
  echo "check-ui-dist: copied ui/dist into go/web; commit go/web"
  exit 0
fi
echo "check-ui-dist: go/web is stale; run: bash scripts/check-ui-dist.sh --fix" >&2
exit 1
