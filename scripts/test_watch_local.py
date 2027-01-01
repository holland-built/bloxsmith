"""Mac watcher tests. All Portal and issue responses are made up."""
import importlib.util
import io
import json
import os
from pathlib import Path
import plistlib
import socket
import subprocess
import sys
import tempfile
import threading
import time
import unittest
from contextlib import redirect_stdout
from datetime import date, timedelta
from unittest.mock import patch

import uvicorn
from mcp.server.fastmcp import FastMCP

ROOT = Path(__file__).resolve().parent
spec = importlib.util.spec_from_file_location("watch_local", ROOT / "watch-local.py")
watch = importlib.util.module_from_spec(spec)
spec.loader.exec_module(watch)
import upstream_sync
import watch_security

TODAY = date(2026, 12, 31)
watch.RETRY_AFTER = 0


class PortalTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        mcp = FastMCP("watcher-selftest", stateless_http=True, json_response=True, log_level="ERROR")

        @mcp.tool(name="infoblox-portal_list_all_available_services")
        def services() -> str:
            return json.dumps({"services": [{"service_name": "DnsExample"}]})

        @mcp.tool(name="infoblox-portal_list_all_cubes")
        def cubes() -> str:
            return json.dumps({"cubes": [{"name": "DnsExample", "meta": {"ai_context": "new text"}}]})

        @mcp.tool(name="infoblox-portal_get_service_info")
        def service_info(service_name: str) -> str:
            return json.dumps({"paths": {"/example": {"GET": {}}}})

        @mcp.tool(name="infoblox-portal_get_cube_info")
        def cube_info(cube_name: str) -> str:
            if cls.fail_detail:
                raise ValueError("private fake detail")
            return json.dumps({"measures": [{"name": "DnsExample.count"}]})

        cls.fail_detail = False
        app = mcp.streamable_http_app()

        async def authenticated(scope, receive, send):
            if scope["type"] == "http" and dict(scope["headers"]).get(b"authorization") != b"Token fake-portal-key":
                await send({"type": "http.response.start", "status": 401, "headers": []})
                await send({"type": "http.response.body", "body": b"private fake refusal"})
                return
            await app(scope, receive, send)

        sock = socket.socket()
        sock.bind(("127.0.0.1", 0))
        cls.addClassCleanup(sock.close)
        cls.url = f"http://127.0.0.1:{sock.getsockname()[1]}"
        server = uvicorn.Server(uvicorn.Config(authenticated, log_level="critical", lifespan="on"))
        thread = threading.Thread(target=server.run, kwargs={"sockets": [sock]}, daemon=True)
        thread.start()

        def stop():
            server.should_exit = True
            thread.join(5)

        cls.addClassCleanup(stop)
        limit = time.monotonic() + 5
        while not server.started:
            if time.monotonic() > limit:
                raise RuntimeError("stand-in MCP server did not start")
            time.sleep(0.01)

    def setUp(self):
        directory = tempfile.TemporaryDirectory()
        self.addCleanup(directory.cleanup)
        self.work = Path(directory.name)
        self.root = self.work / "repo"
        (self.root / "scripts").mkdir(parents=True)
        # Capture the server's known-good fixtures, with an older AI context in
        # the baseline. The test still exercises actual catalog subprocesses.
        env = {**os.environ, "INFOBLOX_URL": self.url, "INFOBLOX_API_KEY": "fake-portal-key"}
        for kind in ("tools", "services", "cubes"):
            output = watch.command(sys.executable, str(ROOT / f"catalog_{kind}.py"), env=env)
            if kind == "cubes":
                output = output.replace("new text", "old text")
            (self.root / "scripts" / f"out_{kind}.json").write_text(output)

    def test_ai_only_is_not_a_finding_but_real_drift_is(self):
        with self.assertLogs(watch.LOG, level="INFO") as logs:
            self.assertEqual(watch.catalog_report(self.root, self.work, "fake-portal-key", self.url, TODAY), "")
        self.assertIn("AI context changed in 1 cubes", logs.output[0])
        baseline = self.root / "scripts/out_cubes.json"
        older = json.loads(baseline.read_text())
        older["all_cubes"]["cubes"][0]["meta"]["version"] = "old-version"
        baseline.write_text(json.dumps(older))
        body = watch.catalog_report(self.root, self.work, "fake-portal-key", self.url, TODAY)
        self.assertIn("old-version", body)
        self.assertNotIn("AI context", body)
        self.assertNotIn("fake-portal-key", body)

    def test_refused_key_and_partial_catalog_are_failures(self):
        with self.assertRaisesRegex(watch.CouldNotCheck, "tools catalog"):
            watch.catalog_report(self.root, self.work, "refused-fake-key", self.url, TODAY)
        type(self).fail_detail = True
        self.addCleanup(setattr, type(self), "fail_detail", False)
        with self.assertRaisesRegex(watch.CouldNotCheck, "cubes catalog"):
            watch.catalog_report(self.root, self.work, "fake-portal-key", self.url, TODAY)

    def test_one_failed_read_is_tried_again_and_named_without_its_text(self):
        real, calls = watch.command, []

        def flaky(*args, **options):
            calls.append(args[1])
            if calls.count(args[1]) == 1 and "cubes" in args[1]:
                raise subprocess.CalledProcessError(1, args, stderr="private fake refusal")
            return real(*args, **options)

        with patch.object(watch, "command", flaky), self.assertLogs(watch.LOG, level="INFO") as logs:
            self.assertEqual(watch.catalog_report(self.root, self.work, "fake-portal-key", self.url, TODAY), "")
        text = "\n".join(logs.output)
        self.assertIn("cubes read failed, try 1 of 2 (CalledProcessError, exit 1)", text)
        self.assertNotIn("private fake refusal", text)
        self.assertEqual(len(calls), 4)


