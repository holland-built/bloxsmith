"""Run the same dependency scans for the scheduled workflow and Mac watcher."""
import json
import os
import re
import subprocess
import tempfile
from pathlib import Path

SEVERITIES = ("info", "low", "moderate", "high", "critical")


def settings(root):
    ci = (root / ".github/workflows/ci.yml").read_text(encoding="utf-8")
    versions = set(re.findall(r"golang\.org/x/vuln/cmd/govulncheck@v[0-9.]+", ci))
    floors = set(re.findall(r"npm audit --audit-level=([a-z]+)", ci))
    if len(versions) != 1 or len(floors) != 1 or not floors <= set(SEVERITIES):
        raise ValueError("scan needs one govulncheck pin and one npm severity floor in ci.yml")
    return versions.pop(), SEVERITIES[SEVERITIES.index(floors.pop()):]


def npm_findings(output, floor):
    data = json.loads(output)
    counts = data["metadata"]["vulnerabilities"]
    if "error" in data or any(type(counts[level]) is not int or counts[level] < 0 for level in floor):
        raise ValueError("invalid npm audit report")
    if not any(counts[level] for level in floor):
        return []
    rows = [f"- {counts[level]} {level}" for level in floor if counts[level]]
    for name, entry in sorted(data["vulnerabilities"].items()):
        if entry["severity"] in floor:
            # Keep advisory identities stable without copying registry URLs.
            ids = sorted({str(item["source"]) for item in entry.get("via", [])
                          if isinstance(item, dict) and type(item.get("source")) is int})
            suffix = f" — advisories {', '.join(ids)}" if ids else ""
            rows.append(f"- `{name}` ({entry['severity']}){suffix}")
    return rows


def go_findings(output, code):
    if code == 0:
        return []
    if code != 3:
        raise ValueError("govulncheck failed")
    # Text mode's exit status is the reachability verdict. Only publish the
    # advisory IDs from the called section, without paths or environment data.
    called = output.split("=== Module Results ===", 1)[0]
    ids = sorted(set(re.findall(r"^Vulnerability #\d+: (GO-\d+-\d+)\b", called, re.M)))
    if not ids:
        raise ValueError("govulncheck reported a finding without a readable advisory ID")
    return [f"- https://pkg.go.dev/vuln/{advisory}" for advisory in ids]


def scan(root):
    version, floor = settings(root)
    sections, failed = [], []
    try:
        subprocess.run(("npm", "ci", "--ignore-scripts", "--no-audit"), cwd=root / "ui",
                       check=True, capture_output=True, timeout=600)
        result = subprocess.run(("npm", "audit", "--json"), cwd=root / "ui",
                                capture_output=True, text=True, timeout=180)
        rows = npm_findings(result.stdout, floor)
        if rows:
            sections.append("## npm\n\n" + "\n".join(rows))
    except (OSError, subprocess.SubprocessError, KeyError, ValueError, TypeError):
        failed.append("npm audit")

    try:
        with tempfile.TemporaryDirectory() as binaries:
            # go run maps the scanner's exit 3 to 1. Run the installed
            # executable directly so a finding and a failure stay distinct.
            subprocess.run(("go", "install", version), cwd=root / "go", check=True,
                           env={**os.environ, "GOBIN": binaries}, capture_output=True, timeout=600)
            result = subprocess.run((str(Path(binaries) / "govulncheck"), "./..."),
                                    cwd=root / "go", capture_output=True, text=True, timeout=900)
        rows = go_findings(result.stdout, result.returncode)
        if rows:
            sections.append("## Go (called by this code)\n\n" + "\n".join(rows))
    except (OSError, subprocess.SubprocessError, ValueError):
        failed.append("govulncheck")
    return "\n\n".join(sections), failed


if __name__ == "__main__":
    body, failed = scan(Path.cwd())
    state = "broken" if failed else ("findings" if body else "clean")
    if failed:
        body = "**Could not check** " + ", ".join(failed) + ".\n\n" + body
    with open(os.environ["GITHUB_OUTPUT"], "a", encoding="utf-8") as output:
        output.write(f"state={state}\nbody<<BODYEOF\n{body}\nBODYEOF\n")
