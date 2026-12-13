#!/usr/bin/env python3
"""Draconian benchmark for the FabGPT-FAQ matcher and knowledge base.

Run:  python3 bench.py          (exit 0 only if every gate passes)
      python3 bench.py -v       (also list per-case results)

Gates (all hard, in order):
  G1 integrity    – no duplicate normalized keywords inside an entry, no em-dash
                    anywhere, every internal "q/<slug>/" link resolves.
  G2 canonical    – every entry's own question retrieves that entry: 100%.
  G3 typo         – each canonical question with two deterministic typos still
                    retrieves its entry: >= 90%.
  G4 battery      – tests.json: 100%.
  G5 negatives    – junk/off-domain queries must NOT hit the knowledge base
                    (fallback or smalltalk are both acceptable): 100%.

Also reports (non-blocking): fragile entries, i.e. canonical-question margin
(top1 minus top2 score) below 0.5 – prime targets for keyword hardening.

ACCEPT maps adjudicated equivalences: canonical questions whose best match is a
sibling entry that answers them just as well. Keep it short and deliberate.
"""
import concurrent.futures
import hashlib
import json
import os
import sys

from qa import load_ground, match, norm, pool, score_entry, tokens

ROOT = __file__.rsplit("/", 1)[0]
GROUND = load_ground(ROOT)
VERBOSE = "-v" in sys.argv
_W_DB = None


def _init_worker(db):
    global _W_DB
    _W_DB = db


def _g2_chunk(entries_chunk):
    fails, fragile = [], []
    for e in entries_chunk:
        got, _ = match(_W_DB, e["question"], ground=GROUND)
        got_id = got["id"] if got else None
        accepted = {e["id"]} | ACCEPT.get(e["id"], set())
        if got_id not in accepted:
            fails.append((e["id"], e["question"], got_id))
        (s1, id1), (s2, _) = top2(_W_DB, e["question"])
        if id1 == e["id"] and s1 - s2 < 0.5:
            fragile.append((round(s1 - s2, 2), e["id"]))
    return fails, fragile


def _g3_chunk(entries_chunk):
    t_total, t_pass, t_fails = 0, 0, []
    for e in entries_chunk:
        v = typo_variant(e["question"], e["id"])
        if not v:
            continue
        t_total += 1
        got, _ = match(_W_DB, v, ground=GROUND)
        got_id = got["id"] if got else None
        if got_id in {e["id"]} | ACCEPT.get(e["id"], set()):
            t_pass += 1
        else:
            t_fails.append((e["id"], v, got_id))
    return t_total, t_pass, t_fails


def _g4_chunk(tests_chunk):
    b_fails = []
    for t in tests_chunk:
        got, _ = match(_W_DB, t["q"], ground=GROUND)
        got_id = got["id"] if got else None
        if got_id != t["expect"]:
            b_fails.append((t["q"], t["expect"], got_id))
    return b_fails


