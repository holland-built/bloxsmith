# Bloxsmith

[![Release](https://img.shields.io/github/v/release/holland-built/bloxsmith?label=release)](https://github.com/holland-built/bloxsmith/releases/latest)
[![Last commit](https://img.shields.io/github/last-commit/holland-built/bloxsmith)](https://github.com/holland-built/bloxsmith/commits/master)
![Go](https://img.shields.io/badge/Go-1.26-00ADD8?logo=go&logoColor=white)
![Infoblox](https://img.shields.io/badge/Infoblox-Portal%20%2F%20CSP-0F6EB4)
![Runs on](https://img.shields.io/badge/runs%20on-macOS%20%7C%20Windows%20%7C%20Linux-555)
![Tests](https://img.shields.io/badge/tests-go%20test%20%7C%20Playwright-2EA44F)
[![License: MIT](https://img.shields.io/badge/License-MIT-yellow.svg)](LICENSE)

Bloxsmith shows your Infoblox Portal (CSP) account on one page: what needs attention, how full your subnets are, how DNS is answering, and what security blocked. It runs on your own computer as one program, and setup takes about five minutes. You end up with a page at <http://localhost:8080> that keeps your API key encrypted on your machine.

![Bloxsmith Overview page: five key numbers across the top and one table of what needs a look, in the dark theme](docs/dashboard.png)

<details>
<summary><b>More screens: Security, Networks, DNS, All changes, Ask AI, light theme</b></summary>

**Security.** The latest blocked and logged lookups, with the details of the one you pick. Threat events by hour and the rest open below.

![Security page with a list of the latest requests, each marked Blocked or Logged, beside the details of the picked one](docs/screenshots/security.png)

**Networks.** How full each network is, and which ones run out first.

![Networks page with the fullest networks first, beside the picked one: 5 addresses left, with a square for each address](docs/screenshots/network.png)

**DNS.** Failed lookups by name and by reason. Lookups per second and zones with problems are below.

![DNS page with the names that failed most, beside bars for the reasons lookups failed](docs/screenshots/dns.png)

**All changes.** Who changed what in the last few hours, with deletions, failures and out-of-hours work picked out.

![All changes page listing recent changes grouped by IP address, network, DNS record and zone, with failed and deleted ones marked](docs/screenshots/changes.png)

**Ask AI** (from **Search** at the top). Ask about your network in plain words. This needs an AI key (see **Optional: the AI query box** below).

![Ask AI page with a question box, two example jobs and suggested questions](docs/screenshots/ask-ai.png)

**Light theme.**

![Bloxsmith Overview page in the light theme](docs/dashboard-light.png)

</details>

## What people use it for

Bloxsmith has four parts across the top: **Dashboard**, **Automation**, **Reports** and **Demos**. The other pages of a part stand in one row beside the page title. On **Automation**, the **New** button starts every job that makes, changes or removes something. **Parts and settings**, the last button at the top, has a tick box for each part: untick one and it is gone from the screen, and its reads and changes are refused. The line at the bottom says when data last arrived, whether it came through the Infoblox MCP or the API, and whether this account takes changes.

Jobs that change Infoblox show you a preview first and change nothing until you press **Apply** or **Build it**. Bloxsmith is made for a computer screen, not a phone.

| You want to | Open | Then |
|---|---|---|
| Check the network first thing in the morning | **Overview**, then **Morning review** | Look for subnets running out of addresses, DNS errors and new security hits |
| Find a device | **Devices** | Type part of its name, address or MAC, or pick a type |
| Reserve an IP, add a DNS record, create a network, build a site or a demo, and undo it later | **Make a change** | Pick a job, press **Next** to see the plan, then **Build it**. **Made in Bloxsmith** removes exactly what was built |
| Give someone an address or a DNS record | **Make a change** (choose Reserve an IP or Add a DNS record) | Fill in the form, press **Next**, read what it will take, then press **Get the address** or **Create** |
| See who changed what today | **All changes** | Recent changes, grouped by what was touched. **Activity** goes further back |
| Keep a block or allow list filled with the most popular sites | **Block or allow websites** | Pick the top sites, press **Preview**, then **Add to policy**. **Daily proposals** suggests changes each day and changes nothing until you approve |
| See what Bloxsmith made, and delete it | **Made in Bloxsmith** | Press **Delete** on an item. It asks once, and says whether Bloxsmith made it |
| Make your own chart | **Charts** | Pick DNS, security or DHCP data from the menus, then add the chart to Overview, Networks, DNS, Security events or Servers |
| Show a customer what automation looks like | **DNS server** | Builds a NIOS-X server on Proxmox, then removes it. See [Demo server](#demo-server) below |

[What each page does](docs/TABS.md) lists every page and says which ones change things in Infoblox. [Infoblox AI connection](docs/REFERENCE.md#infoblox-ai-connection-mcp) lists the Infoblox AI actions Bloxsmith uses, what for, and the user group they need.

## Quick start

1. Open a terminal (Terminal on macOS and Linux, Command Prompt on Windows) and paste the block for your computer. Each one downloads the installer, lets you read it, then runs it:

   **macOS or Linux**
   ```bash
   # download the installer
   curl --proto '=https' --tlsv1.2 -fsSLo install.sh https://github.com/holland-built/bloxsmith/releases/latest/download/install.sh
   # read it before running it; press q to quit
   less install.sh
   # run it
   sh install.sh
   ```

   **Windows**
   ```bat
   REM download the installer
   powershell -Command "iwr -UseBasicParsing -OutFile install.ps1 https://github.com/holland-built/bloxsmith/releases/latest/download/install.ps1"
   REM read it before running it
   notepad install.ps1
   REM run it
   powershell -ExecutionPolicy Bypass -File .\install.ps1
   ```

   The macOS and Linux installer asks one question at the end: whether to start Bloxsmith when you log in.
2. If the installer did not start it, run `bloxsmith`. On Windows, open a new terminal first so it can find the program.
3. Go to <http://localhost:8080> and pick a passphrase. It unlocks your saved keys.
4. Make an API key at <https://csp.infoblox.com> (your name, top right > **User API Keys** > **Create**) and paste it into Bloxsmith.

You only add the key once. It is kept encrypted and survives restarts and updates.

The dashboard then opens with a short **Finish setting up** checklist: AI answers, the demo server, and your logo and name. Each one is optional. Skip any of them, and open the list again from **Setup checklist** in **Settings**.

| System | Where the program goes |
|---|---|
| macOS, Linux | `~/.local/bin/bloxsmith`. No sudo. `--prefix DIR` picks another folder, `--version vX.Y.Z` pins a version |
| Windows | `%LOCALAPPDATA%\Programs\Bloxsmith\bloxsmith.exe`, added to your PATH. Open a new terminal before running it |

Both installers check the download's SHA-256 checksum and refuse to install if it does not match.
They also check an Ed25519 signature and refuse if the signature is missing or wrong.
See **Code signing** below.

<details>
<summary><b>What you need</b></summary>

| Where | Needs |
|---|---|
| Your computer | macOS, Windows or Linux |
| Infoblox | A Portal login that can create a User API key |
| Infoblox user group (optional) | Your Portal user in the `ib-mcp-server-user` group, for IQ actions on **Incidents** and host settings on **Servers**. Your Infoblox account admin adds it. Everything else works without it |
| Network | Outbound HTTPS to csp.infoblox.com, and to github.com for updates |
| Port | 8080 free on your computer, or start it with `bloxsmith --port 9090` |

</details>

<details>
<summary><b>Updating</b></summary>

Nothing updates on its own unless you turn on overnight updates. Bloxsmith shows a small banner when a newer version is out, and you
decide when to take it. Your passphrase, keys and saved views are kept, and the dashboard is
unavailable for about a minute.

Click **Update** in the dashboard's header. From a terminal, run `bloxsmith update`, then
`bloxsmith service restart` if it runs at login, or stop and start it yourself if it does not.

The Docker image and the Homebrew tap no longer receive updates. If you installed either way,
see **Moving from Docker or Homebrew** below.

All update modes, including pinning a version: [docs/DEPLOYMENT.md](docs/DEPLOYMENT.md#updating).

</details>

<details>
<summary><b>Moving from Docker or Homebrew</b></summary>

Earlier versions of this guide installed Bloxsmith with Docker or Homebrew. New releases are no
longer published to either, so those copies stay on the version they have. Your keys can come
with you.

**From Docker.** Save a backup out of the container, stop it, install with the installer script
above, then restore the backup into the new copy before you start it:

```bash
# write a backup inside the container
docker exec bloxsmith /app/bloxsmith vault-backup /tmp/backup.tar.gz --force
# copy it out to the current folder
docker cp bloxsmith:/tmp/backup.tar.gz .
# stop the Docker copy so it no longer holds port 8080; its volumes are kept
docker stop bloxsmith
# after running the installer: put the backup into the installed copy
bloxsmith vault-restore ./backup.tar.gz --confirm restore --force
```

Unlock it with the passphrase you used in Docker. The audit log's signing key is not in the
backup on purpose ([why](docs/DEPLOYMENT.md#backup--restore)), so the restored log reports
*could not verify* instead of *intact*. When the new copy works, remove the Docker one (see
**Uninstall** below).

**From Homebrew.** Your keys live in your user folder, not in Homebrew, so they stay where they
are. Remove the Homebrew copy, then run the installer script above:

```bash
# remove the login service first, because Homebrew does not know about it
bloxsmith service uninstall
# remove the Homebrew copy; your settings and keys are kept
brew uninstall bloxsmith
```

</details>

<details>
<summary><b>Other ways to install (download the files yourself)</b></summary>

Every [release](https://github.com/holland-built/bloxsmith/releases/latest) has an archive for
each system (`macOS_universal.tar.gz`, `linux_amd64.tar.gz`, `linux_arm64.tar.gz`,
`windows_amd64.zip`) and a `checksums.txt` to check them against. Unpack the one for your
computer and run `bloxsmith` from that folder, keeping the `templates` folder next to the
program. The installer script does the same steps for you and checks the signature too.

</details>

<details>
<summary><b>Commands for the installed version</b></summary>

| Command | What it does |
|---|---|
| `bloxsmith` | Start it at <http://localhost:8080> |
| `bloxsmith --port 9090` | Start it on another port (or set `PORT=9090`) |
| `bloxsmith service install` | Start it in the background every time you log in |
| `bloxsmith update` | Download and swap in the newest version |
| `bloxsmith vault-backup ./backup.tar.gz` | Save your encrypted keys, views, branding and audit log to one file |

</details>

<details>
<summary><b>Optional: the AI query box</b></summary>

The query box needs an AI model that can call tools. Everything else works without it. The
default is Groq, which has a free tier: get a key at <https://console.groq.com>, then add it in
the dashboard (the **AI answers** step of the setup checklist, or **Settings** > **Integrations** > **AI provider**) or set `GROQ_API_KEY`. Any OpenAI-compatible provider
works. Buttons there fill in the address and model for Groq, Claude, Gemini, OpenAI and a local
Ollama. **Find models** lists the models your key can use, and **Effort** sets how long a
reasoning model thinks before it answers (Claude ignores it; Test shows whether a model takes the
level you picked). You can set `LLM_API_KEY`, `LLM_BASE_URL` and `LLM_MODEL` instead:
[docs/DEPLOYMENT.md](docs/DEPLOYMENT.md#using-a-different-llm-provider) has the values for each.

| Provider | Free limit (example, check your own account) | What it receives |
|---|---|---|
| Groq | Some models allow 8,000 tokens a minute, which can be less than one question a minute | Your questions and everything the lookups return from your tenant |
| Gemini (Flash-Lite) | Higher per minute, with a daily cap | The same. On the free plan, Google may use all of it, tenant data included, to improve its products |

Limits differ by model and account and change often. Your provider's console shows the current numbers.

</details>

## DNS server

The **DNS server** page builds a NIOS-X server on Proxmox while a customer watches, and shows the Terraform code behind each Infoblox step. It takes the next free address from Infoblox, starts DNS on the new server with a demo zone, and proves the Proxmox host can look names up through it. **Tear down** removes it again.

> [!WARNING]
> **Build it** makes real things: a VM on your Proxmox host, and an IP space, subnet, address, host and DNS zone in your Infoblox tenant. Use a lab or demo tenant. **Tear down** deletes what the run made, after showing you the list.

[docs/DEMO_SERVER.md](docs/DEMO_SERVER.md) lists what you need, how to set up Proxmox once, and how to run the demo step by step.

## Sharing it on your network

> [!WARNING]
> LAN mode has no login. Anyone on your network can open the dashboard and query your Infoblox
> tenant with your key. Lock the vault when you are not using it, or put a proxy with a login in front of it.

<details>
<summary><b>Run it as an always-on server</b></summary>

```bash
# listen on every network address; the token is what lets people make changes
DASHBOARD_TOKEN=pick-a-long-random-string HOST=0.0.0.0 bloxsmith
```

Without `DASHBOARD_TOKEN`, a network-facing Bloxsmith refuses every change (provisioning, deletes,
tenant keys) and only shows data. Paste the token into Settings so your browser sends it.

The safer choice is HTTPS with a username and password in front of it, while Bloxsmith itself only
listens on the machine. Put your own reverse proxy in front: [Behind a reverse
proxy](docs/DEPLOYMENT.md#behind-a-reverse-proxy) has the settings. The `secure` profile in this
repo's `docker-compose.yml` runs the Docker image, which no longer receives updates.

Your keys are encrypted on disk. If you turn on auto-unlock, the passphrase is
stored on the same machine, so the encryption protects a stolen disk or backup, not a machine
someone is already logged in to. [What the encryption is worth](docs/DEPLOYMENT.md#what-aes-encrypted-vault-is-worth-exactly).

Full server, proxy and auto-unlock steps: [docs/DEPLOYMENT.md](docs/DEPLOYMENT.md).

</details>

## Backup and uninstall

> [!WARNING]
> Restoring a backup replaces the keys, views and audit log you have now. Uninstalling with
> `-v`, `--purge` or `-Purge`, or removing the `noc-vault` volume, deletes your saved keys for
> good. Take a backup first if you might want them.

<details>
<summary><b>Back up and restore</b></summary>

The backup file holds your vault already encrypted, so it is as secret as your passphrase. The
audit signing key and `.env` are not in it on purpose: [why, and the restore
checks](docs/DEPLOYMENT.md#backup--restore).

With an older Docker install, with or without Compose:

```bash
# write a backup to the container's temporary folder, outside the vault volume
docker exec bloxsmith /app/bloxsmith vault-backup /tmp/backup.tar.gz --force
# copy it out to the current folder, owned by you
docker cp bloxsmith:/tmp/backup.tar.gz .
```

The copy in the container's temporary folder is gone when the container is replaced, and the next
backup overwrites it.

With the installed version:

```bash
# save everything into one file only you can read
bloxsmith vault-backup ./backup.tar.gz
```

To restore, stop Bloxsmith first. A running copy keeps the old vault in memory and can write it
back over the restore. `--force` replaces the files the backup holds and leaves other files alone.

With an older Docker install, from the folder that holds `backup.tar.gz`. In Command
Prompt, write `%cd%` where it says `$PWD`:

```bash
# stop Bloxsmith; its volumes are kept
docker stop bloxsmith
# restore the backup into the noc-vault volume with a one-off container
docker run --rm -v noc-vault:/vault -v "$PWD":/backup:ro ghcr.io/holland-built/bloxsmith:latest vault-restore /backup/backup.tar.gz --confirm restore --force
# start Bloxsmith again and unlock it with the passphrase the backup was made with
docker start bloxsmith
```

With the installed version, stop Bloxsmith (Ctrl+C, or `bloxsmith service stop` if it
runs at login), then:

```bash
# put the backup back
bloxsmith vault-restore ./backup.tar.gz --confirm restore --force
```

</details>

<details>
<summary><b>Uninstall</b></summary>

Each method keeps your keys unless you add the delete option.

**macOS or Linux installer script:**

```bash
# remove the program, templates and login service, keep your keys
sh install.sh --uninstall
```

```bash
# remove everything, including settings and keys
sh install.sh --uninstall --purge
```

**Windows installer script:**

```powershell
# remove the program and login service, keep your keys
powershell -ExecutionPolicy Bypass -File .\install.ps1 -Uninstall
```

```powershell
# remove everything, including settings and keys
powershell -ExecutionPolicy Bypass -File .\install.ps1 -Uninstall -Purge
```

**Older Docker Compose install**, from your Bloxsmith folder:

```bash
# stop and remove Bloxsmith, keep your keys
docker compose down
```

```bash
# stop and remove Bloxsmith and delete its volumes, including your keys
docker compose down -v
```

**Older Docker install without Compose:**

```bash
# stop and remove Bloxsmith, keep your keys
docker rm -f bloxsmith
```

```bash
# stop and remove Bloxsmith and delete its volumes, including your keys and the audit signing key
docker rm -f bloxsmith && docker volume rm noc-vault noc-audit-trust
```

**Older Homebrew install:**

```bash
# remove the login service first, because Homebrew does not know about it
bloxsmith service uninstall
# remove the program
brew uninstall bloxsmith
```

```bash
# optional: delete settings and keys on macOS
rm -rf ~/Library/Application\ Support/bloxsmith
```

</details>

[Troubleshooting](docs/TROUBLESHOOTING.md): help with locked vaults, failed loads, permissions and demo servers.


<details>
<summary><b>Code signing</b></summary>

Releases are built and signed on the maintainer's computer and uploaded to GitHub, which only
stores the files. The Windows and macOS programs are not signed by Apple or Microsoft, which is
why the warnings in Troubleshooting appear.

Each release's `checksums.txt` is signed with one Ed25519 key, in two forms:

| File | Checked by |
|---|---|
| `checksums.txt.ed25519` | The in-app updater and `bloxsmith update` |
| `checksums.txt.sshsig` | Both installer scripts, with `ssh-keygen` |

Both refuse a release with a missing or bad signature. The public key is built into every program
(`go/signing.go`) and pinned in both installer scripts, so the key that decides whether a release
is genuine does not come with the release. It stops someone who can change release files. It
does not stop someone who holds the signing key.

Some older releases also carried a cosign signature or SBOM files. Releases from v3.245.0 on have
neither.

Report signing problems in the GitHub issue tracker.

</details>

## For developers

<details>
<summary><b>How it works</b></summary>

```
browser --HTTP--> bloxsmith (Go program) --HTTPS--> csp.infoblox.com (REST APIs and /mcp)
                        \-- optional: AI model (Groq or OpenAI-compatible)
```

A browser cannot call the Infoblox APIs directly, so the Go program sits in between and holds
your API key.

</details>

<details>
<summary><b>Build, run and test</b></summary>

You need Go 1.26.11 or newer and Node.js 24.

```bash
# get the code
git clone https://github.com/holland-built/bloxsmith && cd bloxsmith
# build the web UI, clear out the old copy, and copy the new one into the Go program's folder
cd ui && npm ci && npm run build && cp -R dist/* ../go/web/ && cd ..
# build and start the program at http://localhost:8080
cd go && go build -o bloxsmith . && ./bloxsmith
```

```bash
# live development server on port 8090; rebuilds when you save a file
scripts/dev-serve.sh
```

```bash
# run the Go tests
cd go && go test ./...
```

```bash
# run the browser tests against a throwaway server, skipping tests that touch a live one
E2E_SKIP_LIVE=1 npm run test:e2e
```

| Path | Holds |
|---|---|
| `go/` | The server, with the built UI embedded from `go/web/` |
| `ui/` | The web UI source |
| `tests/` | Playwright browser tests |
| `scripts/` | Dev server, test runner and release helpers |
| `docs/` | Deployment guide, tab guide, design decisions |
| `deploy/` | Settings for the optional secure proxy |
| `third_party/` | The Inter font, and the open-source projects the provisioning engine is based on |

The files at the top level stay there because something reads them by that path. Older Docker
installs downloaded `docker-compose.yml` and the `update` files from there; the `update` files
now only say that the Docker image no longer receives updates. The release build
packs `LICENSE` and `NOTICE.md`. The release tool reads its steps from `SHIP.md`, and
`package.json` and `playwright.config.ts` set up the browser tests. `.env.example` is the
settings template for Docker Compose. `AGENTS.md` holds the notes AI coding tools load for this repo, and
`IMPROVE_TASKS.md` lists the tasks the design checks run on the Overview page.

Releases are built, signed and published from the maintainer's computer with
`bash scripts/release-local.sh vX.Y.Z`: [docs/SHIP.md](docs/SHIP.md#release) has what it checks.

Full reference, including every setting: [docs/DEPLOYMENT.md](docs/DEPLOYMENT.md).

</details>

<details>
<summary><b>Credits and license</b></summary>

- [Security policy](.github/SECURITY.md) and [how to contribute](.github/CONTRIBUTING.md).
- The provisioning engine and self-service tab are based on [Chris Marrison](https://github.com/ccmarris)'s BSD-2-Clause projects [uddi_automation_toolkit](https://github.com/ccmarris/uddi_automation_toolkit) and [uddi_self_service_example](https://github.com/ccmarris/uddi_self_service_example). Details in [NOTICE.md](NOTICE.md).
- Released under the [MIT License](LICENSE).

</details>
