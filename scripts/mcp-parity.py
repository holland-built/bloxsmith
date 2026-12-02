#!/usr/bin/env python3
"""Decide which Infoblox API reads Bloxsmith may send through the Infoblox MCP.

Bloxsmith offers every read to the MCP first (go/internal/mcp/route.go), but
only for API paths listed in go/internal/mcp/mcp_paths.json. A path goes on
that list only when the MCP's rows match the API's rows for it. This script
checks that on a live account.

    scripts/mcp-parity.py services
        Rebuild go/internal/mcp/services.json (which MCP service and endpoint
        covers each API path) from scripts/out_services.json. No network.

    scripts/mcp-parity.py check [--write] [PATH ...]
        For each path (default: CANDIDATES below), read it once from the API
        and once through the MCP, and compare. With --write, set mcp_first in
        mcp_paths.json to exactly the paths that matched.

Read-only: it sends GETs to the API, and to the MCP only initialize and
tools/call of make_get_request / query_stored_data / query_cube, nothing else.
It reads INFOBLOX_API_KEY (and INFOBLOX_URL, default https://csp.infoblox.com)
from the environment and never prints the key. It paces its MCP calls to stay
under the gateway's limit of about 28 calls in 8 seconds.

Standard library only. The Python `mcp` package needed httpx and an exact
mcp/pydantic pair, then hung 40 minutes on the MCP's event stream. This posts
JSON-RPC with urllib instead, reads each answer until the reply with its id
arrives, and gives every call 60 seconds. A path that fails or runs out of time
prints "skipped <path>: <reason>" and the run goes on. Each result prints as
it comes. Tested against a local fake server: scripts/test_mcp_parity.py.
"""
import argparse
import ast
import json
import math
import os
import time
import urllib.error
import urllib.parse
import urllib.request

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.dirname(HERE)
SERVICES_IN = os.path.join(HERE, "out_services.json")
SERVICES_OUT = os.path.join(ROOT, "go", "internal", "mcp", "services.json")
PATHS_FILE = os.path.join(ROOT, "go", "internal", "mcp", "mcp_paths.json")

# The list reads Bloxsmith makes most, from the Go code (go/internal), each
# with the query a typical caller sends. Lists the code pages through or reads
# whole (5,000-row subnet pages, hosts paging, freecheck) are left out: the
# router sends those to the API anyway.
CANDIDATES = [
    ("/api/ddi/v1/ipam/ip_space", {"_limit": "100"}),
    ("/api/ddi/v1/ipam/address_block", {"_limit": "100"}),
    ("/api/ddi/v1/ipam/subnet", {"_limit": "100"}),
    ("/api/ddi/v1/ipam/range", {"_limit": "100"}),
    ("/api/ddi/v1/dns/view", {"_limit": "100"}),
    ("/api/ddi/v1/dns/auth_zone", {"_limit": "100"}),
    ("/api/ddi/v1/dns/record", {"_limit": "100"}),
    ("/api/ddi/v1/dhcp/fixed_address", {"_limit": "100"}),
    ("/api/ddi/v1/dhcp/ha_group", {"_limit": "100"}),
    ("/api/ddi/v1/dhcp/lease", {"_limit": "100"}),
    ("/api/infra/v1/detail_hosts", {"_limit": "100"}),
    ("/api/infra/v1/detail_services", {"_limit": "100"}),
    ("/api/infra/v1/hosts", {"_limit": "100"}),
    ("/api/atcfw/v1/named_lists", {"_limit": "100"}),
    ("/api/atcfw/v1/security_policies", {"_limit": "100"}),
    ("/api/atcdfp/v1/dfp_services", {"_limit": "100"}),
    ("/api/tdlad/v1/lookalike_targets", {}),
    ("/api/auditlog/v1/logs", {"_limit": "100"}),
]

# One Cube.js query per Cube.js path, inside 30 days and without a granularity,
# so the comparison is about the values, not the key names.
CUBE_CANDIDATES = [
    ("/api/cubejs/v1/query", {
        "measures": ["HostMetricsV1.avg_value"],
        "filters": [{"member": "HostMetricsV1.metric_name", "operator": "equals", "values": ["dns_qps_iq"]}],
        "timeDimensions": [{"dimension": "HostMetricsV1.timestamp", "dateRange": "last 24 hours"}],
    }),
    # Exactly as CSPThreats (go/internal/dashboard/csp.go) sends it. Without
    # the granularity the security service answered HTTP 400.
    ("/api/cubejs-security/v1/query", {
        "measures": ["PortunusAggThreat_ch.requests"],
        "dimensions": ["PortunusAggThreat_ch.action"],
        "timeDimensions": [{"dimension": "PortunusAggThreat_ch.timestamp",
                            "dateRange": "last 7 days", "granularity": "day"}],
    }),
]

