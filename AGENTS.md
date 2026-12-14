# Bloxsmith

## What this is and what the owner wants

A dashboard for an Infoblox Portal account that runs on the user's own computer. The code is public: github.com/holland-built/bloxsmith, branch `master`.

- It exists to show off the Infoblox MCP. Reads and writes try the MCP first. When one falls back to the normal API, the screen says so and why.
- Words on screen are ones a US network engineer says every day.
- A redesign must look clearly different at a glance.

## Where it runs

- http://localhost:9090 is the installed app, `~/.local/bin/bloxsmith`. It changes only when a release is installed.
- http://localhost:8090 is the preview, run by `scripts/dev-serve.sh`. It rebuilds on every save, so half-finished work shows there. A git worktree avoids that.
- To release, follow `SHIP.md`. `scripts/needs-tag.sh` says whether one is needed; `scripts/release-local.sh vX.Y.Z` builds, signs and publishes it from this Mac.

## What would cause real harm

- Applying a change in the app, or sending a write to the API, alters a real Infoblox account's DNS and DHCP. Checks on live accounts are read-only.
- The repo is public, so a committed key is exposed. Keys live in the Mac Keychain and the app's vault.
- `~/Library/Application Support/bloxsmith` holds the vault, settings and audit log. Deleting it loses the saved accounts.
- Releases are signed with the Keychain key `bloxsmith-release-signing`. Installed copies accept only the keys listed in `go/signing.go`, so losing the signing key can cut them off from updates.

## How to tell work is done

- `cd go && go test ./...` and `cd ui && npm test` pass.
- `scripts/check-ui-dist.sh` passes.
- Browser tests for the changed screens pass through `scripts/suite.sh`. Plain `npx playwright test` checks the preview on 8090, and can stop it. `docs/DEV_NOTES.md` has the commands.
- If a release was needed, 9090 offers it under Settings, Updates.
