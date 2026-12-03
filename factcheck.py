#!/usr/bin/env python3
"""Gate T15: checkable claims in the knowledge base are true, and stay recorded.

A claim is something an answer states that a machine can look up: a URL, a
package, a container image, a Homebrew formula, a flag or subcommand of one of
the author's own tools, or a file used after cloning one of his repositories.

  python3 factcheck.py            offline, deterministic, used as a CI gate: every
                                  claim in the datasets must be in facts.json with
                                  verdict ok, and no record may be left over.
  python3 factcheck.py --refresh  network: looks every claim up and rewrites
                                  facts.json (scheduled job, or after an edit).

Verdicts: ok | false (looked up, does not exist) | unknown (could not be decided:
rate limit, 5xx, timeout). Only ok earns the badge on a page; false fails the
gate; unknown never becomes ok by itself.

What this does NOT prove: that the prose around a claim is right. It proves that
the things it points at exist.
"""
import concurrent.futures as cf
import datetime
import json
import os
import re
import subprocess
import sys
import tempfile
import time
import urllib.error
import urllib.parse
import urllib.request
from pathlib import Path

ROOT = Path(__file__).parent
FACTS = ROOT / "facts.json"
OWNER = "fabriziosalmi"
UA = "Mozilla/5.0 (compatible; factcheck)"

# Hosts and shapes used as examples: not claims that something exists.
ILLUSTRATIVE_URL = re.compile(
    r"localhost|//127\.|//10\.|//192\.168\.|//172\.(1[6-9]|2\d|3[01])\.|//169\.254\.|//0\.0\.0\.0|//\[|"
    r"//(user|utente|admin|USER)[:@]|[<>{}$…*]|"
    r"//([a-z0-9-]+\.)*(example|esempio|tuodominio|tuosito|miodominio|dominio|sito|azienda|acme|attaccante)(\.[a-z.]+)?([/:?#]|$)|"
    r"(\.internal|\.lan|\.local|\.test|\.invalid)([/:?#]|$)|"
    r"//[A-Za-z0-9_-]+([/:?#]|$)|"                          # single-label host
    r"(github|gitlab)\.com/(org|user|utente|owner|tuo-?\w*|azienda|OWNER|USER)(/|$)|"
    r"//(api\.altro\.it|account\.r2\.cloudflarestorage\.com|sito\.com\.attaccante\.com|server-attaccante\.com)", re.I)
# API endpoints that answer 4xx by design to an unauthenticated GET.
API_ENDPOINT = re.compile(r"//(api\.(telegram\.org|openai\.com|cloudflare\.com|anthropic\.com|github\.com)|"
                          r"token\.actions\.githubusercontent\.com|hooks\.slack\.com|api\.pwnedpasswords\.com)", re.I)
ILLUSTRATIVE_IMG = re.compile(r"/(org|utente|user|owner)/|[<>$]", re.I)

URL = re.compile(r"https?://[^\s)\"'`<>\]\\|]+")
PKG = {
    "npm": re.compile(r"\b(?:npm (?:i|install)|npx|pnpm add)\s+([^\n`&|;]+)"),
    "pypi": re.compile(r"\b(?:pip3? install|uv pip install|uvx|pipx install|uv tool install|uv add)\s+([^\n`&|;]+)"),
    "brew": re.compile(r"\bbrew install\s+([^\n`&|;]+)"),
}
IMAGE = re.compile(r"\b((?:ghcr\.io|docker\.io)/[a-z0-9._/-]+(?::[A-Za-z0-9._-]+)?|" + OWNER + r"/[a-z0-9-]+:[A-Za-z0-9.]+)")
CLONE = re.compile(r"git clone\s+(?:-\S+\s+(?:\d+\s+)?)*https://github\.com/" + OWNER + r"/([A-Za-z0-9._-]+?)(?:\.git)?(?=\s|$)")
FENCE = re.compile(r"```[a-z]*\n(.*?)```", re.S)
REPO_REF = re.compile(r"github\.com/" + OWNER + r"/([A-Za-z0-9._-]+)")

