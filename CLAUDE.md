# Bloxsmith

Two rules here have cost real hours. Both are about *where* a change is measured, not how it
is written.

## Two servers, and only one of them is you

| Port | What it is | What it serves |
|---|---|---|
| `:8090` | `scripts/dev-serve.sh`, rebuilds on save | The working tree |
| `:9090` | The installed binary at `~/.local/bin/bloxsmith` | Assets compiled into it by `//go:embed all:web` |

`cd ui && npm run build && cp -R dist/* ../go/web/` updates the repo and changes **nothing**
about what `:9090` serves until the binary is rebuilt and reinstalled, or the app self-updates
from a published release.

Measuring a UI change against `:9090` therefore reports the OLD build as though it were the
new one. On 2026-08-10 that produced about an hour of "the optimisation had no effect"
readings for a change that had a large effect. The tell was the chunk filename: the installed app (then on `:8080`) was
serving `Infra-OHkYDyaP.js` while the fresh build had produced `Infra-_S4iqo_A.js`.

Measure UI changes on `:8090`. Use `:9090` only to check the *published* build, and check
which version that is first:

```bash
curl -s "http://localhost:9090/api/update/check?force=1"
```

## The dev server is the owner's, and it is watching

`scripts/dev-serve.sh` watches two input sets (`scripts/dev-serve.sh:64` and `:71`), not one:

| Set | Paths | Effect on save |
|---|---|---|
| UI | `ui/src`, `ui/public`, `ui/index.html`, `ui/vite.config.js` | Rebuild, copy into `go/web` |
| Go | `go/**/*.go` excluding `go/web`, `go/go.mod`, `go/go.sum` | Rebuild the binary, restart the server |

So a **Go** edit in the main checkout restarts the owner's live server with half-finished
code. It is not only a UI concern.

Do mutation work in a worktree, which the watcher cannot see:

```bash
git worktree add -b <branch> /tmp/<dir> master
```

Go-only work needs no `node_modules` there. A worktree that runs the UI or Playwright needs
**both** `node_modules` trees copied in, `ui/node_modules` and the repo-root one that holds
`@playwright/test`, plus the root `package.json`. Without them Playwright cannot load and
zero tests run, which looks like a pass.

Files under `go/` that are not `*.go`, for example `go/templates/**/*.yaml`, are outside both
watch lists and are safe to edit in the main checkout. So are config files like
`.github/dependabot.yml`.

`docs/TABS.md` is outside both watch lists too, but not outside the build.
`ui/src/components/DocsPanel.jsx` imports it into the in-app help, so editing it changes the UI
bundle. `:8090` keeps showing the old help text until something else triggers a rebuild, and a
docs-only change is refused by `scripts/release-local.sh` until `go/web` is rebuilt from `ui/dist`, as #243 was by the old CI.
Run `scripts/needs-tag.sh` after that rebuild is committed, not before: it skips `docs/*` and
`*.md`, so on the doc edit alone it says `skip`, and only the rebuilt `go/web` makes it say
`tag`. Customers see the new help text only once it is released.

## E2E_SKIP_LIVE=1 is mandatory

Worktree or not:

```bash
E2E_SKIP_LIVE=1 npx playwright test
```

`tests/layout-persist.spec.ts` finds a server by `pgrep` across the whole machine and SIGTERMs
it. A worktree does not protect the owner's `:8090` from that; only the flag does.

## Before pushing a UI change

```bash
bash scripts/check-ui-dist.sh        # the same "UI dist up to date" check the release script runs
bash scripts/check-ui-dist.sh --fix  # copy ui/dist into go/web, then commit go/web
```

Six old CI runs failed on that check because `go/web` was not rebuilt before the push. GitHub runs no checks now, so this script is the only thing that catches it before a release.

Browser tests run on the test server, app and browsers together, through `scripts/suite.sh`. It tests a
packed copy, so you can keep editing and committing while it runs:

```bash
bash scripts/suite.sh pack "$PWD" /tmp/<name>.tgz       # builds the UI and a Linux server, about 20 seconds
~/.claude/shared/pw-remote.sh bash scripts/suite.sh run "$PWD" /tmp/<name>.tgz tests/<spec> --workers=4 --retries=0
```

For the full set before a release, run `--shard=1/3`, `2/3` and `3/3` side by side with
`PW_REMOTE_TIMEOUT_MIN=60`. Between fixes rerun only the failed and touched files. A test that fails
once gets `--repeat-each=10` before anyone calls it unsteady: on 2026-12-13 that showed a real fault.
`scripts/e2e.sh` is the older, slower way, where the app runs on the Mac.

## Agent skills

### Issue tracker

Issues live as GitHub issues in this repo, driven by the `gh` CLI. See `docs/agents/issue-tracker.md`.

### Triage labels

The five canonical labels, each named after its role. See `docs/agents/triage-labels.md`.

### Domain docs

Single-context: one `CONTEXT.md` and `docs/adr/` at the repo root. See `docs/agents/domain.md`.
