#!/usr/bin/env python3
"""Gate T19: the two classes of answers, and who may earn them.

  Approfondita   the answer has at least DEEP of the six things in CRITERIA. It says how
                 rich an answer is, not that it is right: an answer found false in
                 December 2026 met three of them.
  Riletta        a person read it again on that date. Recorded in reviews.json with the
                 hash of the text that was read: when the text changes the badge goes.

Every other answer has no badge. A machine can look up links and commands (factcheck.py),
so that is stated in a line at the end of the page and not as a badge: both entries found
false that day carried one.

  python3 badges.py                 the gate: what the built pages show is what was earned
  python3 badges.py --review ID     record that the person at this terminal has read ID
"""
import datetime
import hashlib
import json
import re
import sys
from pathlib import Path

ROOT = Path(__file__).parent
DEEP = 4
DEEP_LABEL = "Approfondita"
MONTHS = ("gennaio febbraio marzo aprile maggio giugno luglio agosto "
          "settembre ottobre novembre dicembre").split()

CRITERIA = (
    ("un esempio eseguibile", lambda e, c: any("```" in a for a in e["answers"])),
    ("un diagramma o una scena", lambda e, c: e["id"] in c["figures"]),
    ("piu livelli di lettura", lambda e, c: len(e["answers"]) >= 2),
    ("un comando collegato", lambda e, c: e["slug"] in c["cards"]),
    ("un posto in un percorso, o tre rimandi", lambda e, c: e["id"] in c["paths"]
     or sum(len(re.findall(r"\]\(q/", a)) for a in e["answers"]) >= 3),
    ("i riferimenti controllati", lambda e, c: e["id"] in c["refs"]),
)


def load(name):
    return json.loads((ROOT / name).read_text(encoding="utf-8"))


def context(refs):
    """What the criteria look at, besides the entry. refs = ids whose references all hold."""
    return {
        "figures": set(load("diagrams.json")) | set(load("scenes.json")),
        "cards": {s for c in load("commands.json")["cards"] for s in c.get("related", [])},
        "paths": {s["entry"] for p in load("paths.json")["paths"] for s in p["steps"]},
        "refs": set(refs),
    }


def met(entry, ctx):
    return [name for name, test in CRITERIA if test(entry, ctx)]


def deep_ids(entries, ctx):
    return {e["id"] for e in entries if len(met(e, ctx)) >= DEEP}


def fingerprint(entry):
    return hashlib.sha256("\x1f".join([entry["question"], *entry["answers"]]).encode()).hexdigest()[:16]


def reviewed(entries, reviews=None):
    """id -> month in words, only where the text is still the one that was read."""
    reviews = load("reviews.json")["reviews"] if reviews is None else reviews
    out = {}
    for e in entries:
        r = reviews.get(e["id"])
        if r and r["sha"] == fingerprint(e):
            year, month, _ = r["date"].split("-")
            out[e["id"]] = f"{MONTHS[int(month) - 1]} {year}"
    return out


def verify_reviews_signature():
    """Verify the latest commit touching reviews.json carries a valid git signature (G/U)."""
    import subprocess
    res = subprocess.run(
        ["git", "log", "-n", "1", "--format=%G?", "--", "reviews.json"],
        cwd=ROOT, capture_output=True, text=True, check=False,
    )
    status = (res.stdout or "").strip()
    return status in ("G", "U"), status


def _git_signing_configured():
    """Require git commit signing key configuration before recording a human review."""
    import subprocess
    gpgsign = subprocess.run(["git", "config", "--get", "commit.gpgsign"], cwd=ROOT, capture_output=True, text=True, check=False)
    key = subprocess.run(["git", "config", "--get", "user.signingkey"], cwd=ROOT, capture_output=True, text=True, check=False)
    return (gpgsign.stdout or "").strip().lower() == "true" and bool((key.stdout or "").strip())


def review(entry_id):
    """Only the reviewer holding the configured git signing key can record a review."""
    entry = next((e for e in load("faq.json")["entries"] if e["id"] == entry_id), None)
    if entry is None:
        sys.exit(f"unknown entry {entry_id!r}")
    if not _git_signing_configured():
        sys.exit("commit.gpgsign=true and user.signingkey must be configured so the reviews.json commit is signed by the reviewer")
    try:
        tty = open("/dev/tty", "r", encoding="utf-8")
    except OSError:
        sys.exit("a review requires an interactive controlling terminal (/dev/tty) and a signed commit")
    print(entry["question"], *entry["answers"], sep="\n\n")
    sys.stdout.write('\nScrivi "riletta" se l\'hai letta tutta ed e giusta: ')
    sys.stdout.flush()
    with tty:
        ans = tty.readline().strip()
    if ans != "riletta":
        sys.exit("not recorded")
    data = load("reviews.json")
    data["reviews"][entry_id] = {"date": datetime.date.today().isoformat(), "sha": fingerprint(entry)}
    data["reviews"] = dict(sorted(data["reviews"].items()))
    import os
    tmp_rev = ROOT / "reviews.json.tmp"
    tmp_rev.write_text(json.dumps(data, ensure_ascii=False, indent=1) + "\n", encoding="utf-8")
    os.replace(tmp_rev, ROOT / "reviews.json")
    print("recorded: run the build and commit reviews.json with a signed commit (git commit -S)")


