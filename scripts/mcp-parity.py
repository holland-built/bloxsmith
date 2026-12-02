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

Read-only: it sends GETs to the API and make_get_request / query_stored_data /
query_cube to the MCP, nothing else. It reads INFOBLOX_API_KEY (and
INFOBLOX_URL, default https://csp.infoblox.com) from the environment and never
prints the key. It paces its MCP calls to stay under the gateway's limit of
about 28 calls in 8 seconds.
"""
import argparse
import ast
import asyncio
import json
import os
import sys
import time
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
    ("/api/cubejs-security/v1/query", {
        "measures": ["PortunusAggThreat_ch.requests"],
        "dimensions": ["PortunusAggThreat_ch.action"],
        "timeDimensions": [{"dimension": "PortunusAggThreat_ch.timestamp", "dateRange": "last 7 days"}],
    }),
]

PACE = 0.4  # seconds between MCP calls: 20 in 8 seconds, under the ~28 limit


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


def api_get(base, path, params):
    url = base + path + ("?" + urllib.parse.urlencode(params) if params else "")
    req = urllib.request.Request(url, headers={"Authorization": key(), "Accept": "application/json"})
    with urllib.request.urlopen(req, timeout=60) as r:
        return json.load(r)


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


def compare(api_rows, mcp_rows):
    """'' when they match, else what differs (field names only, never values)."""
    if len(api_rows) != len(mcp_rows):
        return f"row count differs: API {len(api_rows)}, MCP {len(mcp_rows)}"
    by_id = lambda rows: {str(r.get("id", i)): r for i, r in enumerate(rows) if isinstance(r, dict)}
    a, m = by_id(api_rows), by_id(mcp_rows)
    if set(a) != set(m):
        return "the rows are not the same rows (ids differ)"
    bad = set()
    for i, ar in a.items():
        mr = m[i]
        for f, v in ar.items():
            if v in (None, "", [], {}):
                continue
            if norm(v) != norm(mr.get(f)):
                bad.add(f)
    return "fields differ: " + ", ".join(sorted(bad)) if bad else ""


async def mcp_rows(session, tool, args):
    from mcp_session import _tool_text
    await asyncio.sleep(PACE)
    text = _tool_text(await session.call_tool(tool, args))
    meta = json.loads(text)
    rows = inline(meta)
    if rows is not None:
        return rows
    if isinstance(meta, dict) and "table_name" in meta:
        rows, off, n = [], 0, int(meta.get("row_count") or 0)
        while off < n:
            await asyncio.sleep(PACE)
            page = json.loads(_tool_text(await session.call_tool("infoblox-portal_query_stored_data", {
                "task_description": "Compare the MCP's rows with the API's",
                "sql_query": f'SELECT * FROM "{meta["table_name"]}" LIMIT 100 OFFSET {off}'})))
            batch = columnar(page)
            if not batch:
                break
            rows += batch
            off += 100
        return rows
    return columnar(meta)


async def check(paths, write):
    sys.path.insert(0, HERE)
    from mcp_session import _mcp_session
    base = os.environ.get("INFOBLOX_URL", "https://csp.infoblox.com").rstrip("/")
    with open(SERVICES_OUT) as f:
        services = json.load(f)
    todo = [(p, q) for p, q in CANDIDATES + CUBE_CANDIDATES if not paths or p in paths]
    matched, report = [], []
    async with _mcp_session() as session:
        for path, q in todo:
            cube = path in ("/api/cubejs/v1/query", "/api/cubejs-security/v1/query")
            try:
                if cube:
                    api = rows_of(api_get(base, path, {"query": json.dumps(q)}))
                    args = {"task_description": "Compare the MCP's rows with the API's",
                            "cube_name": q["measures"][0].split(".")[0], "measures": q["measures"]}
                    for k, v in q.items():
                        if k != "measures":
                            args["time_dimensions" if k == "timeDimensions" else k] = v
                    got = await mcp_rows(session, "infoblox-portal_query_cube", args)
                    got = [{k.replace("__", ".", 1): v for k, v in r.items()} for r in got]
                else:
                    hit = lookup(path, services)
                    if not hit:
                        report.append((path, "no MCP service covers it"))
                        continue
                    api = rows_of(api_get(base, path, q))
                    args = {"task_description": "Compare the MCP's rows with the API's",
                            "service_name": hit[0], "endpoint": hit[1], "fetch_all": "_limit" not in q}
                    if q:
                        args["query_params"] = q
                    got = await mcp_rows(session, "infoblox-portal_make_get_request", args)
                diff = compare(api, got)
            except Exception as e:  # one path failing must not stop the rest
                diff = f"could not compare: {type(e).__name__}"
            report.append((path, diff or "match"))
            if not diff:
                matched.append(path)
    for path, what in report:
        print(f"{what:>8}  {path}" if what == "match" else f"  differs  {path}: {what}")
    if write:
        with open(PATHS_FILE) as f:
            doc = json.load(f)
        doc["mcp_first"] = sorted(matched)
        doc["checked"] = time.strftime("%Y-%m-%d")
        with open(PATHS_FILE, "w") as f:
            json.dump(doc, f, indent=2)
            f.write("\n")
        print(f"wrote {PATHS_FILE}: {len(matched)} paths MCP-first")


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
        asyncio.run(check(a.paths, a.write))


if __name__ == "__main__":
    main()
