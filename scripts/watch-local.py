#!/usr/bin/env python3
"""Watch Bloxsmith from a Mac. See docs/DEV_NOTES.md for setup."""
import sys

sys.dont_write_bytecode = True

import argparse
import fcntl
import json
import logging
from logging.handlers import RotatingFileHandler
import os
from pathlib import Path
import plistlib
import re
import shutil
import subprocess
import tempfile
import time
import tomllib
from datetime import date, timedelta
from urllib.parse import urlsplit

import mcp_diff
import upstream_sync
import watch_security


HERE = Path(__file__).resolve().parent
LABEL = "com.bloxsmith.watch-local"
DEFAULT_REPO = "holland-built/bloxsmith"
DEFAULT_PORTAL = "https://csp.infoblox.com"
SCRIPTS = ("watch-local.py", "watch_security.py", "upstream_sync.py", "mcp_diff.py",
           "mcp_session.py", "catalog_tools.py", "catalog_services.py", "catalog_cubes.py")
RETRY_AFTER = 60       # seconds
TITLES = {
    "MCP drift": ("MCP drift detected — baselines need review",
                  "MCP drift check is FAILING — it is not watching for drift"),
    "Vulnerabilities": ("Scheduled scan found a vulnerability",
                        "Scheduled vulnerability scan is FAILING — nothing is being scanned"),
    "Upstream sync": ("Upstream (ccmarris) has moved ahead of our pin",
                      "Upstream sync check is FAILING — it is not watching third_party/"),
}
LOG = logging.getLogger("bloxsmith-watch")


class CouldNotCheck(Exception):
    """Only fixed, safe-to-report messages are passed to this exception."""


def command(*args, timeout=180, **options):
    return subprocess.run(args, capture_output=True, text=True, check=True,
                          timeout=timeout, **options).stdout


def portal_key(settings):
    try:
        if settings.get("key_file"):
            key = Path(settings["key_file"]).expanduser().read_text(encoding="utf-8")
        elif settings.get("keychain_service"):
            args = ["-s", settings["keychain_service"]]
            if settings.get("keychain_account"):
                args += ["-a", settings["keychain_account"]]
            key = command("/usr/bin/security", "find-generic-password", *args, "-w", timeout=10)
        else:
            raise CouldNotCheck("Configure a Portal key source.")
    except (OSError, subprocess.SubprocessError, ValueError):
        raise CouldNotCheck("Portal key source could not be read.") from None
    key = key.strip()
    if not key or any(ch in key for ch in "\r\n"):
        raise CouldNotCheck("Portal key source is empty or invalid.")
    return key


def validate_catalog(kind, data):
    if kind == "tools":
        entries, name = data, "name"
    else:
        entries = data[f"all_{kind}"][kind]
        name = "service_name" if kind == "services" else "name"
    if not isinstance(entries, list) or not entries:
        raise ValueError("empty or malformed catalog")
    names = [entry[name] for entry in entries]
    if not all(isinstance(value, str) and value.strip() for value in names) or len(set(names)) != len(names):
        raise ValueError("invalid catalog names")
    if kind == "tools":
        return
    details = data["service_details" if kind == "services" else "cube_details"]
    raw = "raw" if kind == "services" else "full"
    if not isinstance(details, dict) or set(data["_relevant_names"]) != details.keys():
        raise ValueError("incomplete catalog details")
    if any("error" in detail or not isinstance(detail.get(raw), dict) for detail in details.values()):
        raise ValueError("failed catalog lookup")
    fields = ("all_endpoints", "get_endpoints", "measures", "dimensions", "segments")
    if details and not any(detail.get(field) for detail in details.values() for field in fields):
        raise ValueError("catalog detail responses contained no fields or endpoints")