# Binaries whose name differs from the repository that ships them.
BINARY_REPO = {"certmate-cli": "certmate", "rainlogs-verify": "rainlogs"}


def load(name):
    return json.loads((ROOT / name).read_text(encoding="utf-8"))


def items():
    """(id, text) for every dataset entry that can state a claim."""
    for e in load("faq.json")["entries"]:
        text = "\n\n".join(e["answers"])
        if e.get("ref3p"):
            text += "\n" + e["ref3p"]["url"]
        yield e["id"], text
    for k, v in load("faq-en.json")["entries"].items():
        yield "en/" + k, "\n\n".join(x for x in ([v["answer"]] if "answer" in v else v.get("answers", [])) if x)
    for c in load("commands.json")["cards"]:
        yield "cmd/" + c["id"], "```bash\n" + c["cmd"] + "\n```\n" + c.get("note", "")


def known_repos():
    names = set()
    for fn in ("faq.json", "faq-en.json", "commands.json"):
        names |= {r.rstrip(".").removesuffix(".git") for r in REPO_REF.findall((ROOT / fn).read_text(encoding="utf-8"))}
    return {n.lower(): n for n in names if n}


INLINE = re.compile(r"(?<!`)`([^`\n]+)`(?!`)")


def shell_lines(text):
    for block in FENCE.findall(text) + INLINE.findall(FENCE.sub("", text)):
        block = re.sub(r"\\\n\s*", " ", block)
        for line in block.split("\n"):
            line = re.sub(r"(^|\s)#.*$", "", line).strip()
            for part in re.split(r"\s*(?:&&|\|\||\||;)\s*", line):
                if part:
                    yield part


def claims(text, repos):
    out = set()
    for u in URL.findall(text):
        u = u.rstrip(".,;:*!?")
        if not ILLUSTRATIVE_URL.search(u) and not API_ENDPOINT.search(u):
            u = u.split("#")[0]
            if re.match(r"https?://[A-Za-z0-9.-]+\.[a-z]{2,}", u):
                out.add("url " + u)
    for kind, rx in PKG.items():
        for args in rx.findall(text):
            for tok in args.split():
                if tok.startswith("("):
                    break
                tok = tok.strip("'\"`.,:()")
                if tok.startswith("-"):
                    if tok in ("-r", "-e", "--requirement", "--editable", "--cask"):
                        break
                    continue
                name = re.sub(r"\[.*\]$|[=<>~!@^][\w.*=<>~!^-]*$", "", tok) if not tok.startswith("@") else tok
                if re.fullmatch(r"(@[a-z0-9._-]+/)?[A-Za-z0-9][A-Za-z0-9._/-]*", name):
                    out.add(f"{kind} {name}")
                break  # the first argument is the package; the rest is its own argv
    for img in IMAGE.findall(text):
        if not ILLUSTRATIVE_IMG.search(img):
            out.add("image " + img.rstrip("."))
    for block in FENCE.findall(text):
        block = re.sub(r"\\\n\s*", " ", block)
        for line in block.split("\n"):
            own = re.search(r"(?:ghcr\.io/)?" + OWNER + r"/([A-Za-z0-9._-]+?)(?=[:\s@]|$)", line)
            if re.search(r"\b(docker|podman) run\b", line) and own and own[1].lower() in repos:
                for env in re.findall(r"(?:-e|--env)[ =]\"?([A-Z][A-Z0-9_]+)", line):
                    out.add(f"env {repos[own[1].lower()]} {env}")
    for part in shell_lines(text):
        words = part.split()
        while words and (words[0] in ("sudo", "uvx", "npx", "exec", "time") or re.fullmatch(r"[A-Z_]+=\S*", words[0])):
            words = words[1:]
        if not words:
            continue
        tool = words[0].rsplit("/", 1)[-1]
        repo = BINARY_REPO.get(tool) or repos.get(tool.lower())
        if not repo or words[0] == "docker":
            continue
        for w in words[1:]:
            f = re.fullmatch(r"(--[a-z][a-z0-9-]+)(?:=.*)?", w)
            if f:
                out.add(f"flag {repo} {f[1]}")
        if len(words) > 1 and re.fullmatch(r"[a-z][a-z-]+", words[1]):
            out.add(f"sub {repo} {tool} {words[1]}")
    for block in FENCE.findall(text):
        cloned = CLONE.findall(block)
        if len(cloned) != 1:
            continue
        after = block[block.index(cloned[0]):]
        for p in re.findall(r"(?:python3?|bash|sh|source|less)\s+(?!-)([\w./-]+\.(?:py|sh))\b|(?<!\S)\./([\w./-]+\.(?:sh|py))\b|-r\s+([\w./-]+\.txt)", after):
            path = next(x for x in p if x)
            if not path.startswith("/"):
                out.add(f"file {cloned[0]} {path.removeprefix('./')}")
        for line in re.sub(r"\\\n\s*", " ", after).split("\n"):
            if re.match(r"\s*(?:sudo )?(?:(?:python3?|bash|sh)\s+[\w./-]+\.(?:py|sh)|\./[\w./-]+)\s", line):
                for flag in re.findall(r"(?<!\S)(--[a-z][a-z0-9-]+)", line.split("#")[0]):
                    out.add(f"flag {cloned[0]} {flag}")
    return out