PACE = 0.4  # seconds between MCP calls: 20 in 8 seconds, under the ~28 limit
TIMEOUT = 60  # seconds for each call, API or MCP, start to finish

# The only MCP tools this script may call. Anything else is refused before it
# is sent, so the script cannot change anything in the account.
READ_TOOLS = {
    "infoblox-portal_make_get_request",
    "infoblox-portal_query_stored_data",
    "infoblox-portal_query_cube",
}


def build_services():
    with open(SERVICES_IN) as f:
        d = json.load(f)
    out = []
    for s in d["all_services"]["services"]:
        name = s["service_name"]
        det = d["service_details"].get(name, {})
        eps = sorted({e.split(" [")[0] for e in det.get("all_endpoints", [])})
        out.append({"service": name, "base": s.get("base_path") or "", "endpoints": eps})
    with open(SERVICES_OUT, "w") as f:
        json.dump(out, f, indent=1)
        f.write("\n")
    print(f"wrote {SERVICES_OUT}: {len(out)} services, {sum(len(o['endpoints']) for o in out)} endpoints")


def lookup(path, services):
    """The same rule as route.go lookupService: the most literal endpoint wins."""
    best, hit = -1, None
    for s in services:
        base = s["base"]
        if not base or not path.startswith(base + "/"):
            continue
        rest = path[len(base):]
        ps = rest.strip("/").split("/")
        for e in s["endpoints"]:
            ts = e.strip("/").split("/")
            if len(ts) != len(ps):
                continue
            score, ok = 0, True
            for t, p in zip(ts, ps):
                if t.startswith("{") and t.endswith("}"):
                    continue
                if t != p:
                    ok = False
                    break
                score += 1
            if ok and score > best:
                best, hit = score, (s["service"], rest)
    return hit


def key():
    k = os.environ.get("INFOBLOX_API_KEY", "")
    if not k:
        raise SystemExit("INFOBLOX_API_KEY is not set.")
    return k if k.lower().startswith("token ") else "Token " + k


class Timeout(Exception):
    pass


def read_all(r, deadline):
    """The whole body, or Timeout once the call has used its time."""
    chunks = []
    while True:
        if time.monotonic() > deadline:
            raise Timeout()
        b = r.read1(65536) if hasattr(r, "read1") else r.read(65536)
        if not b:
            return b"".join(chunks)
        chunks.append(b)


def api_get(base, path, params):
    url = base + path + ("?" + urllib.parse.urlencode(params) if params else "")
    req = urllib.request.Request(url, headers={"Authorization": key(), "Accept": "application/json"})
    deadline = time.monotonic() + TIMEOUT
    with urllib.request.urlopen(req, timeout=TIMEOUT) as r:
        return json.loads(read_all(r, deadline))


class MCP:
    """The Infoblox MCP over streamable HTTP, with urllib only."""

    def __init__(self, base):
        self.url = base + "/mcp"
        self.sid = None
        self.next_id = 0

    def _post(self, body):
        h = {"Authorization": key(), "Content-Type": "application/json",
             "Accept": "application/json, text/event-stream"}
        if self.sid:
            h["Mcp-Session-Id"] = self.sid
        req = urllib.request.Request(self.url, json.dumps(body).encode(), h)
        deadline = time.monotonic() + TIMEOUT
        with urllib.request.urlopen(req, timeout=TIMEOUT) as r:
            self.sid = r.headers.get("Mcp-Session-Id") or self.sid
            if "text/event-stream" not in (r.headers.get("Content-Type") or ""):
                return json.loads(read_all(r, deadline))
            # An event stream may stay open after the answer: read it event by
            # event and stop at the reply that carries this request's id. One
            # event's data can span several "data:" lines (a big answer does),
            # joined with newlines, and an event ends at a blank line.
            data, said = [], ""
            while True:
                if time.monotonic() > deadline:
                    raise Timeout()
                raw = r.readline()
                line = raw.decode("utf-8", "replace").rstrip("\r\n")
                if line.startswith("data:"):
                    data.append(line[6:] if line.startswith("data: ") else line[5:])
                    if raw:
                        continue
                if data and (line == "" or not raw):
                    try:
                        msg = json.loads("\n".join(data))
                    except ValueError:
                        msg = None
                    data = []
                    if isinstance(msg, dict):
                        if "id" in msg and (msg["id"] == body.get("id") or msg.get("error")):
                            return msg
                        if msg.get("method") == "notifications/message":
                            d = (msg.get("params") or {}).get("data")
                            said = str(d.get("msg") if isinstance(d, dict) else d)[:120]
                if not raw:
                    raise ValueError("the event stream ended without an answer"
                                     + (f" (it last said: {said})" if said else ""))

    def _notify(self, method):
        """A notification: no id, and no answer to wait for."""
        h = {"Authorization": key(), "Content-Type": "application/json",
             "Accept": "application/json, text/event-stream"}
        if self.sid:
            h["Mcp-Session-Id"] = self.sid
        req = urllib.request.Request(self.url, json.dumps({"jsonrpc": "2.0", "method": method}).encode(), h)
        with urllib.request.urlopen(req, timeout=TIMEOUT) as r:
            r.read(0)

    def _call(self, method, params):
        self.next_id += 1
        msg = self._post({"jsonrpc": "2.0", "id": self.next_id, "method": method, "params": params})
        if msg.get("error"):
            raise ValueError("the MCP refused: " + str(msg["error"].get("message", ""))[:120])
        return msg.get("result") or {}

    def initialize(self):
        res = self._call("initialize", {"protocolVersion": "2025-03-26", "capabilities": {},
                                        "clientInfo": {"name": "bloxsmith-parity", "version": "1"}})
        # The protocol's handshake: say the session is ready before using it.
        self._notify("notifications/initialized")
        return res

    def tool(self, name, args):
        """The tool's text answer."""
        if name not in READ_TOOLS:
            raise ValueError(f"{name} is not a read tool")
        time.sleep(PACE)
        res = self._call("tools/call", {"name": name, "arguments": args})
        text = "".join(c.get("text", "") for c in res.get("content") or [] if isinstance(c, dict))
        if res.get("isError"):
            raise ValueError("the tool answered with an error: " + text[:120])
        return text