class WatchTests(unittest.TestCase):
    def setUp(self):
        directory = tempfile.TemporaryDirectory()
        self.addCleanup(directory.cleanup)
        self.work = Path(directory.name)

    def test_dry_runs_write_nothing(self):
        for mode in ([], ["--install"], ["--uninstall"]):
            with patch.object(Path, "home", return_value=self.work), redirect_stdout(io.StringIO()) as output:
                self.assertEqual(watch.main(["--dry-run", *mode]), 0)
            self.assertIn("Would", output.getvalue())
            self.assertEqual(list(self.work.iterdir()), [])

    def test_github_issue_writes_only_when_changed(self):
        open_issue = [{"number": 11, "title": "example"}]
        replies = [json.dumps(open_issue), json.dumps({"body": "old"}), "",
                   json.dumps(open_issue), json.dumps({"body": "new"}),
                   "[]", json.dumps(open_issue), json.dumps({"body": "new"}),
                   "[]", "[]", "https://github.com/example/project/issues/12",
                   json.dumps(open_issue), ""]
        with patch.object(watch, "command", side_effect=replies) as gh:
            watch.sync_issue("example/project", "example", "new")
            watch.sync_issue("example/project", "example", "new")
            watch.sync_issue("example/project", "example", "new")
            watch.sync_issue("example/project", "another", "a new finding")
            watch.sync_issue("example/project", "example", "", close=True)
        writes = [(call.args[2], call.kwargs.get("input")) for call in gh.call_args_list
                  if call.args[2] in {"edit", "create", "close", "reopen"}]
        self.assertEqual(writes, [("edit", "new"), ("create", "a new finding"), ("close", None)])

    def test_three_failed_days_once_per_day_then_recovers(self):
        path = self.work / "state.json"
        settings = {"repo": "example/project"}
        with (patch.object(watch, "checkout"), patch.object(watch, "sync_issue") as issues,
              patch.object(watch_security, "scan", return_value=("", [])) as security,
              patch.object(upstream_sync, "report", return_value="") as upstream,
              self.assertLogs(watch.LOG) as logs):
            for offset in (0, 0, 1):
                self.assertEqual(watch.run(settings, path, TODAY + timedelta(days=offset)), 1)
            self.assertEqual(issues.call_count, 1)  # successful security check
            self.assertEqual(watch.run(settings, path, TODAY + timedelta(days=2)), 1)
            outage = issues.call_args.args[2]
            self.assertIn("Could not check", outage)
            self.assertFalse(issues.call_args.kwargs.get("close", False))
            self.assertEqual(issues.call_count, 2)
            with patch.object(watch, "portal_key", return_value="fake"), patch.object(
                    watch, "catalog_report", return_value=""):
                self.assertEqual(watch.run(settings, path, TODAY + timedelta(days=3)), 0)
                self.assertTrue(issues.call_args.kwargs["close"])
                watch.run(settings, path, TODAY + timedelta(days=7))
            self.assertEqual(security.call_count, 2)
            self.assertEqual(upstream.call_count, 2)
        self.assertIn("MCP drift: could not check", "\n".join(logs.output))
        self.assertNotIn("outage", path.read_text())

    def test_gap_resets_failure_streak(self):
        entry = {}
        watch.record_failure(entry, TODAY, "fake failure")
        watch.record_failure(entry, TODAY + timedelta(days=1), "fake failure")
        watch.record_failure(entry, TODAY + timedelta(days=4), "fake failure")
        self.assertEqual(entry["failed_days"], 1)
        self.assertNotIn("outage", entry)

    def test_outage_is_reported_after_github_recovers(self):
        path = self.work / "state.json"
        settings = {"repo": "example/project"}
        with (patch.object(watch, "checkout", side_effect=OSError),
              patch.object(watch, "portal_key") as portal_key,
              patch.object(watch, "sync_issue", side_effect=OSError),
              self.assertLogs(watch.LOG)):
            for offset in range(3):
                self.assertEqual(watch.run(settings, path, TODAY + timedelta(days=offset)), 1)
        portal_key.assert_not_called()
        with (patch.object(watch, "checkout"), patch.object(watch, "sync_issue") as issues,
              patch.object(watch, "portal_key", return_value="fake"),
              patch.object(watch, "catalog_report", return_value=""),
              patch.object(watch_security, "scan", return_value=("", [])),
              patch.object(upstream_sync, "report", return_value="")):
            self.assertEqual(watch.run(settings, path, TODAY + timedelta(days=3)), 0)
        outages = [call for call in issues.call_args_list if call.args[2]]
        self.assertEqual(len(outages), 3)
        for call in outages:
            self.assertIn("Could not check", call.args[2])
            self.assertTrue(call.kwargs["close"])

    def test_source_manifests_watch_the_two_code_projects(self):
        root = ROOT.parent
        paths = {path.parent.name for path, *_ in upstream_sync.sources(root)}
        self.assertEqual(paths, {"uddi_automation_toolkit", "uddi_self_service_example"})

    def test_key_file_and_captured_keychain_output(self):
        key = self.work / "example-key"
        key.write_text("fake-secret\n")
        self.assertEqual(watch.portal_key({"key_file": str(key)}), "fake-secret")
        with patch.object(watch, "command", return_value="fake-secret\n") as security:
            found = watch.portal_key({"keychain_service": "example-label", "keychain_account": "example"})
        self.assertEqual(found, "fake-secret")
        self.assertEqual(security.call_args.args[-1], "-w")
        self.assertNotIn("fake-secret", security.call_args.args)

    def test_launch_agent_uses_an_installed_copy_and_calendar_schedule(self):
        app = self.work / "app"
        agent = self.work / "agents/example.plist"
        settings = app / "settings.toml"
        with patch.object(watch.subprocess, "run", return_value=subprocess.CompletedProcess([], 1)), patch.object(
                watch, "command") as launch:
            watch.schedule(app, agent, settings, True)
            plist = plistlib.loads(agent.read_bytes())
            self.assertEqual(plist["StartCalendarInterval"], {"Hour": 3, "Minute": 17})
            self.assertEqual(plist["ProgramArguments"][1:], [
                str(app / "scripts/watch-local.py"), "--settings", str(settings)])
            self.assertTrue((app / "scripts/catalog_cubes.py").is_file())
            self.assertEqual(launch.call_args.args[1], "bootstrap")
            watch.schedule(app, agent, settings, False)
            self.assertFalse(agent.exists())

    def test_checkout_fetches_master_without_touching_source_worktree(self):
        upstream = self.work / "origin"
        upstream.mkdir()

        def git(*args):
            return watch.command("git", *args, cwd=upstream).strip()

        git("init", "--initial-branch=master")
        git("config", "user.name", "Fixture")
        git("config", "user.email", "fixture@example.invalid")
        fixture = upstream / "fixture"
        fixture.write_text("pinned")
        git("add", "fixture")
        git("commit", "-m", "pin")
        pin = git("rev-parse", "HEAD")
        fixture.write_text("fetched")
        git("commit", "-am", "advance")
        head = git("rev-parse", "HEAD")
        fixture.write_text("owner edit")
        dest = self.work / "fresh"
        with patch.dict(os.environ, {"GIT_CONFIG_COUNT": "1",
                                     "GIT_CONFIG_KEY_0": f"url.{upstream.as_uri()}.insteadOf",
                                     "GIT_CONFIG_VALUE_0": "https://github.com/example/project.git"}):
            watch.checkout("example/project", dest)
        self.assertEqual((dest / "fixture").read_text(), "fetched")
        self.assertEqual(fixture.read_text(), "owner edit")
        self.assertEqual(upstream_sync.compare(upstream.as_uri(), "refs/heads/master", pin),
                         (head, "AHEAD (1 new commits)", ["fixture"]))
        self.assertEqual(upstream_sync.compare(upstream.as_uri(), "refs/heads/master", head),
                         (head, "IN SYNC", []))
        with self.assertRaises(subprocess.CalledProcessError):
            upstream_sync.compare(upstream.as_uri(), "refs/heads/missing", head)

    def test_vulnerability_verdicts(self):
        floor = ("moderate", "high", "critical")
        data = {"metadata": {"vulnerabilities": {"moderate": 0, "high": 0, "critical": 0}},
                "vulnerabilities": {}}
        self.assertEqual(watch_security.npm_findings(json.dumps(data), floor), [])
        data["metadata"]["vulnerabilities"]["high"] = 1
        data["vulnerabilities"]["fake-lib"] = {"severity": "high", "via": [{"source": 12}]}
        self.assertIn("`fake-lib` (high) — advisories 12", "\n".join(
            watch_security.npm_findings(json.dumps(data), floor)))
        with self.assertRaises(KeyError):
            watch_security.npm_findings('{"error": {}}', floor)
        text = "Vulnerability #1: GO-2026-0001\n=== Module Results ===\nVulnerability #2: GO-2026-0002"
        self.assertEqual(watch_security.go_findings(text, 0), [])
        self.assertEqual(watch_security.go_findings(text, 3), ["- https://pkg.go.dev/vuln/GO-2026-0001"])
        with self.assertRaisesRegex(ValueError, "failed"):
            watch_security.go_findings(text, 1)


if __name__ == "__main__":
    unittest.main()