# ---------------------------------------------------------------- lookups

def _resolver_healthy():
    """Confirm local DNS resolution works on a known-good host before treating NXDOMAIN as false."""
    import socket
    try:
        socket.getaddrinfo("example.com", 443)
        return True
    except OSError:
        return False


def http(url, method="GET", headers=None, timeout=25):
    import socket
    req = urllib.request.Request(url, method=method, headers={"User-Agent": UA, **(headers or {})})
    try:
        with urllib.request.urlopen(req, timeout=timeout) as r:
            return r.status, r.read(200_000) if method == "GET" else b""
    except urllib.error.HTTPError as e:
        return e.code, b""
    except urllib.error.URLError as e:
        if isinstance(e.reason, socket.gaierror) and _resolver_healthy():
            return -1, b""
        return 0, b""
    except Exception:  # noqa: BLE001  timeouts, resets: undecided, never ok
        return 0, b""


def status_verdict(code):
    if 200 <= code < 300:
        return "ok"
    if code in (404, 410, -1):
        return "false"
    return "unknown"


def lookup_url(url):
    for attempt in range(3):
        code, _ = http(url, headers={"Range": "bytes=0-0"})
        v = status_verdict(code)
        if v != "unknown":
            return v
        if code in (401, 403, 405, 416, 421):
            break
        time.sleep(2 * (attempt + 1))
    return v


def lookup_image(img):
    name, _, tag = img.partition(":")
    tag = tag or "latest"
    if name.startswith("ghcr.io/"):
        path, host, auth = name[8:], "ghcr.io", f"https://ghcr.io/token?scope=repository:{name[8:]}:pull"
    else:
        path = name.removeprefix("docker.io/")
        host, auth = "registry-1.docker.io", f"https://auth.docker.io/token?service=registry.docker.io&scope=repository:{path}:pull"
    code, body = http(auth)
    if code != 200:
        return "false" if code in (403, 404) else "unknown"
    tok = json.loads(body).get("token", "")
    hdr = {"Authorization": "Bearer " + tok}
    if ":" not in img:   # no tag written: the claim is that the image exists
        code, body = http(f"https://{host}/v2/{path}/tags/list", headers=hdr)
        return "ok" if code == 200 else status_verdict(code)
    hdr["Accept"] = ("application/vnd.oci.image.index.v1+json,application/vnd.oci.image.manifest.v1+json,"
                     "application/vnd.docker.distribution.manifest.list.v2+json,"
                     "application/vnd.docker.distribution.manifest.v2+json")
    code, _ = http(f"https://{host}/v2/{path}/manifests/{tag}", headers=hdr)
    return "false" if code in (401, 403) else status_verdict(code)