def rows_of(body):
    if isinstance(body, list):
        return body
    if isinstance(body, dict):
        for k in ("results", "result"):
            if isinstance(body.get(k), list):
                return body[k]
        res = body.get("result")
        if isinstance(res, dict) and isinstance(res.get("data"), list):
            return res["data"]
    return []


def columnar(raw):
    """query_stored_data's {columns, data} reply (maybe under "results") as
    a list of dicts, as mcp.go columnarToDicts reads it."""
    inner = raw.get("results") if isinstance(raw, dict) and isinstance(raw.get("results"), dict) else raw
    if isinstance(inner, dict) and isinstance(inner.get("data"), list):
        cols = inner.get("columns") or []
        return [dict(zip(cols, r)) if isinstance(r, list) else r for r in inner["data"]]
    return rows_of(raw)


def inline(meta):
    """Rows a reply carries in its message ("Query Result: [...]"), as
    mcp.go parseInline reads them, or None."""
    msg = meta.get("message") if isinstance(meta, dict) else None
    if not isinstance(msg, str) or "Query Result: " not in msg:
        return None
    body = msg.split("Query Result: ", 1)[1]
    end = body.find("]")
    try:
        return ast.literal_eval(body[: end + 1])
    except (ValueError, SyntaxError):
        return None


def norm(v):
    """Compare values the way a panel would read them."""
    if isinstance(v, float) and v.is_integer():
        return int(v)
    if isinstance(v, str):
        try:
            f = float(v)
            return int(f) if f.is_integer() else f
        except ValueError:
            return v
    if isinstance(v, dict):
        return {k: norm(x) for k, x in v.items() if x is not None}
    if isinstance(v, list):
        return [norm(x) for x in v]
    return v


def same(a, b):
    """Equal as a panel would show them: numbers within a millionth."""
    a, b = norm(a), norm(b)
    num = (int, float)
    if isinstance(a, num) and isinstance(b, num) and not isinstance(a, bool) and not isinstance(b, bool):
        return math.isclose(a, b, rel_tol=1e-6, abs_tol=1e-9)
    if isinstance(a, dict) and isinstance(b, dict):
        return a.keys() == b.keys() and all(same(a[k], b[k]) for k in a)
    if isinstance(a, list) and isinstance(b, list):
        return len(a) == len(b) and all(same(x, y) for x, y in zip(a, b))
    return a == b


def row_key(r, i):
    """A row's id, or for rows with none (Cube.js), its words and times: the
    measures are the numbers, and the two sides need not list rows in the
    same order."""
    if "id" in r:
        return str(r["id"])
    words = {k: v for k, v in norm(r).items() if not isinstance(v, (int, float))}
    return json.dumps(words, sort_keys=True) if words else str(i)


def kind(v):
    return type(v).__name__


