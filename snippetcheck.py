#!/usr/bin/env python3
"""Gate T14: deterministic syntax check over copy-ready code snippets in faq.json
and commands.json (inspired by cinquecento/scripts/check-docs-snippets.py).

Validates every fenced code block that does not use illustrative placeholders
(<...>, ..., {var}) using real parsers:
  - json   -> json.loads()
  - python -> ast.parse()
  - bash/sh -> bash -n (batched per snippet)
  - yaml/yml -> yaml.safe_load() (when PyYAML is installed)

Run: python3 snippetcheck.py [-v]
"""
import ast
import json
import re
import subprocess
import sys
from pathlib import Path

try:
    import yaml  # type: ignore
except ImportError:
    yaml = None

ROOT = Path(__file__).resolve().parent
VERBOSE = "-v" in sys.argv
FENCE = re.compile(r"```([a-z0-9_-]*)\n(.*?)\n```", re.S)
PLACEHOLDER = re.compile(r"<[A-Za-z0-9_./:-]+>|\.\.\.|\{[a-z_]+\}")


def has_placeholder(code: str) -> bool:
    return bool(PLACEHOLDER.search(code))


def check_json(code: str) -> str | None:
    try:
        json.loads(code)
        return None
    except Exception as e:
        return f"json: {e}"


def check_python(code: str) -> str | None:
    try:
        ast.parse(code)
        return None
    except SyntaxError as e:
        return f"python L{e.lineno}: {e.msg}"


def check_yaml(code: str) -> str | None:
    if yaml is None:
        return None
    try:
        list(yaml.safe_load_all(code))
        return None
    except Exception as e:
        return f"yaml: {str(e).splitlines()[0]}"


def check_bash(code: str) -> str | None:
    r = subprocess.run(
        ["bash", "-n"],
        input=code,
        text=True,
        capture_output=True,
        timeout=5,
    )
    if r.returncode != 0:
        msg = (r.stderr or "syntax error").strip().splitlines()[0]
        return f"bash: {msg}"
    return None


def main() -> None:
    db = json.loads((ROOT / "faq.json").read_text(encoding="utf-8"))
    cards = json.loads((ROOT / "commands.json").read_text(encoding="utf-8"))["cards"]

    checked = {"json": 0, "python": 0, "yaml": 0, "bash": 0}
    skipped = 0
    errors: list[tuple[str, str, str]] = []

    def audit_block(origin: str, lang: str, code: str) -> None:
        nonlocal skipped
        lang = lang.lower().strip()
        if lang in ("py", "python3"):
            lang = "python"
        elif lang in ("yml",):
            lang = "yaml"
        elif lang in ("sh", "shell", "zsh"):
            lang = "bash"
        if lang not in checked:
            return
        if has_placeholder(code):
            skipped += 1
            return
        # Skip multi-document pseudo-snippets or inline comment-only blocks
        stripped = [l for l in code.splitlines() if l.strip() and not l.strip().startswith("#")]
        if not stripped:
            skipped += 1
            return
        checked[lang] += 1
        err = None
        if lang == "json":
            err = check_json(code)
        elif lang == "python":
            err = check_python(code)
        elif lang == "yaml":
            err = check_yaml(code)
        elif lang == "bash":
            err = check_bash(code)
        if err:
            errors.append((origin, lang, err))

    for e in db["entries"]:
        for i, ans in enumerate(e.get("answers", [])):
            for lang, code in FENCE.findall(ans):
                audit_block(f"faq:{e['id']}[{i}]", lang, code)

    for c in cards:
        cmd = c.get("cmd", "")
        if cmd and not has_placeholder(cmd) and not any(k in cmd for k in ("server {", "location /", "[Unit]", "[Service]", "reverse_proxy ", "@daily ", "* * * *", "traefik.enable")):
            audit_block(f"cmd:{c['id']}", "bash", cmd)

    total = sum(checked.values())
    passed = total - len(errors)
    pct = 100.0 * passed / total if total else 100.0
    print(f"snippetcheck T14: {checked} (skipped placeholders: {skipped})")
    for origin, lang, err in errors[:30]:
        print(f"  FAIL {origin} ({lang}): {err}")
    if len(errors) > 30:
        print(f"  ... and {len(errors) - 30} more")
    ok = len(errors) == 0
    print(f"{'PASS' if ok else 'FAIL'}  T14 snippet syntax: {passed}/{total} ({pct:.1f}%, need 100%)")
    print("SNIPPETCHECK:", "PASS" if ok else "FAIL")
    sys.exit(0 if ok else 1)


if __name__ == "__main__":
    main()