def _chunks(seq, n):
    size = max(1, (len(seq) + n - 1) // n)
    return [seq[i:i + size] for i in range(0, len(seq), size)]

# canonical question -> additionally accepted entry ids (adjudicated)
ACCEPT = {
    "proxmox-vm-autoscale": {"proxmox-autoscale"},
    "proxmox-lxc-autoscale": {"proxmox-autoscale"},
}

NEGATIVES = [
    "qwerty uiop zxcvb",
    "il gatto miagola sul divano",
    "vendimi una macchina usata",
    "quanto costa un chilo di pane a milano",
    "mia suocera arriva domenica",
    "dove parcheggio in centro a genova",
    "il senso della vita in una frase",
    "numeri del lotto di stasera",
    "oroscopo del giorno bilancia",
    "come si pota un ulivo",
    "migliori ristoranti vicino al porto",
    "regole del gioco degli scacchi arrocco",
    "orari dei treni milano firenze",
    "il server del ristorante ha rovesciato il vino",
]


def top2(db, text):
    input_norm = norm(text)
    input_tokens = tokens(text)
    scored = sorted(
        ((score_entry(e, input_norm, input_tokens), e["id"]) for e in pool(db)),
        key=lambda x: -x[0],
    )
    return scored[0], (scored[1] if len(scored) > 1 else (0.0, None))


def typo_variant(text, seed):
    """Two deterministic typos: swap adjacent chars in one long word, drop a char in another."""
    words = text.split(" ")
    long_idx = [i for i, w in enumerate(words) if len(w) >= 5 and w.isalpha()]
    if len(long_idx) < 2:
        return None
    h = hashlib.md5(seed.encode()).digest()
    i1 = long_idx[h[0] % len(long_idx)]
    i2 = long_idx[h[1] % len(long_idx)]
    if i2 == i1:
        i2 = long_idx[(h[1] + 1) % len(long_idx)]
    w1 = list(words[i1])
    p = 1 + h[2] % (len(w1) - 2)
    w1[p], w1[p + 1] = w1[p + 1], w1[p]
    words[i1] = "".join(w1)
    if i2 != i1:
        w2 = words[i2]
        p2 = 1 + h[3] % (len(w2) - 2)
        words[i2] = w2[:p2] + w2[p2 + 1:]
    return " ".join(words)


def gate(name, passed, total, required):
    pct = 100.0 * passed / total if total else 100.0
    ok = pct >= required
    print(f"{'PASS' if ok else 'FAIL'}  {name}: {passed}/{total} ({pct:.1f}%, required {required:.0f}%)")
    return ok


def main():
    db = json.load(open(f"{ROOT}/faq.json"))
    entries = db["entries"]
    all_ok = True

    # ---- G1: integrity -------------------------------------------------
    problems = []
    slugs = {e["slug"] for e in entries}
    raw = json.dumps(db, ensure_ascii=False)
    if "—" in raw:
        problems.append("em-dash found in faq.json")
    # long-dash control (same as gate T12): no long dash in any data text,
    # U+2013 admitted only between digits without spaces
    from dashcheck import scan_data_files
    for f, field, form, n in scan_data_files(ROOT):
        problems.append(f"{f} {field}: {form} x{n}")
    # homoglyph guard: Cyrillic/Greek codepoints have no business in an Italian
    # KB and are invisible to the eye (the 2026-09-01 'seguе' incident)
    for ch in set(raw):
        cp = ord(ch)
        if 0x0370 <= cp <= 0x03FF or 0x0400 <= cp <= 0x04FF:
            problems.append(f"homoglyph U+{cp:04X} ({ch!r}) found in faq.json")
    from qa import STOPWORDS
    for e in pool(db):
        seen = set()
        seen_sets = set()
        for k in e["keywords"]:
            nk = norm(k)
            if nk in seen:
                problems.append(f"{e['id']}: duplicate normalized keyword '{nk}'")
            seen.add(nk)
            if " " in nk and len(nk) < 5:
                problems.append(f"{e['id']}: degenerate short phrase '{nk}' (substring-matches inside words)")
            ws = frozenset(w for w in nk.split() if len(w) > 1 and w not in STOPWORDS)
            # whole-question small talk is compared as written, never by word-set
            if len(ws) >= 2 and not e.get("whole"):
                if ws in seen_sets:
                    problems.append(f"{e['id']}: phrase '{nk}' duplicates another keyword's word-set")
                seen_sets.add(ws)
        for a in e["answers"]:
            for part in a.split("](q/")[1:]:
                slug = part.split(")")[0].rstrip("/").split("/")[0]
                if slug and slug not in slugs:
                    problems.append(f"{e['id']}: broken internal link q/{slug}/")
            # every markdown link must survive the renderers: http(s)/mailto or
            # a scheme-less relative path. Anything else (e.g. an unknown scheme)
            # would be served as raw '[testo](url)' - the mailto bug of 2026-09-01.
            import re as _re
            t = _re.sub(r"```[\s\S]*?```", "", a)
            t = _re.sub(r"`[^`]*`", "", t)
            t = _re.sub(r"\[[^\]]+\]\((?:https?|mailto):[^)\s]+\)", "", t)
            t = _re.sub(r"\[[^\]]+\]\([^):\s]+\)", "", t)
            if "](" in t:
                problems.append(f"{e['id']}: unrenderable markdown link (unknown scheme or space in URL)")
        for s in e.get("suggest", []):
            if s not in slugs:
                problems.append(f"{e['id']}: dangling suggest slug '{s}'")
    for s in db.get("config", {}).get("suggest", []):
        if s not in slugs:
            problems.append(f"config: dangling suggest slug '{s}'")
    # diagrams (optional): every diagram id must resolve to an entry and be valid SVG
    import os
    dpath = os.path.join(ROOT, "diagrams.json")
    if os.path.exists(dpath):
        ids = {e["id"] for e in entries}
        for did, svg in json.load(open(dpath)).items():
            if did not in ids:
                problems.append(f"diagram '{did}' has no matching entry")
            if "<svg" not in svg or "—" in svg:
                problems.append(f"diagram '{did}' malformed or has em-dash")
    for p in problems:
        print(f"  G1: {p}")
    ok = gate("G1 integrity", len(problems) == 0 and 1 or 0, 1, 100)
    all_ok &= ok

    # ---- G2 / G3 / G4: parallel across available CPU cores -------------
    tests = json.load(open(f"{ROOT}/tests.json"))
    workers = max(1, min(os.cpu_count() or 1, 8))
    with concurrent.futures.ProcessPoolExecutor(
        max_workers=workers, initializer=_init_worker, initargs=(db,)
    ) as ex:
        g2_futs = [ex.submit(_g2_chunk, c) for c in _chunks(entries, workers * 2)]
        g3_futs = [ex.submit(_g3_chunk, c) for c in _chunks(entries, workers * 2)]
        g4_futs = [ex.submit(_g4_chunk, c) for c in _chunks(tests, workers * 2)]

        fails, fragile = [], []
        for f in g2_futs:
            cf, cfr = f.result()
            fails.extend(cf)
            fragile.extend(cfr)

        t_total, t_pass, t_fails = 0, 0, []
        for f in g3_futs:
            ct, cp, cf = f.result()
            t_total += ct
            t_pass += cp
            t_fails.extend(cf)

        b_fails = []
        for f in g4_futs:
            b_fails.extend(f.result())

    for eid, q, got in fails:
        print(f"  G2: {eid} lost its own question to {got}: {q!r}")
    all_ok &= gate("G2 canonical", len(entries) - len(fails), len(entries), 100)

    if VERBOSE:
        for eid, v, got in t_fails:
            print(f"  G3: {eid} failed on {v!r} -> {got}")
    all_ok &= gate("G3 typo", t_pass, t_total, 90)

    for q, want, got in b_fails:
        print(f"  G4: {q!r}: want {want}, got {got}")
    all_ok &= gate("G4 battery", len(tests) - len(b_fails), len(tests), 100)

    # ---- G5: negatives -------------------------------------------------
    cmds = json.load(open(f"{ROOT}/commands.json"))["cards"]
    n_fails = []
    for q in NEGATIVES:
        got, score = match(db, q, commands=cmds, ground=GROUND)
        if got:
            n_fails.append((q, got["id"], score))
    for q, got, score in n_fails:
        print(f"  G5: {q!r} wrongly hit entry {got} ({score:.2f})")
    all_ok &= gate("G5 negatives", len(NEGATIVES) - len(n_fails), len(NEGATIVES), 100)

    # ---- G6: paraphrase recall (lexicon + BM25F title fallback) --------
    paraphrases = [
        ("come configuro il firewall ufw su ubuntu", "firewall-vs-waf"),
        ("certificato x509 scaduto come lo rinnovo", "certificato-scaduto"),
        ("rinnovare certificato letsencrypt con certbot", "certmate"),
        ("container k8s terminato con oomkilled", "k8s-crashloop-oom-debug"),
        ("come proteggere la pipeline cicd", "ci-cd"),
        ("come funziona il proxy inverso caddy", "cos-e-un-reverse-proxy"),
        ("cos e un record dns spf dmarc", "spf-dkim-dmarc"),
        ("perche usare wireguard invece di openvpn", "wireguard-vs-openvpn"),
        ("come fare hardening di un server linux", "hardening-linux"),
        ("cos e il rate limiting su un waf", "limits"),
        ("a cosa serve il protocollo mtls", "mtls"),
        ("cosa significa 502 bad gateway", "errore-502"),
        ("come funziona tailscale mesh vpn", "tailscale"),
        ("perche si usa prometheus con grafana", "monitoring-stack"),
        ("cos e il teorema cap nei database", "teorema-cap-pacelc"),
        ("che comando mostra lo spazio disco occupato", "cmd/disk_du"),
        ("come vedo le porte in ascolto su linux", "cmd/net_listening"),
    ]
    p_fails = []
    for q, want in paraphrases:
        got, _ = match(db, q, commands=cmds, ground=GROUND)
        gid = got["id"] if got else None
        if gid != want:
            p_fails.append((q, want, gid))
    if VERBOSE:
        for q, want, got in p_fails:
            print(f"  G6: {q!r}: want {want}, got {got}")
    all_ok &= gate("G6 paraphrase", len(paraphrases) - len(p_fails), len(paraphrases), 90)

    # ---- G7: Int8 static embeddings + RRF sanity -----------------------
    from qa import rank_rrf
    idx_data = json.load(open(f"{ROOT}/faq-index.json"))
    sem_ok = bool(idx_data.get("sem") and len(idx_data["sem"].get("keys", [])) >= 1000 and idx_data["sem"].get("d") == 32)
    rrf_checks = [
        ("come posso rilevare intrusioni o anomalie nella rete", "ndr"),
        ("proteggere servizio interno dietro proxy senza esporre porte", "tunnel-senza-porte"),
        ("certificato x509 scaduto come lo rinnovo", "certificato-scaduto"),
    ]
    rrf_pass = 0
    for q, want_id in rrf_checks:
        top_ids = [x[3]["id"] for x in rank_rrf(db, q, commands=cmds, ground=GROUND, limit=5)]
        if want_id in top_ids:
            rrf_pass += 1
        elif VERBOSE:
            print(f"  G7: {q!r}: {want_id} not in top5 {top_ids}")
    all_ok &= gate("G7 semantic-rrf", (1 if sem_ok else 0) + rrf_pass, 1 + len(rrf_checks), 100)

    # ---- fragility report (non-blocking) -------------------------------
    if fragile:
        fragile.sort()
        show = fragile if VERBOSE else fragile[:10]
        print(f"fragile canonical margins (<0.5, {len(fragile)} total, hardening candidates):")
        for margin, eid in show:
            print(f"  {margin:.2f}  {eid}")

    print("BENCH:", "PASS" if all_ok else "FAIL")
    return 0 if all_ok else 1


if __name__ == "__main__":
    sys.exit(main())
