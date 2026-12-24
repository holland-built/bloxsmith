#!/bin/bash
# Bloxsmith's browser tests with everything on the test server: the app, the
# test runner and the browsers. The Mac only builds. (pw-remote.sh alone moves
# just the browsers, so every click and every file crosses the network.)
#
#   suite.sh pack <copy> <pack.tgz>               build once on the Mac
#   ~/.claude/shared/pw-remote.sh suite.sh run <copy> <pack.tgz> [playwright args]
#
# Always start `run` through pw-remote.sh, from inside the copy: it hands out the
# three shared places and stops a run that takes too long. Split a full run with
# --shard=1/3, 2/3 and 3/3: each part gets its own app, so saved views never mix.
# Nothing stays on the server: the pack goes in through stdin and the container
# is removed when it ends.
set -euo pipefail
MODE="$1" COPY="$2" PACK="$3"
shift 3
cd "$COPY"

if [ "$MODE" = pack ]; then
  # A release is tested from a saved commit, so say so when this is not one.
  [ -z "$(git status --porcelain)" ] || echo "pack: holds edits that are not committed"
  (cd ui && npm run build >/dev/null)
  (cd go && GOOS=linux GOARCH=amd64 CGO_ENABLED=0 go build -ldflags "-X main.version=e2e" -o ../ui/dist/.e2e-server .)
  # Only files git tracks, plus new test files, the build and the test runner.
  # Never a settings or key file, because git does not track those.
  { git ls-files -c; git ls-files -o --exclude-standard -- tests; echo ui/dist; echo node_modules; } > "$PACK.list"
  COPYFILE_DISABLE=1 tar --no-xattrs --no-mac-metadata -czf "$PACK" -T "$PACK.list"
  ls -lh "$PACK" | awk '{print "pack: " $5}'
  exit 0
fi

VERSION=$(node -p 'require("@playwright/test/package.json").version')
ARGS=$(printf '%q ' "$@")
MINUTES="${PW_REMOTE_TIMEOUT_MIN:-20}"

# The same settings as scripts/e2e.sh: throwaway state and no real account.
INSIDE='
set -uo pipefail
mkdir -p /work /tmp/state /tmp/trust && cd /work && tar -xzf -
echo "{\"version\":2,\"dashboard\":true,\"automation\":true,\"reports\":true,\"demos\":false,\"product\":true,\"health\":true,\"demo\":false}" > /tmp/state/groups.json
export PORT=8091 HOST=localhost WEB_DIR=/work/ui/dist TEMPLATES_DIR=/work/go/templates
export VAULT_DIR=/tmp/state AUDIT_TRUST_DIR=/tmp/trust DISABLE_UPDATE_CHECK=1
export INFOBLOX_API_KEY=e2e-no-upstream INFOBLOX_URL=https://csp.invalid
export VAULT_PASSPHRASE= VAULT_PASSPHRASE_FILE= GROQ_API_KEY= LLM_API_KEY= DASHBOARD_TOKEN=
export BLOXSMITH_REQLOG=/tmp/reqlog.jsonl NOC_BASE=http://localhost:8091 E2E_SKIP_LIVE=1
/work/ui/dist/.e2e-server > /tmp/server.log 2>&1 &
for _ in $(seq 60); do curl -fsS -o /dev/null --max-time 2 "$NOC_BASE/" 2>/dev/null && break; sleep 0.5; done
curl -fsS -o /dev/null "$NOC_BASE/" || { cat /tmp/server.log; exit 1; }
# Two test files use the UI project own tools, which differ between Mac and Linux.
(cd ui && npm ci --ignore-scripts --no-audit --no-fund >/tmp/npm.log 2>&1) || { tail -20 /tmp/npm.log; exit 1; }
# A video and a trace of every test add about a tenth to the time. Off here; a failed
# test still leaves its picture and its words. SUITE_RECORD=1 puts them back.
[ "${SUITE_RECORD:-}" = 1 ] || sed -i -E "s/(trace|video): .retain-on-failure./\\1: \"off\"/" playwright.config.ts
grep -cE "(trace|video): .off" playwright.config.ts
echo "suite: serving inside the test server"
'
ssh -o BatchMode=yes -o ConnectTimeout=15 -o ConnectionAttempts=3 -o ServerAliveInterval=15 "root@${PW_REMOTE_HOST:-playwright}" \
  "docker run --rm -i --init --ipc=host mcr.microsoft.com/playwright:v${VERSION}-noble timeout $((MINUTES * 60)) bash -c $(printf '%q' "$INSIDE
npx playwright test $ARGS
exit \$?")" < "$PACK"