def gate(name, bad, total):
    for b in bad[:8]:
        print(f"  {name}: {b}")
    print(f"{'PASS' if not bad else 'FAIL'}  {name}: {total - len(bad)}/{total}")
    return not bad


def main():
    entries = load("faq.json")["entries"]
    # What "{n}" stands for in an answer is decided by the build: read what it wrote.
    index = {e["id"]: e for e in load("faq-index.json")["entries"]}
    deep = deep_ids(entries, context(i for i, e in index.items() if e.get("fc")))
    rev = reviewed(entries)
    ok = True

    bad = []
    for e in entries:
        page = (ROOT / "q" / e["slug"] / "index.html").read_text(encoding="utf-8")
        shown = re.findall(r'data-class="([a-z]+)"', page)
        want = (["deep"] if e["id"] in deep else []) + (["reviewed"] if e["id"] in rev else [])
        if shown != want:
            bad.append(f"{e['id']}: shows {shown}, earned {want}")
        if f"{rev.get(e['id'], '')}" and f"Riletta da Fabrizio, {rev[e['id']]}" not in page:
            bad.append(f"{e['id']}: the date of the review is not the recorded one")
        if bool(index[e["id"]].get("dp")) != (e["id"] in deep) or index[e["id"]].get("rv") != rev.get(e["id"]):
            bad.append(f"{e['id']}: the chat index disagrees with the page")
        if re.search(r'class="page-meta-badge[^>]*>[^<]*(<svg.*?</svg>)?[^<]*Riferimenti', page):
            bad.append(f"{e['id']}: checked references shown as a badge")
    ok &= gate("T19 classes", bad, len(entries))

    reviews = load("reviews.json")["reviews"]
    unknown = [i for i in reviews if i not in index]
    ok &= gate("T19 reviews", unknown, max(1, len(reviews)))

    bad = []
    page = (ROOT / "trasparenza" / "index.html").read_text(encoding="utf-8")
    for phrase in ("unicamente da persone", "obblighi di trasparenza per i sistemi di IA non gli si applicano"):
        if phrase in page:
            bad.append(f"trasparenza states {phrase!r}")
    for phrase in ("con l'assistenza di modelli di intelligenza artificiale", "Dice quanto è ricca, non che sia esatta"):
        if phrase not in page:
            bad.append(f"trasparenza does not state {phrase!r}")
    old = re.compile(r"risposte curate, nessun testo generato(?! mentre leggi)", re.I)
    for name in ("index.html", "404.html", "llms.txt", "trasparenza/index.html", "widget/index.html", "q/index.html"):
        if old.search((ROOT / name).read_text(encoding="utf-8")):
            bad.append(f"{name} has the old slogan")
    # "No generated text", with nothing about when, reads as "no model wrote this".
    bare = re.compile(r"senza testo generato|nessun testo generato(?! mentre leggi)|non genera(?:no)? (?:nessun )?testo(?! mentre leggi)"
                      r"|no generated text(?! while you read)|generates? no text(?! while you read)", re.I)
    for name in ("index.html", "palette.js", "app.js", "en/index.html", "widget/index.html", "llms.txt", "trasparenza/index.html"):
        if bare.search((ROOT / name).read_text(encoding="utf-8")):
            bad.append(f"{name} says that no text is generated, and not when")
    motto = "Chiedere è lecito, <em>rispondere è cortesia.</em>"
    for name in ("index.html", "palette.js"):
        if motto not in (ROOT / name).read_text(encoding="utf-8"):
            bad.append(f"{name} does not show the motto")
    ok &= gate("T19 disclosure", bad, 19)

    print(f"      {len(deep)} of {len(entries)} answers are in depth, {len(rev)} read again by a person")
    print("BADGES:", "PASS" if ok else "FAIL")
    return 0 if ok else 1


if __name__ == "__main__":
    if len(sys.argv) == 3 and sys.argv[1] == "--review":
        review(sys.argv[2])
    elif len(sys.argv) == 2 and sys.argv[1] == "--verify-sig":
        ok_sig, sig_code = verify_reviews_signature()
        print(f"{'PASS' if ok_sig else 'FAIL'}  reviews.json git signature: {sig_code or 'unsigned'}")
        sys.exit(0 if ok_sig else 1)
    else:
        sys.exit(main())
