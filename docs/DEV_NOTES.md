# Developer notes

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

Files under `go/` that are not `*.go` are outside both watch lists, so saving one rebuilds nothing.
Config files like `.github/dependabot.yml` are safe to edit in the main checkout.

`docs/TABS.md` is outside both watch lists too, but not outside the build.
`ui/src/components/DocsPanel.jsx` imports it into the in-app help, so editing it changes the UI
bundle. `:8090` keeps showing the old help text until something else triggers a rebuild, and a
docs-only change is refused by `scripts/release-local.sh` until `go/web` is rebuilt from `ui/dist`, as #243 was by the old CI.
Run `scripts/needs-tag.sh` after that rebuild is committed, not before: it skips `docs/*` and
`*.md`, so on the doc edit alone it says `skip`, and only the rebuilt `go/web` makes it say
`tag`. Customers see the new help text only once it is released.

## Use the isolated browser suite

Use the tabs along the top of a page to switch between groups of panels. In browser tests, select the tab before checking its panels.

The suite below sets `E2E_SKIP_LIVE=1` and uses temporary storage for saved charts.
Keep that flag set so browser checks never need a real tenant. The few live checks in
`tests/dossier-page.spec.ts` need `E2E_LIVE_IP` and `E2E_LIVE_HOST`, an address and a DNS name in
the account under test; without them they skip.

This repo is public. Test data copied from an account keeps its shape and gets made-up names, IDs
and addresses. Internal ticket numbers stay out of comments and messages.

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
## Run the scheduled checks on a Mac

`scripts/watch-local.py` fetches a fresh copy of GitHub's `master` for each run.
It checks Portal tool, service and cube metadata daily and runs the dependency
and upstream checks on the first run, then seven days after each successful
check. A failed check retries on the next run. Three consecutive failed days
raise a GitHub issue. Cube `meta.ai_context` changes are recorded in the log
without triggering an issue on their own.

Use Python 3.13 in a virtual environment outside the checkout with
`mcp==1.30.0` installed. Run setup from a terminal where `git`, `gh`, `npm`
and `go` are on PATH. The signed-in GitHub CLI account needs issue write access.
Put one of these key sources in
`~/Library/Application Support/bloxsmith-watch/settings.toml`:

```toml
# Use an existing generic-password Keychain item:
keychain_service = "your-keychain-service"
# keychain_account = "your-keychain-account"  # if needed to select the item

# Or use a private file that contains only the Portal key:
# key_file = "~/.config/bloxsmith-watch/portal-key"

# Optional for a fork:
# repo = "owner/repository"
```

Use file permissions `600` for a key file. Run the commands below with the
same virtual environment. `--dry-run` previews the plan without contacting
Portal or GitHub. Run again with `--install` to install a user LaunchAgent at
03:17 local time. It catches up on wake while you are logged in. To update the
installed watcher, run `--install` again from the new checkout. `--uninstall`
removes the schedule and keeps settings and logs.

```sh
python scripts/watch-local.py --dry-run
python scripts/watch-local.py --install --dry-run
```

Check `~/Library/Logs/bloxsmith-watch/watch.log` after the first scheduled run.
The log keeps up to three 64 KiB files and records results without response
bodies or credentials.
