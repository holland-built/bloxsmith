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
# Old hashed files may stay in go/web. Every built file must be there and identical.
stale=$(diff -r ui/dist go/web 2>&1 | grep -v '^Only in go/web' || true)
[ -z "$stale" ] && { echo "check-ui-dist: go/web is up to date"; exit 0; }
echo "$stale"
if [ "${1:-}" = --fix ]; then
  cp -R ui/dist/* go/web/ || { echo "check-ui-dist: copy into go/web failed" >&2; exit 1; }
  echo "check-ui-dist: copied ui/dist into go/web; commit go/web"
  exit 0
fi
echo "check-ui-dist: go/web is stale; run: bash scripts/check-ui-dist.sh --fix" >&2
exit 1