def catalog_report(root, directory, key, portal, today):
    url = urlsplit(portal)
    if (not url.hostname or url.username or url.password or url.query or url.fragment
            or (url.scheme != "https" and (url.scheme, url.hostname) != ("http", "127.0.0.1"))):
        raise CouldNotCheck("Portal URL is invalid.")
    env = {**os.environ, "INFOBLOX_API_KEY": key, "INFOBLOX_URL": portal,
           "PYTHONDONTWRITEBYTECODE": "1"}
    results = []
    for kind, compare in (("tools", mcp_diff.diff_tools), ("services", mcp_diff.diff_services),
                          ("cubes", mcp_diff.diff_cubes)):
        live = directory / f"live_{kind}.json"
        try:
            for attempt in (1, 2):      # one busy answer from the Portal should not fail the night
                try:
                    output = command(sys.executable, str(HERE / f"catalog_{kind}.py"),
                                     timeout=3000, cwd=root, env=env)
                    validate_catalog(kind, json.loads(output))
                    break
                except (OSError, subprocess.SubprocessError, ValueError) as error:
                    # The error's own text can hold Portal data, so only its type is logged.
                    LOG.warning("MCP drift: %s read failed, try %d of 2 (%s%s).", kind, attempt,
                                type(error).__name__,
                                f", exit {error.returncode}" if hasattr(error, "returncode") else "")
                    if attempt == 2:
                        raise
                    time.sleep(RETRY_AFTER)
            live.write_text(output, encoding="utf-8")
            results.append(compare(root / "scripts" / f"out_{kind}.json", live))
        except (OSError, subprocess.SubprocessError, ValueError, KeyError, TypeError, AttributeError) as error:
            LOG.warning("MCP drift: %s stopped on %s.", kind, type(error).__name__)
            raise CouldNotCheck(f"Portal {kind} catalog or comparison failed.") from None
    tools, services, cubes = results
    deadlines = mcp_diff.deadlines(mcp_diff._cube_map(live), root=root, today=today)
    if cubes["ai_changed"]:
        LOG.info("MCP drift: AI context changed in %d cubes (informational).", len(cubes["ai_changed"]))
    if not mcp_diff.any_change(tools, services, cubes) and not deadlines["alert"]:
        return ""
    # A countdown or new wording in ai_context alone must not edit an issue.
    body = mcp_diff.render(tools, services, cubes, deadlines, include_ai=False, include_days=False)
    bare_key = key[6:] if key.lower().startswith("token ") else key
    if (bare_key and bare_key in body) or (portal != DEFAULT_PORTAL and url.hostname in body):
        raise CouldNotCheck("The catalog report contained a private setting.")
    return body


def checkout(repo, target):
    env = {**os.environ, "GIT_TERMINAL_PROMPT": "0"}
    command("git", "clone", "--quiet", "--depth", "1", "--single-branch", "--branch", "master",
            "--", f"https://github.com/{repo}.git", str(target), cwd=target.parent, env=env)


def sync_issue(repo, title, body, *, close=False, recurring=False):
    """Reuse the workflow's exact title. Only send writes on a changed report."""
    env = {**os.environ, "GH_PROMPT_DISABLED": "1", "GH_DEBUG": "", "DEBUG": ""}

    def gh(*args, **options):
        return command("gh", "issue", *args, "--repo", repo, env=env, **options)

    def find(state, *extra):
        rows = json.loads(gh("list", "--state", state, *extra, "--json", "number,title"))
        return next((str(issue["number"]) for issue in rows if issue["title"] == title), None)

    def current(number):
        return json.loads(gh("view", number, "--json", "body"))["body"].strip()

    # Open issues come from the issue list, without waiting for search indexing.
    number = find("open", "--limit", "1000")
    if not body:
        if close and number:
            gh("close", number, "--comment", "The local check completed successfully.")
        return
    if number:
        if not close and current(number) != body.strip():
            gh("edit", number, "--body-file", "-", input=body)
    else:
        if close:
            body += "\n\nThe check has since recovered."
        last = find("closed", "--limit", "50", "--search", f'"{title}" in:title sort:created-desc')
        if recurring or not last or current(last) != body.strip():
            created = gh("create", "--title", title, "--body-file", "-", input=body)
            number = created.strip().rsplit("/", 1)[-1]
    if close and number:
        gh("close", number, "--comment", "The local check completed successfully.")


