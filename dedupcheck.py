#!/usr/bin/env python3
"""Gate D-DUP: Detect near-duplicate intents and unsafe shell redirects in datasets.

Checks:
  1. commands.json: no same-file output redirection (cmd reading X and `> X`),
     no card pairs with question token Jaccard >= 0.80.
  2. ground.json: no entry pairs with question token Jaccard >= 0.80.
  3. faq.json: no entry pairs with question token Jaccard >= 0.85 (outside
     explicitly adjudicated pairs in ALLOWED_FAQ_PAIRS).
"""
import json
import re
import sys
from pathlib import Path
from qa import tokens

ROOT = Path(__file__).parent

# Explicitly reviewed conceptual/deep-dive pairs that share vocabulary legitimately.
ALLOWED_FAQ_PAIRS = {
    frozenset(("proxmox-vm-autoscale", "proxmox-lxc-autoscale")),
    frozenset(("repo-proxxx-architettura-quickstart", "proxxx")),
}


def jaccard(a: set, b: set) -> float:
    if not a or not b:
        return 0.0
    return len(a & b) / len(a | b)


def check_pairs(items, q_key, threshold, allowed=frozenset()):
    toks = [(x["id"], set(tokens(x[q_key]))) for x in items]
    bad = []
    for i in range(len(toks)):
        id1, t1 = toks[i]
        if len(t1) < 3:
            continue
        for j in range(i + 1, len(toks)):
            id2, t2 = toks[j]
            if len(t2) < 3:
                continue
            if frozenset((id1, id2)) in allowed:
                continue
            sim = jaccard(t1, t2)
            if sim >= threshold:
                bad.append((sim, id1, id2))
    return bad


