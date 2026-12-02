#!/usr/bin/env python3
"""Tests for scripts/mcp-parity.py against a fake Infoblox on localhost.

    python3 scripts/test_mcp_parity.py

No network beyond 127.0.0.1, no key. The fake answers the API's GETs and the
MCP's JSON-RPC the way the real ones do: the MCP's answers come as an event
stream that stays open after the answer, which is what hung the old client.
"""
import contextlib
import importlib.util
import io
import json
import os
import threading
import time
import unittest
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

HERE = os.path.dirname(os.path.abspath(__file__))
spec = importlib.util.spec_from_file_location("parity", os.path.join(HERE, "mcp-parity.py"))
parity = importlib.util.module_from_spec(spec)
spec.loader.exec_module(parity)

KEY = "fake-key-do-not-print"
ROWS = [{"id": "ipam/subnet/1", "address": "10.0.0.0", "cidr": 24}]
# Cube.js rows have no id, and the two sides list them in different orders and
# write the numbers differently.
CUBE_API = [{"HostMetricsV1.host": "b", "HostMetricsV1.avg_value": "2.0000000001"},
            {"HostMetricsV1.host": "a", "HostMetricsV1.avg_value": "1.5"}]
CUBE_MCP = [{"HostMetricsV1__host": "a", "HostMetricsV1__avg_value": 1.5},
            {"HostMetricsV1__host": "b", "HostMetricsV1__avg_value": 2.0}]


class Fake(BaseHTTPRequestHandler):
    seen = []  # (method, what) for every request

    def log_message(self, *a):
        pass

    def do_GET(self):
        path = self.path.split("?")[0]
        Fake.seen.append(("GET", path))
        if path == "/api/cubejs/v1/query":
            body = json.dumps({"result": {"data": CUBE_API}}).encode()
            self.send_response(200)
            self.send_header("Content-Length", str(len(body)))
            self.end_headers()
            self.wfile.write(body)
            return
        if path == "/api/ddi/v1/ipam/address_block":
            self.send_response(403)
            self.end_headers()
            return
        body = json.dumps({"results": ROWS if path.endswith("/subnet") or path.endswith("/auth_zone")
                           or path.endswith("/ip_space") else []}).encode()
        self.send_response(200)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def do_POST(self):
        msg = json.loads(self.rfile.read(int(self.headers["Content-Length"])))
        assert self.headers["Authorization"] == "Token " + KEY
        method = msg["method"]
        args = msg.get("params", {}).get("arguments", {})
        Fake.seen.append(("POST", method, msg.get("params", {}).get("name")))
        if method == "notifications/initialized":
            self.send_response(202)
            self.send_header("Content-Length", "0")
            self.end_headers()
            return
        if method == "initialize":
            result = {"protocolVersion": "2025-03-26"}
        else:
            assert self.headers.get("Mcp-Session-Id") == "s-1"
            endpoint = args.get("endpoint", "")
            if endpoint.endswith("ip_space"):
                time.sleep(3)  # longer than the test's time limit
                return
            if msg["params"]["name"] == "infoblox-portal_query_cube":
                rows = CUBE_MCP
            else:
                rows = ROWS if endpoint.endswith("subnet") else [{"id": "dns/auth_zone/9", "fqdn": "x."}]
            text = json.dumps({"message": "Query Result: " + repr(rows)})
            result = {"content": [{"type": "text", "text": text}]}
        self.send_response(200)
        self.send_header("Content-Type", "text/event-stream")
        if method == "initialize":
            self.send_header("Mcp-Session-Id", "s-1")
        self.end_headers()
        self.wfile.write(b": keepalive\n\n")
        # The live MCP sends a progress message before the answer.
        self.wfile.write(b'event: message\ndata: {"jsonrpc":"2.0","method":"notifications/message",'
                         b'"params":{"level":"info","data":{"msg":"Listing","extra":null}}}\n\n')
        answer = json.dumps({"jsonrpc": "2.0", "id": msg["id"], "result": result}, indent=1).encode()
        if args.get("endpoint", "").endswith("subnet"):
            # A big answer: one event, its JSON over several data: lines.
            self.wfile.write(b"event: message\n" + b"".join(b"data: " + ln + b"\n" for ln in answer.split(b"\n")) + b"\n")
        else:
            self.wfile.write(b"event: message\ndata: " + json.dumps(json.loads(answer)).encode() + b"\n\n")
        self.wfile.flush()
        time.sleep(2)  # the stream stays open after the answer


class ParityTest(unittest.TestCase):
    def setUp(self):
        self.srv = ThreadingHTTPServer(("127.0.0.1", 0), Fake)
        self.srv.daemon_threads = True
        threading.Thread(target=self.srv.serve_forever, daemon=True).start()
        os.environ["INFOBLOX_URL"] = f"http://127.0.0.1:{self.srv.server_port}"
        os.environ["INFOBLOX_API_KEY"] = KEY
        parity.TIMEOUT, parity.PACE = 1, 0
        Fake.seen = []

    def tearDown(self):
        self.srv.shutdown()
        self.srv.server_close()

    def test_each_path_reports_as_it_goes_and_a_failure_is_skipped(self):
        out = io.StringIO()
        start = time.monotonic()
        with contextlib.redirect_stdout(out):
            matched = parity.check(["/api/ddi/v1/ipam/subnet", "/api/ddi/v1/dns/auth_zone",
                                    "/api/ddi/v1/ipam/ip_space", "/api/ddi/v1/ipam/address_block"], False)
        took = time.monotonic() - start
        text = out.getvalue()
        self.assertEqual(matched, ["/api/ddi/v1/ipam/subnet"])
        self.assertIn("match   /api/ddi/v1/ipam/subnet", text)
        self.assertIn("differs /api/ddi/v1/dns/auth_zone: the rows are not the same rows (ids differ)", text)
        self.assertIn("skipped /api/ddi/v1/ipam/ip_space: no answer in 1 s", text)
        self.assertIn("skipped /api/ddi/v1/ipam/address_block: the API answered HTTP 403", text)
        self.assertNotIn(KEY, text)
        # The open event streams did not hold the run: four paths, one 1 s
        # time limit hit, well under the 2 s each stream stays open.
        self.assertLess(took, 6)

    def test_cube_numbers_compare_as_numbers_in_any_order(self):
        out = io.StringIO()
        with contextlib.redirect_stdout(out):
            matched = parity.check(["/api/cubejs/v1/query"], False)
        self.assertEqual(matched, ["/api/cubejs/v1/query"], out.getvalue())

    def test_the_session_is_announced_ready_after_initialize(self):
        with contextlib.redirect_stdout(io.StringIO()):
            parity.check(["/api/ddi/v1/ipam/subnet"], False)
        posts = [x[1] for x in Fake.seen if x[0] == "POST"]
        self.assertEqual(posts[:2], ["initialize", "notifications/initialized"])

    def test_it_only_reads(self):
        with contextlib.redirect_stdout(io.StringIO()):
            parity.check(["/api/ddi/v1/ipam/subnet"], False)
        for s in Fake.seen:
            if s[0] == "POST":
                self.assertIn(s[1], ("initialize", "notifications/initialized", "tools/call"))
                if s[1] == "tools/call":
                    self.assertIn(s[2], parity.READ_TOOLS)
        with self.assertRaises(ValueError):
            parity.MCP("http://127.0.0.1:1").tool("infoblox-portal_make_post_request", {})


if __name__ == "__main__":
    unittest.main()