def lookup_pkg(kind, name):
    if kind == "npm":
        return status_verdict(http("https://registry.npmjs.org/" + urllib.parse.quote(name, safe="@"))[0])
    if kind == "pypi":
        return status_verdict(http(f"https://pypi.org/pypi/{name}/json")[0])
    parts = name.split("/")
    if len(parts) == 3:  # owner/tap/formula
        base = f"https://raw.githubusercontent.com/{parts[0]}/homebrew-{parts[1]}/HEAD/"
        v = [lookup_url(base + p + parts[2] + ".rb") for p in ("Formula/", "Casks/", "")]
        return "ok" if "ok" in v else "unknown" if "unknown" in v else "false"
    if len(parts) == 1:
        v = [status_verdict(http(f"https://formulae.brew.sh/api/{t}/{name}.json")[0]) for t in ("formula", "cask")]
        if "ok" in v:
            return "ok"
        # formulae that live in the author's taps are written bare after `brew tap`
        v += [lookup_url(f"https://raw.githubusercontent.com/{OWNER}/homebrew-{t}/HEAD/{d}/{name}.rb")
              for t in {name, name.removesuffix("-cli"), "tap"} for d in ("Formula", "Casks")]
        return "ok" if "ok" in v else "unknown" if "unknown" in v else "false"
    return "unknown"


class Repos:
    """Shallow clones of the author's public repositories, one per refresh."""

    def __init__(self, tmp):
        self.tmp, self.state = Path(tmp), {}

    def fetch(self, name):
        dest = self.tmp / name
        r = subprocess.run(["git", "clone", "-q", "--depth", "1", f"https://github.com/{OWNER}/{name}.git", str(dest)],
                           capture_output=True, text=True, env={**os.environ, "GIT_TERMINAL_PROMPT": "0"})
        if r.returncode:
            self.state[name] = "false" if "not found" in r.stderr or "could not read Username" in r.stderr else "unknown"
        else:
            self.state[name] = subprocess.check_output(["git", "-C", str(dest), "rev-parse", "HEAD"], text=True).strip()

    def grep(self, name, rx):
        r = subprocess.run(["git", "-C", str(self.tmp / name), "grep", "-q", "-I", "-E", "-e", rx], capture_output=True)
        return r.returncode == 0

    def verdict(self, kind, name, *arg):
        st = self.state[name]
        if st in ("false", "unknown"):
            return st
        if kind == "file":
            hit = (self.tmp / name / arg[0]).is_file() or bool(list((self.tmp / name).glob("*/" + arg[0])))
        elif kind == "env":
            hit = self.grep(name, rf"(^|[^A-Z0-9_]){arg[0]}([^A-Z0-9_]|$)")
            if not hit:  # pydantic-settings style: PREFIX_ + field name
                hit = any(self.grep(name, rf"env_prefix.*{arg[0][:i + 1]}[\"']") and
                          self.grep(name, rf"^\s*{arg[0][i + 1:].lower()}\s*:") for i, ch in enumerate(arg[0]) if ch == "_")
        elif kind == "flag":
            f = arg[0]
            snake = f[2:].replace("-", "_")
            hit = self.grep(name, re.escape(f).replace(r"\-", "-") + r"([^a-z0-9-]|$)") or \
                self.grep(name, rf"[\"']{f[2:]}[\"']") or \
                (self.grep(name, r"arg\(.*long") and self.grep(name, rf"^\s*(pub )?{snake}:"))
        else:  # sub
            tool, s = arg
            # documented or tested as `tool sub`, or dispatched on explicitly; a word that
            # merely appears quoted somewhere in the sources is not a subcommand
            hit = self.grep(name, rf"(^|[^a-z-]){tool} {s}([^a-z-]|$)")
            if not hit and not self.grep(name, r"derive\(.*(Parser|Subcommand)"):
                hit = self.grep(name, rf"(add_parser|add_command|command|Use:|case)[( ]*[\"']{s}([\"' ]|$)") or \
                    self.grep(name, rf"^\s*\"{s}\" *(=>|:)")
        return "ok" if hit else "false"