def compare(api_rows, mcp_rows):
    """'' when they match, else what differs (field names and types, never values)."""
    if len(api_rows) != len(mcp_rows):
        return f"row count differs: API {len(api_rows)}, MCP {len(mcp_rows)}"
    by_key = lambda rows: {row_key(r, i): r for i, r in enumerate(rows) if isinstance(r, dict)}
    a, m = by_key(api_rows), by_key(mcp_rows)
    if set(a) != set(m):
        return "the rows are not the same rows (ids differ)"
    bad = {}
    for i, ar in a.items():
        mr = m[i]
        for f, v in ar.items():
            if v in (None, "", [], {}):
                continue
            if not same(v, mr.get(f)):
                bad.setdefault(f, f"{f} (API {kind(v)}, MCP {kind(mr.get(f))})")
    return "fields differ: " + ", ".join(bad[k] for k in sorted(bad)) if bad else ""


def mcp_rows(mcp, tool, args):
    meta = json.loads(mcp.tool(tool, args))
    rows = inline(meta)
    if rows is not None:
        return rows
    if isinstance(meta, dict) and "table_name" in meta:
        rows, off, n = [], 0, int(meta.get("row_count") or 0)
        while off < n:
            page = json.loads(mcp.tool("infoblox-portal_query_stored_data", {
                "task_description": "Compare the MCP's rows with the API's",
                "sql_query": f'SELECT * FROM "{meta["table_name"]}" LIMIT 100 OFFSET {off}'}))
            batch = columnar(page)
            if not batch:
                break
            rows += batch
            off += 100
        return rows
    return columnar(meta)


def why_skipped(e):
    if isinstance(e, Timeout) or isinstance(e, TimeoutError) or "timed out" in str(e):
        return f"no answer in {TIMEOUT} s"
    if isinstance(e, urllib.error.HTTPError):
        side = "the MCP" if (e.url or "").rstrip("/").endswith("/mcp") else "the API"
        return f"{side} answered HTTP {e.code}"
    if isinstance(e, urllib.error.URLError):
        return f"could not connect ({type(e.reason).__name__})"
    return f"{type(e).__name__}: {str(e)[:120]}"


def check_one(base, mcp, services, path, q):
    """'' when the rows match, else what differs. Raises when a call fails."""
    if path in ("/api/cubejs/v1/query", "/api/cubejs-security/v1/query"):
        api = rows_of(api_get(base, path, {"query": json.dumps(q)}))
        args = {"task_description": "Compare the MCP's rows with the API's",
                "cube_name": q["measures"][0].split(".")[0], "measures": q["measures"]}
        for k, v in q.items():
            if k != "measures":
                args["time_dimensions" if k == "timeDimensions" else k] = v
        got = mcp_rows(mcp, "infoblox-portal_query_cube", args)
        got = [{k.replace("__", "."): v for k, v in r.items()} for r in got]
        return compare(api, got)
    hit = lookup(path, services)
    if not hit:
        return "no MCP service covers it"
    api = rows_of(api_get(base, path, q))
    args = {"task_description": "Compare the MCP's rows with the API's",
            "service_name": hit[0], "endpoint": hit[1], "fetch_all": "_limit" not in q}
    if q:
        args["query_params"] = q
    return compare(api, mcp_rows(mcp, "infoblox-portal_make_get_request", args))


def check(paths, write):
    base = os.environ.get("INFOBLOX_URL", "https://csp.infoblox.com").rstrip("/")
    with open(SERVICES_OUT) as f:
        services = json.load(f)
    todo = [(p, q) for p, q in CANDIDATES + CUBE_CANDIDATES if not paths or p in paths]
    mcp = MCP(base)
    try:
        mcp.initialize()
    except Exception as e:
        raise SystemExit(f"The MCP did not start a session: {why_skipped(e)}")
    print(f"MCP session started; checking {len(todo)} paths", flush=True)
    matched = []
    for path, q in todo:
        try:
            diff = check_one(base, mcp, services, path, q)
        except Exception as e:  # one path failing must not stop the rest
            print(f"skipped {path}: {why_skipped(e)}", flush=True)
            continue
        if diff:
            print(f"differs {path}: {diff}", flush=True)
        else:
            print(f"match   {path}", flush=True)
            matched.append(path)
    print(f"{len(matched)} of {len(todo)} paths match", flush=True)
    if write:
        with open(PATHS_FILE) as f:
            doc = json.load(f)
        doc["mcp_first"] = sorted(matched)
        doc["checked"] = time.strftime("%Y-%m-%d")
        with open(PATHS_FILE, "w") as f:
            json.dump(doc, f, indent=2)
            f.write("\n")
        print(f"wrote {PATHS_FILE}: {len(matched)} paths MCP-first", flush=True)
    return matched


def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    sub = ap.add_subparsers(dest="cmd", required=True)
    sub.add_parser("services")
    c = sub.add_parser("check")
    c.add_argument("--write", action="store_true")
    c.add_argument("paths", nargs="*")
    a = ap.parse_args()
    if a.cmd == "services":
        build_services()
    else:
        check(a.paths, a.write)


if __name__ == "__main__":
    main()
