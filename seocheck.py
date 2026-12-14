#!/usr/bin/env python3
"""Gate T15: Technical SEO, JSON-LD, Sitemap & AEO (llms.txt) verification.

  S1 jsonld    - 100% valid JSON-LD across all /q/ and hub pages; TechArticle has
                 mainEntityOfPage, image, speakable, and author.sameAs.
  S2 meta      - Home <title> 30-65ch; 0 /q/ <title> > 65ch (decoded); 0 duplicate
                 /q/ titles; 0 missing canonical; 0 /q/ meta desc > 160ch (decoded).
  S3 sitemap   - 100% of public pages (excl. examples/) present in sitemap.xml,
                 0 broken targets, no single-date fake global <lastmod>.
  S4 aeo       - llms.txt <= 25 KB (prevents AI crawler truncation), all per-vertical
                 llms-<vertical>.txt exist and cover 100% of faq.json entries,
                 llms-full.txt exists.
  S7 plain     - titles, descriptions, JSON-LD and feed are plain text: search engines
                 and link previews show Markdown as it is written.

Run: python3 seocheck.py
"""
import html
import json
import re
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent


def gate(name, passed, total):
    pct = 100.0 * passed / total if total else 100.0
    ok = passed == total
    print(f"{'PASS' if ok else 'FAIL'}  {name}: {passed}/{total} ({pct:.1f}%, need 100%)")
    return ok


