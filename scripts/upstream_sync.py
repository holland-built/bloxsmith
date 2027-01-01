"""Compare the vendored source pins with their upstream branches."""
import os
import re
import subprocess
import tempfile
from pathlib import Path


def sources(root):
    found = []
    for path in sorted(root.glob("third_party/*/SOURCE.md")):
        front = re.match(r"^---\n(.*?)\n---\n", path.read_text(encoding="utf-8"), re.S)
        if not front:
            raise ValueError("SOURCE.md needs a front matter block")
        fields = dict((key.strip(), value.strip())
                      for key, _, value in (line.partition(":") for line in front[1].splitlines())
                      if key.strip() and not key.lstrip().startswith("#"))
        if fields.get("sync") == "none":
            if not fields.get("reason"):
                raise ValueError("SOURCE.md opting out needs a reason")
            continue
        url, ref, pin = (fields.get(key, "") for key in ("upstream", "ref", "pinned_sha"))
        if not (re.fullmatch(r"https://github\.com/[\w.-]+/[\w.-]+", url)
                and re.fullmatch(r"refs/heads/[\w./-]+", ref)
                and re.fullmatch(r"[0-9a-f]{40}", pin)):
            raise ValueError("SOURCE.md needs an upstream URL, branch ref and 40-character SHA")
        found.append((path.relative_to(root), url, ref, pin))
    if not found:
        raise ValueError("no vendored source pins to compare")
    return found


def compare(url, ref, pin):
    with tempfile.TemporaryDirectory() as work:
        def git(*args, check=True):
            return subprocess.run(("git", *args), cwd=work, check=check,
                                  capture_output=True, text=True, timeout=180,
                                  env={**os.environ, "GIT_TERMINAL_PROMPT": "0", "LC_ALL": "C"})

        def ancestor(a, b):
            result = git("merge-base", "--is-ancestor", a, b, check=False)
            if result.returncode != 1:
                result.check_returncode()
            return result.returncode == 0

        git("init", "-q")
        git("remote", "add", "origin", url)
        git("fetch", "-q", "--tags", "origin", ref)
        head = git("rev-parse", "FETCH_HEAD").stdout.strip()
        if head == pin:
            return head, "IN SYNC", []
        if git("cat-file", "-e", pin + "^{commit}", check=False).returncode:
            # Only an explicit missing-object response means GONE. A network
            # or authentication failure on the second fetch proves nothing.
            fetch = git("fetch", "-q", "origin", pin, check=False)
            if fetch.returncode and any(msg in fetch.stderr for msg in (
                    "not our ref", "unadvertised object", "couldn't find remote ref")):
                return head, "GONE", []
            fetch.check_returncode()
        if ancestor(pin, head):
            count = git("rev-list", "--count", f"{pin}..{head}").stdout.strip()
            files = git("diff", "--name-only", f"{pin}..{head}").stdout.splitlines()
            return head, f"AHEAD ({count} new commits)", files
        return head, "REWOUND" if ancestor(head, pin) else "DIVERGED", []


def report(root):
    sections = []
    for path, url, ref, pin in sources(root):
        head, status, files = compare(url, ref, pin)
        if status == "IN SYNC":
            continue
        section = [f"## {path.parent.name} — {status}", "",
                   f"Pinned: `{pin}` in `{path}`", "",
                   f"Upstream: `{head}`", "",
                   f"[Compare changes]({url}/compare/{pin}...{head})"]
        if files:
            section += ["", "Changed files:", "", "```", *files[:40], "```"]
            if len(files) > 40:
                section.append(f"…and {len(files) - 40} more.")
        if status in {"GONE", "REWOUND", "DIVERGED"}:
            section += ["", "Review the changed history before replacing the vendored copy."]
        sections.append("\n".join(section))
    return "\n\n".join(sections)


if __name__ == "__main__":
    body = report(Path.cwd())
    with open(os.environ["GITHUB_OUTPUT"], "a", encoding="utf-8") as output:
        output.write(f"alert={'true' if body else 'false'}\nbody<<BODYEOF\n{body}\nBODYEOF\n")
