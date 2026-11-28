#!/usr/bin/env python3
"""Gate T7: the command-card pool (commands.json).

  C1 integrity  – unique ids, valid group, valid related slugs, no em-dash,
                  no duplicate normalized keyword inside the pool.
  C2 no-steal   – every KB canonical question, matched WITH the command pool,
                  must still return its own entry (ties favor the KB by
                  construction; this catches accidental overshoot).
  C3 routing    – tests_commands.json: one colloquial query per card must
                  route to that card (id prefixed cmd/). 100% required.

Run: python3 cmdcheck.py
"""
import concurrent.futures
import json
import os
import sys

from qa import match, norm, load_ground

ROOT = __file__.rsplit("/", 1)[0]
GROUND = load_ground(ROOT)
_W_DB = None
_W_CARDS = None


def _init_w(db, cards):
    global _W_DB, _W_CARDS
    _W_DB, _W_CARDS = db, cards


def _chunks(seq, n):
    size = max(1, (len(seq) + n - 1) // n)
    return [seq[i:i + size] for i in range(0, len(seq), size)]


def _c2_chunk(entries_chunk):
    bad = []
    for e in entries_chunk:
        got, _ = match(_W_DB, e["question"], None, _W_CARDS, GROUND)
        if got is None or got["id"] != e["id"]:
            bad.append((e["id"], got["id"] if got else "fallback"))
    return bad


def _c3_chunk(tests_chunk):
    bad = []
    for t in tests_chunk:
        got, score = match(_W_DB, t["q"], None, _W_CARDS, GROUND)
        got_id = got["id"] if got else "fallback"
        if got_id != t["expect"]:
            bad.append((t["q"], t["expect"], got_id, score))
    return bad


def _c4_chunk(qtests_chunk):
    entry_slug = {e["id"]: e["slug"] for e in _W_DB["entries"]}
    by_card_id = {"cmd/" + c["id"]: c for c in _W_CARDS}
    bad = []
    refined = 0
    for t in qtests_chunk:
        got, score = match(_W_DB, t["q"], None, _W_CARDS, GROUND)
        got_id = got["id"] if got else None
        if got_id == t["expect"]:
            continue
        card = by_card_id.get(got_id)
        if card and entry_slug.get(t["expect"]) in card.get("related", []):
            refined += 1
            continue
        bad.append((t["q"], t["expect"], got_id, score))
    return bad, refined


def gate(name, passed, total):
    pct = 100.0 * passed / total if total else 100.0
    ok = passed == total
    print(f"{'PASS' if ok else 'FAIL'}  {name}: {passed}/{total} ({pct:.1f}%, need 100%)")
    return ok


def main():
    db = json.load(open(f"{ROOT}/faq.json"))
    data = json.load(open(f"{ROOT}/commands.json"))
    cards = data["cards"]
    groups = {g["slug"] for g in data["groups"]}
    slugs = {e["slug"] for e in db["entries"]}
    all_ok = True

    # ---- C1 integrity ----
    problems = []
    seen_ids, seen_kw = set(), {}
    for c in cards:
        if c["id"] in seen_ids:
            problems.append(f"dup id {c['id']}")
        seen_ids.add(c["id"])
        if c["group"] not in groups:
            problems.append(f"{c['id']}: unknown group {c['group']}")
        for s in c.get("related", []):
            if s not in slugs:
                problems.append(f"{c['id']}: unknown related slug {s}")
        for k in c["keywords"]:
            nk = norm(k)
            if nk in seen_kw:
                problems.append(f"{c['id']}: keyword '{k}' already on {seen_kw[nk]}")
            seen_kw[nk] = c["id"]
        for field in ("q", "cmd", "note"):
            if "—" in c[field]:
                problems.append(f"{c['id']}: em-dash in {field}")
    for p in problems[:15]:
        print(f"  C1: {p}")
    bad_cards = {p.split(":")[0].replace("dup id ", "") for p in problems}
    all_ok &= gate("C1 integrity", len(cards) - len(bad_cards), len(cards))

    # ---- C2 / C3 / C4: parallel across available CPU cores ----
    tests = json.load(open(f"{ROOT}/tests_commands.json"))
    qtests = json.load(open(f"{ROOT}/tests.json"))
    tested = {t["expect"] for t in tests}
    missing = [c["id"] for c in cards if "cmd/" + c["id"] not in tested]
    if missing:
        print(f"  C3: {len(missing)} cards without a test: {', '.join(missing[:8])}…")

    workers = max(1, min(os.cpu_count() or 1, 4))
    with concurrent.futures.ProcessPoolExecutor(
        max_workers=workers, initializer=_init_w, initargs=(db, cards)
    ) as ex:
        c2_futs = [ex.submit(_c2_chunk, c) for c in _chunks(db["entries"], workers * 2)]
        c3_futs = [ex.submit(_c3_chunk, c) for c in _chunks(tests, workers * 2)]
        c4_futs = [ex.submit(_c4_chunk, c) for c in _chunks(qtests, workers * 2)]

        c2_bad = [x for f in c2_futs for x in f.result()]
        c3_bad = [x for f in c3_futs for x in f.result()]
        c4_bad, refined = [], 0
        for f in c4_futs:
            b, r = f.result()
            c4_bad.extend(b)
            refined += r

    for eid, got_id in c2_bad[:10]:
        print(f"  C2: {eid} lost its canonical to {got_id}")
    all_ok &= gate("C2 no-steal", len(db["entries"]) - len(c2_bad), len(db["entries"]))

    for q, exp, got_id, score in c3_bad[:15]:
        print(f"  C3: {q!r}: want {exp}, got {got_id} ({score:.2f})")
    all_ok &= gate("C3 routing", len(tests) - len(c3_bad), len(tests) + len(missing))

    for q, exp, got_id, score in c4_bad[:10]:
        print(f"  C4: {q!r}: want {exp}, got {got_id} ({score:.2f})")
    if refined:
        print(f"       ({refined} batteria raffinate da card con la voce attesa nei related)")
    all_ok &= gate("C4 battery fidelity", len(qtests) - len(c4_bad), len(qtests))

    print("CMDCHECK:", "PASS" if all_ok else "FAIL")
    return 0 if all_ok else 1


if __name__ == "__main__":
    sys.exit(main())