def main():
    db = json.loads((ROOT / "faq.json").read_text(encoding="utf-8"))
    entries = db["entries"]
    all_ok = True

    # ---- S1: JSON-LD integrity & TechArticle AEO completeness ----
    # Redirect stubs (retired slugs, /porte/ alias) are not content pages: they are
    # excluded from S1-S3 and verified on their own in S3 (noindex, live target, not in sitemap).
    def is_redirect(p):
        return 'http-equiv="refresh"' in p.read_text(encoding="utf-8")

    q_files = sorted(p for p in (ROOT / "q").glob("*/index.html") if not is_redirect(p))
    s1_bad = []
    for qf in q_files:
        txt = qf.read_text(encoding="utf-8")
        blocks = re.findall(r'<script type="application/ld\+json">(.*?)</script>', txt, re.S)
        if not blocks:
            s1_bad.append(f"{qf.parent.name}: missing JSON-LD")
            continue
        found_ta = False
        for b in blocks:
            try:
                obj = json.loads(b)
            except Exception as exc:
                s1_bad.append(f"{qf.parent.name}: invalid JSON-LD ({exc})")
                continue
            items = obj if isinstance(obj, list) else [obj]
            for it in items:
                if isinstance(it, dict) and it.get("@type") == "TechArticle":
                    found_ta = True
                    for req in ("mainEntityOfPage", "image", "speakable"):
                        if req not in it:
                            s1_bad.append(f"{qf.parent.name}: TechArticle missing {req}")
                    if not it.get("author", {}).get("sameAs"):
                        s1_bad.append(f"{qf.parent.name}: TechArticle author missing sameAs")
        if not found_ta:
            s1_bad.append(f"{qf.parent.name}: missing TechArticle")
    for err in s1_bad[:10]:
        print(f"  S1: {err}")
    all_ok &= gate("S1 jsonld", len(q_files) - len(s1_bad), len(q_files))

    # ---- S2: Title, meta description, canonical ----
    home_txt = (ROOT / "index.html").read_text(encoding="utf-8")
    ht_m = re.search(r"<title>(.*?)</title>", home_txt, re.S)
    ht = html.unescape(ht_m.group(1).strip()) if ht_m else ""
    s2_bad = []
    if not (30 <= len(ht) <= 65):
        s2_bad.append(f"index.html: title length {len(ht)} not in 30..65 ({ht!r})")
    if 'rel="alternate" type="text/markdown" href="llms.txt"' not in home_txt:
        s2_bad.append("index.html: missing alternate llms.txt link")
    seen_titles = set()
    for qf in q_files:
        txt = qf.read_text(encoding="utf-8")
        tm = re.search(r"<title>(.*?)</title>", txt, re.S)
        dm = re.search(r'<meta name="description" content="([^"]*)"', txt)
        cm = re.search(r'<link rel="canonical" href="([^"]*)"', txt)
        t = html.unescape(tm.group(1).strip()) if tm else ""
        d = html.unescape(dm.group(1).strip()) if dm else ""
        if not t or len(t) > 65:
            s2_bad.append(f"{qf.parent.name}: title len {len(t)} > 65")
        if t in seen_titles:
            s2_bad.append(f"{qf.parent.name}: duplicate title {t!r}")
        seen_titles.add(t)
        if not d or len(d) > 160:
            s2_bad.append(f"{qf.parent.name}: desc len {len(d)} > 160")
        if not cm:
            s2_bad.append(f"{qf.parent.name}: missing canonical")
    for err in s2_bad[:10]:
        print(f"  S2: {err}")
    all_ok &= gate("S2 meta", len(q_files) + 1 - len({x.split(":")[0] for x in s2_bad}), len(q_files) + 1)

    # ---- S3: Sitemap coverage & freshness sanity ----
    sm = (ROOT / "sitemap.xml").read_text(encoding="utf-8")
    sm_urls = re.findall(r"<loc>([^<]+)</loc>", sm)
    sm_paths = set()
    for u in sm_urls:
        p = re.sub(r"^https?://[^/]+/", "", u)
        sm_paths.add(p + "index.html" if p == "" or p.endswith("/") else p)
    all_pages = [
        p for p in ROOT.rglob("index.html")
        if not str(p.relative_to(ROOT)).startswith(("examples/", "embed/"))
    ]
    redirects = [p for p in all_pages if is_redirect(p)]
    disk_pages = {str(p.relative_to(ROOT)) for p in all_pages if p not in redirects}
    missing = sorted(disk_pages - sm_paths)
    broken = sorted(sm_paths - disk_pages)
    redir_bad = []
    for p in redirects:
        rel = str(p.relative_to(ROOT))
        txt = p.read_text(encoding="utf-8")
        tm = re.search(r'http-equiv="refresh" content="0; url=([^"]+)"', txt)
        target = (p.parent / tm.group(1) / "index.html").resolve() if tm else None
        if '<meta name="robots" content="noindex">' not in txt:
            redir_bad.append(f"{rel}: redirect stub without noindex")
        if target is None or not target.exists() or is_redirect(target):
            redir_bad.append(f"{rel}: redirect target missing or itself a redirect")
        if rel in sm_paths:
            redir_bad.append(f"{rel}: redirect stub listed in sitemap")
    for err in redir_bad:
        print(f"  S3 redirect: {err}")
    lastmods = set(re.findall(r"<lastmod>([^<]+)</lastmod>", sm))
    s3_issues = len(missing) + len(broken) + len(redir_bad) + (1 if len(lastmods) == 1 else 0)
    if missing:
        print(f"  S3 missing from sitemap ({len(missing)}): {missing[:5]}")
    if broken:
        print(f"  S3 broken in sitemap ({len(broken)}): {broken[:5]}")
    if len(lastmods) == 1:
        print(f"  S3 bulk single-date lastmod detected: {lastmods}")
    print(f"  S3 redirect stubs verified: {len(redirects)}")
    all_ok &= gate("S3 sitemap", len(disk_pages) - min(s3_issues, len(disk_pages)), len(disk_pages))

    # ---- S4: AEO llms.txt modular coverage ----
    s4_checks = 0
    s4_pass = 0
    llms_p = ROOT / "llms.txt"
    s4_checks += 1
    if llms_p.exists() and llms_p.stat().st_size <= 25 * 1024:
        s4_pass += 1
    else:
        sz = llms_p.stat().st_size / 1024 if llms_p.exists() else 0
        print(f"  S4: llms.txt too large ({sz:.1f} KB > 25 KB)")
    s4_checks += 1
    if (ROOT / "llms-full.txt").exists():
        s4_pass += 1
    else:
        print("  S4: missing llms-full.txt")
    verticals = sorted({e["vertical"] for e in entries})
    covered_slugs = set()
    for v in verticals:
        vp = ROOT / f"llms-{v}.txt"
        s4_checks += 1
        if vp.exists():
            vtxt = vp.read_text(encoding="utf-8")
            covered_slugs.update(re.findall(r"/q/([^/]+)/\)", vtxt))
            s4_pass += 1
        else:
            print(f"  S4: missing {vp.name}")
    s4_checks += 1
    expected_slugs = {e["slug"] for e in entries}
    if expected_slugs.issubset(covered_slugs):
        s4_pass += 1
    else:
        print(f"  S4: vertical llms-*.txt missing {len(expected_slugs - covered_slugs)} slugs")
    all_ok &= gate("S4 aeo", s4_pass, s4_checks)

    # ---- S5: EN i18n integrity (lang=en, reciprocal hreflang, JSON-LD, meta, zero IT runtime leaks, llms-en.txt) ----
    en_pages = sorted((ROOT / "en").rglob("index.html")) if (ROOT / "en").exists() else []
    s5_bad = []
    it_runtime_leaks = (
        "Il risultato appare qui", "Copia risultato", "Input non riconosciuto",
        "COPERTO", "Incolla qui", "Incolla un", "Incolla il",
        "Carica esempio vulnerabile", "Data scadenza certificato",
        "Dischi nel vdev", "Parametri modello", "La password da verificare",
        "Le query partono dal", "SAN del certificato", "Genera chiave RSA-2048",
    )
    for ep in en_pages:
        rel = str(ep.relative_to(ROOT))
        etxt = ep.read_text(encoding="utf-8")
        if '<html lang="en"' not in etxt:
            s5_bad.append(f"{rel}: missing lang=\"en\"")
        m_title = re.search(r"<title>([^<]+)</title>", etxt)
        if not m_title or len(html.unescape(m_title.group(1))) > 85:
            s5_bad.append(f"{rel}: missing/long <title>")
        m_desc = re.search(r'<meta name="description" content="([^"]+)"', etxt)
        if not m_desc or len(html.unescape(m_desc.group(1))) > 175:
            s5_bad.append(f"{rel}: missing/long meta description")
        ld_blocks = re.findall(r'<script type="application/ld\+json">(.*?)</script>', etxt, re.S)
        if not ld_blocks:
            s5_bad.append(f"{rel}: missing JSON-LD")
        else:
            try:
                for lb in ld_blocks:
                    json.loads(lb)
            except Exception:
                s5_bad.append(f"{rel}: invalid JSON-LD")
        m_it = re.search(r'<link rel="alternate" hreflang="it" href="([^"]+)"', etxt)
        if not m_it:
            s5_bad.append(f"{rel}: missing hreflang=it")
        else:
            it_rel = re.sub(r"^https?://[^/]+/", "", m_it.group(1))
            it_file = ROOT / (it_rel + "index.html" if it_rel == "" or it_rel.endswith("/") else it_rel)
            if not it_file.exists():
                s5_bad.append(f"{rel}: broken hreflang=it -> {it_rel}")
            else:
                it_txt = it_file.read_text(encoding="utf-8")
                if 'hreflang="en"' not in it_txt:
                    s5_bad.append(f"{rel}: missing reciprocal hreflang=en on {it_rel}")
        for leak in it_runtime_leaks:
            if leak in etxt:
                s5_bad.append(f"{rel}: IT leak {leak!r}")
    if not (ROOT / "llms-en.txt").exists():
        s5_bad.append("llms-en.txt: missing")
    for err in s5_bad[:10]:
        print(f"  S5: {err}")
    s5_total = len(en_pages) + 1
    s5_bad_files = len({x.split(":")[0] for x in s5_bad})
    all_ok &= gate("S5 en-i18n", s5_total - min(s5_bad_files, s5_total), s5_total)

    # ---- S6: question index by topic ----
    # /q/ lists every question and repeats no answer (it was 1.4 MB when it did);
    # each topic page lists all its entries and nothing else.
    s6_bad, s6_total = [], 0
    hub = (ROOT / "q" / "index.html").read_text(encoding="utf-8")
    s6_total += 1
    if "FAQPage" in hub or len(hub.encode("utf-8")) > 250_000:
        s6_bad.append(f"q/index.html: {len(hub.encode('utf-8'))} bytes, FAQPage {'FAQPage' in hub}")
    for vid in {e["vertical"] for e in entries}:
        want = {e["slug"] for e in entries if e["vertical"] == vid}
        page = ROOT / "q" / "argomenti" / vid / "index.html"
        got = set(re.findall(r'<li><a href="\.\./\.\./([a-z0-9-]+)/">', page.read_text(encoding="utf-8"))) if page.exists() else set()
        s6_total += 1
        if got != want:
            s6_bad.append(f"q/argomenti/{vid}/: {len(want - got)} missing, {len(got - want)} extra")
        s6_total += 1
        if f'href="argomenti/{vid}/"' not in hub:
            s6_bad.append(f"q/index.html: no link to argomenti/{vid}/")
    for err in s6_bad[:10]:
        print(f"  S6: {err}")
    all_ok &= gate("S6 topics", s6_total - len(s6_bad), s6_total)

    # ---- S7: plain text where nobody renders Markdown ----
    # A command answer is code, where a backtick or ** can be right: there only links count.
    # Images and [testo](https://url) are the examples of the page on Markdown itself.
    link = re.compile(r"(?<!!)\[[^\]\n]+\]\((?!https://url\))(?:https?:|mailto:|[./#a-z])[^)\s]*\)")
    mark = re.compile(link.pattern + r"|\]\(|`|\*\*")

    def texts(o):
        if isinstance(o, dict):
            for k, v in o.items():
                if isinstance(v, str):
                    yield (link if k == "text" else mark), k, v
                else:
                    yield from texts(v)
        elif isinstance(o, list):
            for v in o:
                yield from texts(v)

    s7_bad, s7_total = set(), 0
    for page in sorted(ROOT.rglob("*.html")):
        rel = str(page.relative_to(ROOT))
        if rel.startswith(("node_modules/", ".")):
            continue
        txt = page.read_text(encoding="utf-8")
        s7_total += 1
        found = [(mark, "title", t) for t in re.findall(r"<title>(.*?)</title>", txt, re.S)]
        found += [(mark, n, c) for n, c in re.findall(r'<meta (?:name|property)="([^"]*(?:description|title))" content="([^"]*)"', txt)]
        for b in re.findall(r'<script type="application/ld\+json">(.*?)</script>', txt, re.S):
            try:
                found += texts(json.loads(b))
            except ValueError:
                pass   # S1 and S5 report it
        for rx, where, value in found:
            hit = rx.search(html.unescape(value))
            if hit:
                s7_bad.add((rel, where, hit.group(0)[:60]))
    feed = (ROOT / "feed.xml").read_text(encoding="utf-8")
    s7_total += 1
    for where, value in re.findall(r"<(title|description)>(.*?)</\1>", feed, re.S):
        hit = mark.search(html.unescape(value))
        if hit:
            s7_bad.add(("feed.xml", where, hit.group(0)[:60]))
    # The commands of an answer keep their asterisks: find -name '*.md' is not find -name '.md'.
    for e in entries:
        starred = [c for c in re.findall(r"```[\w-]*\n([\s\S]*?)```|`([^`\n]+)`", e["answers"][0])]
        starred = [" ".join((a or b).split()) for a, b in starred if "*" in (a or b)]
        if not starred:
            continue
        txt = (ROOT / "q" / e["slug"] / "index.html").read_text(encoding="utf-8")
        said = " ".join(v for b in re.findall(r'<script type="application/ld\+json">(.*?)</script>', txt, re.S)
                        for _, k, v in texts(json.loads(b)) if k == "text")
        for c in starred:
            if c not in said:
                s7_bad.add((f"q/{e['slug']}/index.html", "command without its asterisks", c[:60]))
    for rel, where, hit in sorted(s7_bad)[:10]:
        print(f"  S7: {rel}: {where}: {hit}")
    all_ok &= gate("S7 plain", s7_total - len({b[0] for b in s7_bad}), s7_total)

    print(f"SEOCHECK: {'PASS' if all_ok else 'FAIL'}")
    sys.exit(0 if all_ok else 1)


if __name__ == "__main__":
    main()
