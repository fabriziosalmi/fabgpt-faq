#!/usr/bin/env python3
"""A release names itself in CITATION.cff, and the tag takes its name from there.

No other file of this repository states the version. GitHub's "Cite this repository"
reads CITATION.cff, and the tagged tree is what people cite.

    python3 release.py bump 1.19.0        in the pull request: the version, and today in UTC
    python3 release.py tag "what it is"   on main, once merged: the annotated tag, not pushed
    python3 release.py verify v1.19.0     the tag and CITATION.cff agree (the tag workflow)
"""
import datetime
import re
import subprocess
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent
VERSION = re.compile(r"\d+\.\d+\.\d+")


class Refused(Exception):
    """Why nothing was done."""


def git(root, *arguments):
    """The output of a git command, or Refused with what git said."""
    done = subprocess.run(["git", *arguments], cwd=root, capture_output=True, text=True)
    if done.returncode:
        raise Refused(f"git {arguments[0]}: {done.stderr.strip()}")
    return done.stdout.strip()


def number(version):
    return tuple(map(int, version.split(".")))


def today():
    return datetime.datetime.now(datetime.timezone.utc).date().isoformat()


def cited(root):
    """The version and the day CITATION.cff names."""
    text = (root / "CITATION.cff").read_text(encoding="utf-8")
    values = []
    for field in ("version", "date-released"):
        found = re.findall(rf'^{field}: "(.*)"$', text, re.M)
        if len(found) != 1:
            raise Refused(f'CITATION.cff: {len(found)} lines like {field}: "...", expected 1')
        values += found
    if not VERSION.fullmatch(values[0]):
        raise Refused(f"CITATION.cff: not a version: {values[0]!r}")
    return values


def released(root):
    """The versions tagged on origin."""
    names = re.findall(r"refs/tags/v(\S+)$", git(root, "ls-remote", "--tags", "--refs", "origin"), re.M)
    return [name for name in names if VERSION.fullmatch(name)]


def bump(root, version):
    if not VERSION.fullmatch(version):
        raise Refused(f"not a version: {version!r}")
    newest = max(released(root), key=number, default="0.0.0")
    if number(version) <= number(newest):
        raise Refused(f"{version} does not follow v{newest}, the newest tag")
    cited(root)
    path, day = root / "CITATION.cff", today()
    text = path.read_text(encoding="utf-8")
    text = re.sub(r'(?m)^version: ".*"$', f'version: "{version}"', text)
    text = re.sub(r'(?m)^date-released: ".*"$', f'date-released: "{day}"', text)
    path.write_text(text, encoding="utf-8")
    return f"CITATION.cff names {version}, released {day}. Once merged, on main: python3 release.py tag \"...\""


def tag(root, title):
    version, day = cited(root)
    name = f"v{version}"
    if git(root, "branch", "--show-current") != "main" or git(root, "status", "--porcelain"):
        raise Refused("a release is tagged on a clean main")
    if git(root, "rev-parse", "HEAD") != git(root, "ls-remote", "origin", "refs/heads/main").split("\t")[0]:
        raise Refused("main is not the main of origin: pull or push first")
    if version in released(root):
        raise Refused(f"{name} is already released: run bump in a pull request first")
    if day != today():
        raise Refused(f"CITATION.cff says {day}, today is {today()}: run bump {version} again")
    git(root, "tag", "-a", name, "-m", f"{name}: {title}")
    return f"{name} is here. To publish it: git push origin {name}"


def verify(root, name):
    version, day = cited(root)
    if name != f"v{version}":
        raise Refused(f"the tag is {name}, its CITATION.cff names {version}")
    return f"{name} cites itself, released {day}"


COMMANDS = {"bump": bump, "tag": tag, "verify": verify}


def main(argv, root=ROOT):
    if len(argv) != 2 or argv[0] not in COMMANDS or not argv[1].strip():
        print(__doc__, file=sys.stderr)
        return 2
    try:
        print(COMMANDS[argv[0]](root, argv[1]))
    except Refused as reason:
        print(f"release.py: {reason}", file=sys.stderr)
        return 1
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