def refresh():
    repos = known_repos()
    per = {i: sorted(claims(t, repos)) for i, t in items()}
    uniq = sorted({c for cs in per.values() for c in cs})
    need = sorted({c.split()[1] for c in uniq if c.split()[0] in ("flag", "sub", "file", "env")})
    verdict = {}
    with tempfile.TemporaryDirectory() as tmp, cf.ThreadPoolExecutor(8) as ex:
        R = Repos(tmp)
        list(ex.map(R.fetch, need))

        def one(c):
            k, *a = c.split(" ")
            if k == "url":
                return c, lookup_url(a[0])
            if k in PKG:
                return c, lookup_pkg(k, a[0])
            if k == "image":
                return c, lookup_image(a[0])
            return c, R.verdict(k, *a)
        for c, v in ex.map(one, uniq):
            verdict[c] = v
        commits = {n: s for n, s in R.state.items() if s not in ("false", "unknown")}
    FACTS.write_text(json.dumps({
        "checked": datetime.datetime.now(datetime.timezone.utc).strftime("%Y-%m-%d"),
        "commits": dict(sorted(commits.items())),
        "claims": dict(sorted(verdict.items())),
    }, ensure_ascii=False, indent=1) + "\n", encoding="utf-8")
    report(per, verdict)


def report(per, verdict):
    for want in ("false", "unknown"):
        for c in sorted(c for c, v in verdict.items() if v == want):
            print(f"  {want.upper():8} {c}   <- {', '.join(i for i, cs in per.items() if c in cs)[:120]}")
    n = {v: list(verdict.values()).count(v) for v in ("ok", "false", "unknown")}
    print(f"claims {len(verdict)}: {n['ok']} ok, {n['false']} false, {n['unknown']} unknown; "
          f"entries with claims: {sum(1 for c in per.values() if c)}/{len(per)}")


def entry_status(facts=None):
    """id -> 'ok' when the entry states claims and every one of them is ok."""
    facts = facts or load("facts.json")
    repos = known_repos()
    out = {}
    for i, t in items():
        cs = claims(t, repos)
        if cs and all(facts["claims"].get(c) == "ok" for c in cs):
            out[i] = "ok"
    return out


def gate():
    facts = load("facts.json")
    repos = known_repos()
    per = {i: claims(t, repos) for i, t in items()}
    live = {c for cs in per.values() for c in cs}
    rec = facts["claims"]
    rows = [
        ("F1 recorded", sorted(live - set(rec)), len(live), "not in facts.json: run factcheck.py --refresh"),
        ("F2 true", sorted(c for c in live if rec.get(c) == "false"), len(live), "looked up, does not exist"),
        ("F3 no leftovers", sorted(set(rec) - live), len(rec), "recorded but no longer stated"),
    ]
    ok = True
    for name, bad, total, why in rows:
        for c in bad[:20]:
            print(f"  {name}: {c!r} {why} <- {', '.join(i for i, cs in per.items() if c in cs)[:100]}")
        print(f"{'FAIL' if bad else 'PASS'}  {name}: {total - len(bad)}/{total}")
        ok &= not bad
    unk = sum(1 for c in live if rec.get(c) == "unknown")
    print(f"      undecided claims (no badge, no failure): {unk}; checked {facts['checked']}")
    print("FACTCHECK:", "PASS" if ok else "FAIL")
    return 0 if ok else 1


if __name__ == "__main__":
    if "--refresh" in sys.argv:
        refresh()
        sys.exit(0)
    sys.exit(gate())