def record_failure(entry, today, reason):
    previous = entry.get("failed_on")
    if previous != today.isoformat():
        consecutive = previous == (today - timedelta(days=1)).isoformat()
        entry["failed_days"] = entry.get("failed_days", 0) + 1 if consecutive else 1
    entry["failed_on"] = today.isoformat()
    if entry["failed_days"] >= 3:
        start = today - timedelta(days=entry["failed_days"] - 1)
        since = entry.setdefault("outage_since", start.isoformat())
        entry["outage"] = (f"**Could not check** for at least three consecutive days "
                           f"starting {since}. {reason}")


def save_state(path, state):
    pending = path.with_suffix(".tmp")
    pending.write_text(json.dumps(state), encoding="utf-8")
    pending.replace(path)


def run(settings, state_path, today):
    repo = settings.get("repo", DEFAULT_REPO)
    if not isinstance(repo, str) or not re.fullmatch(r"[\w.-]+/[\w.-]+", repo, re.ASCII):
        raise CouldNotCheck("The GitHub repo setting must be owner/repo.")
    state = json.loads(state_path.read_text(encoding="utf-8")) if state_path.exists() else {}
    status = state.setdefault(repo, {})
    due = []
    for name in TITLES:
        entry = status.setdefault(name, {})
        last = date.fromisoformat(entry.get("last_ok", "0001-01-01"))
        if name == "MCP drift" or (today - last).days >= 7 or "outage" in entry:
            due.append(name)

    failed = False
    with tempfile.TemporaryDirectory(prefix="bloxsmith-watch-") as work:
        directory = Path(work)
        root = directory / "repo"
        checkout_failed = False
        try:
            checkout(repo, root)
        except (OSError, subprocess.SubprocessError):
            checkout_failed = True
        for name in due:
            entry = status[name]
            body = ""
            try:
                if checkout_failed:
                    raise CouldNotCheck("Could not fetch master from GitHub.")
                if name == "MCP drift":
                    body = catalog_report(root, directory, portal_key(settings),
                                          settings.get("portal_url", DEFAULT_PORTAL), today)
                elif name == "Vulnerabilities":
                    body, broken = watch_security.scan(root)
                    if broken:
                        raise CouldNotCheck("Failed scanners: " + ", ".join(broken) + ".")
                else:
                    body = upstream_sync.report(root)
                problem = None
            except CouldNotCheck as exc:
                problem = str(exc)
            except Exception:
                # Subprocess errors and unexpected payloads may carry account data.
                problem = "The check failed."
            finding_title, outage_title = TITLES[name]
            if problem:
                LOG.error("%s: could not check. %s", name, problem)
                failed = True
                record_failure(entry, today, problem)
            else:
                LOG.info("%s: %s.", name, "findings" if body else "no change")
                entry.pop("failed_on", None)
                entry.pop("failed_days", None)
            # Record failures before asking GitHub, including when its connection is down.
            save_state(state_path, state)
            try:
                if entry.get("outage"):
                    if problem:
                        sync_issue(repo, outage_title, entry["outage"])
                        entry["outage_published"] = True
                    else:
                        pending = "" if entry.get("outage_published") else entry["outage"]
                        sync_issue(repo, outage_title, pending, close=True)
                        for field in ("outage", "outage_since", "outage_published"):
                            entry.pop(field, None)
                    save_state(state_path, state)
                if body or (not problem and name == "Vulnerabilities"):
                    sync_issue(repo, finding_title, body, close=not body,
                               recurring=bool(body and entry.get("last_finding") is False))
                    entry["last_finding"] = bool(body)
                if not problem:
                    entry["last_ok"] = today.isoformat()
                save_state(state_path, state)
            except Exception:
                failed = True
                LOG.error("%s: could not update GitHub issues.", name)
    return int(failed)