def main() -> int:
    ok = True
    cmd = json.loads((ROOT / "commands.json").read_text(encoding="utf-8"))
    cards = cmd["cards"]

    # 1a. Same-file redirection bug (e.g. `cmd ... file.yaml > file.yaml`)
    redir_bad = []
    for c in cards:
        for ln in c.get("cmd", "").splitlines():
            m = re.search(r"\b([A-Za-z0-9._/-]+\.[A-Za-z0-9]+)\s*>\s*([A-Za-z0-9._/-]+\.[A-Za-z0-9]+)", ln)
            if m and m.group(1) == m.group(2):
                redir_bad.append(f"{c['id']}: truncates {m.group(1)} via '> {m.group(2)}'")
    for r in redir_bad:
        print(f"  DUP1 redir: {r}")
    print(f"{'PASS' if not redir_bad else 'FAIL'}  DUP1 safe redirects: {len(cards) - len(redir_bad)}/{len(cards)}")
    ok &= not redir_bad

    # 1b. commands.json duplicate questions
    c_bad = check_pairs(cards, "q", 0.80)
    for sim, a, b in c_bad:
        print(f"  DUP2 cmd ({sim:.2f}): {a} <-> {b}")
    print(f"{'PASS' if not c_bad else 'FAIL'}  DUP2 commands uniqueness: {len(c_bad)} collisions")
    ok &= not c_bad

    # 2. ground.json duplicate questions
    grd = json.loads((ROOT / "ground.json").read_text(encoding="utf-8"))
    g_list = grd["entries"] if isinstance(grd, dict) else grd
    g_bad = check_pairs(g_list, "question", 0.80)
    for sim, a, b in g_bad:
        print(f"  DUP3 ground ({sim:.2f}): {a} <-> {b}")
    print(f"{'PASS' if not g_bad else 'FAIL'}  DUP3 ground uniqueness: {len(g_bad)} collisions")
    ok &= not g_bad

    # 3. faq.json near-duplicate questions
    faq = json.loads((ROOT / "faq.json").read_text(encoding="utf-8"))
    f_bad = check_pairs(faq["entries"], "question", 0.85, ALLOWED_FAQ_PAIRS)
    for sim, a, b in f_bad:
        print(f"  DUP4 faq ({sim:.2f}): {a} <-> {b}")
    print(f"{'PASS' if not f_bad else 'FAIL'}  DUP4 faq uniqueness: {len(f_bad)} collisions")
    ok &= not f_bad

    # 4. Smalltalk coherence (Task 0.2: meta/smalltalk must not deny active Layer 2/5/EN features)
    st_by = {s["id"]: " ".join(s.get("answers", [])) for s in faq.get("smalltalk", [])}
    st_bad = []
    checks = [
        ("st-matematica", "Non faccio calcoli"),
        ("st-meteo-ora", "Non ho orologio"),
        ("st-meteo-ora", "Non ho sensori meteo"),
        ("st-cultura-generale", "Domanda da enciclopedia, e io non lo sono"),
        ("st-lingua", "written in Italian; ask in Italian"),
    ]
    for sid, banned in checks:
        if banned in st_by.get(sid, ""):
            st_bad.append(f"{sid}: contains outdated denial {banned!r}")
    for r in st_bad:
        print(f"  DUP5 smalltalk: {r}")
    print(f"{'PASS' if not st_bad else 'FAIL'}  DUP5 smalltalk coherence: {len(checks) - len(st_bad)}/{len(checks)}")
    ok &= not st_bad

    # 5. Suggest graph thematic coherence (Task 0.3: no off-domain WAF pollution or bloat)
    waf_slug = "cos-e-un-waf-web-application-firewall"
    sug_bad = []
    for e in faq["entries"]:
        sug = e.get("suggest", [])
        if len(sug) > 15:
            sug_bad.append(f"{e['id']}: {len(sug)} suggests (> 15)")
        if waf_slug in sug and e["vertical"] != "security":
            ql = e["question"].lower()
            if not any(k in ql for k in ("waf", "reverse proxy", "http", "caddy", "nginx", "cloudflare", "firewall", "sicurezza")):
                sug_bad.append(f"{e['id']} [{e['vertical']}]: off-domain WAF suggest")
    for r in sug_bad[:10]:
        print(f"  DUP6 suggest: {r}")
    print(f"{'PASS' if not sug_bad else 'FAIL'}  DUP6 suggest coherence: {len(sug_bad)} issues")
    ok &= not sug_bad

    # 6. Keyword hygiene (Task 1.2: no bloated phrase-keywords)
    kw_bad = []
    for src_name, items, limit in (("faq", faq["entries"], 17), ("commands", cmd["cards"], 10), ("ground", g_list, 10)):
        for it in items:
            for k in it.get("keywords", []):
                if len(k.split()) >= limit:
                    kw_bad.append(f"{src_name}/{it['id']}: {len(k.split())} words ({k[:48]}...)")
    for r in kw_bad[:10]:
        print(f"  DUP7 keywords: {r}")
    print(f"{'PASS' if not kw_bad else 'FAIL'}  DUP7 keyword hygiene: {len(kw_bad)} bloated keywords")
    ok &= not kw_bad

    # 7. Unified Entity Graph integrity (Phase 3)
    idx = json.loads((ROOT / "faq-index.json").read_text(encoding="utf-8"))
    graph = idx.get("graph", {})
    cmd_ids = {c["id"] for c in cmd["cards"]}
    faq_ids = {e["id"] for e in faq["entries"]}
    g_bad = []
    if len(graph) < 400:
        g_bad.append(f"entity graph too sparse: {len(graph)} nodes (< 400)")
    for nid, node in graph.items():
        for ts in node.get("tool", []):
            if not (ROOT / "tools" / ts / "index.html").exists():
                g_bad.append(f"{nid}: missing tool page tools/{ts}/index.html")
        for cobj in node.get("cmd", []):
            if cobj.get("id") not in cmd_ids:
                g_bad.append(f"{nid}: missing command {cobj.get('id')}")
        if node.get("repo") and node["repo"] not in faq_ids:
            g_bad.append(f"{nid}: missing repo entry {node['repo']}")
    for r in g_bad[:10]:
        print(f"  DUP8 graph: {r}")
    print(f"{'PASS' if not g_bad else 'FAIL'}  DUP8 entity graph: {len(graph)} nodes, {len(g_bad)} broken edges")
    ok &= not g_bad

    print("DEDUPCHECK:", "PASS" if ok else "FAIL")
    return 0 if ok else 1


if __name__ == "__main__":
    sys.exit(main())