def schedule(app, agent, settings_path, install):
    domain = f"gui/{os.getuid()}"
    target = f"{domain}/{LABEL}"
    loaded = subprocess.run(("launchctl", "print", target), capture_output=True).returncode == 0
    if loaded:
        command("launchctl", "bootout", target)
    if not install:
        agent.unlink(missing_ok=True)
        return

    installed = app / "scripts"
    installed.mkdir(parents=True, exist_ok=True)
    for name in SCRIPTS:
        source = HERE / name
        if source != installed / name:
            shutil.copyfile(source, installed / name)
    template = HERE / f"{LABEL}.plist"
    plist = plistlib.loads(template.read_bytes())
    plist["ProgramArguments"] = [sys.executable, str(installed / "watch-local.py"),
                                 "--settings", str(settings_path)]
    # A chat's own short-lived folders must not end up in a job that runs for months.
    plist["EnvironmentVariables"] = {"PATH": ":".join(
        p for p in dict.fromkeys(os.environ["PATH"].split(":")) if "/.claude/" not in p and "/tmp/" not in p)}
    agent.parent.mkdir(parents=True, exist_ok=True)
    agent.write_bytes(plistlib.dumps(plist))
    command("launchctl", "bootstrap", domain, str(agent))


def main(argv=None):
    parser = argparse.ArgumentParser(description=__doc__)
    mode = parser.add_mutually_exclusive_group()
    mode.add_argument("--install", action="store_true", help="install the daily user LaunchAgent")
    mode.add_argument("--uninstall", action="store_true", help="remove the daily user LaunchAgent")
    parser.add_argument("--dry-run", action="store_true", help="print the plan without running it")
    app = Path.home() / "Library/Application Support/bloxsmith-watch"
    parser.add_argument("--settings", type=Path, default=app / "settings.toml")
    args = parser.parse_args(argv)
    if args.dry_run:
        if args.install or args.uninstall:
            print("Would " + ("install the user LaunchAgent for 03:17 daily (catch up on wake)."
                               if args.install else "unload and remove the user LaunchAgent."))
        else:
            print("Would fetch origin/master into a temporary checkout, catalog Portal metadata, "
                  "run the vulnerability and upstream checks when due, and update changed findings.")
        return 0

    os.umask(0o077)
    if args.install or args.uninstall:
        try:
            settings = args.settings.expanduser().resolve()
            if args.install:
                tomllib.loads(settings.read_text(encoding="utf-8"))
            agent = Path.home() / "Library/LaunchAgents" / f"{LABEL}.plist"
            schedule(app, agent, settings, args.install)
        except (OSError, subprocess.SubprocessError, ValueError):
            print("Could not update the LaunchAgent. Check settings and the logged-in Mac session.",
                  file=sys.stderr)
            return 1
        print("LaunchAgent installed." if args.install else "LaunchAgent removed.")
        return 0

    logs = Path.home() / "Library/Logs/bloxsmith-watch"
    logs.mkdir(parents=True, exist_ok=True)
    app.mkdir(parents=True, exist_ok=True)
    with (app / "run.lock").open("a") as lock:
        try:
            fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
        except BlockingIOError:
            return 0
        handler = RotatingFileHandler(logs / "watch.log", maxBytes=64 * 1024, backupCount=2)
        handler.setFormatter(logging.Formatter("%(asctime)s %(message)s"))
        LOG.addHandler(handler)
        LOG.setLevel(logging.INFO)
        try:
            settings_path = args.settings.expanduser().resolve()
            settings = tomllib.loads(settings_path.read_text(encoding="utf-8")) if settings_path.exists() else {}
            if settings.get("key_file"):
                settings["key_file"] = str(settings_path.parent / Path(settings["key_file"]).expanduser())
            return run(settings, app / "state.json", date.today())
        except Exception:
            LOG.error("Could not check. Could not read settings or save watcher state.")
            return 1
        finally:
            LOG.removeHandler(handler)
            handler.close()


if __name__ == "__main__":
    sys.exit(main())
