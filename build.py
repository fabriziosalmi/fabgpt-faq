#!/usr/bin/env python3
"""Build static HTML pages for every Q&A entry -> /q/<slug>/index.html,
plus the /q/ index, sitemap.xml, robots.txt, llms.txt, llms-full.txt and 404.html.

Designed for SEO, AI engine citations (GEO), and zero-friction developer experience.
"""
import html
import json
import math
import os
import re
import shutil
import subprocess
import sys
import time
from pathlib import Path
from urllib.parse import quote

# Enforce deterministic UTC timestamps regardless of host timezone (BLD-02)
os.environ["TZ"] = "UTC"
if hasattr(time, "tzset"):
    time.tzset()
from scene_svg import render_scene_svg
from pages_extra import build_diagnostics, build_widget_builder, build_feed
from build_lib import build_static_embeddings, entry_status
import badges

ROOT = Path(__file__).parent
OUT = ROOT / "q"

# Retired /q/ slugs -> slug of the entry that absorbed them. The old URL keeps
# resolving (redirect stub, noindex) so links and search results never 404.
RETIRED_Q = {
    "nanocode-coding-assistant-minimale-terminale": "cos-e-il-vibe-coding",
    "sigstore-cosign-firmare-verificare-immagini-container": "sigstore-cosign-firma-container",
}


FACTS = json.loads((ROOT / "facts.json").read_text(encoding="utf-8"))
FACT_OK = entry_status(FACTS)


def fact_badge(entry_id: str) -> str:
    """A line, not a badge: it says that what the entry cites exists, which is not that the entry is right."""
    if entry_id not in FACT_OK:
        return ""
    return f'<p class="page-refs">Link e comandi citati controllati il {FACTS["checked"]}.</p>'


DEEP = set()       # ids of the answers in depth, set by build()
REVIEWED = {}      # id -> "dicembre 2026", set by build()


def class_badges(entry_id: str) -> str:
    """At most two badges, both earned (badges.py); every other answer has none."""
    out = ""
    if entry_id in DEEP:
        out += (f'<span class="page-meta-badge" data-class="deep" title="Ricca, non per questo esatta: '
                f'vedi Trasparenza">{badges.DEEP_LABEL}</span>')
    if entry_id in REVIEWED:
        out += (f'<span class="page-meta-badge" data-class="reviewed">'
                f'{icon("check")} Riletta da Fabrizio, {REVIEWED[entry_id]}</span>')
    return out


def write_redirect(dest_dir: Path, rel_target: str, canonical: str, title: str) -> None:
    """Static redirect stub: noindex, canonical to the live page, never listed in the sitemap."""
    dest_dir.mkdir(parents=True, exist_ok=True)
    (dest_dir / "index.html").write_text(
        f'<!DOCTYPE html><html lang="it"><head><meta charset="UTF-8">'
        f'<meta name="robots" content="noindex">'
        f'<meta http-equiv="refresh" content="0; url={rel_target}">'
        f'<link rel="canonical" href="{canonical}">'
        f'<title>{html.escape(title)} | FabGPT-FAQ</title></head>'
        f'<body><p>Reindirizzamento a <a href="{rel_target}">{html.escape(title)}</a>…</p></body></html>\n',
        encoding="utf-8",
    )


def inline_md(s: str) -> str:
    # Code spans first, as placeholders: bold/italic must never eat the
    # asterisks inside a backtick span (cron expressions, globs, chmod).
    codes = []

    def _stash(m):
        codes.append(m.group(1))
        return f"@@@CODESPAN_{len(codes) - 1}@@@"

    s = re.sub(r"`([^`]+)`", _stash, s)
    s = re.sub(r"\[([^\]]+)\]\((https?://[^)\s]+)\)", r'<a href="\2" target="_blank" rel="noopener">\1</a>', s)
    s = re.sub(r"\[([^\]]+)\]\((mailto:[^)\s]+)\)", r'<a href="\2">\1</a>', s)
    # internal links: scheme-less relative paths (convention: "q/<slug>/")
    s = re.sub(r"\[([^\]]+)\]\(([^):\s]+)\)", r'<a href="\2">\1</a>', s)
    s = re.sub(r"\*\*([^*]+)\*\*", r"<strong>\1</strong>", s)
    s = re.sub(r"\*([^*\n]+)\*", r"<em>\1</em>", s)
    s = re.sub(r"@@@CODESPAN_(\d+)@@@", lambda m: "<code>" + codes[int(m.group(1))] + "</code>", s)
    return s


_HL_KW = re.compile(
    r"\b(sudo|apt|apt-get|systemctl|docker|compose|kubectl|helm|zfs|zpool|nft|iptables|ufw|dig|curl|openssl|ssh|git|SELECT|FROM|WHERE|CREATE|INDEX|ALTER|TABLE|server|location|proxy_pass|return|listen|ssl_certificate|upstream|services|volumes|ports|image|environment|restart|true|false|null)\b"
)
_HL_FLAG = re.compile(r"(\s-{1,2}[a-zA-Z0-9][\w-]*)")
_HL_STR = re.compile(r'(&quot;[^&]*?&quot;|&#x27;[^&]*?&#x27;)')


def highlight_code(code: str, lang: str) -> str:
    """Lightweight build-time syntax highlighter (zero runtime JS)."""
    esc = html.escape(code)
    l = (lang or "").lower()
    if l not in ("bash", "sh", "shell", "zsh", "yaml", "yml", "json", "nginx", "conf", "ini", "sql", "caddy", "dockerfile", "toml", ""):
        return esc
    out_lines = []
    for line in esc.split("\n"):
        stripped = line.lstrip()
        if stripped.startswith("#") or stripped.startswith("-" * 2 + " "):
            out_lines.append(f'<span class="hl-cm">{line}</span>')
            continue
        # Preserve inline strings and CLI flags before keyword highlighting
        stashed = []
        def _st_str(m):
            stashed.append(f'<span class="hl-str">{m.group(0)}</span>')
            return f"@@HLTOK{len(stashed) - 1}@@"
        def _st_flg(m):
            stashed.append(f'<span class="hl-flg">{m.group(0)}</span>')
            return f"@@HLTOK{len(stashed) - 1}@@"
        s = _HL_STR.sub(_st_str, line)
        s = _HL_FLAG.sub(_st_flg, s)
        s = _HL_KW.sub(r'<span class="hl-kw">\1</span>', s)
        s = re.sub(r"@@HLTOK(\d+)@@", lambda m: stashed[int(m.group(1))], s)
        out_lines.append(s)
    return "\n".join(out_lines)


def render_md(text: str) -> str:
    code_blocks = []

    def _cb(m):
        idx = len(code_blocks)
        lang = m.group(1).strip()
        code = m.group(2).strip()
        lines = code.split("\n")
        line_count = len(lines)
        clamped = line_count > 16
        extra = line_count - 16
        classes = []
        if lang:
            classes.append(f"language-{html.escape(lang)}")
        if line_count > 1:
            classes.append("has-lines")
        clang = f' class="{" ".join(classes)}"' if classes else ""
        header_lang = html.escape(lang.upper() if lang else "CODE")
        hl = highlight_code(code, lang)
        if line_count > 1:
            hl = "\n".join(f'<span class="cl">{ln}</span>' for ln in hl.split("\n"))
        copy_btn = (
            '<button type="button" class="copy-code-btn" data-tip="Copia codice" aria-label="Copia codice">'
            '<svg class="ic-copy" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="9" y="9" width="13" height="13" rx="2" ry="2"></rect><path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"></path></svg>'
            '<svg class="ic-ok" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polyline points="20 6 9 17 4 12"></polyline></svg>'
            '</button>'
        )
        expand_bar = (
            f'<div class="code-expand-wrap"><button type="button" class="code-expand-btn" data-extra="{extra}" aria-expanded="false">Espandi (+{extra} righe)</button>{copy_btn}</div>'
            if clamped
            else (f'<div class="code-expand-wrap copy-only">{copy_btn}</div>' if line_count >= 12 else "")
        )
        block_html = (
            f'<div class="code-block{" is-clamped" if clamped else ""}">'
            f'<div class="code-header"><span class="code-meta"><span class="code-status"><span class="code-dot" aria-hidden="true"></span></span><span class="code-lang">{header_lang}</span></span>'
            f'{copy_btn}</div>'
            f'<pre><code{clang}>{hl}</code></pre>{expand_bar}'
            f'</div>'
        )
        code_blocks.append(block_html)
        return f"\n\n@@@CODEBLOCK_{idx}@@@\n\n"

    processed = re.sub(r"```([a-zA-Z0-9_-]*)\n([\s\S]*?)```", _cb, text)
    out = []
    for block in re.split(r"\n\n+", processed):
        b = block.strip()
        if not b:
            continue
        if re.match(r"^@@@CODEBLOCK_\d+@@@$", b):
            idx = int(re.sub(r"\D", "", b))
            out.append(code_blocks[idx])
        elif all(re.match(r"^\s*-\s+", l) for l in b.split("\n")):
            stripped = [re.sub(r"^\s*-\s+", "", l) for l in b.split("\n")]
            items = "".join("<li>" + inline_md(html.escape(l)) + "</li>" for l in stripped)
            out.append(f"<ul>{items}</ul>")
        else:
            p_content = inline_md(html.escape(b)).replace("\n", "<br>")
            p_content = re.sub(r"@@@CODEBLOCK_(\d+)@@@", lambda m: code_blocks[int(m.group(1))], p_content)
            out.append(f"<p>{p_content}</p>")
    return "".join(out)


def md_to_plain(text: str, preserve_blocks: bool = False) -> str:
    """Markdown -> plain text, for meta descriptions, JSON-LD, and llms-full.txt."""
    if preserve_blocks:
        blocks = []
        def _stash_cb(m):
            blocks.append(m.group(0).strip())
            return f"\n\n@@CB{len(blocks) - 1}@@\n\n"
        s = re.sub(r"```[a-zA-Z0-9_-]*\n[\s\S]*?```", _stash_cb, text)
        s = re.sub(r"\[([^\]]+)\]\((?:https?|mailto):[^)\s]+\)", r"\1", s)
        s = re.sub(r"[*`]", "", s)
        s = re.sub(r"\n{3,}", "\n\n", s).strip()
        for i, b in enumerate(blocks):
            s = s.replace(f"@@CB{i}@@", b)
        return s
    s = re.sub(r"```[a-zA-Z0-9_-]*\n([\s\S]*?)```", r"\1", text)
    s = re.sub(r"\[([^\]]+)\]\((?:https?|mailto):[^)\s]+\)", r"\1", s)
    s = re.sub(r"[*`]", "", s)
    s = re.sub(r"^\s*-\s+", "", s, flags=re.M)
    return re.sub(r"\s+", " ", s).strip()


def meta_description(text: str, limit: int = 152) -> str:
    plain = md_to_plain(text)
    if len(plain) <= limit:
        return plain
    return plain[: limit - 1].rsplit(" ", 1)[0].rstrip(".,;:") + "…"


def seo_title(q: str, brand: str = " | FabGPT-FAQ", max_len: int = 64) -> str:
    """Keep <title> within SERP pixel/char budget without truncating <h1>."""
    q = q.strip()
    if len(q) + len(brand) <= max_len:
        return q + brand
    if len(q) <= max_len:
        return q
    return q[: max_len - 1].rsplit(" ", 1)[0].rstrip(".,;:?") + "…"


def _wrap(text: str, width: int) -> list:
    words, lines, cur = text.split(), [], ""
    for w in words:
        if len(cur) + len(w) + 1 > width and cur:
            lines.append(cur)
            cur = w
        else:
            cur = (cur + " " + w).strip()
    if cur:
        lines.append(cur)
    return lines


def glyph(vid: str) -> str:
    """Small theme-aware SVG glyph per vertical, drawn with the accent stroke."""
    inner = {
        "security": "<path d='M12 3l7 3v5c0 4-3 7-7 8-4-1-7-4-7-8V6z'/>",  # shield
        "ai": "<circle cx='12' cy='12' r='3'/><path d='M12 3v3M12 18v3M3 12h3M18 12h3M6 6l2 2M16 16l2 2M18 6l-2 2M8 16l-2 2'/>",  # spark/node
        "proxmox": "<rect x='4' y='5' width='16' height='4' rx='1'/><rect x='4' y='11' width='16' height='4' rx='1'/><path d='M8 7h.01M8 13h.01'/>",  # server stack
        "cloudflare": "<path d='M7 17h10a3 3 0 000-6 5 5 0 00-9.6-1.3A3.5 3.5 0 007 17z'/>",  # cloud
        "tools": "<path d='M14 6a3 3 0 00-4 4l-6 6 2 2 6-6a3 3 0 004-4l-2 2-2-.5L11.5 8z'/>",  # wrench
        "creative": "<path d='M9 18V6l10-2v12'/><circle cx='7' cy='18' r='2'/><circle cx='17' cy='16' r='2'/>",  # music note
        "meta": "<path d='M4 5h16v10H9l-4 4v-4H4z'/>",  # chat bubble
    }.get(vid, "<circle cx='12' cy='12' r='7'/>")
    return (
        f"<svg class='glyph' viewBox='0 0 24 24' width='22' height='22' aria-hidden='true' "
        f"fill='none' stroke='var(--accent)' stroke-width='1.7' stroke-linecap='round' "
        f"stroke-linejoin='round'>{inner}</svg>"
    )


def og_card(question: str, diagram_svg: str) -> str:
    """A 1200x630 branded OG card: the question + the concept diagram, in the
    dark brand palette (fixed, since OG images are viewed outside the site)."""
    q = html.escape(question)
    title_lines = _wrap(q, 42)[:3]
    title = "".join(
        f"<text x='80' y='{150 + i*64}' font-size='52' font-weight='700' "
        f"fill='#ececec' font-family='-apple-system,Segoe UI,Roboto,Arial,sans-serif'>{l}</text>"
        for i, l in enumerate(title_lines)
    )
    # recolor the theme-var diagram to fixed dark-card colors
    d = (
        diagram_svg.replace("var(--accent)", "#10a37f")
        .replace("var(--text-dim)", "#8b8f9a")
        .replace("var(--text)", "#d7d9de")
        .replace("var(--border)", "#3a3d46")
        .replace("var(--bg-soft)", "#1a1d24")
    )
    d = re.sub(r"width='100%'", "width='560'", d, count=1)
    return (
        f"<svg xmlns='http://www.w3.org/2000/svg' width='1200' height='630' viewBox='0 0 1200 630'>"
        f"<rect width='1200' height='630' fill='#0f1117'/>"
        f"<rect width='1200' height='10' fill='#10a37f'/>"
        f"<circle cx='108' cy='72' r='30' fill='#10a37f'/>"
        f"<text x='108' y='86' font-size='34' font-weight='700' text-anchor='middle' fill='#fff' font-family='-apple-system,Segoe UI,Roboto,Arial,sans-serif'>F</text>"
        f"<text x='150' y='84' font-size='30' font-weight='700' fill='#ececec' font-family='-apple-system,Segoe UI,Roboto,Arial,sans-serif'>FabGPT-FAQ</text>"
        f"{title}"
        f"<g transform='translate(600 350)'>{d}</g>"
        f"</svg>\n"
    )


# ---------- page templates ----------


# Feather-style stroke icons (match the vertical glyphs): UI chrome only, no emoji.
_ICON_PATHS = {
    "compass": '<circle cx="12" cy="12" r="10"/><polygon points="16.24 7.76 14.12 14.12 7.76 16.24 9.88 9.88 16.24 7.76"/>',
    "terminal": '<polyline points="4 17 10 11 4 5"/><line x1="12" y1="19" x2="20" y2="19"/>',
    "wrench": '<path d="M14.7 6.3a1 1 0 0 0 0 1.4l1.6 1.6a1 1 0 0 0 1.4 0l3.77-3.77a6 6 0 0 1-7.94 7.94l-6.91 6.91a2.12 2.12 0 0 1-3-3l6.91-6.91a6 6 0 0 1 7.94-7.94l-3.76 3.76z"/>',
    "plug": '<path d="M12 22v-5"/><path d="M9 8V2"/><path d="M15 8V2"/><path d="M18 8v5a4 4 0 0 1-4 4h-4a4 4 0 0 1-4-4V8Z"/>',
    "chat": '<path d="M21 11.5a8.38 8.38 0 0 1-.9 3.8 8.5 8.5 0 0 1-7.6 4.7 8.38 8.38 0 0 1-3.8-.9L3 21l1.9-5.7a8.38 8.38 0 0 1-.9-3.8 8.5 8.5 0 0 1 4.7-7.6 8.38 8.38 0 0 1 3.8-.9h.5a8.48 8.48 0 0 1 8 8v.5z"/>',
    "clock": '<circle cx="12" cy="12" r="10"/><polyline points="12 6 12 12 16 14"/>',
    "check": '<polyline points="20 6 9 17 4 12"/>',
    "book": '<path d="M2 3h6a4 4 0 0 1 4 4v14a3 3 0 0 0-3-3H2z"/><path d="M22 3h-6a4 4 0 0 0-4 4v14a3 3 0 0 1 3-3h7z"/>',
    "calc": '<rect x="4" y="2" width="16" height="20" rx="2"/><line x1="8" y1="6" x2="16" y2="6"/><line x1="16" y1="14" x2="16" y2="18"/><line x1="8" y1="10" x2="8" y2="10"/><line x1="12" y1="10" x2="12" y2="10"/><line x1="16" y1="10" x2="16" y2="10"/><line x1="8" y1="14" x2="8" y2="14"/><line x1="12" y1="14" x2="12" y2="14"/><line x1="8" y1="18" x2="8" y2="18"/><line x1="12" y1="18" x2="12" y2="18"/>',
    "lock": '<rect x="3" y="11" width="18" height="11" rx="2"/><path d="M7 11V7a5 5 0 0 1 10 0v4"/>',
    "key": '<path d="M21 2l-2 2m-7.61 7.61a5.5 5.5 0 1 1-7.778 7.778 5.5 5.5 0 0 1 7.777-7.777zm0 0L15.5 7.5m0 0l3 3L22 7l-3-3m-3.5 3.5L19 4"/>',
    "ticket": '<path d="M2 9a3 3 0 0 1 0 6v2a2 2 0 0 0 2 2h16a2 2 0 0 0 2-2v-2a3 3 0 0 1 0-6V7a2 2 0 0 0-2-2H4a2 2 0 0 0-2 2z"/><line x1="13" y1="5" x2="13" y2="7"/><line x1="13" y1="11" x2="13" y2="13"/><line x1="13" y1="17" x2="13" y2="19"/>',
    "history": '<path d="M3 3v5h5"/><path d="M3.05 13A9 9 0 1 0 6 5.3L3 8"/><path d="M12 7v5l4 2"/>',
    "globe": '<circle cx="12" cy="12" r="10"/><line x1="2" y1="12" x2="22" y2="12"/><path d="M12 2a15.3 15.3 0 0 1 4 10 15.3 15.3 0 0 1-4 10 15.3 15.3 0 0 1-4-10 15.3 15.3 0 0 1 4-10z"/>',
}


def icon(name: str, size: int = 14) -> str:
    return (f'<svg width="{size}" height="{size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" '
            f'stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" '
            f'style="vertical-align:-2px">{_ICON_PATHS[name]}</svg>')


THEME_HEAD = (
    '<meta name="color-scheme" content="light dark">\n'
    '<meta name="theme-color" content="#f8f7f4">\n'
    '<script>try{var k=localStorage.getItem("fab-skin")||localStorage.getItem("color-scheme");if(!k)k=window.matchMedia("(prefers-color-scheme: dark)").matches?"obsidian":"paper";var s=(k==="obsidian"||k==="dark")?"obsidian":(k==="eink"?"eink":"paper");document.documentElement.dataset.skin=s;var m=document.querySelector(\'meta[name="color-scheme"]\'),t=document.querySelector(\'meta[name="theme-color"]\');if(m)m.content=s==="obsidian"?"dark":"light";if(t)t.content=s==="obsidian"?"#0b0c0e":(s==="eink"?"#f4f3ee":"#f8f7f4");}catch(e){}</script>'
)

TOPBAR_CONTROLS = (
    '<button type="button" class="cmdk-btn" id="cmdk-trigger" aria-label="Cerca in tutto il sito">'
    '<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="11" cy="11" r="8"/><line x1="21" y1="21" x2="16.65" y2="16.65"/></svg>'
    '<kbd>⌘K</kbd></button>'
    '<button type="button" class="lang-btn" id="lang-toggle" aria-label="Switch language (IT / EN)" title="Switch to English (EN)">EN</button>'
    '<button type="button" class="skin-btn" id="theme-toggle" aria-label="Cambia skin (Paper, Obsidian, E-Ink)" title="Tema: Paper (clicca per cambiare)">'
    '<span class="skin-ic" id="skin-icon" aria-hidden="true"><svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="4"/><path d="M12 2v2M12 20v2M4.93 4.93l1.41 1.41M17.66 17.66l1.41 1.41M2 12h2M20 12h2M6.34 17.66l-1.41 1.41M19.07 4.93l-1.41 1.41"/></svg></span>'
    '</button>'
)

TOPBAR_CONTROLS_EN = (
    '<button type="button" class="cmdk-btn" id="cmdk-trigger" aria-label="Search the site">'
    '<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="11" cy="11" r="8"/><line x1="21" y1="21" x2="16.65" y2="16.65"/></svg>'
    '<kbd>⌘K</kbd></button>'
    '<button type="button" class="lang-btn" id="lang-toggle" aria-label="Passa a Italiano (IT)" title="Passa a Italiano (IT)">IT</button>'
    '<button type="button" class="skin-btn" id="theme-toggle" aria-label="Switch theme (Paper, Obsidian, E-Ink)" title="Theme: Paper (click to switch)">'
    '<span class="skin-ic" id="skin-icon" aria-hidden="true"><svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="4"/><path d="M12 2v2M12 20v2M4.93 4.93l1.41 1.41M17.66 17.66l1.41 1.41M2 12h2M20 12h2M6.34 17.66l-1.41 1.41M19.07 4.93l-1.41 1.41"/></svg></span>'
    '</button>'
)


def section_bar(base: str, active: str = "", lang: str = "it") -> str:
    if lang == "en":
        items = [("?lang=en", "Interactive chat", "Chat"),
                 ("percorsi/", "Guided paths", "Paths"),
                 ("comandi/", "Command cards", "Commands"),
                 ("en/tools/", "Offline tools", "Tools"),
                 ("porta/", "Ports reference", "Ports"),
                 ("en/q/", "Questions (EN)", "Questions")]
        nav_label = "Sections"
    else:
        items = [("", "Chat interattiva", "Chat"),
                 ("percorsi/", "Percorsi", "Percorsi"),
                 ("comandi/", "Comandi", "Comandi"),
                 ("tools/", "Tools", "Tools"),
                 ("porta/", "Porte", "Porte"),
                 ("q/", "Tutte le domande", "Domande")]
        nav_label = "Sezioni"
    links = "".join(
        f'<a href="{base}{href}" title="{label}"'
        + (' class="on" aria-current="page"' if (active and (href == active or href.endswith("/" + active))) else "")
        + f'>{short}</a>'
        for href, label, short in items
    )
    return f'<nav class="statnav topbar-links" aria-label="{nav_label}">{links}</nav>'


def footer(base: str) -> str:
    links = "".join(
        f'<a href="{base}{href}">{label}</a>'
        for href, label in [("", "Chat"), ("percorsi/", "Percorsi"), ("comandi/", "Comandi"),
                            ("tools/", "Tools"), ("diagnostica/", "Diagnostica"),
                            ("porta/", "Porte"), ("q/", "Domande"), ("widget/", "Widget"),
                            ("trasparenza/", "Privacy e trasparenza"), ("feed.xml", "RSS")]
    )
    return (
        '<footer class="sitefoot"><div class="sitefoot-in">'
        '<span class="sitefoot-brand"><span class="foot-dot">F</span>FabGPT-FAQ '
        '<span class="sitefoot-dim">· risposte già scritte, nessun testo generato mentre leggi</span></span>'
        f'<nav class="sitefoot-nav" aria-label="Mappa del sito">{links}'
        '<a href="https://github.com/fabriziosalmi" target="_blank" rel="noopener">GitHub</a></nav>'
        "</div></footer>"
    )


def close_page(base: str) -> str:
    return f'</main>\n{footer(base)}\n<script src="{base}palette.js" defer></script>\n</body>\n</html>\n'


def path_head(**kw):
    kw.setdefault("lang", "it")
    if "sbar" not in kw:
        # the first known section segment in the canonical marks the active pill
        # (robust to the site living at a sub-path or at a bare domain)
        parts = kw["canonical"].split("://", 1)[-1].split("/")
        known = {"percorsi", "comandi", "tools", "porta", "q"}
        active = next((p + "/" for p in parts if p in known), "")
        kw["sbar"] = section_bar(kw["base"], active, lang=kw["lang"])
    kw.setdefault("theme_head", THEME_HEAD)
    kw.setdefault("top_controls", TOPBAR_CONTROLS_EN if kw["lang"] == "en" else TOPBAR_CONTROLS)
    kw.setdefault("og_locale", "en_US" if kw["lang"] == "en" else "it_IT")
    kw.setdefault("extra_head", "")
    return PATH_HEAD.format(**kw)


THEME_META = ('<meta name="theme-color" content="#fafaf9" media="(prefers-color-scheme: light)">\n'
              '<meta name="theme-color" content="#0c0e12" media="(prefers-color-scheme: dark)">')

PAGE = """<!DOCTYPE html>
<html lang="it" data-base="{base}">
<head>
<meta charset="UTF-8">
{theme_head}
<meta name="viewport" content="width=device-width, initial-scale=1.0">
<meta name="referrer" content="no-referrer">
<title>{title}</title>
<meta name="description" content="{description}">
<meta name="robots" content="index,follow,max-image-preview:large">
<link rel="canonical" href="{canonical}">
{extra_head}<meta property="og:type" content="article">
<meta property="og:title" content="{ogtitle}">
<meta property="og:description" content="{description}">
<meta property="og:url" content="{canonical}">
<meta property="og:image" content="{ogimg}">
<meta property="og:image:width" content="1200">
<meta property="og:image:height" content="630">
<meta property="og:image:type" content="image/png">
<meta property="og:site_name" content="FabGPT-FAQ">
<meta property="og:locale" content="it_IT">
<meta name="twitter:card" content="summary_large_image">
<meta name="twitter:title" content="{ogtitle}">
<meta name="twitter:description" content="{description}">
<meta name="twitter:image" content="{ogimg}">
<link rel="stylesheet" href="{base}style.css">
<link rel="icon" href="../../brand/fs-favicon.svg" type="image/svg+xml">
<meta name="theme-color" content="#fafaf9" media="(prefers-color-scheme: light)">
<meta name="theme-color" content="#0c0e12" media="(prefers-color-scheme: dark)">
<script type="application/ld+json">{jsonld}</script>
</head>
<body>
<div class="read-progress" aria-hidden="true"></div>
<header class="topbar topbar-unified">
  <div class="brand-wrap">
    <a class="brand" href="{base}">
      <span class="brand-dot"><svg width="16" height="13" viewBox="0 0 240 200" fill="currentColor" aria-hidden="true"><path d="M 24 134 L 24 74 C 24 42 46 20 80 20 L 132 20 C 110 26 98 40 96 58 L 80 58 C 66 58 58 66 58 78 L 58 88 C 38 96 28 112 24 134 Z"/><path d="M 24 180 L 24 134 C 28 112 38 96 58 88 C 64 85 72 84 82 84 L 100 84 C 104 98 112 108 124 116 L 82 116 C 66 116 58 124 58 138 L 58 144 C 58 164 44 180 24 180 Z"/><path d="M 132 20 L 216 20 C 214 44 196 58 170 58 L 146 58 C 136 58 130 63 130 71 C 130 79 136 84 148 84 L 164 84 C 198 84 216 104 216 132 C 216 162 194 180 158 180 L 88 180 C 90 156 108 142 134 142 L 158 142 C 172 142 180 136 180 128 C 180 120 172 116 156 116 L 124 116 C 112 108 104 98 100 84 C 97 76 96 67 96 58 C 98 40 110 26 132 20 Z"/></svg></span>
      <span class="brand-name">FabGPT</span>
    </a>
    <details class="brand-switch">
      <summary class="brand-tag" aria-label="Ecosistema FabGPT">FAQ <span class="sw-caret" aria-hidden="true">▾</span></summary>
      <div class="brand-menu" role="menu">
        <span class="bm-item is-cur" role="menuitem"><span class="bm-dot on" aria-hidden="true"></span><span><strong>FAQ</strong><small>chat.fabriziosalmi.com</small></span></span>
        <a class="bm-item" role="menuitem" href="https://code.fabriziosalmi.com/" target="_blank" rel="noopener noreferrer"><span class="bm-dot" aria-hidden="true"></span><span><strong>Coder</strong><small>code.fabriziosalmi.com ↗</small></span></a>
      </div>
    </details>
  </div>
  {sbar}
  <nav class="topnav" aria-label="Azioni rapide">{top_controls}</nav>
</header>
<main class="page">
  <article itemscope itemtype="https://schema.org/TechArticle">
    <nav class="crumbs" aria-label="Percorso"><a href="{base}">FabGPT-FAQ</a> › <a href="{base}q/">Tutte le domande</a> › <span itemprop="articleSection">{vertical}</span></nav>
    <h1 id="page-question" itemprop="headline">{question}</h1>
    <div class="page-meta">
      <span class="page-meta-badge vert">{glyph_svg} <span>{vertical}</span></span>
      <span class="page-meta-badge">{ic_clock} {reading_time} min lettura</span>
      {class_badges}
    </div>
    {toolbanner}
    <div class="answer" id="page-answer" itemprop="articleBody">{answer}</div>
    <div class="qa-actions">
      <button type="button" class="qa-icon-btn" id="copy-page-btn" title="Copia Q&A" aria-label="Copia domanda e risposta">
        <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="9" y="9" width="13" height="13" rx="2" ry="2"></rect><path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"></path></svg>
      </button>
      <button type="button" class="qa-icon-btn" id="copy-link-btn" title="Copia link" aria-label="Copia link della scheda">
        <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M10 13a5 5 0 0 0 7.54.54l3-3a5 5 0 0 0-7.07-7.07l-1.72 1.71"></path><path d="M14 11a5 5 0 0 0-7.54-.54l-3 3a5 5 0 0 0 7.07 7.07l1.71-1.71"></path></svg>
      </button>
      <a class="qa-icon-btn" href="{share_li}" target="_blank" rel="noopener" title="Condividi su LinkedIn" aria-label="Condividi su LinkedIn">
        <svg width="14" height="14" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M4.98 3.5a2.5 2.5 0 1 0 0 5 2.5 2.5 0 0 0 0-5zM3 9h4v12H3V9zm7 0h3.8v1.7h.05c.53-1 1.83-2.05 3.77-2.05 4.03 0 4.78 2.65 4.78 6.1V21h-4v-5.5c0-1.3-.02-3-1.83-3-1.83 0-2.11 1.43-2.11 2.9V21h-4V9z"/></svg>
      </a>
      <a class="qa-icon-btn" href="{share_x}" target="_blank" rel="noopener" title="Condividi su X" aria-label="Condividi su X">
        <svg width="13" height="13" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M18.244 2.25h3.308l-7.227 8.26 8.502 11.24H16.17l-5.214-6.817L4.99 21.75H1.68l7.73-8.835L1.254 2.25H8.08l4.713 6.231zm-1.161 17.52h1.833L7.084 4.126H5.117z"/></svg>
      </a>
      <button type="button" class="qa-pdf-btn" id="export-pdf-btn" title="Esporta runbook in PDF editoriale offline" aria-label="Esporta runbook in PDF">
        <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><polyline points="14 2 14 8 20 8"/><line x1="12" y1="18" x2="12" y2="12"/><polyline points="9 15 12 18 15 15"/></svg>
        <span>PDF</span>
      </button>
      <button type="button" class="qa-pdf-btn qa-typ-btn" id="export-typ-btn" title="Scarica sorgente Typst (.typ)" aria-label="Scarica sorgente Typst">
        <span>.typ</span>
      </button>
      <a class="ask qa-cta" href="{base}?q={id}">{ic_chat}<span>Apri in chat</span></a>
    </div>
    {solution}
    {fact_badge}
    {page_nav}
    <section class="ask-box">
      <div class="ask-box-header">
        <span class="ask-box-icon" aria-hidden="true"><svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M21 11.5a8.38 8.38 0 0 1-.9 3.8 8.5 8.5 0 0 1-7.6 4.7 8.38 8.38 0 0 1-3.8-.9L3 21l1.9-5.7a8.38 8.38 0 0 1-.9-3.8 8.5 8.5 0 0 1 4.7-7.6 8.38 8.38 0 0 1 3.8-.9h.5a8.48 8.48 0 0 1 8 8v.5z"/></svg></span>
        <div>
          <h3>Hai una domanda specifica su questo tema?</h3>
          <p>Interroga direttamente il motore FabGPT-FAQ con risposta in tempo reale.</p>
        </div>
      </div>
      <form class="ask-box-form" action="{base}" method="get">
        <input type="text" name="q" value="{question}" placeholder="Chiedi qualcosa a FabGPT-FAQ…" aria-label="Chiedi qualcosa" autocomplete="off">
        <button type="submit">Chiedi in chat →</button>
      </form>
    </section>
    <div class="related">
      <h2>Domande correlate</h2>
      <ul>{related}</ul>
    </div>
  </article>
</main>
{foot}
<script src="{base}page.js" defer></script>
<script src="{base}pdf-export.js" defer></script>
<script src="{base}palette.js" defer></script>
</body>
</html>
"""

INDEX = """<!DOCTYPE html>
<html lang="it" data-base="{base}">
<head>
<meta charset="UTF-8">
{theme_head}
<meta name="viewport" content="width=device-width, initial-scale=1.0">
<meta name="referrer" content="no-referrer">
<title>{title} | FabGPT-FAQ</title>
<meta name="description" content="{description}">
<meta name="robots" content="index,follow,max-image-preview:large">
<link rel="canonical" href="{canonical}">
{extra_head}<meta property="og:type" content="website">
<meta property="og:title" content="{title} | FabGPT-FAQ">
<meta property="og:description" content="{description}">
<meta property="og:url" content="{canonical}">
<meta property="og:image" content="{site}/og/default.png">
<meta property="og:image:width" content="1200">
<meta property="og:image:height" content="630">
<meta property="og:image:type" content="image/png">
<meta property="og:site_name" content="FabGPT-FAQ">
<meta property="og:locale" content="it_IT">
<meta name="twitter:card" content="summary_large_image">
<meta name="twitter:image" content="{site}/og/default.png">
<link rel="stylesheet" href="{base}style.css">
<link rel="icon" href="{base}brand/fs-favicon.svg" type="image/svg+xml">
<meta name="theme-color" content="#fafaf9" media="(prefers-color-scheme: light)">
<meta name="theme-color" content="#0c0e12" media="(prefers-color-scheme: dark)">
<script type="application/ld+json">{jsonld}</script>
<style>
  .page {{ max-width: 768px; margin: 0 auto; padding: 24px 16px 48px; }}
  .page h1 {{ font-size: clamp(22px, 4.5vw, 27px); letter-spacing: -0.01em; margin: 8px 0 8px; }}
  .page h2 {{ font-size: 15px; color: var(--text-dim); text-transform: uppercase; letter-spacing: 0.06em; margin: 28px 0 8px; }}
  .page a {{ color: var(--link); text-decoration: none; }}
  .page a:hover {{ text-decoration: underline; }}
  .page li {{ margin: 7px 0; }}
  .page .crumbs {{ font-size: 13px; color: var(--text-dim); margin-bottom: 6px; }}
  .page li p {{ margin: 2px 0 0; font-size: 13px; color: var(--text-dim); }}
  .page .all {{ font-size: 13px; }}
  .page .intro {{ color: var(--text-dim); margin-bottom: 12px; }}
  .page h2 {{ display: flex; align-items: center; gap: 8px; }}
  .page h2 .glyph {{ flex: 0 0 auto; }}

  @media (prefers-reduced-motion: no-preference) {{ .glyph {{ animation: glyph-in .5s ease both; }} }}
  @keyframes glyph-in {{ from {{ opacity: 0; }} to {{ opacity: 1; }} }}
  .paths-strip {{ display: grid; grid-template-columns: repeat(auto-fit, minmax(220px, 1fr)); gap: 10px; margin: 4px 0 20px; }}
  .path-card {{ display: block; border: 1px solid var(--border); border-radius: var(--r-md); background: var(--bg-raised); box-shadow: var(--elev); padding: 12px 14px; text-decoration: none; color: inherit; transition: border-color var(--t); }}
  .path-card:hover {{ border-color: var(--accent); text-decoration: none; }}
  .path-card b {{ color: var(--link); }}
  .path-card p {{ margin: 4px 0 0; font-size: 13px; color: var(--text-dim); }}
  .path-card .n {{ font-size: 11px; color: var(--text-dim); text-transform: uppercase; letter-spacing: .05em; }}
</style>
</head>
<body>
<header class="topbar topbar-unified">
  <div class="brand-wrap">
    <a class="brand" href="{base}">
      <span class="brand-dot"><svg width="16" height="13" viewBox="0 0 240 200" fill="currentColor" aria-hidden="true"><path d="M 24 134 L 24 74 C 24 42 46 20 80 20 L 132 20 C 110 26 98 40 96 58 L 80 58 C 66 58 58 66 58 78 L 58 88 C 38 96 28 112 24 134 Z"/><path d="M 24 180 L 24 134 C 28 112 38 96 58 88 C 64 85 72 84 82 84 L 100 84 C 104 98 112 108 124 116 L 82 116 C 66 116 58 124 58 138 L 58 144 C 58 164 44 180 24 180 Z"/><path d="M 132 20 L 216 20 C 214 44 196 58 170 58 L 146 58 C 136 58 130 63 130 71 C 130 79 136 84 148 84 L 164 84 C 198 84 216 104 216 132 C 216 162 194 180 158 180 L 88 180 C 90 156 108 142 134 142 L 158 142 C 172 142 180 136 180 128 C 180 120 172 116 156 116 L 124 116 C 112 108 104 98 100 84 C 97 76 96 67 96 58 C 98 40 110 26 132 20 Z"/></svg></span>
      <span class="brand-name">FabGPT</span>
    </a>
    <details class="brand-switch">
      <summary class="brand-tag" aria-label="Ecosistema FabGPT">FAQ <span class="sw-caret" aria-hidden="true">▾</span></summary>
      <div class="brand-menu" role="menu">
        <span class="bm-item is-cur" role="menuitem"><span class="bm-dot on" aria-hidden="true"></span><span><strong>FAQ</strong><small>chat.fabriziosalmi.com</small></span></span>
        <a class="bm-item" role="menuitem" href="https://code.fabriziosalmi.com/" target="_blank" rel="noopener noreferrer"><span class="bm-dot" aria-hidden="true"></span><span><strong>Coder</strong><small>code.fabriziosalmi.com ↗</small></span></a>
      </div>
    </details>
  </div>
  {sbar}
  <nav class="topnav" aria-label="Azioni rapide">{top_controls}</nav>
</header>
<main class="page">
  {crumbs}<h1>{title}</h1>
  <p class="intro">{intro} Cerca in tempo reale o <a href="{base}">chiedi in chat</a>.</p>
  {percorsi}
  <div class="filter-wrap">
    <div class="search-box">
      <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="11" cy="11" r="8"></circle><line x1="21" y1="21" x2="16.65" y2="16.65"></line></svg>
      <input id="q-filter" type="search" placeholder="Filtra tra {total} domande per parola chiave..." autocomplete="off" aria-label="Filtra domande">
      <span id="filter-count" class="filter-count"></span>
    </div>
    <div class="filter-chips" id="v-chips" role="tablist">
      {chips}
    </div>
  </div>
  <div id="q-list">
    {sections}
  </div>
</main>
{foot}
<script>
(function(){{
  // Live Instant Search & Vertical Filter
  var input = document.getElementById('q-filter');
  var countEl = document.getElementById('filter-count');
  var chips = document.querySelectorAll('#v-chips .filter-chip');
  var sections = document.querySelectorAll('#q-list .v-sec');
  var currentV = 'all';

  function filter() {{
    var query = input.value.trim().toLowerCase();
    var visibleTotal = 0;

    sections.forEach(function(sec){{
      var secV = sec.getAttribute('data-v');
      var matchesV = currentV === 'all' || currentV === secV;
      var items = sec.querySelectorAll('li');
      var secVisible = 0;

      if (!matchesV) {{
        sec.style.display = 'none';
        return;
      }}

      items.forEach(function(item){{
        var text = item.textContent.toLowerCase();
        var match = !query || text.indexOf(query) !== -1;
        item.style.display = match ? '' : 'none';
        if (match) {{ secVisible++; visibleTotal++; }}
      }});

      sec.style.display = secVisible > 0 ? '' : 'none';
    }});

    if (query || currentV !== 'all') {{
      countEl.textContent = visibleTotal + ' risposte';
    }} else {{
      countEl.textContent = '';
    }}
  }}

  input.addEventListener('input', filter);

  chips.forEach(function(chip){{
    chip.addEventListener('click', function(){{
      chips.forEach(function(c){{ c.classList.remove('active'); }});
      chip.classList.add('active');
      currentV = chip.getAttribute('data-v');
      filter();
    }});
  }});
}})();
</script>
<script src="{base}palette.js" defer></script>
</body>
</html>
"""


PATH_HEAD = """<!DOCTYPE html>
<html lang="{lang}" data-base="{base}">
<head>
<meta charset="UTF-8">
{theme_head}
<meta name="viewport" content="width=device-width, initial-scale=1.0">
<meta name="referrer" content="no-referrer">
<title>{title} | FabGPT-FAQ</title>
<meta name="description" content="{description}">
<meta name="robots" content="index,follow,max-image-preview:large">
<link rel="canonical" href="{canonical}">
{extra_head}<meta property="og:type" content="article">
<meta property="og:title" content="{title}">
<meta property="og:description" content="{description}">
<meta property="og:url" content="{canonical}">
<meta property="og:image" content="{site}/og/default.png">
<meta property="og:image:width" content="1200">
<meta property="og:image:height" content="630">
<meta property="og:image:type" content="image/png">
<meta property="og:site_name" content="FabGPT-FAQ">
<meta property="og:locale" content="{og_locale}">
<meta name="twitter:card" content="summary_large_image">
<meta name="twitter:image" content="{site}/og/default.png">
<link rel="stylesheet" href="{base}style.css">
<link rel="icon" href="../../brand/fs-favicon.svg" type="image/svg+xml">
<meta name="theme-color" content="#fafaf9" media="(prefers-color-scheme: light)">
<meta name="theme-color" content="#0c0e12" media="(prefers-color-scheme: dark)">
<script type="application/ld+json">{jsonld}</script>
<style>
  .page {{ max-width: 768px; margin: 0 auto; padding: 24px 16px 48px; }}
  .page h1 {{ font-size: clamp(22px, 4.5vw, 27px); line-height: 1.25; letter-spacing: -0.01em; margin: 6px 0 10px; }}
  .crumbs {{ font-size: 13px; color: var(--text-dim); margin-bottom: 6px; }}
  .crumbs a {{ color: var(--text-dim); text-decoration: none; }}
  .crumbs a:hover {{ color: var(--text); }}
  .page .intro {{ color: var(--text-dim); margin-bottom: 20px; }}
  .steps {{ list-style: none; counter-reset: step; padding: 0; margin: 0; }}
  .steps li {{ counter-increment: step; position: relative; padding: 14px 16px 14px 56px; border: 1px solid var(--border); border-radius: var(--r-md); background: var(--bg-raised); box-shadow: var(--elev); margin: 10px 0; }}
  .steps li::before {{ content: counter(step); position: absolute; left: 16px; top: 16px; width: 26px; height: 26px; border-radius: 50%; background: var(--accent); color: var(--accent-text); font-weight: 700; font-size: 13px; display: flex; align-items: center; justify-content: center; }}
  .steps a {{ color: var(--link); text-decoration: none; font-weight: 600; }}
  .steps a:hover {{ text-decoration: underline; }}
  .steps p {{ margin: 4px 0 0; font-size: 14px; color: var(--text-dim); }}
  .step-check {{ position: absolute; right: 14px; top: 16px; width: 18px; height: 18px; accent-color: var(--accent); cursor: pointer; }}
  .steps li {{ padding-right: 44px; }}
  .steps li.done {{ opacity: .55; }}
  .steps li.done a {{ text-decoration: line-through; }}
  .prog {{ display: flex; align-items: center; gap: 12px; margin: 4px 0 16px; }}
  .prog-track {{ flex: 1; height: 6px; border-radius: 999px; background: var(--bg-soft); border: 1px solid var(--border); overflow: hidden; }}
  .prog-fill {{ display: block; height: 100%; width: 0; background: var(--accent); border-radius: 999px; transition: width .25s ease; }}
  .prog-txt {{ font-size: 13px; color: var(--text-dim); white-space: nowrap; }}
  .prog-reset {{ font-size: 12px; color: var(--text-dim); background: none; border: none; cursor: pointer; text-decoration: underline; padding: 8px 6px; margin: -8px -6px; }}
  .path-prog {{ margin: 6px 0 0 !important; font-size: 12.5px !important; color: var(--accent) !important; font-weight: 600; }}
  .path-card {{ display: block; border: 1px solid var(--border); border-radius: var(--r-md); background: var(--bg-raised); box-shadow: var(--elev); padding: 16px 18px; margin: 12px 0; text-decoration: none; color: inherit; transition: border-color var(--t); }}
  .path-card:hover {{ border-color: var(--accent); }}
  .path-card b {{ color: var(--link); font-size: 17px; }}
  .path-card p {{ margin: 6px 0 0; font-size: 14px; color: var(--text-dim); }}
  .path-card .n {{ font-size: 12px; color: var(--text-dim); text-transform: uppercase; letter-spacing: .05em; }}
  .page .ask {{ display: inline-block; background: var(--accent); color: var(--accent-text); border-radius: 999px; padding: 8px 16px; text-decoration: none; font-weight: 600; font-size: 13px; margin-top: 20px; transition: background var(--t); }}
  .page .ask:hover {{ background: var(--link); }}
</style>
</head>
<body>
<header class="topbar topbar-unified">
  <div class="brand-wrap">
    <a class="brand" href="{base}">
      <span class="brand-dot"><svg width="16" height="13" viewBox="0 0 240 200" fill="currentColor" aria-hidden="true"><path d="M 24 134 L 24 74 C 24 42 46 20 80 20 L 132 20 C 110 26 98 40 96 58 L 80 58 C 66 58 58 66 58 78 L 58 88 C 38 96 28 112 24 134 Z"/><path d="M 24 180 L 24 134 C 28 112 38 96 58 88 C 64 85 72 84 82 84 L 100 84 C 104 98 112 108 124 116 L 82 116 C 66 116 58 124 58 138 L 58 144 C 58 164 44 180 24 180 Z"/><path d="M 132 20 L 216 20 C 214 44 196 58 170 58 L 146 58 C 136 58 130 63 130 71 C 130 79 136 84 148 84 L 164 84 C 198 84 216 104 216 132 C 216 162 194 180 158 180 L 88 180 C 90 156 108 142 134 142 L 158 142 C 172 142 180 136 180 128 C 180 120 172 116 156 116 L 124 116 C 112 108 104 98 100 84 C 97 76 96 67 96 58 C 98 40 110 26 132 20 Z"/></svg></span>
      <span class="brand-name">FabGPT</span>
    </a>
    <details class="brand-switch">
      <summary class="brand-tag" aria-label="Ecosistema FabGPT">FAQ <span class="sw-caret" aria-hidden="true">▾</span></summary>
      <div class="brand-menu" role="menu">
        <span class="bm-item is-cur" role="menuitem"><span class="bm-dot on" aria-hidden="true"></span><span><strong>FAQ</strong><small>chat.fabriziosalmi.com</small></span></span>
        <a class="bm-item" role="menuitem" href="https://code.fabriziosalmi.com/" target="_blank" rel="noopener noreferrer"><span class="bm-dot" aria-hidden="true"></span><span><strong>Coder</strong><small>code.fabriziosalmi.com ↗</small></span></a>
      </div>
    </details>
  </div>
  {sbar}
  <nav class="topnav" aria-label="Azioni rapide">{top_controls}</nav>
</header>
<main class="page">
"""

PATH_FOOT = """</main>
</body>
</html>
"""


def build_paths(db, entries, site) -> list:
    """Render /percorsi/ (index + one page per guided path). Returns URLs added."""
    pfile = ROOT / "paths.json"
    if not pfile.exists():
        return []
    paths = json.loads(pfile.read_text(encoding="utf-8"))["paths"]
    by_id = {e["id"]: e for e in entries}
    for p in paths:
        for s in p["steps"]:
            assert s["entry"] in by_id, f"paths.json: unknown entry id '{s['entry']}'"

    urls = [f"{site}/percorsi/"]
    # per-path pages
    for p in paths:
        steps_html = ""
        for s in p["steps"]:
            e = by_id[s["entry"]]
            steps_html += (
                f'<li data-slug="{e["slug"]}">'
                f'<input type="checkbox" class="step-check" aria-label="Segna tappa completata">'
                f'<a href="../../q/{e["slug"]}/">{html.escape(e["question"])}</a>'
                f"<p>{inline_md(html.escape(s['why']))}</p></li>\n"
            )
        jsonld = [
            {
                "@context": "https://schema.org",
                "@type": "BreadcrumbList",
                "itemListElement": [
                    {"@type": "ListItem", "position": 1, "name": "FabGPT-FAQ", "item": f"{site}/"},
                    {"@type": "ListItem", "position": 2, "name": "Percorsi", "item": f"{site}/percorsi/"},
                    {"@type": "ListItem", "position": 3, "name": p["title"], "item": f"{site}/percorsi/{p['slug']}/"},
                ],
            },
            {
                "@context": "https://schema.org",
                "@type": "ItemList",
                "name": p["title"],
                "description": p["tagline"],
                "itemListOrder": "https://schema.org/ItemListOrderAscending",
                "itemListElement": [
                    {
                        "@type": "ListItem",
                        "position": i + 1,
                        "name": by_id[s["entry"]]["question"],
                        "url": f"{site}/q/{by_id[s['entry']]['slug']}/",
                    }
                    for i, s in enumerate(p["steps"])
                ],
            },
        ]
        page = path_head(
            title=html.escape(p["title"]),
            description=html.escape(p["tagline"]),
            canonical=f"{site}/percorsi/{p['slug']}/",
            site=site,
            base="../../",
            jsonld=json.dumps(jsonld, ensure_ascii=False),
        )
        page += (
            f'<nav class="crumbs" aria-label="Percorso"><a href="../../">FabGPT-FAQ</a> › '
            f'<a href="../">Percorsi</a> › <span>{html.escape(p["title"])}</span></nav>\n'
            f"<h1>{html.escape(p['title'])}</h1>\n"
            f'<p class="intro">{inline_md(html.escape(p["intro"]))}</p>\n'
            f'<div class="qa-actions" style="margin:0 0 14px">'
            f'<button type="button" class="qa-pdf-btn" id="export-playbook-pdf" title="Esporta Playbook completo in PDF con indice">'
            f'<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><polyline points="14 2 14 8 20 8"/><line x1="12" y1="18" x2="12" y2="12"/><polyline points="9 15 12 18 15 15"/></svg>'
            f'<span>Esporta Playbook PDF</span></button>'
            f'<button type="button" class="qa-pdf-btn qa-typ-btn" id="export-playbook-typ" title="Scarica sorgente Typst (.typ)"><span>.typ</span></button>'
            f'</div>\n'
            f'<div class="prog" hidden><div class="prog-track"><span class="prog-fill" id="prog-fill"></span></div>'
            f'<span class="prog-txt" id="prog-txt"></span>'
            f'<button type="button" id="prog-reset" class="prog-reset" hidden aria-label="Azzera il progresso">azzera</button></div>\n'
            f'<ol class="steps" id="steps">\n{steps_html}</ol>\n'
            f'<a class="ask" href="../../">{icon("chat")} Chiedi in chat</a>\n'
        )
        page += """<script>
(function () {
  var KEY = 'fabgpt-percorso-""" + p["slug"] + """';
  var items = Array.prototype.slice.call(document.querySelectorAll('#steps li'));
  var wrap = document.querySelector('.prog');
  var done;
  try { done = new Set(JSON.parse(localStorage.getItem(KEY) || '[]')); } catch (e) { return; }
  wrap.hidden = false;
  function save() {
    try { localStorage.setItem(KEY, JSON.stringify(Array.from(done))); } catch (e) {}
  }
  function render() {
    items.forEach(function (li) {
      var on = done.has(li.getAttribute('data-slug'));
      li.querySelector('.step-check').checked = on;
      li.classList.toggle('done', on);
    });
    var n = items.filter(function (li) { return done.has(li.getAttribute('data-slug')); }).length;
    document.getElementById('prog-fill').style.width = (100 * n / items.length) + '%';
    document.getElementById('prog-txt').textContent = n + '/' + items.length + ' tappe' + (n === items.length ? ': percorso completato!' : ' completate');
    var rst = document.getElementById('prog-reset');
    if (rst) rst.hidden = (n === 0);
  }
  items.forEach(function (li) {
    li.querySelector('.step-check').addEventListener('change', function () {
      var slug = li.getAttribute('data-slug');
      if (this.checked) done.add(slug); else done.delete(slug);
      save(); render();
    });
  });
  document.getElementById('prog-reset').addEventListener('click', function () {
    if (!done.size) return;
    done.clear(); save(); render();
  });
  render();
})();
</script>
<script src="../../pdf-export.js" defer></script>
"""
        page += close_page("../../")
        d = ROOT / "percorsi" / p["slug"]
        d.mkdir(parents=True, exist_ok=True)
        (d / "index.html").write_text(page, encoding="utf-8")
        urls.append(f"{site}/percorsi/{p['slug']}/")

    # percorsi index
    cards = ""
    for p in paths:
        cards += (
            f'<a class="path-card" href="{p["slug"]}/" data-slug="{p["slug"]}" data-steps="{len(p["steps"])}">'
            f'<span class="n">{len(p["steps"])} tappe</span><br>'
            f"<b>{html.escape(p['title'])}</b><p>{html.escape(p['tagline'])}</p>"
            f'<p class="path-prog" hidden></p></a>\n'
        )
    jsonld = {
        "@context": "https://schema.org",
        "@type": "ItemList",
        "name": "Percorsi guidati FabGPT-FAQ",
        "itemListElement": [
            {"@type": "ListItem", "position": i + 1, "name": p["title"], "url": f"{site}/percorsi/{p['slug']}/"}
            for i, p in enumerate(paths)
        ],
    }
    page = path_head(
        title="Percorsi guidati",
        description="Le guide di FabGPT-FAQ in sequenza: diventare sysadmin, mettere in sicurezza un server, self-hosting da zero.",
        canonical=f"{site}/percorsi/",
        site=site,
        base="../",
        jsonld=json.dumps(jsonld, ensure_ascii=False),
    )
    page += (
        '<nav class="crumbs" aria-label="Percorso"><a href="../">FabGPT-FAQ</a> › <span>Percorsi</span></nav>\n'
        "<h1>Percorsi guidati</h1>\n"
        '<p class="intro">Le stesse risposte curate della knowledge base, messe in fila nell\'ordine giusto: ogni percorso è una strada completa, tappa per tappa. Il progresso resta salvato nel tuo browser.</p>\n'
        + cards
    )
    page += """<script>
(function () {
  document.querySelectorAll('.path-card').forEach(function (card) {
    var n;
    try { n = JSON.parse(localStorage.getItem('fabgpt-percorso-' + card.getAttribute('data-slug')) || '[]').length; }
    catch (e) { return; }
    if (!n) return;
    var tot = +card.getAttribute('data-steps');
    var el = card.querySelector('.path-prog');
    el.textContent = n >= tot ? 'Completato' : n + '/' + tot + ' tappe completate';
    el.hidden = false;
  });
})();
</script>
"""
    page += close_page("../")
    d = ROOT / "percorsi"
    d.mkdir(parents=True, exist_ok=True)
    (d / "index.html").write_text(page, encoding="utf-8")
    return urls


TOOL_MD_RENDERER = """
function miniMd(md) {
  var esc = md.replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;');
  var blocks = esc.split(/```(\\w*)\\n([\\s\\S]*?)```/g);
  var out = '';
  for (var i = 0; i < blocks.length; i += 3) {
    var t = blocks[i]
      .replace(/\\*\\*([^*]+)\\*\\*/g, '<b>$1</b>')
      .replace(/`([^`]+)`/g, '<code>$1</code>')
      .replace(/^- (.*)$/gm, '<li>$1</li>')
      .replace(/(<li>[\\s\\S]*<\\/li>)/, '<ul>$1</ul>')
      .replace(/\\n\\n/g, '<br><br>');
    out += t;
    if (i + 2 < blocks.length) out += '<pre><code>' + blocks[i + 2] + '</code></pre>';
  }
  return out;
}
function verdictTone(md) {
  if (/CRITIC|DANGEROUS|non valid[ao]|EOL|Voto:\\s*\\*\\*[DF]|Grade:\\s*\\*\\*[DF]|SCADUT|EXPIRED|bloccata per sicurezza|ReDoS/i.test(md)) return 'v-crit';
  if (/ATTENZIONE|WARN|RISKY|BUONO|Voto:\\s*\\*\\*[BC]|Grade:\\s*\\*\\*[BC]|Stretto|Tight|parziale/i.test(md)) return 'v-warn';
  if (/\\bSAFE\\b|\\bFORTE\\b|\\bSTRONG\\b|\\bVALID\\b|ENFORCE OK|Voto:\\s*\\*\\*A\\+?|Grade:\\s*\\*\\*A\\+?|Esito:\\s*\\*\\*OK|Result:\\s*\\*\\*OK|valido|Valid/i.test(md)) return 'v-ok';
  return 'v-info';
}
function inlineFmt(s) {
  return s.replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;')
    .replace(/\\*\\*([^*]+)\\*\\*/g, '<b>$1</b>')
    .replace(/`([^`]+)`/g, '<code>$1</code>');
}
function renderToolCard(md) {
  var blocks = String(md).split(/```(?:\\w*)\\n([\\s\\S]*?)```/g);
  var lines = blocks[0].split(/\\r?\\n/);
  var first = '';
  var startIdx = 0;
  for (var i = 0; i < lines.length; i++) {
    if (lines[i].trim()) { first = lines[i].trim(); startIdx = i + 1; break; }
  }
  var tone = verdictTone(md);
  var html = first ? '<div class="tool-verdict ' + tone + '"><span>' + inlineFmt(first) + '</span></div>' : '';
  var kvRows = [], listItems = [], prose = [];
  function flushKv() {
    if (!kvRows.length) return;
    html += '<table class="tool-kv"><tbody>' + kvRows.join('') + '</tbody></table>';
    kvRows = [];
  }
  function flushList() {
    if (!listItems.length) return;
    html += '<ul>' + listItems.join('') + '</ul>';
    listItems = [];
  }
  function flushProse() {
    if (!prose.length) return;
    html += '<p>' + prose.join('<br>') + '</p>';
    prose = [];
  }
  function parseTextChunk(txt) {
    var ls = txt.split(/\\r?\\n/);
    for (var j = 0; j < ls.length; j++) {
      var ln = ls[j].trim();
      if (!ln) { flushKv(); flushList(); flushProse(); continue; }
      var kv = ln.match(/^-\\s+\\*\\*([^*]+)\\*\\*:\\s*(.+)$/) || ln.match(/^-\\s+([^:]{2,42}):\\s+(.+)$/);
      if (kv) {
        flushList(); flushProse();
        kvRows.push('<tr><th>' + inlineFmt(kv[1].replace(/:$/, '')) + '</th><td>' + inlineFmt(kv[2]) + '</td></tr>');
        continue;
      }
      if (ln.indexOf('- ') === 0) {
        flushKv(); flushProse();
        listItems.push('<li>' + inlineFmt(ln.slice(2)) + '</li>');
        continue;
      }
      flushKv(); flushList();
      if (/^\\*\\*[^*]+:\\*\\*$/.test(ln)) {
        flushProse();
        html += '<div class="tool-sec-title">' + inlineFmt(ln.slice(2, -2).replace(/:$/, '')) + '</div>';
      } else {
        prose.push(inlineFmt(ln));
      }
    }
    flushKv(); flushList(); flushProse();
  }
  parseTextChunk(lines.slice(startIdx).join('\\n'));
  for (var b = 1; b < blocks.length; b += 2) {
    var codeEsc = blocks[b].replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;');
    html += '<pre><code>' + codeEsc + '</code></pre>';
    if (b + 1 < blocks.length && blocks[b + 1].trim()) parseTextChunk(blocks[b + 1]);
  }
  return html;
}
"""

from tools_pages import TOOLS

# entry id -> (relative url from q/<slug>/, banner label)
TOOL_BANNERS = {
    "subnetting-cidr": ("../../tools/calcolatore-subnet/", "calc", "Prova il calcolatore subnet interattivo"),
    "cron-sintassi": ("../../tools/spiega-cron/", "clock", "Incolla la tua espressione nello spiega-cron"),
    "permessi-linux": ("../../tools/calcolatore-chmod/", "lock", "Prova il calcolatore chmod interattivo"),
    "porte-tcp-udp": ("../../porta/", "plug", "Le porte well-known, una per una: rischi e comandi"),
    "dhcp": ("../../tools/calcolatore-subnet/", "calc", "Calcola le tue subnet col calcolatore CIDR"),
    "log-linux": ("../../tools/timestamp-unix/", "history", "Converti un timestamp Unix dei log"),
    "zfs-proxmox": ("../../tools/calcolatore-zfs/", "calc", "Calcola capacita usabile e zfs_arc_max"),
    "zfs-arc-tuning-ram-proxmox-ve-guida": ("../../tools/calcolatore-zfs/", "calc", "Calcola zfs_arc_max per la tua RAM"),
    "apple-silicon-o-gpu-nvidia": ("../../tools/calcolatore-vram-llm/", "calc", "Calcola memoria e velocità del tuo LLM locale"),
    "ram-vram-llm": ("../../tools/calcolatore-vram-llm/", "calc", "Calcola memoria e velocità del tuo LLM locale"),
    "docker-compose": ("../../tools/linter-docker-compose/", "lock", "Controlla la sicurezza del tuo docker-compose.yml"),
    "certmate": ("../../tools/decoder-certificato-pem/", "lock", "Decodifica un certificato PEM offline"),
    "repo-certmate-47-day-ari": ("../../tools/calcolatore-rinnovo-47-giorni/", "clock", "Calcola la prontezza 47 giorni (SC-081v3)"),
    "certificato-scaduto": ("../../tools/calcolatore-rinnovo-47-giorni/", "clock", "Calcola la finestra di rinnovo TLS"),
    "chrome-p256-ca": ("../../tools/verifica-ca-p256-chrome/", "lock", "Verifica se la tua chain ha una CA P-256"),
    "chrome-p256-verifica": ("../../tools/verifica-ca-p256-chrome/", "lock", "Incolla la chain e verifica la regola P-256"),
    "chrome-p256-leaf": ("../../tools/verifica-ca-p256-chrome/", "lock", "Verifica chi firma il tuo certificato"),
    "cloudflare-p256": ("../../tools/verifica-ca-p256-chrome/", "lock", "Verifica la chain servita da Cloudflare"),
    "tls-15-marzo-2027": ("../../tools/verifica-ca-p256-chrome/", "lock", "Verifica la tua chain per il 15 marzo 2027"),
    "wildcard-san": ("../../tools/validatore-hostname-san/", "globe", "Testa i tuoi wildcard SAN (RFC 6125)"),
    "come-funziona-acme": ("../../tools/acme-dns-01/", "lock", "Calcola il record TXT ACME DNS-01"),
    "spf-dkim-dmarc": ("../../tools/verifica-spf-dmarc/", "lock", "Audita subito il tuo record SPF o DMARC offline"),
    "csp-strict-nonce-dynamic": ("../../tools/verifica-csp/", "lock", "Valuta la tua Content-Security-Policy (A+..F)"),
    "agssh": ("../../tools/verifica-csp/", "lock", "Testa la tua CSP contro AGSSH / OWASP"),
}


TOOLS_EN = {
    "calcolatore-subnet": ("IPv4 Subnet & CIDR Calculator", "Compute network, broadcast, netmask, wildcard, and usable host range offline in your browser."),
    "spiega-cron": ("Cron Expression Explainer + Next 5 Runs", "Decode any 5-field cron schedule, spot DOM+DOW OR traps, and preview the next 5 runs locally."),
    "calcolatore-chmod": ("Linux chmod Permissions Calculator", "Convert octal and rwx permissions (SUID, SGID, sticky bit) with security notes offline."),
    "decodifica-jwt": ("Offline JWT Decoder (No Upload)", "Inspect JWT header, payload, and expiration timestamps locally without sending tokens anywhere."),
    "timestamp-unix": ("Unix Epoch & Timestamp Converter", "Convert Unix timestamps (seconds or milliseconds) to UTC and local browser time offline."),
    "dns-lookup": ("DNS Lookup Reference (DoH)", "Inspect A, AAAA, MX, TXT, and NS records with clear diagnostics."),
    "password-compromessa": ("Password Breach Check (k-Anonymity)", "Verify password exposure using SHA-1 k-anonymity without sending the plaintext password."),
    "calcolatore-zfs": ("ZFS RAIDZ & Mirror Capacity Calculator", "Compute raw TB, parity overhead, usable TiB, 80% CoW ceiling, and ashift=12 recommendations."),
    "calcolatore-vram-llm": ("Local LLM VRAM and Speed Calculator", "Model, quantization and machine: whether it fits in memory, where weights and KV cache go (GPU, RAM or SSD), the tokens-per-second ceiling and the engines that run it."),
    "linter-docker-compose": ("Docker Compose Security Quick-Linter", "Audit docker-compose.yml offline for :latest tags, privileged mode, docker.sock mounts, and missing limits."),
    "decoder-certificato-pem": ("PEM & X.509 ASN.1 Certificate Decoder", "Validate PEM envelopes and decode X.509 Subject, Issuer, validity dates, and SANs 100% offline."),
    "calcolatore-rinnovo-47-giorni": ("47-Day TLS Renewal Calculator (SC-081v3)", "Plan exact certificate renewal windows under the CA/B Forum SC-081v3 200d -> 100d -> 47d schedule."),
    "verifica-ca-p256-chrome": ("Chrome P-256 CA Checker (15 March 2027)", "Paste your site's chain: it tells you whether Chrome blocks it from 15 March 2027 because a CA has an ECDSA P-256 key. Runs in the browser, no upload."),
    "validatore-hostname-san": ("RFC 6125 Hostname & SAN Wildcard Tester", "Test TLS wildcard and SAN hostname matching rules offline with zero network calls."),
    "acme-dns-01": ("ACME DNS-01 Challenge Helper", "Build exact _acme-challenge TXT record names and verification commands offline."),
    "verifica-spf-dmarc": ("SPF (10-Lookup) & DMARC Inspector", "Audit SPF records against the RFC 7208 10-DNS-lookup limit and check DMARC policy enforcement offline."),
    "verifica-csp": ("Content-Security-Policy (CSP) Grader", "Grade CSP headers from A+ to F offline, flagging unsafe-inline, unsafe-eval, and missing directives."),
    "audit-bash": ("Bash Safety Quick-Check (Offline)", "Audit Bash one-liners and scripts offline for curl|sh, destructive rm, reverse shells, fork bombs, and risky flags."),
    "verifica-caa-mta-sts": ("DNS CAA & MTA-STS Inspector / Generator", "Generate and validate RFC 8659 CAA records and RFC 8461 MTA-STS policies 100% offline."),
    "tester-regex": ("Offline Regex Tester with ReDoS Guard", "Test JavaScript regular expressions locally with match indexes, capture groups, and nested-quantifier ReDoS detection."),
    "prompt-injection-guard": ("Prompt Injection Guard (OWASP LLM01)", "Classify IT/EN prompt injection payloads across OWASP LLM01/LLM07 classes 100% offline."),
    "verifica-eol-lts": ("LTS & EOL Lifecycle Checker (Airlock)", "Check end-of-life dates for Debian, Ubuntu, Proxmox VE, PostgreSQL, OpenSSL, Nginx, and Caddy offline."),
    "verifica-header-http": ("HTTP Security Headers Inspector (Offline)", "Audit curl -sI headers offline for HSTS, CSP, X-Frame-Options, X-Content-Type-Options, and Referrer-Policy."),
    "verifica-systemd": ("Systemd Unit Security Linter (Offline)", "Audit systemd [Service] units offline for NoNewPrivileges, ProtectSystem, PrivateTmp, and non-root execution."),
    "validatore-json": ("Offline JSON Validator & Inspector", "Validate and inspect JSON payloads locally with zero upload: structure, key count, and syntax errors."),
    "calcolatore-ipv6": ("IPv6 Validator & RFC 5952 Compressor", "Expand, compress to canonical RFC 5952 notation, and classify IPv6 prefixes offline."),
    "codici-stato-http": ("HTTP & Cloudflare 52x Status Code Reference", "Decode HTTP status codes and Cloudflare 520..526 edge errors offline with recommended fixes."),
    "calcolatore-trasferimento": ("Bandwidth & Data Transfer Time Calculator", "Compute real transfer times (GB/TB over Mbps/Gbps) accounting for TCP/TLS overhead offline."),
}


def build_tools(db, entries, site) -> list:
    """Render /tools/ (IT) + /en/tools/ (EN) with bi-directional hreflang."""
    by_id = {e["id"]: e for e in entries}
    urls = [f"{site}/tools/", f"{site}/en/tools/"]
    for t in TOOLS:
        for r in t["related"]:
            assert any(e["slug"] == r for e in entries), f"tools: unknown slug {r}"
    for t in TOOLS:
        it_url = f"{site}/tools/{t['slug']}/"
        en_url = f"{site}/en/tools/{t['slug']}/"
        hreflang = (
            f'<link rel="alternate" hreflang="it" href="{it_url}">\n'
            f'<link rel="alternate" hreflang="en" href="{en_url}">\n'
            f'<link rel="alternate" hreflang="x-default" href="{it_url}">\n'
        )
        related = "".join(
            f'<li><a href="../../q/{r}/">{html.escape(next(e["question"] for e in entries if e["slug"] == r))}</a></li>'
            for r in t["related"]
        )
        examples = "".join(
            f'<button type="button" class="ex" data-v="{html.escape(x)}" title="{html.escape(x)}">{html.escape(x if len(x) < 28 else x[:25] + "…")}</button>'
            for x in t.get("examples", [])
        )
        jsonld = [
            {
                "@context": "https://schema.org",
                "@type": "WebApplication",
                "name": t["title"],
                "url": it_url,
                "inLanguage": "it",
                "applicationCategory": "DeveloperApplication",
                "operatingSystem": "Any (browser)",
                "description": t["tagline"],
                "offers": {"@type": "Offer", "price": "0", "priceCurrency": "EUR"},
            },
            {
                "@context": "https://schema.org",
                "@type": "BreadcrumbList",
                "itemListElement": [
                    {"@type": "ListItem", "position": 1, "name": "FabGPT-FAQ", "item": f"{site}/"},
                    {"@type": "ListItem", "position": 2, "name": "Tools", "item": f"{site}/tools/"},
                    {"@type": "ListItem", "position": 3, "name": t["title"], "item": it_url},
                ],
            },
        ]
        page = path_head(
            title=html.escape(t["title"]),
            description=html.escape(t["tagline"]),
            canonical=it_url,
            site=site,
            base="../../",
            extra_head=hreflang,
            jsonld=json.dumps(jsonld, ensure_ascii=False),
        )
        if "custom_html" in t:
            intro = html.escape(t["tagline"])
            body = t["custom_html"]
            tjs_tag = '<script src="../../tools.js"></script>\n' if t.get("needs_tools_js") else ""
            script = tjs_tag + "<script>\n" + t["custom_js"] + "\n</script>"
        else:
            intro = html.escape(t["tagline"]) + " Tutto gira in locale: <b>nessun dato lascia il browser</b>."
            body = f"""<div class="tool-box">
  <input id="tool-in" type="text" placeholder="{html.escape(t["placeholder"])}" autocomplete="off" spellcheck="false" aria-label="Input dello strumento">
  <div class="tool-ex">{examples}</div>
  <div id="tool-out" class="tool-out" aria-live="polite"><p class="tool-empty">Il risultato appare qui, calcolato in locale: digita o tocca un esempio.</p></div>
</div>"""
            script = f"""<script src="../../tools.js"></script>
<script>
{TOOL_MD_RENDERER}
(function () {{
  var input = document.getElementById('tool-in');
  var out = document.getElementById('tool-out');
  var TOOL_LANG = 'it';
  var FN = '{t["fn"]}';
  function run() {{
    var v = input.value.trim();
    if (!v) {{ out.innerHTML = '<p class="tool-empty">Il risultato appare qui, calcolato in locale: digita o tocca un esempio.</p>'; return; }}
    var md = null;
    try {{
      if (FN === 'subnet') {{
        var m = v.match(/^(\\d{{1,3}}(?:\\.\\d{{1,3}}){{3}})\\/(\\d{{1,2}})$/);
        if (m) {{ var i = FabTools.subnetInfo(m[1], +m[2]); md = i && FabTools.subnetMd(i); }}
      }} else if (FN === 'cron') md = FabTools.explainCron(v);
      else if (FN === 'chmod') md = FabTools.explainChmod(v);
      else if (FN === 'jwt') md = FabTools.decodeJwt(v);
      else if (FN === 'epoch') md = FabTools.explainEpoch(v);
      else if (FN === 'spf_dmarc' || FN === 'csp' || FN === 'detect') {{ var hit = FabTools.detect(v, {{ lang: TOOL_LANG }}); md = hit && hit.answer; }}
      else if (FN === 'bash_safety') {{ var q = /^(?:bash\\s+(?:check|audit|scan)|(?:check|audit)\\s+bash)\\s+/i.test(v) ? v : ('bash check ' + v); var hb = FabTools.detect(q, {{ lang: TOOL_LANG }}); md = hb && hb.answer; }}
    }} catch (e) {{ md = null; }}
    var sensitive = (FN === 'jwt' || FN === 'bash_safety');
    out.innerHTML = md
      ? renderToolCard(md) + '<div class="tool-out-actions"><button type="button" class="tool-copy-btn">Copia risultato</button>' + (sensitive ? '' : '<button type="button" class="tool-share-btn">Condividi link</button>') + '</div>'
      : '<p style="color:var(--text-dim)">Input non riconosciuto: prova uno degli esempi qui sopra.</p>';
    if (md && !sensitive) {{ try {{ history.replaceState(null, '', '#q=' + encodeURIComponent(v)); }} catch (_) {{}} }}
  }}
  input.addEventListener('input', run);
  document.querySelectorAll('.tool-ex .ex').forEach(function (b) {{
    b.addEventListener('click', function () {{ input.value = b.getAttribute('data-v'); run(); input.focus(); }});
  }});
  if (location.hash.indexOf('#q=') === 0) {{
    try {{ input.value = decodeURIComponent(location.hash.slice(3)); run(); }} catch (_) {{}}
  }}
}})();
</script>"""
        page += f"""<nav class="crumbs" aria-label="Percorso"><a href="../../">FabGPT-FAQ</a> › <a href="../">Tools</a> › <span>{html.escape(t["title"])}</span></nav>
<h1>{icon(t["icon"], 20)} {html.escape(t["title"])}</h1>
<p class="intro">{intro}</p>
{body}
<div class="related"><h2>Guide correlate</h2><ul>{related}</ul></div>
<a class="ask" href="../../">{icon("chat")} Chiedi in chat</a>
<style>
  .tool-box {{ border: 1px solid var(--border); border-radius: var(--r-md); background: var(--bg-raised); box-shadow: var(--elev); padding: 16px; }}
  .tool-box input {{ width: 100%; box-sizing: border-box; font-family: ui-monospace, SFMono-Regular, Menlo, monospace; font-size: 16px; padding: 10px 12px; border: 1px solid var(--border); border-radius: var(--r-sm); background: var(--bg); color: var(--text); transition: border-color var(--t), box-shadow var(--t); }}
  .tool-box input:focus {{ outline: none; border-color: var(--accent); box-shadow: var(--ring); }}
  .tool-ex {{ margin-top: 10px; display: flex; flex-wrap: wrap; gap: 6px; }}
  .tool-ex .ex {{ font-family: ui-monospace, Menlo, monospace; font-size: 12px; padding: 4px 10px; border: 1px solid var(--border); border-radius: 999px; background: var(--bg); color: var(--text-dim); cursor: pointer; }}
  .tool-ex .ex:hover {{ border-color: var(--accent); color: var(--text); }}
  .tool-out {{ margin-top: 14px; font-size: 14.5px; line-height: 1.55; }}
  .tool-out:empty {{ display: none; }}
  .tool-out code {{ background: var(--code-bg); border-radius: 5px; padding: 1px 5px; font-family: ui-monospace, Menlo, monospace; font-size: .9em; }}
  .tool-out pre {{ background: var(--code-bg); border-radius: 8px; padding: 10px 12px; overflow-x: auto; }}
  .tool-out ul {{ padding-left: 20px; }}
  .related {{ margin-top: 28px; border-top: 1px solid var(--border); padding-top: 16px; }}
  .related h2 {{ font-size: 16px; margin-bottom: 10px; }}
  .related a {{ color: var(--link); text-decoration: none; }}
  .related a:hover {{ text-decoration: underline; }}
  .tool-box select, .tool-box button.ask {{ font-family: inherit; font-size: 14px; padding: 8px 14px; border: 1px solid var(--border); border-radius: 8px; background: var(--bg); color: var(--text); cursor: pointer; }}
  .tool-box button.ask {{ background: var(--accent); color: var(--accent-text); border-color: var(--accent); font-weight: 600; }}
  .tool-privacy {{ font-size: 12.5px; color: var(--text-dim); margin: 10px 0 0; }}
  .tool-privacy code {{ background: var(--code-bg); border-radius: 4px; padding: 0 4px; }}
  .tool-out h3 {{ font-size: 15px; margin: 14px 0 6px; }}
  .tool-out table {{ border-collapse: collapse; width: 100%; font-size: 13.5px; }}
  .tool-out th, .tool-out td {{ text-align: left; padding: 5px 8px; border-bottom: 1px solid var(--border); overflow-wrap: anywhere; }}
  .dns-ok {{ color: var(--accent); font-weight: 600; }}
  .dns-diff {{ font-weight: 600; }}
</style>
{script}
<script src="../../pdf-export.js" defer></script>
"""
        page += close_page("../../")
        d = ROOT / "tools" / t["slug"]
        d.mkdir(parents=True, exist_ok=True)
        (d / "index.html").write_text(page, encoding="utf-8")
        urls.append(it_url)

        # English counterpart /en/tools/<slug>/ (100% air-gapped, hreflang linked)
        en_title, en_tag = TOOLS_EN.get(t["slug"], (t["title"], t["tagline"]))
        en_related = "".join(
            f'<li><a href="../../../q/{r}/">{html.escape(next(e["question"] for e in entries if e["slug"] == r))}</a></li>'
            for r in t["related"]
        )
        en_jsonld = [
            {
                "@context": "https://schema.org",
                "@type": "WebApplication",
                "name": en_title,
                "url": en_url,
                "inLanguage": "en",
                "applicationCategory": "DeveloperApplication",
                "operatingSystem": "Any (browser)",
                "description": en_tag,
                "offers": {"@type": "Offer", "price": "0", "priceCurrency": "EUR"},
            },
            {
                "@context": "https://schema.org",
                "@type": "BreadcrumbList",
                "itemListElement": [
                    {"@type": "ListItem", "position": 1, "name": "FabGPT-FAQ", "item": f"{site}/?lang=en"},
                    {"@type": "ListItem", "position": 2, "name": "Tools", "item": f"{site}/en/tools/"},
                    {"@type": "ListItem", "position": 3, "name": en_title, "item": en_url},
                ],
            },
        ]
        en_page = path_head(
            title=html.escape(en_title),
            description=html.escape(en_tag),
            canonical=en_url,
            site=site,
            base="../../../",
            lang="en",
            extra_head=hreflang,
            jsonld=json.dumps(en_jsonld, ensure_ascii=False),
        )
        en_custom_pairs = [
            # Generic tool copy
            ("Il risultato appare qui, calcolato in locale: digita o tocca un esempio.", "Result appears here, computed locally: type or click an example."),
            ('aria-label="Input dello strumento"', 'aria-label="Tool input"'),
            ("Copia risultato", "Copy result"),
            ("Condividi link", "Share link"),
            ("Carica certificato di esempio", "Load sample certificate"),
            ("Prova esempio (password123)", "Try sample (password123)"),
            ("I due resolver rispondono allo stesso modo.", "Both resolvers return the same answer."),
            ("Risposte diverse: propagazione in corso, oppure split DNS / geo-DNS.", "Different answers: DNS propagation in progress, or split/geo-DNS."),
            ("Punteggio sicurezza Compose:", "Compose security score:"),
            ("rilievi)", "findings)"),
            ("Nessun problema rilevato sui 9 controlli di sicurezza.", "No issues found across all 9 security checks."),
            ("Busta PEM valida:", "Valid PEM envelope:"),
            ("blocco/i rilevati.", "block(s) found."),
            ("Errore PEM:", "PEM error:"),
            ("Giorni rimanenti:", "Days remaining:"),
            ("Rinnova entro il", "Renew by"),
            ("Certificato SCADUTO", "Certificate EXPIRED"),
            ("Coperti", "Matched"),
            ("hostname secondo RFC 6125", "hostnames per RFC 6125"),
            ("Record DNS-01 pronto (RFC 8555)", "DNS-01 record ready (RFC 8555)"),
            ("usabili (", "usable ("),
            # Phase C flagship tools (subnet, cron, regex, jwt, csp, pem chain)
            ("Rete / CIDR", "Network / CIDR"),
            ("Dividi in sottoreti", "Split into subnets"),
            ("Nessuna divisione", "No split"),
            ("Verifica appartenenza IP", "Check IP membership"),
            ("es. 192.168.1.42", "e.g. 192.168.1.42"),
            ("Rete / Broadcast", "Network / Broadcast"),
            ("Maschera / Wildcard", "Mask / Wildcard"),
            ("Host usabili", "Usable hosts"),
            ("Rete (binario)", "Network (binary)"),
            ("Maschera (binario)", "Mask (binary)"),
            ("appartiene", "belongs"),
            ("NON appartiene", "does NOT belong"),
            ("Sottorete", "Subnet"),
            ("Range host", "Host range"),
            ("sottoreti)", "subnets)"),
            ("host usabili", "usable hosts"),
            ("Espressione cron", "Cron expression"),
            ("Fuso orario", "Timezone"),
            ("Ora locale", "Local time"),
            ("0 3 1 * 1 (trappola OR)", "0 3 1 * 1 (OR trap)"),
            ("Trappola cron:", "Cron trap:"),
            ("giorno del mese e giorno della settimana insieme sono in <b>OR</b>, non in AND (gira se almeno uno combacia).", "day-of-month and day-of-week together are combined with <b>OR</b>, not AND (runs if either matches)."),
            ("Giorni attivi questo mese", "Active days this month"),
            ("Pattern regex", "Regex pattern"),
            ("Testo di prova", "Test text"),
            ("Sostituzione (opzionale, es. [$1])", "Replacement (optional, e.g. [$1])"),
            ("Lascia vuoto per sola ricerca", "Leave empty for match only"),
            ("Evidenziazione nel testo", "Match highlighting"),
            ("Anteprima sostituzione", "Replacement preview"),
            ("trovati", "found"),
            ("Indice", "Index"),
            ("Gruppi", "Groups"),
            ("Email + gruppi", "Email + groups"),
            ("Test ReDoS Guard", "ReDoS Guard test"),
            ("Token JWT", "JWT Token"),
            ("Timeline claim temporali", "Temporal claims timeline"),
            ("Emesso (<code>iat</code>)", "Issued (<code>iat</code>)"),
            ("Valido da (<code>nbf</code>)", "Not before (<code>nbf</code>)"),
            ("Scadenza (<code>exp</code>)", "Expires (<code>exp</code>)"),
            ("Token SCADUTO", "Token EXPIRED"),
            ("Token strutturalmente valido", "Structurally valid token"),
            ("alg: none (vulnerabile)", "alg: none (vulnerable)"),
            ("Con iat / nbf / exp scaduto", "With expired iat / nbf / exp"),
            ("Header Content-Security-Policy", "Content-Security-Policy Header"),
            ("Direttiva", "Directive"),
            ("Sorgenti", "Sources"),
            ("Note CSP3", "CSP3 Notes"),
            ("Non eredita da default-src", "Does not inherit from default-src"),
            ("Policy Strict CSP suggerita", "Suggested Strict CSP policy"),
            ("Voto CSP:", "CSP Grade:"),
            ("direttive", "directives"),
            ("Con unsafe-inline", "With unsafe-inline"),
            ("Policy debole (*)", "Weak policy (*)"),
            ("Ordine chain", "Chain order"),
            ("certificati):", "certificates):"),
            ("CORRETTO (Leaf -> Intermediate)", "VALID (Leaf -> Intermediate)"),
            ("NON ORDINATA / INCOMPLETA", "UNORDERED / INCOMPLETE"),
            ("Incolla un token JWT per decodificare header, payload e timeline.", "Paste a JWT token to decode its header, payload, and timeline."),
            ("Incolla una Content-Security-Policy per analizzarla direttiva per direttiva.", "Paste a Content-Security-Policy to inspect it directive by directive."),
            ("Input non riconosciuto: prova uno degli esempi qui sopra.", "Unrecognized input: try one of the examples above."),
            # acme-dns-01
            ('placeholder="esempio.it"', 'placeholder="example.com"'),
            ('aria-label="Dominio"', 'aria-label="Domain"'),
            ('placeholder="Token ACME (16-200 caratteri base64url)"', 'placeholder="ACME token (16-200 base64url chars)"'),
            ('aria-label="Token ACME"', 'aria-label="ACME Token"'),
            ("Genera chiave RSA-2048 di prova (locale)", "Generate local test RSA-2048 key"),
            ("Thumbprint JWK (RFC 7638) e digest", "JWK thumbprint (RFC 7638) and"),
            ("calcolati con", "computed with local"),
            ("locale: nessuna chiave lascia il browser.", ": no key leaves your browser."),
            ("Incolla il JWK pubblico dell'account ACME o genera una chiave di prova per vedere il record TXT.", "Paste the ACME account public JWK or generate a test key to compute the TXT record."),
            # calcolatore-rinnovo-47-giorni
            ("Data scadenza certificato (notAfter)", "Certificate expiry date (notAfter)"),
            ("Anticipo rinnovo (giorni)", "Renewal lead time (days)"),
            ("Calcolo 100% locale secondo la tabella ufficiale", "100% local calculation per official"),
            ("(200g dal 2026-03-15, 100g dal 2027-03-15, 47g dal 2029-03-15).", "(200d from 2026-03-15, 100d from 2027-03-15, 47d from 2029-03-15)."),
            ("Seleziona la data di scadenza del certificato per calcolare la finestra di rinnovo e la prontezza 47 giorni.", "Select the certificate expiry date to calculate the renewal window and 47-day readiness."),
            # calcolatore-vram-llm (the result text comes from FabTools.LLM_TXT, already in both languages)
            ('Modello<br><select id="llm-model"', 'Model<br><select id="llm-model"'),
            ('Variante<br><select id="llm-var"', 'Variant<br><select id="llm-var"'),
            ("Contesto (token)<br>", "Context (tokens)<br>"),
            ('Macchina<br><select id="llm-mach"', 'Machine<br><select id="llm-mach"'),
            ('Memoria<br><select id="llm-mem"', 'Memory<br><select id="llm-mem"'),
            ("Tipo di macchina<br>", "Machine type<br>"),
            ('<option value="mac">Mac (memoria unificata)</option><option value="uni">Altra memoria unificata</option><option value="gpu">GPU con RAM di sistema</option>',
             '<option value="mac">Mac (unified memory)</option><option value="uni">Other unified memory</option><option value="gpu">GPU with system RAM</option>'),
            ("Memoria GPU o unificata (GB)<br>", "GPU or unified memory (GB)<br>"),
            ("Banda di memoria (GB/s)<br>", "Memory bandwidth (GB/s)<br>"),
            ("RAM di sistema (GB)<br>", "System RAM (GB)<br>"),
            ("Banda della RAM (GB/s)<br>", "RAM bandwidth (GB/s)<br>"),
            ("Lettura SSD (GB/s)<br>", "SSD read (GB/s)<br>"),
            ("I pesi sono i byte dei file GGUF e safetensors, letti da Hugging Face a un commit fissato; la KV cache viene dal config.json del modello. Il calcolo gira <b>100% nel browser</b>.",
             "The weights are the bytes of the GGUF and safetensors files, read from Hugging Face at a pinned commit; the KV cache comes from the model's config.json. The calculation runs <b>100% in the browser</b>."),
            ("Scegli modello e macchina: il calcolo appare qui.", "Pick a model and a machine: the result appears here."),
            ("Modello non in catalogo? Incolla il suo config.json", "Model not in the catalog? Paste its config.json"),
            ('aria-label="config.json del modello"', 'aria-label="The model\'s config.json"'),
            ("<h2>I cinque modi di caricare un modello</h2>", "<h2>Five ways to load a model</h2>"),
            ("<b>Tutto in memoria.</b> Pesi e KV cache stanno nella VRAM della GPU o nella memoria unificata del Mac. È il modo più veloce (llama.cpp con <code>-ngl all</code>, mlx-lm, Splash).",
             "<b>All in memory.</b> Weights and KV cache sit in the GPU's VRAM or in the Mac's unified memory. It is the fastest way (llama.cpp with <code>-ngl all</code>, mlx-lm, Splash)."),
            ("<b>Layer divisi tra GPU e RAM.</b> Una parte dei layer resta in GPU, il resto in RAM e lo calcola la CPU (llama.cpp con <code>-ngl N</code>).",
             "<b>Layers split between GPU and RAM.</b> Some layers stay on the GPU, the rest sit in RAM and the CPU computes them (llama.cpp with <code>-ngl N</code>)."),
            ("<b>Esperti in RAM.</b> In un modello MoE ogni token usa pochi esperti: attenzione e parti dense restano in GPU, gli esperti vanno in RAM (llama.cpp con <code>--n-cpu-moe N</code>, Strata).",
             "<b>Experts in RAM.</b> In a MoE model each token uses a few experts: attention and the dense parts stay on the GPU, the experts go to RAM (llama.cpp with <code>--n-cpu-moe N</code>, Strata)."),
            ("<b>Esperti letti dall'SSD.</b> Gli esperti che non entrano in memoria si leggono dal disco quando servono (colibri; SGLang con <code>--load-format expert_pack</code>, per ora nel ramo di sviluppo).",
             "<b>Experts read from the SSD.</b> The experts that do not fit in memory are read from the disk when needed (colibri; SGLang with <code>--load-format expert_pack</code>, for now in its development branch)."),
            ("<b>mmap.</b> Il file del modello è mappato in memoria e il sistema legge dal disco le pagine che mancano (llama.cpp con <code>--load-mode mmap</code>). Funziona quasi sempre ed è il modo più lento.",
             "<b>mmap.</b> The model file is mapped into memory and the system reads the missing pages from the disk (llama.cpp with <code>--load-mode mmap</code>). It almost always works and it is the slowest way."),
            ("<h2>La KV cache, esatta</h2>", "<h2>The exact KV cache</h2>"),
            ("La KV cache si calcola dal <code>config.json</code> del modello, layer per layer. Attenzione GQA: 2 × teste KV × dimensione della testa × byte per valore, per ogni token e ogni layer. Finestra scorrevole: lo stesso, ma al massimo per i token della finestra. MLA (DeepSeek, Kimi, GLM-4.7-Flash): un latente condiviso di <code>kv_lora_rank + qk_rope_head_dim</code> valori per token e layer. Attenzione lineare (Qwen3-Next, Qwen3.5, Qwen3.6, Qwen3.8): uno stato fisso per sequenza, che non cresce con il contesto. Un'architettura con una cache che il calcolatore non sa contare viene rifiutata, non stimata.",
             "The KV cache comes from the model's <code>config.json</code>, layer by layer. GQA attention: 2 × KV heads × head size × bytes per value, for every token and every layer. Sliding window: the same, but at most for the tokens of the window. MLA (DeepSeek, Kimi, GLM-4.7-Flash): a shared latent of <code>kv_lora_rank + qk_rope_head_dim</code> values per token and layer. Linear attention (Qwen3-Next, Qwen3.5, Qwen3.6, Qwen3.8): a fixed state per sequence that does not grow with the context. An architecture with a cache the calculator cannot count is refused, not estimated."),
            ("<h2>Il tetto di velocità</h2>", "<h2>The speed ceiling</h2>"),
            ("Per generare un token il modello legge una volta i pesi attivi e tutta la KV cache. Il tempo minimo è la somma, per GPU, RAM e SSD, dei byte letti lì divisi per la loro banda; il tetto in token al secondo è l'inverso. In un MoE i pesi attivi sono le parti dense più la quota di esperti che un token usa. Con le misure pubblicate da Splash su un M5 Pro (307 GB/s), pesi UD-Q4_K_M e un prompt breve: per Qwen3.8-27B il tetto è 18,7 tok/s e llama.cpp misura 16; per Qwen3.6-35B-A3B il tetto è 94 tok/s e llama.cpp misura 69. La decodifica speculativa supera il tetto perché verifica più token con una sola lettura dei pesi: Splash misura 74 e 175, llama.cpp con MTP 27 sul 27B.",
             "To generate a token the model reads the active weights and the whole KV cache once. The minimum time is the sum, over GPU, RAM and SSD, of the bytes read there divided by their bandwidth; the ceiling in tokens per second is its inverse. In a MoE the active weights are the dense parts plus the share of experts a token uses. Against the measurements Splash published on an M5 Pro (307 GB/s), UD-Q4_K_M weights and a short prompt: for Qwen3.8-27B the ceiling is 18.7 tok/s and llama.cpp measures 16; for Qwen3.6-35B-A3B the ceiling is 94 tok/s and llama.cpp measures 69. Speculative decoding exceeds the ceiling because it checks several tokens with one read of the weights: Splash measures 74 and 175, llama.cpp with MTP 27 on the 27B."),
            ("<h2>KV cache su SSD</h2>", "<h2>KV cache on SSD</h2>"),
            ("Salvare la KV cache su SSD (LMCache, Splash con <code>--max-cache-disk</code>, llama.cpp con <code>--slot-save-path</code>) serve a riusare un prompt già letto, non a generare con un contesto più grande della memoria: durante la generazione ogni token rilegge tutta la cache.",
             "Saving the KV cache to SSD (LMCache, Splash with <code>--max-cache-disk</code>, llama.cpp with <code>--slot-save-path</code>) is for reusing a prompt already read, not for generating with a context larger than memory: while generating, every token reads the whole cache again."),
            ("Il tetto non conta il calcolo, i trasferimenti PCIe, i buffer del motore né la decodifica speculativa. Con gli esperti in RAM o su SSD assume che un token legga da ogni posto la quota di esperti salvata lì; una cache di esperti che impara (Strata, SGLang) fa meglio. Splash richiede un Mac M3 o successivo con macOS 26.4. Il catalogo ha solo modelli di cui il calcolatore conta la cache esatta e varianti di cui sono stati letti i file; per gli altri c'è il config.json.",
             "The ceiling counts no compute, no PCIe transfers, no engine buffers and no speculative decoding. With experts in RAM or on SSD it assumes a token reads from each place the share of experts stored there; an expert cache that learns (Strata, SGLang) does better. Splash needs a Mac with M3 or later and macOS 26.4. The catalog has only models whose exact cache the calculator counts and variants whose files were read; for the others there is the config.json."),
            ("<h2>Non ancora nel catalogo</h2>", "<h2>Not in the catalog yet</h2>"),
            # calcolatore-zfs
            ("Dischi nel vdev", "Disks per vdev"),
            ("Taglia disco (TB)", "Disk size (TB)"),
            ("Topologia", "Topology"),
            ("RAIDZ1 (1 parita)", "RAIDZ1 (1 parity)"),
            ("RAIDZ2 (2 parita)", "RAIDZ2 (2 parity)"),
            ("RAIDZ3 (3 parita)", "RAIDZ3 (3 parity)"),
            ("Stripe (0 ridondanza)", "Stripe (0 redundancy)"),
            ("RAM host (GB)", "Host RAM (GB)"),
            # decoder-certificato-pem
            ("Incolla qui uno o più blocchi PEM (BEGIN CERTIFICATE ... END CERTIFICATE)", "Paste one or more PEM blocks here (BEGIN CERTIFICATE ... END CERTIFICATE)"),
            ('aria-label="Certificato PEM"', 'aria-label="PEM Certificate"'),
            ("Parsing ASN.1 DER + Web Crypto SHA-256 eseguiti", "ASN.1 DER parsing + Web Crypto SHA-256 run"),
            (": nessun certificato o chiave lascia il dispositivo.", ": no certificate or key leaves your device."),
            ("Incolla un certificato PEM o una chain per validare la busta e ispezionare campi, SAN e scadenza.", "Paste a PEM certificate or chain to validate the envelope and inspect fields, SANs, and expiry."),
            ('Regola Chrome del 15 marzo 2027: <a href="../verifica-ca-p256-chrome/">controlla se la chain ha una CA con chiave P-256</a>.', 'Chrome\'s 15 March 2027 rule: <a href="../verifica-ca-p256-chrome/">check whether the chain has a CA with a P-256 key</a>.'),
            # verifica-ca-p256-chrome
            ("Incolla la chain PEM del sito (certificato e CA intermedie), per esempio l'output di openssl s_client -showcerts", "Paste the site's PEM chain (certificate and intermediate CAs), for example the output of openssl s_client -showcerts"),
            ('aria-label="Chain PEM da verificare"', 'aria-label="PEM chain to check"'),
            ("Esempio colpito: WE1 (Cloudflare)", "Affected example: WE1 (Cloudflare)"),
            ("Esempio non colpito: YE1 (Let's Encrypt)", "Unaffected example: YE1 (Let's Encrypt)"),
            ("Per prendere la chain: <code>openssl s_client -connect tuosito.it:443 -servername tuosito.it -showcerts &lt;/dev/null</code>. L'analisi gira <b>100% nel browser</b>: nessun certificato lascia il dispositivo.",
             "To get the chain: <code>openssl s_client -connect example.com:443 -servername example.com -showcerts &lt;/dev/null</code>. The check runs <b>100% in the browser</b>: no certificate leaves your device."),
            ("Incolla una chain per sapere se Chrome la bloccherà dal 15 marzo 2027.", "Paste a chain to see whether Chrome blocks it from 15 March 2027."),
            ("<h2>La regola di Chrome</h2>", "<h2>Chrome's rule</h2>"),
            ("Dal 15 marzo 2027, 00:00 UTC, Chrome smette di fidarsi delle CA con chiave ECDSA P-256 (annuncio di Google del 3 dicembre 2026): chi visita un sito la cui chain passa da una di queste CA vede un avviso a pagina intera. Conta la chiave di ogni CA della chain fino alla root del Chrome Root Store, anche per i certificati già emessi. Non conta la chiave del certificato del sito (leaf), e le CA private sono fuori dalla regola.",
             "From 15 March 2027, 00:00 UTC, Chrome stops trusting CAs with an ECDSA P-256 key (Google's announcement of 3 December 2026): visitors to a site whose chain goes through one of these CAs get a full-page warning. What counts is the key of every CA in the chain up to the Chrome Root Store root, for certificates already issued too. The site certificate's (leaf) key does not count, and private CAs are outside the rule."),
            ("<h2>Come decide lo strumento</h2>", "<h2>How the check decides</h2>"),
            ("Segue la chain per identificativo di chiave (AKI e SKI) e si ferma alla prima CA che è nel Chrome Root Store, come fa Chrome: un cross-certificate sopra quella root non conta. Una root che il server non invia la cerca nel Chrome Root Store ufficiale; un'intermedia mancante la cerca tra quelle che Chrome elenca e tra quelle lette da chain servite.",
             "It follows the chain by key identifier (AKI and SKI) and stops at the first CA that is in the Chrome Root Store, as Chrome does: a cross-certificate above that root does not count. A root the server does not send is looked up in the official Chrome Root Store; a missing intermediate is looked up among those Chrome lists and those read from served chains."),
            ("<h2>Limiti</h2>", "<h2>Limits</h2>"),
            ("Il confronto è per identificativo di chiave, non per firma: lo strumento non valida la chain, dice quali chiavi ci sono sopra il tuo certificato. Se il server manda chain diverse a client diversi (per esempio RSA ed ECDSA), controllale entrambe.",
             "Matching is by key identifier, not by signature: the check does not validate the chain, it tells you which keys sit above your certificate. If the server sends different chains to different clients (RSA and ECDSA, for example), check both."),
            # dns-lookup
            ('aria-label="Tipo di record"', 'aria-label="Record type"'),
            (">Interroga<", ">Query<"),
            ("Le query partono dal", "Queries run directly from"),
            ("tuo browser", "your browser"),
            ("verso", "to"),
            ("in DNS-over-HTTPS: questo sito non vede né registra nulla.", "over DNS-over-HTTPS: this site sees and logs nothing."),
            ("Record, TTL e confronto tra i due resolver appaiono qui.", "Records, TTL, and side-by-side resolver comparison appear here."),
            # linter-docker-compose
            ("Incolla qui il tuo docker-compose.yml...", "Paste your docker-compose.yml here..."),
            ('aria-label="Contenuto docker-compose.yml"', 'aria-label="docker-compose.yml content"'),
            ("Carica esempio vulnerabile", "Load vulnerable example"),
            ("Incolla un file Compose o carica l'esempio per avviare l'audit locale.", "Paste a Compose file or load the sample to run the local security audit."),
            ("Incolla un file Compose o carica l\\'esempio per avviare l\\'audit locale.", "Paste a Compose file or load the sample to run the local security audit."),
            # password-compromessa
            ('placeholder="La password da verificare"', 'placeholder="Password to check"'),
            ('aria-label="Password da verificare"', 'aria-label="Password to check"'),
            (">Verifica<", ">Check<"),
            ("Come funziona (k-anonymity): il browser calcola l'hash SHA-1 in locale e invia a", "How it works (k-anonymity): your browser hashes SHA-1 locally and sends to"),
            ("solo i primi 5 caratteri", "only the first 5 characters"),
            ("Il verdetto appare qui: la password non lascia mai questo browser.", "The verdict appears here: your password never leaves this browser."),
            # validatore-hostname-san
            ("SAN del certificato (uno per riga o separati da virgola)", "Certificate SANs (one per line or comma-separated)"),
            ("Hostname / IP da testare (separati da virgola o spazio)", "Hostnames / IPs to test (comma or space-separated)"),
            ("Regole", "Rules"),
            ("client-side: il wildcard copre una sola label a sinistra (", "client-side: wildcards match a single leftmost label ("),
            ("non è coperto da", "is not matched by"),
            (") e gli IP richiedono SAN di tipo IP.", ") and IPs require IP-type SANs."),
            ("NON COPERTO", "NOT MATCHED"),
            ("COPERTO", "MATCHED"),
        ]
        en_body = body
        en_script = (
            script
            .replace('src="../../tools.js"', 'src="../../../tools.js"')
            .replace("var TOOL_LANG = 'it';", "var TOOL_LANG = 'en';")
        )
        for it_s, en_s in en_custom_pairs:
            en_body = en_body.replace(it_s, en_s)
            en_script = en_script.replace(it_s, en_s)
        en_intro = html.escape(en_tag) + (" Everything runs locally: <b>no data leaves your browser</b>." if "custom_html" not in t else "")
        en_page += f"""<nav class="crumbs" aria-label="Breadcrumb"><a href="../../../?lang=en">FabGPT-FAQ</a> › <a href="../">Tools</a> › <span>{html.escape(en_title)}</span></nav>
<h1>{icon(t["icon"], 20)} {html.escape(en_title)}</h1>
<p class="intro">{en_intro}</p>
{en_body}
<div class="related"><h2>Related guides (IT)</h2><ul>{en_related}</ul></div>
<a class="ask" href="../../../?lang=en">{icon("chat")} Ask in chat</a>
<style>
  .tool-box {{ border: 1px solid var(--border); border-radius: var(--r-md); background: var(--bg-raised); box-shadow: var(--elev); padding: 16px; }}
  .tool-box input {{ width: 100%; box-sizing: border-box; font-family: ui-monospace, SFMono-Regular, Menlo, monospace; font-size: 16px; padding: 10px 12px; border: 1px solid var(--border); border-radius: var(--r-sm); background: var(--bg); color: var(--text); transition: border-color var(--t), box-shadow var(--t); }}
  .tool-box input:focus {{ outline: none; border-color: var(--accent); box-shadow: var(--ring); }}
  .tool-ex {{ margin-top: 10px; display: flex; flex-wrap: wrap; gap: 6px; }}
  .tool-ex .ex {{ font-family: ui-monospace, Menlo, monospace; font-size: 12px; padding: 4px 10px; border: 1px solid var(--border); border-radius: 999px; background: var(--bg); color: var(--text-dim); cursor: pointer; }}
  .tool-ex .ex:hover {{ border-color: var(--accent); color: var(--text); }}
  .tool-out {{ margin-top: 14px; font-size: 14.5px; line-height: 1.55; }}
  .tool-out:empty {{ display: none; }}
  .tool-out code {{ background: var(--code-bg); border-radius: 5px; padding: 1px 5px; font-family: ui-monospace, Menlo, monospace; font-size: .9em; }}
  .tool-out pre {{ background: var(--code-bg); border-radius: 8px; padding: 10px 12px; overflow-x: auto; }}
  .tool-out ul {{ padding-left: 20px; }}
  .related {{ margin-top: 28px; border-top: 1px solid var(--border); padding-top: 16px; }}
  .related h2 {{ font-size: 16px; margin-bottom: 10px; }}
  .related a {{ color: var(--link); text-decoration: none; }}
  .related a:hover {{ text-decoration: underline; }}
  .tool-box select, .tool-box button.ask {{ font-family: inherit; font-size: 14px; padding: 8px 14px; border: 1px solid var(--border); border-radius: 8px; background: var(--bg); color: var(--text); cursor: pointer; }}
  .tool-box button.ask {{ background: var(--accent); color: var(--accent-text); border-color: var(--accent); font-weight: 600; }}
  .tool-privacy {{ font-size: 12.5px; color: var(--text-dim); margin: 10px 0 0; }}
  .tool-privacy code {{ background: var(--code-bg); border-radius: 4px; padding: 0 4px; }}
  .tool-out h3 {{ font-size: 15px; margin: 14px 0 6px; }}
  .tool-out table {{ border-collapse: collapse; width: 100%; font-size: 13.5px; }}
  .tool-out th, .tool-out td {{ text-align: left; padding: 5px 8px; border-bottom: 1px solid var(--border); overflow-wrap: anywhere; }}
  .dns-ok {{ color: var(--accent); font-weight: 600; }}
  .dns-diff {{ font-weight: 600; }}
</style>
{en_script}
<script src="../../../pdf-export.js" defer></script>
"""
        en_page += close_page("../../../")
        ed = ROOT / "en" / "tools" / t["slug"]
        ed.mkdir(parents=True, exist_ok=True)
        (ed / "index.html").write_text(en_page, encoding="utf-8")
        urls.append(en_url)

    # tools index (IT + EN): searchable landing page with category tabs and execution mode badges
    TOOL_CAT_MAP = {
        "calcolatore-subnet": ("net", "cidr ipv4 mask broadcast subnetting"),
        "calcolatore-ipv6": ("net", "ipv6 rfc5952 compress expand address"),
        "dns-lookup": ("net", "doh dns a aaaa mx txt ns cname cloudflare google"),
        "verifica-spf-dmarc": ("net", "email spf dmarc dkim txt record deliverability"),
        "verifica-caa-mta-sts": ("net", "dns caa mta-sts smtp tls mail"),
        "codici-stato-http": ("net", "http status 404 502 503 522 525 cloudflare"),
        "calcolatore-trasferimento": ("net", "bandwidth transfer speed mbps gbps backup"),
        "decoder-certificato-pem": ("pki", "x509 tls ssl certificate pem san expiry"),
        "verifica-ca-p256-chrome": ("pki", "chrome p-256 p256 ecdsa ca chain 2027 we1 root store"),
        "calcolatore-rinnovo-47-giorni": ("pki", "tls sc-081v3 ari renewal 47 days letsencrypt"),
        "validatore-hostname-san": ("pki", "wildcard san rfc6125 hostname certificate"),
        "acme-dns-01": ("pki", "acme dns-01 challenge txt letsencrypt rfc8555"),
        "verifica-csp": ("sec", "content-security-policy owasp agssh xss nonce"),
        "verifica-header-http": ("sec", "hsts x-frame-options referrer-policy security headers"),
        "password-compromessa": ("sec", "hibp pwned k-anonymity sha1 breach password"),
        "audit-bash": ("sec", "shell bash script curl pipe lint safety"),
        "linter-docker-compose": ("sec", "docker compose yaml privileged root container"),
        "verifica-systemd": ("sec", "systemd service unit hardening sandbox"),
        "prompt-injection-guard": ("sec", "llm owasp prompt injection ai jailbreak"),
        "decodifica-jwt": ("sec", "jwt token header payload base64 oauth"),
        "calcolatore-chmod": ("sec", "linux permissions chmod octal rwx umask"),
        "spiega-cron": ("sys", "crontab schedule timer unix job"),
        "timestamp-unix": ("sys", "epoch unix time iso8601 utc date"),
        "calcolatore-zfs": ("sys", "zfs raidz pool arc ram proxmox storage"),
        "calcolatore-vram-llm": ("sys", "vram ram gpu gguf mlx quantization llm kv cache moe offload ssd tok/s llama.cpp"),
        "tester-regex": ("sys", "regexp pattern match redos javascript"),
        "validatore-json": ("sys", "json lint format minify syntax"),
        "verifica-eol-lts": ("sys", "eol lts debian ubuntu python node lifecycle"),
    }
    TOOL_LIVE_SLUGS = {"dns-lookup", "password-compromessa"}
    TOOL_CATS_IT = [
        ("all", "Tutti"),
        ("net", "Rete & DNS"),
        ("pki", "TLS & PKI"),
        ("sec", "Sicurezza & Audit"),
        ("sys", "Sistema & Calc"),
    ]
    TOOL_CATS_EN = [
        ("all", "All"),
        ("net", "Network & DNS"),
        ("pki", "TLS & PKI"),
        ("sec", "Security & Audit"),
        ("sys", "System & Calc"),
    ]
    n_total = len(TOOLS)
    n_live = sum(1 for t in TOOLS if t["slug"] in TOOL_LIVE_SLUGS)
    n_offline = n_total - n_live

    def _render_tools_index(lang_code: str) -> str:
        is_en = lang_code == "en"
        cats = TOOL_CATS_EN if is_en else TOOL_CATS_IT
        cat_labels = dict(cats)
        cat_counts = {"all": n_total}
        for t in TOOLS:
            c = TOOL_CAT_MAP.get(t["slug"], ("sys", ""))[0]
            cat_counts[c] = cat_counts.get(c, 0) + 1

        tabs_html = "".join(
            f'<button type="button" class="tl-tab{" is-active" if cid == "all" else ""}" '
            f'role="tab" aria-selected="{"true" if cid == "all" else "false"}" data-cat="{cid}">'
            f'{html.escape(clbl)} <span class="tl-cnt">{cat_counts.get(cid, 0)}</span></button>'
            for cid, clbl in cats
        )

        card_items = []
        for t in TOOLS:
            slug = t["slug"]
            cat_id, extra_kw = TOOL_CAT_MAP.get(slug, ("sys", ""))
            is_live = slug in TOOL_LIVE_SLUGS
            mode_id = "live" if is_live else "offline"
            mode_lbl = "Live CORS" if is_live else ("100% Offline" if is_en else "100% Offline")
            title_txt = TOOLS_EN.get(slug, (t["title"], t["tagline"]))[0] if is_en else t["title"]
            tag_txt = TOOLS_EN.get(slug, (t["title"], t["tagline"]))[1] if is_en else t["tagline"]
            search_blob = f"{title_txt} {tag_txt} {slug.replace('-', ' ')} {extra_kw} {cat_labels.get(cat_id, '')} {mode_lbl}".lower()
            card_items.append(
                f'<a class="path-card tl-card" href="{slug}/" '
                f'data-cat="{cat_id}" data-mode="{mode_id}" data-search="{html.escape(search_blob)}">'
                f'<div class="tl-card-top">'
                f'<span class="tl-card-title">{icon(t["icon"])} <b>{html.escape(title_txt)}</b></span>'
                f'<span class="tl-badge tl-badge-{mode_id}">{mode_lbl}</span>'
                f'</div>'
                f'<p class="tl-card-desc">{html.escape(tag_txt)}</p>'
                f'<div class="tl-card-foot">'
                f'<span class="tl-card-cat">{html.escape(cat_labels.get(cat_id, ""))}</span>'
                f'<span class="tl-card-go" aria-hidden="true">{"Open →" if is_en else "Apri →"}</span>'
                f'</div>'
                f'</a>\n'
            )

        placeholder = (
            "Search tools (CIDR, PEM, SPF, ZFS, cron, JWT, regex...)"
            if is_en else
            "Cerca strumento (CIDR, PEM, SPF, ZFS, cron, JWT, regex...)"
        )
        count_init = f"{n_total} of {n_total} tools" if is_en else f"{n_total} di {n_total} strumenti"
        empty_txt = (
            "No tool matches this filter."
            if is_en else
            "Nessuno strumento corrisponde a questo filtro."
        )
        reset_lbl = "Reset filter" if is_en else "Azzera filtro"
        live_pill = f"{n_live} Live CORS"
        off_pill = f"{n_offline} 100% Offline"
        zero_pill = "Zero tracking · Zero AI" if is_en else "0 tracciamento · 0 AI"

        return f"""<div class="tl-trust" aria-label="{"Execution guarantees" if is_en else "Garanzie di esecuzione"}">
  <span class="tl-stat tl-stat-off">{off_pill}</span>
  <span class="tl-stat tl-stat-live">{live_pill}</span>
  <span class="tl-stat">{zero_pill}</span>
</div>
<div class="tl-controls">
  <div class="tl-search-wrap">
    <svg class="tl-search-ico" width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="11" cy="11" r="8"/><line x1="21" y1="21" x2="16.65" y2="16.65"/></svg>
    <input id="tools-search" class="tl-search" type="search" placeholder="{html.escape(placeholder)}" autocomplete="off" spellcheck="false" aria-label="{html.escape(placeholder)}">
    <kbd class="tl-kbd" aria-hidden="true">/</kbd>
  </div>
  <div class="tl-tabs" role="tablist" aria-label="{"Categories" if is_en else "Categorie"}">{tabs_html}</div>
  <div class="tl-meta-row">
    <span id="tools-count" class="tl-count" aria-live="polite">{count_init}</span>
  </div>
</div>
<div id="tools-grid" class="tl-grid">
{"".join(card_items)}</div>
<div id="tools-empty" class="tl-empty" hidden>
  <p>{empty_txt}</p>
  <button type="button" id="tools-reset" class="tl-reset">{reset_lbl}</button>
</div>
<style>
  .tl-trust {{ display: flex; flex-wrap: wrap; gap: 6px; margin: 0 0 16px; }}
  .tl-stat {{ font-size: 12px; font-weight: 600; padding: 3px 9px; border-radius: 999px; border: 1px solid var(--border); background: var(--bg-soft); color: var(--text-dim); }}
  .tl-stat-off {{ color: var(--link); border-color: color-mix(in srgb, var(--link) 35%, var(--border)); }}
  .tl-stat-live {{ color: var(--accent); border-color: color-mix(in srgb, var(--accent) 40%, var(--border)); }}
  .tl-controls {{ position: sticky; top: 54px; z-index: 5; background: var(--bg); padding: 10px 0 8px; margin-bottom: 12px; border-bottom: 1px solid var(--border); }}
  .tl-search-wrap {{ position: relative; display: flex; align-items: center; }}
  .tl-search-ico {{ position: absolute; left: 12px; color: var(--text-dim); pointer-events: none; }}
  .tl-search {{ width: 100%; box-sizing: border-box; font: 400 15px/1.3 var(--font-sans); padding: 10px 36px 10px 36px; border: 1px solid var(--border); border-radius: var(--r-md); background: var(--bg-raised); color: var(--text); transition: border-color var(--t), box-shadow var(--t); }}
  .tl-search:focus {{ outline: none; border-color: var(--accent); box-shadow: var(--ring); }}
  .tl-kbd {{ position: absolute; right: 10px; font: 600 11px/1 ui-monospace, Menlo, monospace; padding: 3px 6px; border: 1px solid var(--border); border-radius: 5px; color: var(--text-dim); background: var(--bg-soft); pointer-events: none; }}
  .tl-tabs {{ display: flex; flex-wrap: wrap; gap: 6px; margin-top: 10px; }}
  .tl-tab {{ display: inline-flex; align-items: center; gap: 5px; padding: 5px 10px; border: 1px solid var(--border); border-radius: 999px; background: var(--bg-raised); color: var(--text-dim); font: 500 12.5px/1.2 var(--font-sans); cursor: pointer; transition: border-color var(--t), color var(--t), background var(--t); }}
  .tl-tab:hover {{ border-color: var(--accent); color: var(--text); }}
  .tl-tab.is-active {{ background: var(--accent); border-color: var(--accent); color: var(--accent-text); font-weight: 600; }}
  .tl-tab .tl-cnt {{ font-size: 11px; opacity: .78; font-variant-numeric: tabular-nums; }}
  .tl-meta-row {{ display: flex; justify-content: space-between; align-items: center; margin-top: 8px; }}
  .tl-count {{ font-size: 12px; color: var(--text-dim); font-variant-numeric: tabular-nums; }}
  .tl-grid {{ display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 10px; margin-top: 4px; }}
  @media (max-width: 640px) {{ .tl-grid {{ grid-template-columns: 1fr; }} }}
  .tl-card.path-card {{ display: flex; flex-direction: column; gap: 6px; margin: 0; padding: 13px 14px; text-decoration: none; }}
  .tl-card.path-card[hidden] {{ display: none; }}
  .tl-card-top {{ display: flex; align-items: flex-start; justify-content: space-between; gap: 8px; }}
  .tl-card-title {{ display: inline-flex; align-items: center; gap: 6px; font-size: 14.5px; line-height: 1.3; color: var(--text); }}
  .tl-card-title b {{ font-weight: 650; }}
  .tl-badge {{ flex-shrink: 0; font-size: 10.5px; font-weight: 600; padding: 2px 7px; border-radius: 999px; letter-spacing: .02em; white-space: nowrap; }}
  .tl-badge-offline {{ background: var(--bg-soft); border: 1px solid var(--border); color: var(--text-dim); }}
  .tl-badge-live {{ background: color-mix(in srgb, var(--accent) 12%, transparent); border: 1px solid color-mix(in srgb, var(--accent) 45%, var(--border)); color: var(--accent); }}
  .tl-card-desc {{ margin: 0; font-size: 13px; line-height: 1.48; color: var(--text-dim); flex: 1; }}
  .tl-card-foot {{ display: flex; align-items: center; justify-content: space-between; margin-top: 4px; padding-top: 6px; border-top: 1px dashed var(--border); font-size: 11.5px; color: var(--text-dim); }}
  .tl-card-go {{ color: var(--link); font-weight: 600; }}
  .tl-card:hover .tl-card-go {{ text-decoration: underline; }}
  .tl-empty {{ text-align: center; padding: 28px 16px; border: 1px dashed var(--border); border-radius: var(--r-md); margin-top: 12px; color: var(--text-dim); }}
  .tl-reset {{ margin-top: 8px; padding: 7px 14px; border: 1px solid var(--border); border-radius: 8px; background: var(--bg-raised); color: var(--text); font: 600 13px/1 var(--font-sans); cursor: pointer; }}
  .tl-reset:hover {{ border-color: var(--accent); }}
</style>
<script>(function () {{
  var inp = document.getElementById('tools-search');
  var tabs = Array.prototype.slice.call(document.querySelectorAll('.tl-tab'));
  var cards = Array.prototype.slice.call(document.querySelectorAll('.tl-card'));
  var cnt = document.getElementById('tools-count');
  var empty = document.getElementById('tools-empty');
  var resetBtn = document.getElementById('tools-reset');
  var isEn = {str(is_en).lower()};
  var total = cards.length;
  var activeCat = 'all';
  function apply() {{
    var q = (inp.value || '').trim().toLowerCase();
    var terms = q ? q.split(/\\s+/) : [];
    var shown = 0;
    for (var i = 0; i < cards.length; i++) {{
      var c = cards[i];
      var catOk = activeCat === 'all' || c.getAttribute('data-cat') === activeCat;
      var hay = c.getAttribute('data-search') || '';
      var qOk = true;
      for (var j = 0; j < terms.length; j++) {{
        if (hay.indexOf(terms[j]) === -1) {{ qOk = false; break; }}
      }}
      var ok = catOk && qOk;
      c.hidden = !ok;
      if (ok) shown++;
    }}
    cnt.textContent = isEn ? (shown + ' of ' + total + ' tools') : (shown + ' di ' + total + ' strumenti');
    empty.hidden = shown > 0;
  }}
  inp.addEventListener('input', apply);
  tabs.forEach(function (t) {{
    t.addEventListener('click', function () {{
      activeCat = t.getAttribute('data-cat') || 'all';
      tabs.forEach(function (x) {{
        var on = x === t;
        x.classList.toggle('is-active', on);
        x.setAttribute('aria-selected', on ? 'true' : 'false');
      }});
      apply();
    }});
  }});
  resetBtn.addEventListener('click', function () {{
    inp.value = '';
    activeCat = 'all';
    tabs.forEach(function (x) {{
      var on = x.getAttribute('data-cat') === 'all';
      x.classList.toggle('is-active', on);
      x.setAttribute('aria-selected', on ? 'true' : 'false');
    }});
    apply();
    inp.focus();
  }});
  document.addEventListener('keydown', function (e) {{
    if (e.key === '/' && document.activeElement !== inp && !/INPUT|TEXTAREA|SELECT/.test((document.activeElement || {{}}).tagName || '')) {{
      e.preventDefault();
      inp.focus();
    }} else if (e.key === 'Escape' && document.activeElement === inp && inp.value) {{
      inp.value = '';
      apply();
    }}
  }});
}})();</script>
"""

    idx_hreflang = (
        f'<link rel="alternate" hreflang="it" href="{site}/tools/">\n'
        f'<link rel="alternate" hreflang="en" href="{site}/en/tools/">\n'
        f'<link rel="alternate" hreflang="x-default" href="{site}/tools/">\n'
    )
    page = path_head(
        title=f"Tools deterministici ({n_total} strumenti nel browser)",
        description=f"{n_total} strumenti deterministici per sysadmin e sicurezza nel browser: subnet CIDR, IPv6, PEM/X.509, SPF/DMARC, CSP, cron, ZFS, Docker Compose, JWT.",
        canonical=f"{site}/tools/",
        site=site,
        base="../",
        extra_head=idx_hreflang,
        jsonld=json.dumps([
            {
                "@context": "https://schema.org",
                "@type": "CollectionPage",
                "name": "Tools deterministici FabGPT-FAQ",
                "url": f"{site}/tools/",
                "inLanguage": "it",
                "description": f"{n_total} strumenti deterministici per sysadmin e sicurezza che calcolano localmente nel browser.",
                "mainEntity": {
                    "@type": "ItemList",
                    "numberOfItems": n_total,
                    "itemListElement": [
                        {
                            "@type": "ListItem",
                            "position": i + 1,
                            "name": t["title"],
                            "description": t["tagline"],
                            "url": f"{site}/tools/{t['slug']}/",
                        }
                        for i, t in enumerate(TOOLS)
                    ],
                },
            },
            {
                "@context": "https://schema.org",
                "@type": "BreadcrumbList",
                "itemListElement": [
                    {"@type": "ListItem", "position": 1, "name": "FabGPT-FAQ", "item": f"{site}/"},
                    {"@type": "ListItem", "position": 2, "name": "Tools", "item": f"{site}/tools/"},
                ],
            },
        ], ensure_ascii=False),
    )
    page += (
        '<nav class="crumbs" aria-label="Percorso"><a href="../">FabGPT-FAQ</a> › <span>Tools</span></nav>\n'
        f"<h1>Tools deterministici ({n_total})</h1>\n"
        '<p class="intro">Strumenti che <b>calcolano</b>, non generano: risultato esatto per costruzione nel browser, senza backend. Gli stessi motori rispondono anche in <a href="../">chat</a>.</p>\n'
        + _render_tools_index("it")
    )
    page += close_page("../")
    (ROOT / "tools").mkdir(parents=True, exist_ok=True)
    (ROOT / "tools" / "index.html").write_text(page, encoding="utf-8")

    en_idx = path_head(
        title=f"Deterministic Browser Tools ({n_total} utilities)",
        description=f"{n_total} deterministic sysadmin and security tools running in your browser: CIDR, IPv6, PEM/X.509, SC-081v3, SPF/DMARC, CSP, ZFS, Docker Compose, JWT.",
        canonical=f"{site}/en/tools/",
        site=site,
        base="../../",
        lang="en",
        extra_head=idx_hreflang,
        jsonld=json.dumps([
            {
                "@context": "https://schema.org",
                "@type": "CollectionPage",
                "name": "FabGPT-FAQ Deterministic Tools",
                "url": f"{site}/en/tools/",
                "inLanguage": "en",
                "description": f"{n_total} deterministic sysadmin and security tools running locally in your browser.",
                "mainEntity": {
                    "@type": "ItemList",
                    "numberOfItems": n_total,
                    "itemListElement": [
                        {
                            "@type": "ListItem",
                            "position": i + 1,
                            "name": TOOLS_EN.get(t["slug"], (t["title"], t["tagline"]))[0],
                            "description": TOOLS_EN.get(t["slug"], (t["title"], t["tagline"]))[1],
                            "url": f"{site}/en/tools/{t['slug']}/",
                        }
                        for i, t in enumerate(TOOLS)
                    ],
                },
            },
            {
                "@context": "https://schema.org",
                "@type": "BreadcrumbList",
                "itemListElement": [
                    {"@type": "ListItem", "position": 1, "name": "FabGPT-FAQ", "item": f"{site}/?lang=en"},
                    {"@type": "ListItem", "position": 2, "name": "Tools", "item": f"{site}/en/tools/"},
                ],
            },
        ], ensure_ascii=False),
    )
    en_idx += (
        '<nav class="crumbs" aria-label="Breadcrumb"><a href="../../?lang=en">FabGPT-FAQ</a> › <span>Tools</span></nav>\n'
        f"<h1>Deterministic Browser Tools ({n_total})</h1>\n"
        '<p class="intro">Tools that <b>compute</b>, never guess: exact answers by construction in your browser with no backend. The same engines also work directly inside the <a href="../../?lang=en">chat</a>.</p>\n'
        + _render_tools_index("en")
    )
    en_idx += close_page("../../")
    (ROOT / "en" / "tools").mkdir(parents=True, exist_ok=True)
    (ROOT / "en" / "tools" / "index.html").write_text(en_idx, encoding="utf-8")
    return urls


def build_ports(db, entries, site) -> list:
    """Render /porta/ (index + one page per well-known port from ports.json)."""
    pfile = ROOT / "ports.json"
    if not pfile.exists():
        return []
    pdata = json.loads(pfile.read_text(encoding="utf-8"))
    ports = pdata["ports"]
    defaults = pdata.get("defaults", [])
    by_slug = {e["slug"]: e for e in entries}
    by_id_entry = {e["id"]: e for e in entries}
    for p in ports.values():
        for s in p["suggest"]:
            assert s in by_slug, f"ports.json: unknown slug {s}"
    for d in defaults:
        assert d["guide"] in by_slug, f"ports.json defaults: unknown guide slug {d['guide']}"
    ordered = sorted(ports.values(), key=lambda p: p["port"])
    urls = [f"{site}/porta/"]
    for p in ordered:
        n = p["port"]
        proto = "TCP e UDP" if p["proto"] == "both" else p["proto"].upper()
        title = f"Porta {n} ({p['service']}): a cosa serve e come si protegge"
        related = "".join(
            f'<li><a href="../../q/{s}/">{html.escape(by_slug[s]["question"])}</a></li>'
            for s in p["suggest"]
        )
        flag = "-u" if p["proto"] == "udp" else "-t"
        jsonld = [
            {
                "@context": "https://schema.org",
                "@type": "TechArticle",
                "headline": title,
                "inLanguage": "it",
                "url": f"{site}/porta/{n}/",
                "description": meta_description(p["desc"]),
            },
            {
                "@context": "https://schema.org",
                "@type": "BreadcrumbList",
                "itemListElement": [
                    {"@type": "ListItem", "position": 1, "name": "FabGPT-FAQ", "item": f"{site}/"},
                    {"@type": "ListItem", "position": 2, "name": "Porte", "item": f"{site}/porta/"},
                    {"@type": "ListItem", "position": 3, "name": f"Porta {n}", "item": f"{site}/porta/{n}/"},
                ],
            },
        ]
        idx = ordered.index(p)
        nav = ""
        if idx > 0:
            q = ordered[idx - 1]
            nav += f'<a href="../{q["port"]}/">← Porta {q["port"]} ({html.escape(q["service"])})</a>'
        if idx < len(ordered) - 1:
            q = ordered[idx + 1]
            nav += f'<a href="../{q["port"]}/" style="float:right">Porta {q["port"]} ({html.escape(q["service"])}) →</a>'
        page = path_head(
            title=html.escape(title),
            description=html.escape(meta_description(p["desc"])),
            canonical=f"{site}/porta/{n}/",
            site=site,
            base="../../",
            jsonld=json.dumps(jsonld, ensure_ascii=False),
        )
        page += f"""<nav class="crumbs" aria-label="Percorso"><a href="../../">FabGPT-FAQ</a> › <a href="../">Porte</a> › <span>Porta {n}</span></nav>
<h1>Porta {n}/{html.escape(p["proto"] if p["proto"] != "both" else "tcp+udp")} : {html.escape(p["service"])}</h1>
<p class="intro">Protocollo: <b>{proto}</b></p>
<div class="answer">{render_md(p["desc"])}
<h2 style="font-size:17px;margin:20px 0 8px">Nota di sicurezza</h2>{render_md(p["risk"])}
<h2 style="font-size:17px;margin:20px 0 8px">Verifica al volo</h2>
<p>È in ascolto sul tuo server?</p>
<pre><code>ss {flag}lnp | grep :{n}</code></pre>
<p>È raggiungibile da fuori? (dal tuo client)</p>
<pre><code>nc -z{"u" if p["proto"] == "udp" else ""}v tuo-host {n}</code></pre>
</div>
<div class="related"><h2>Guide correlate</h2><ul>{related}</ul></div>
<div class="crumbs" style="margin-top:24px;overflow:hidden">{nav}</div>
<a class="ask" href="../../?q=porta {n}">{icon("chat")} Chiedi in chat</a>
<style>
  .answer {{ line-height: 1.6; }}
  .answer code {{ background: var(--code-bg); border-radius: 5px; padding: 1px 5px; font-family: ui-monospace, Menlo, monospace; font-size: .9em; }}
  .answer pre {{ background: var(--code-bg); border-radius: 8px; padding: 10px 12px; overflow-x: auto; }}
  .related {{ margin-top: 28px; border-top: 1px solid var(--border); padding-top: 16px; }}
  .related h2 {{ font-size: 16px; margin-bottom: 10px; }}
  .related a {{ color: var(--link); text-decoration: none; }}
  .related a:hover {{ text-decoration: underline; }}
</style>
"""
        page += close_page("../../")
        d = ROOT / "porta" / str(n)
        d.mkdir(parents=True, exist_ok=True)
        (d / "index.html").write_text(page, encoding="utf-8")
        urls.append(f"{site}/porta/{n}/")

    # ports index: one table row per port, themed on the design tokens
    rows = "".join(
        f'<tr><td class="pt-n"><a href="{p["port"]}/">{p["port"]}</a></td>'
        f'<td class="pt-p">{html.escape(p["proto"] if p["proto"] != "both" else "tcp+udp")}</td>'
        f'<td class="pt-s"><a href="{p["port"]}/">{html.escape(p["service"])}</a></td>'
        f'<td class="pt-d">{html.escape(meta_description(p["desc"], 90))}</td></tr>'
        for p in ordered
    )
    def_cats = [
        ("all", "Tutti"),
        ("net", "Router & Firewall"),
        ("infra", "Hypervisor & BMC"),
        ("ops", "Proxy & Monitor"),
        ("self", "Self-hosted"),
    ]
    def_cat_labels = dict(def_cats)
    def_counts = {"all": len(defaults)}
    for d in defaults:
        def_counts[d["cat"]] = def_counts.get(d["cat"], 0) + 1
    def_tabs = "".join(
        f'<button type="button" class="pd-tab{" is-active" if cid == "all" else ""}" '
        f'role="tab" aria-selected="{"true" if cid == "all" else "false"}" data-cat="{cid}">'
        f'{html.escape(clbl)} <span class="pd-cnt">{def_counts.get(cid, 0)}</span></button>'
        for cid, clbl in def_cats
    )
    def_rows = "".join(
        f'<tr data-cat="{html.escape(d["cat"])}" data-search="{html.escape((d["name"] + " " + d["ports"] + " " + d["creds"] + " " + d["note"] + " " + def_cat_labels.get(d["cat"], "")).lower())}">'
        f'<td class="pd-name"><b>{html.escape(d["name"])}</b><span class="pd-cat-tag">{html.escape(def_cat_labels.get(d["cat"], ""))}</span></td>'
        f'<td class="pd-port"><code>{html.escape(d["ports"])}</code></td>'
        f'<td class="pd-cred"><code>{html.escape(d["creds"])}</code></td>'
        f'<td class="pd-note">{html.escape(d["note"])} <a class="pd-guide" href="../q/{d["guide"]}/">Guida →</a></td>'
        f'</tr>'
        for d in defaults
    )
    defaults_section = ""
    if defaults:
        defaults_section = f"""
<section id="default-credenziali" class="pd-sec" aria-labelledby="pd-h2">
  <h2 id="pd-h2">Porte e credenziali di default (self-hosted, router, firewall, BMC)</h2>
  <p class="intro">Riferimento rapido dei valori ufficialmente documentati al primo avvio per {len(defaults)} sistemi comuni. Ogni riga punta alla guida di hardening nel grafo chiuso: cambiare sempre le credenziali di fabbrica prima di esporre il servizio.</p>
  <div class="pd-controls">
    <input id="pd-search" class="pd-search" type="search" placeholder="Filtra per sistema, porta o credenziale (es. pfSense, 8006, iDRAC, MikroTik, Grafana...)" autocomplete="off" spellcheck="false" aria-label="Filtra porte e credenziali di default">
    <div class="pd-tabs" role="tablist" aria-label="Categorie sistemi">{def_tabs}</div>
    <span id="pd-count" class="pd-count" aria-live="polite">{len(defaults)} di {len(defaults)} sistemi</span>
  </div>
  <div class="pt-wrap"><table class="pt-def"><thead><tr>
    <th>Sistema</th><th>Porte default</th><th>Credenziali fabbrica</th><th class="pd-note-h">Hardening e guida</th>
  </tr></thead><tbody id="pd-tbody">{def_rows}</tbody></table></div>
  <p id="pd-empty" class="pd-empty" hidden>Nessun sistema trovato per questo filtro.</p>
</section>
<script>(function () {{
  var inp = document.getElementById('pd-search');
  var tabs = Array.prototype.slice.call(document.querySelectorAll('.pd-tab'));
  var rows = Array.prototype.slice.call(document.querySelectorAll('#pd-tbody tr'));
  var cnt = document.getElementById('pd-count');
  var empty = document.getElementById('pd-empty');
  if (!inp || !rows.length) return;
  var total = rows.length;
  var cat = 'all';
  function apply() {{
    var q = (inp.value || '').trim().toLowerCase();
    var terms = q ? q.split(/\\s+/) : [];
    var shown = 0;
    for (var i = 0; i < rows.length; i++) {{
      var r = rows[i];
      var cOk = cat === 'all' || r.getAttribute('data-cat') === cat;
      var hay = r.getAttribute('data-search') || '';
      var qOk = true;
      for (var j = 0; j < terms.length; j++) {{
        if (hay.indexOf(terms[j]) === -1) {{ qOk = false; break; }}
      }}
      var ok = cOk && qOk;
      r.hidden = !ok;
      if (ok) shown++;
    }}
    cnt.textContent = shown + ' di ' + total + ' sistemi';
    empty.hidden = shown > 0;
  }}
  inp.addEventListener('input', apply);
  tabs.forEach(function (t) {{
    t.addEventListener('click', function () {{
      cat = t.getAttribute('data-cat') || 'all';
      tabs.forEach(function (x) {{
        var on = x === t;
        x.classList.toggle('is-active', on);
        x.setAttribute('aria-selected', on ? 'true' : 'false');
      }});
      apply();
    }});
  }});
}})();</script>
"""

    page = path_head(
        title="Porte well-known e credenziali di default",
        description=f"Le {len(ordered)} porte well-known che un sysadmin incontra davvero, piu {len(defaults)} porte e credenziali di default di router, firewall, hypervisor, BMC e self-hosted.",
        canonical=f"{site}/porta/",
        site=site,
        base="../",
        jsonld=json.dumps({
            "@context": "https://schema.org", "@type": "ItemList",
            "name": "Porte well-known e default di sistema",
            "itemListElement": [
                {"@type": "ListItem", "position": i + 1, "name": f"Porta {p['port']}: {p['service']}", "url": f"{site}/porta/{p['port']}/"}
                for i, p in enumerate(ordered)
            ],
        }, ensure_ascii=False),
    )
    page += (
        '<nav class="crumbs" aria-label="Percorso"><a href="../">FabGPT-FAQ</a> › <span>Porte</span></nav>\n'
        "<h1>Porte well-known, una per una</h1>\n"
        f'<p class="intro">Le {len(ordered)} porte che si incontrano davvero: servizio, rischi e comandi di verifica. '
        'La <a href="../q/porte-tcp-e-udp-quali-conoscere/">guida generale alle porte</a> spiega il quadro'
        + (f'; sotto trovi anche <a href="#default-credenziali">{len(defaults)} porte e credenziali di default</a> (router, firewall, hypervisor, BMC, self-hosted).' if defaults else '.')
        + '</p>\n'
        '<div class="qa-actions" style="margin:0 0 14px">'
        '<button type="button" class="qa-pdf-btn" id="export-ports-pdf" title="Esporta scheda porte in PDF A4 offline">'
        '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><polyline points="14 2 14 8 20 8"/><line x1="12" y1="18" x2="12" y2="12"/><polyline points="9 15 12 18 15 15"/></svg>'
        '<span>Esporta Scheda PDF</span></button>'
        '<button type="button" class="qa-pdf-btn qa-typ-btn" id="export-ports-typ" title="Scarica sorgente Typst (.typ)"><span>.typ</span></button>'
        '</div>\n'
        f'<div class="pt-wrap"><table class="pt"><thead><tr>'
        '<th>Porta</th><th>Proto</th><th>Servizio</th><th class="pt-d">A cosa serve</th>'
        f'</tr></thead><tbody>{rows}</tbody></table></div>\n'
        + defaults_section
        + """<style>
  .pt-wrap { overflow-x: auto; border: 1px solid var(--border); border-radius: var(--r-md); background: var(--bg-raised); }
  .pt, .pt-def { width: 100%; border-collapse: collapse; font-size: 14px; }
  .pt th, .pt-def th { text-align: left; font-size: 12px; font-weight: 600; text-transform: uppercase; letter-spacing: .04em; color: var(--text-dim); padding: 9px 10px; border-bottom: 1px solid var(--border); }
  .pt td, .pt-def td { padding: 8px 10px; border-bottom: 1px solid var(--border); vertical-align: top; }
  .pt tbody tr:last-child td, .pt-def tbody tr:last-child td { border-bottom: 0; }
  .pt tbody tr:hover td, .pt-def tbody tr:hover td { background: var(--bg-soft); }
  .pt a, .pt-def a { color: var(--link); text-decoration: none; }
  .pt a:hover, .pt-def a:hover { text-decoration: underline; }
  .pt .pt-n { font-weight: 700; font-variant-numeric: tabular-nums; white-space: nowrap; }
  .pt .pt-p { color: var(--text-dim); font-family: ui-monospace, Menlo, monospace; font-size: 12.5px; white-space: nowrap; }
  .pt .pt-s { white-space: nowrap; }
  .pt .pt-d { color: var(--text-dim); min-width: 200px; }
  .pd-sec { margin-top: 36px; padding-top: 24px; border-top: 1px solid var(--border); }
  .pd-sec h2 { font-size: 20px; margin: 0 0 8px; }
  .pd-controls { display: flex; flex-direction: column; gap: 8px; margin: 0 0 12px; }
  .pd-search { width: 100%; box-sizing: border-box; font: 400 14.5px/1.3 var(--font-sans); padding: 9px 12px; border: 1px solid var(--border); border-radius: var(--r-md); background: var(--bg-raised); color: var(--text); }
  .pd-search:focus { outline: none; border-color: var(--accent); box-shadow: var(--ring); }
  .pd-tabs { display: flex; flex-wrap: wrap; gap: 6px; }
  .pd-tab { display: inline-flex; align-items: center; gap: 5px; padding: 4px 10px; border: 1px solid var(--border); border-radius: 999px; background: var(--bg-raised); color: var(--text-dim); font: 500 12px/1.2 var(--font-sans); cursor: pointer; }
  .pd-tab:hover { border-color: var(--accent); color: var(--text); }
  .pd-tab.is-active { background: var(--accent); border-color: var(--accent); color: var(--accent-text); font-weight: 600; }
  .pd-cnt { font-size: 11px; opacity: .78; font-variant-numeric: tabular-nums; }
  .pd-count { font-size: 12px; color: var(--text-dim); font-variant-numeric: tabular-nums; }
  .pt-def tr[hidden] { display: none; }
  .pt-def code { background: var(--code-bg); border-radius: 4px; padding: 1px 5px; font-family: ui-monospace, Menlo, monospace; font-size: 12.5px; }
  .pd-name { white-space: nowrap; }
  .pd-cat-tag { display: block; font-size: 11px; color: var(--text-dim); font-weight: 400; margin-top: 2px; }
  .pd-port { white-space: nowrap; }
  .pd-cred { min-width: 150px; }
  .pd-note { color: var(--text-dim); font-size: 13px; line-height: 1.45; min-width: 200px; }
  .pd-guide { white-space: nowrap; font-weight: 600; margin-left: 4px; }
  .pd-empty { text-align: center; padding: 18px; color: var(--text-dim); font-size: 13.5px; }
  /* on narrow screens the description column would clip into broken-looking
     slivers: drop it (each port page carries the full description anyway) */
  @media (max-width: 640px) { .pt .pt-d, .pt-def .pd-note, .pt-def .pd-note-h { display: none; } }
</style>
<script src="../pdf-export.js" defer></script>
"""
    )
    page += close_page("../")
    (ROOT / "porta").mkdir(parents=True, exist_ok=True)
    (ROOT / "porta" / "index.html").write_text(page, encoding="utf-8")
    # Alias /porte/ -> /porta/ so plural URLs never 404
    write_redirect(ROOT / "porte", "../porta/", f"{site}/porta/", "Porte well-known")
    return urls


def build_transparency(site) -> list:
    """Render /trasparenza/: AI-transparency + privacy in one honest page.

    The site LOOKS like a chatbot: nothing is generated while one reads, but code and
    part of the answers were written with the assistance of AI models. The page says
    both, plainly and always linked: what it is, what data moves, what never does.
    It takes no position on how the law classifies it.
    """
    title = "Trasparenza: FabGPT-FAQ non è un'AI (e i tuoi dati non ci interessano)"
    desc = ("Come funziona davvero FabGPT-FAQ: risposte pre-scritte, "
            "nessun modello, nessun cookie, nessun tracciamento. Cosa succede ai tuoi dati, per esteso.")
    jsonld = [
        {"@context": "https://schema.org", "@type": "WebPage", "name": title,
         "inLanguage": "it", "url": f"{site}/trasparenza/", "description": desc},
        {"@context": "https://schema.org", "@type": "BreadcrumbList", "itemListElement": [
            {"@type": "ListItem", "position": 1, "name": "FabGPT-FAQ", "item": f"{site}/"},
            {"@type": "ListItem", "position": 2, "name": "Trasparenza", "item": f"{site}/trasparenza/"},
        ]},
    ]
    page = path_head(
        title=html.escape(title),
        description=html.escape(desc),
        canonical=f"{site}/trasparenza/",
        site=site,
        base="../",
        jsonld=json.dumps(jsonld, ensure_ascii=False),
    )
    page += """<nav class="crumbs" aria-label="Percorso"><a href="../">FabGPT-FAQ</a> › <span>Trasparenza</span></nav>
<h1>Trasparenza</h1>
<div class="answer">
<h2>Un'AI che non c'è</h2>
<p><b>FabGPT-FAQ non è un'intelligenza artificiale.</b> L'interfaccia imita un chatbot, input libero,
risposta che scorre, ma dietro non c'è nessun modello: ogni risposta è <b>pre-scritta</b>
(progetto di <a href="../q/chi-e-fabrizio-salmi/">Fabrizio Salmi</a>) e viene scelta da un
motore deterministico a parole chiave, <a href="https://github.com/fabriziosalmi/fabgpt-faq"
target="_blank" rel="noopener">open source</a> e ispezionabile riga per riga.</p>
<p><b>Come è stato scritto.</b> Mentre leggi non viene generato nulla: ogni risposta esiste già ed è
scelta da un motore deterministico. A monte, però, il codice e parte delle risposte sono stati scritti
con l'assistenza di modelli di intelligenza artificiale. La responsabilità di ciò che è pubblicato è di Fabrizio Salmi.</p>
<p><b>Le due classi di risposte.</b> "Approfondita" vuol dire che la risposta ha almeno quattro di
queste sei cose: un esempio eseguibile, un diagramma, più livelli di lettura, un comando collegato, un
posto in un percorso, i riferimenti controllati. Dice quanto è ricca, non che sia esatta. "Riletta da Fabrizio" vuol dire che una
persona l'ha riletta in quella data; se il testo cambia, la dicitura sparisce. Le altre risposte non
hanno badge. I controlli automatici guardano link, comandi e pacchetti citati, non la prosa: se trovi
un errore, segnalalo.</p>
<h2 id="privacy">Privacy</h2>
<p>Ultimo aggiornamento: 1 dicembre 2026.</p>
<p><b>Titolare del trattamento.</b> Fabrizio Salmi, Genova. Contatto: <a href="mailto:fabrizio.salmi@gmail.com">fabrizio.salmi@gmail.com</a>.</p>
<p><b>In breve.</b> Nessun cookie, nessun tracker, nessuna analytics, nessun backend. Quello che scrivi in chat viene confrontato con la knowledge base sul tuo dispositivo e non viene inviato a nessuno. Alcune funzioni, se le usi, parlano però con servizi esterni: sono elencate sotto.</p>
<p><b>Finalità e base giuridica.</b> Per consegnare le pagine e proteggerle da abusi il fornitore di hosting tratta indirizzo IP e dati tecnici della richiesta (legittimo interesse, art. 6, par. 1, lett. f GDPR); io non li ricevo né li conservo. Le funzioni che attivi tu trattano solo ciò che serve a darti il risultato richiesto (stessa base).</p>
<p><b>Destinatari.</b></p>
<ul>
<li>GitHub, Inc. (hosting con GitHub Pages), a ogni visita.</li>
<li>Dettatura vocale, solo se premi il microfono: la trascrizione è fatta dal motore vocale del browser o del sistema operativo. In alcuni browser l'audio viene inviato a un servizio del produttore. FabGPT-FAQ non riceve né audio né testo.</li>
<li><a href="../tools/dns-lookup/">Lookup DNS</a>, solo se premi il pulsante: il dominio digitato va a <code>cloudflare-dns.com</code> e <code>dns.google</code>.</li>
<li><a href="../tools/password-compromessa/">Controllo password</a>, solo se premi il pulsante: l'impronta SHA-1 è calcolata sul tuo dispositivo e ad <code>api.pwnedpasswords.com</code> vanno solo i primi 5 caratteri. La password non lascia il dispositivo.</li>
<li>GitHub, se premi il link per segnalare una domanda: apri una issue pubblica.</li>
</ul>
<p>Come in ogni richiesta web, il destinatario vede il tuo indirizzo IP.</p>
<p><b>Trasferimenti.</b> GitHub è negli Stati Uniti: il trasferimento è coperto dal suo Data Processing Agreement e dall'EU-US Data Privacy Framework o dalle Clausole contrattuali standard. Per le funzioni facoltative valgono le informative dei rispettivi fornitori.</p>
<p><b>Cosa resta sul tuo dispositivo.</b> La conversazione della scheda aperta (sessionStorage), che sparisce quando la chiudi. Tema, lingua, snapshot di Airlock e progresso dei percorsi (localStorage). Una copia delle pagine e delle risorse del sito, tramite service worker e cache, per aprirsi più in fretta e anche senza rete: contiene solo file del sito. Puoi cancellare tutto dalle impostazioni del browser.</p>
<p><b>Conservazione.</b> Non conservo dati dei visitatori. I log del fornitore di hosting seguono i suoi tempi. Ciò che è sul tuo dispositivo resta finché non lo cancelli.</p>
<p><b>Diritti.</b> Accesso, rettifica, cancellazione, limitazione, opposizione e portabilità (artt. 15-22 GDPR). Non avendo dati su di te di norma non c'è nulla da fare, ma puoi scrivermi. Puoi presentare reclamo al <a href="https://www.garanteprivacy.it/" target="_blank" rel="noopener">Garante per la protezione dei dati personali</a>.</p>
<p><b>Profilazione.</b> Nessuna profilazione e nessuna decisione automatizzata sui visitatori.</p>
<p><a href="https://fabriziosalmi.github.io/privacy" target="_blank" rel="noopener">Informativa comune dei siti dei miei progetti</a>.</p>
<ul>
<li><b>Google Search Console, senza tracciamento.</b> Il sito è registrato su Search Console per
sapere se e come Google lo indicizza. La registrazione è un file statico di verifica della
proprietà: non aggiunge script, cookie o raccolta dati; Google scansiona le pagine pubbliche come
farebbe comunque, e le statistiche che fornisce riguardano le ricerche su Google, non i visitatori
di questo sito.</li>
<li><b>Referrer: niente.</b> Ogni pagina dichiara <code>Referrer-Policy: no-referrer</code>: quando
segui un link verso un sito esterno (o usi i due tool qui sotto), il tuo browser non comunica da
quale pagina arrivi.</li>
</ul>
<h2 id="privacy-en" lang="en">Privacy (English)</h2>
<div lang="en">
<p>Last updated: 1 December 2026.</p>
<p><b>Controller.</b> Fabrizio Salmi, Genoa. Contact: <a href="mailto:fabrizio.salmi@gmail.com">fabrizio.salmi@gmail.com</a>.</p>
<p><b>In short.</b> No cookies, no trackers, no analytics, no backend. What you type in the chat is matched against the knowledge base on your device and is not sent to anyone. Some features, if you use them, do talk to external services: they are listed below.</p>
<p><b>Purposes and legal basis.</b> To deliver the pages and protect them from abuse, the hosting provider processes your IP address and technical request data (legitimate interest, Art. 6(1)(f) GDPR); I neither receive nor keep them. The features you switch on process only what is needed to give you the result you asked for (same basis).</p>
<p><b>Recipients.</b></p>
<ul>
<li>GitHub, Inc. (hosting with GitHub Pages), on every visit.</li>
<li>Voice input, only if you press the microphone: transcription is done by the speech engine of your browser or operating system. In some browsers the audio is sent to a service of the vendor. FabGPT-FAQ receives neither audio nor text.</li>
<li>DNS lookup, only if you press the button: the domain you type goes to <code>cloudflare-dns.com</code> and <code>dns.google</code>.</li>
<li>Password check, only if you press the button: the SHA-1 hash is computed on your device and only its first 5 characters go to <code>api.pwnedpasswords.com</code>. The password does not leave your device.</li>
<li>GitHub, if you press the link to report a question: you open a public issue.</li>
</ul>
<p>As with any web request, the recipient sees your IP address.</p>
<p><b>Transfers.</b> GitHub is in the United States: the transfer is covered by its Data Processing Agreement and by the EU-US Data Privacy Framework or the Standard Contractual Clauses. The optional features follow the privacy notices of their providers.</p>
<p><b>What stays on your device.</b> The conversation of the open tab (sessionStorage), which disappears when you close it. Theme, language, the Airlock snapshot and the progress of the guided paths (localStorage). A copy of the site's pages and assets, through a service worker and cache, so that it opens faster and also offline: it holds only files of the site. You can delete everything from your browser settings.</p>
<p><b>Retention.</b> I keep no visitor data. The hosting provider's logs follow its own retention. What is on your device stays until you delete it.</p>
<p><b>Your rights.</b> Access, rectification, erasure, restriction, objection and portability (Arts. 15-22 GDPR). As I hold no data about you there is normally nothing to act on, but you may write to me. You may lodge a complaint with the Italian data protection authority.</p>
<p><b>Profiling.</b> No profiling and no automated decision-making concerning visitors.</p>
</div>
<h2>Cosa vuol dire "link e comandi citati controllati"</h2>
<p>Le affermazioni che una macchina può controllare (link, pacchetti, immagini container, flag e
comandi dei progetti citati) vengono cercate alla fonte e registrate in
<code>facts.json</code> con la data e il commit letto. Al """ + FACTS["checked"] + """:
<b>""" + str(sum(v == "ok" for v in FACTS["claims"].values())) + """ affermazioni su """ + str(len(FACTS["claims"])) + """ confermate</b>, in
""" + str(len(FACT_OK)) + """ voci, che lo dicono in una riga in fondo alla pagina. Non è un badge, perché prova che le cose citate
esistono, <b>non</b> che la spiegazione attorno sia giusta. Nelle altre voci non c'è nulla di verificabile in automatico.</p>
<h2>Proof of Quality: i Quality Gate in CI</h2>
<p>Ogni modifica su <code>main</code> passa automaticamente attraverso quality gate deterministici su GitHub Actions:</p>
<ul>
<li><b>Battery + G1..G5 (<code>qa.py</code>, <code>bench.py</code>):</b> integrita link/keyword, 100% domande canoniche, tolleranza refusi &ge;90%, batteria 100%, negativi 100%.</li>
<li><b>T1..T5 (<code>traj.py</code>):</b> grafo suggerimenti senza orfani ne vicoli ciechi, sessioni multi-turn e contesto ellittico.</li>
<li><b>T6 (<code>tools_test.mjs</code>):</b> test deterministici su CIDR, cron, chmod, JWT, epoch e porte.</li>
<li><b>T7..T11 (<code>cmdcheck</code>, <code>convcheck</code>, <code>groundcheck</code>, <code>dialogcheck</code>, <code>guardcheck</code>):</b> no-steal tra layer, maratone fino a 23 turni senza ripetizioni, parita 100% JS/Python, policy di rifiuto.</li>
<li><b>T15 (<code>factcheck.py</code>):</b> ogni affermazione controllabile è registrata ed esiste alla fonte.</li>
<li><b>T12..T13 (<code>dashcheck.py</code>, <code>scenecheck.py</code>):</b> igiene tipografica (zero long dash) e schema delle scene SVG animate + build freshness check.</li>
</ul>
<h2>Errori e segnalazioni</h2>
<p>Le risposte sono coperte da una batteria di test, ma un test non capisce se una spiegazione è
sbagliata. Il 30 novembre 2026 il controllo dei riferimenti ha trovato 13 voci che descrivevano
installer, opzioni o progetti inesistenti: sono state riscritte dalle fonti o ritirate. Se trovi un errore, segnalalo su
<a href="https://github.com/fabriziosalmi/fabgpt-faq/issues" target="_blank"
rel="noopener">GitHub</a>: le correzioni arrivano con il commit successivo. Quando la chat non ha una
risposta, propone un link che apre una issue pubblica: parte solo se lo premi, e riporta la domanda
solo se è una riga breve in cui il controllo dei segreti non trova nulla.</p>
</div>
<style>
  .answer { line-height: 1.65; }
  .answer h2 { font-size: 17px; margin: 26px 0 8px; }
  .answer ul { padding-left: 22px; }
  .answer li { margin: 7px 0; }
  .answer code { background: var(--code-bg); border-radius: 5px; padding: 1px 5px; font-family: ui-monospace, Menlo, monospace; font-size: .9em; }
  .answer a { color: var(--link); }
</style>
"""
    page += close_page("../")
    d = ROOT / "trasparenza"
    d.mkdir(parents=True, exist_ok=True)
    (d / "index.html").write_text(page, encoding="utf-8")
    return [f"{site}/trasparenza/"]


def build_commands(db, entries, site) -> list:
    """Render /comandi/ (index + one cheat-sheet page per group from commands.json)."""
    cfile = ROOT / "commands.json"
    if not cfile.exists():
        return []
    data = json.loads(cfile.read_text(encoding="utf-8"))
    groups, cards = data["groups"], data["cards"]
    by_slug = {e["slug"]: e for e in entries}
    by_id_entry = {e["id"]: e for e in entries}
    urls = [f"{site}/comandi/"]
    for g in groups:
        gcards = [c for c in cards if c["group"] == g["slug"]]
        if not gcards:
            continue
        toc = "".join(
            f'<li><a href="#{c["id"]}">{html.escape(c["q"])}</a></li>' for c in gcards
        )
        body = ""
        for c in gcards:
            rel = "".join(
                f'<a href="../../q/{s}/">{html.escape(by_slug[s]["question"])}</a>'
                for s in c.get("related", [])
            )
            body += f"""<section class="cmd-card" id="{c["id"]}">
<h2><a class="anchor" href="#{c["id"]}">#</a> {html.escape(c["q"])}</h2>
<pre><code>{html.escape(c["cmd"])}</code></pre>
<p class="cmd-note">{inline_md(html.escape(c["note"]))}</p>
{f'<p class="cmd-rel">Approfondisci: {rel}</p>' if rel else ''}
</section>
"""
        jsonld = [
            {
                "@context": "https://schema.org",
                "@type": "FAQPage",
                "mainEntity": [
                    {
                        "@type": "Question",
                        "name": c["q"],
                        "acceptedAnswer": {"@type": "Answer", "text": c["cmd"] + "\n" + md_to_plain(c["note"])},
                    }
                    for c in gcards
                ],
            },
            {
                "@context": "https://schema.org",
                "@type": "BreadcrumbList",
                "itemListElement": [
                    {"@type": "ListItem", "position": 1, "name": "FabGPT-FAQ", "item": f"{site}/"},
                    {"@type": "ListItem", "position": 2, "name": "Comandi", "item": f"{site}/comandi/"},
                    {"@type": "ListItem", "position": 3, "name": g["title"], "item": f"{site}/comandi/{g['slug']}/"},
                ],
            },
        ]
        page = path_head(
            title=html.escape(g["title"]) + " | comandi",
            description=html.escape(g["tagline"]),
            canonical=f"{site}/comandi/{g['slug']}/",
            site=site,
            base="../../",
            jsonld=json.dumps(jsonld, ensure_ascii=False),
        )
        page += f"""<nav class="crumbs" aria-label="Percorso"><a href="../../">FabGPT-FAQ</a> › <a href="../">Comandi</a> › <span>{html.escape(g["title"])}</span></nav>
<h1>{html.escape(g["title"])}</h1>
<p class="intro">{html.escape(g["tagline"])} Ogni comando è pronto da copiare; in <a href="../../">chat</a> basta descrivere cosa vuoi fare.</p>
<div class="qa-actions" style="margin:0 0 14px">
  <button type="button" class="qa-pdf-btn" id="export-cheatsheet-pdf" title="Esporta Cheat-Sheet A4 2 colonne in PDF offline">
    <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><polyline points="14 2 14 8 20 8"/><line x1="12" y1="18" x2="12" y2="12"/><polyline points="9 15 12 18 15 15"/></svg>
    <span>Esporta Cheat-Sheet PDF</span>
  </button>
  <button type="button" class="qa-pdf-btn qa-typ-btn" id="export-cheatsheet-typ" title="Scarica sorgente Typst (.typ)"><span>.typ</span></button>
</div>
<details class="toc"><summary>{len(gcards)} comandi in questa pagina</summary><ul>{toc}</ul></details>
{body}
<a class="ask" href="../../">{icon("chat")} Chiedi in chat</a>
<style>
  .toc {{ border: 1px solid var(--border); border-radius: var(--r-md); background: var(--bg-raised); box-shadow: var(--elev); padding: 10px 14px; margin-bottom: 8px; }}
  .toc summary {{ cursor: pointer; font-weight: 600; }}
  .toc a {{ color: var(--link); text-decoration: none; }}
  .cmd-card {{ border: 1px solid var(--border); border-radius: var(--r-md); background: var(--bg-raised); box-shadow: var(--elev); padding: 14px 16px; margin: 12px 0; }}
  .cmd-card h2 {{ font-size: 16px; margin: 0 0 8px; }}
  .cmd-card .anchor {{ color: var(--text-dim); text-decoration: none; margin-right: 2px; }}
  .cmd-card pre {{ background: var(--code-bg); border-radius: 8px; padding: 10px 12px; overflow-x: auto; margin: 0 0 8px; cursor: pointer; }}
  .cmd-card code {{ font-family: ui-monospace, SFMono-Regular, Menlo, monospace; font-size: 13px; }}
  .cmd-note {{ font-size: 14px; margin: 0 0 6px; }}
  .cmd-note code {{ background: var(--code-bg); border-radius: 5px; padding: 1px 5px; overflow-wrap: anywhere; }}
  .cmd-note {{ overflow-wrap: anywhere; }}
  .cmd-rel {{ font-size: 13px; color: var(--text-dim); margin: 0; }}
  .cmd-rel a {{ color: var(--link); text-decoration: none; margin-right: 10px; }}
  .cmd-card:target {{ border-color: var(--accent); }}
</style>
<script>
document.addEventListener('click', function (e) {{
  var pre = e.target.closest('.cmd-card pre');
  if (!pre || !navigator.clipboard) return;
  navigator.clipboard.writeText(pre.innerText).then(function () {{
    pre.style.borderLeft = '3px solid var(--accent)';
    setTimeout(function () {{ pre.style.borderLeft = ''; }}, 800);
  }});
}});
</script>
<script src="../../pdf-export.js" defer></script>
"""
        page += close_page("../../")
        d = ROOT / "comandi" / g["slug"]
        d.mkdir(parents=True, exist_ok=True)
        (d / "index.html").write_text(page, encoding="utf-8")
        urls.append(f"{site}/comandi/{g['slug']}/")

    # comandi index
    cardsidx = "".join(
        f'<a class="path-card" href="{g["slug"]}/"><span class="n">{sum(1 for c in cards if c["group"] == g["slug"])} comandi</span><br>'
        f"<b>{html.escape(g['title'])}</b><p>{html.escape(g['tagline'])}</p></a>\n"
        for g in groups if any(c["group"] == g["slug"] for c in cards)
    )
    page = path_head(
        title="Comandi pronti",
        description="Cheat-sheet operativi: il comando giusto, il suo gotcha e la guida di contesto. Anche in chat: descrivi cosa vuoi fare.",
        canonical=f"{site}/comandi/",
        site=site,
        base="../",
        jsonld=json.dumps({
            "@context": "https://schema.org", "@type": "ItemList",
            "name": "Comandi FabGPT-FAQ",
            "itemListElement": [
                {"@type": "ListItem", "position": i + 1, "name": g["title"], "url": f"{site}/comandi/{g['slug']}/"}
                for i, g in enumerate(groups)
            ],
        }, ensure_ascii=False),
    )
    page += (
        '<nav class="crumbs" aria-label="Percorso"><a href="../">FabGPT-FAQ</a> › <span>Comandi</span></nav>\n'
        "<h1>Comandi pronti</h1>\n"
        '<p class="intro">Il comando giusto con il suo gotcha, per schede tematiche. Gli stessi comandi rispondono in <a href="../">chat</a>: descrivi cosa vuoi fare ("come sbanno un IP?", "il container si riavvia") e arriva la riga pronta.</p>\n'
        + cardsidx
    )
    page += close_page("../")
    (ROOT / "comandi").mkdir(parents=True, exist_ok=True)
    (ROOT / "comandi" / "index.html").write_text(page, encoding="utf-8")
    return urls


# The tools that contact a third party, with the origins they declare in their CSP.
CONNECTED_TOOLS = {
    "dns-lookup": " https://cloudflare-dns.com https://dns.google",
    "password-compromessa": " https://api.pwnedpasswords.com",
}


def _extract_connector_origins() -> str:
    """Single Source of Truth: extract exact HTTPS origins declared across tools_src/*connectors*.js and *media*.js."""
    src_dir = ROOT / "tools_src"
    if not src_dir.is_dir():
        return ""
    origins: set[str] = set()
    for pat in ("*connectors*.js", "*media*.js"):
        for src in sorted(src_dir.glob(pat)):
            text = src.read_text(encoding="utf-8")
            for blk in re.findall(r"\borigins\s*:\s*\[([^\]]+)\]", text):
                for u in re.findall(r"https://[a-z0-9.-]+(?::\d+)?", blk):
                    origins.add(u)
    return (" " + " ".join(sorted(origins))) if origins else ""


def _extract_media_csp_origins() -> dict[str, str]:
    """Single Source of Truth: extract exact third-party media whitelist origins by CSP directive."""
    src_dir = ROOT / "tools_src"
    out = {"img": set(), "media": set(), "frame": set()}
    if not src_dir.is_dir():
        return {k: "" for k in out}
    key_map = {"mediaImgOrigins": "img", "mediaAvOrigins": "media", "mediaFrameOrigins": "frame"}
    for pat in ("*connectors*.js", "*media*.js"):
        for src in sorted(src_dir.glob(pat)):
            text = src.read_text(encoding="utf-8")
            for js_key, dir_key in key_map.items():
                for blk in re.findall(rf"\b{js_key}\s*:\s*\[([^\]]+)\]", text):
                    for u in re.findall(r"https://[a-z0-9.-]+(?::\d+)?", blk):
                        out[dir_key].add(u)
    return {k: ((" " + " ".join(sorted(v))) if v else "") for k, v in out.items()}


def inject_csp() -> None:
    """Per-page Content-Security-Policy via meta tag (AGSSH Tier B: GitHub
    Pages cannot set response headers). default-src 'none'; each inline
    <script> block is allowed by its sha256 hash, so scripts never need
    'unsafe-inline'; style-src keeps 'unsafe-inline' (thousands of generated
    style attributes - a class-based refactor is future work). The two live
    tools and opt-in chat connectors declare their exact upstream origins in
    connect-src; chat media connectors declare exact third-party whitelists in
    img-src, media-src, and frame-src (zero wildcards); JSON-LD data blocks are
    non-executable and need no hash. Idempotent: any existing CSP meta is
    rebuilt from the page's current scripts."""
    import base64
    import hashlib
    script_re = re.compile(r"<script>([\s\S]*?)</script>")
    meta_re = re.compile(r'\n?<meta http-equiv="Content-Security-Policy"[^>]*>')
    extra_connect = {ROOT / "tools" / slug / "index.html": origins for slug, origins in CONNECTED_TOOLS.items()}
    chat_origins = _extract_connector_origins()
    if chat_origins:
        extra_connect[ROOT / "index.html"] = chat_origins
    media_csp = _extract_media_csp_origins()
    targets = [ROOT / "index.html", ROOT / "404.html"]
    for sub in ("q", "percorsi", "tools", "porta", "comandi", "trasparenza", "diagnostica", "widget", "embed", "en"):
        targets += sorted((ROOT / sub).rglob("index.html"))
    for f in targets:
        if not f.exists():
            continue
        html_text = meta_re.sub("", f.read_text(encoding="utf-8"))
        hashes = "".join(
            " 'sha256-" + base64.b64encode(hashlib.sha256(m.group(1).encode()).digest()).decode() + "'"
            for m in script_re.finditer(html_text)
        )
        wasm_tok = " 'wasm-unsafe-eval'" if "pdf-export.js" in html_text else ""
        if f == ROOT / "index.html":
            img_dir = f"img-src 'self' data: blob:{media_csp['img']}; "
            media_dir = f"media-src 'self' blob:{media_csp['media']}; " if media_csp["media"] else "media-src 'self' blob:; "
            frame_dir = f"frame-src{media_csp['frame']}; " if media_csp["frame"] else ""
        else:
            img_dir = "img-src 'self' data:; "
            media_dir = ""
            frame_dir = ""
        csp = (
            "default-src 'none'; "
            f"script-src 'self'{wasm_tok}{hashes}; "
            "style-src 'self' 'unsafe-inline'; "
            f"{img_dir}"
            f"{media_dir}"
            f"{frame_dir}"
            f"connect-src 'self'{extra_connect.get(f, '')}; "
            "base-uri 'none'; form-action 'self'; object-src 'none'; "
            "upgrade-insecure-requests"
        )
        html_text = html_text.replace(
            '<meta charset="UTF-8">',
            f'<meta charset="UTF-8">\n<meta http-equiv="Content-Security-Policy" content="{csp}">',
            1,
        )
        f.write_text(html_text, encoding="utf-8")


def stamp_assets(site: str) -> str:
    """Version every style.css/app.js/tools.js/page.js/palette.js reference with a
    content hash, stamp JSON dataset hashes into index.html, stamp search-index
    hash everywhere, and keep index.html URLs synced with config.siteUrl."""
    import hashlib
    asset_names = ("style.css", "app.js", "engine.js", "tools.js", "voice.js", "fabgpt-assistant.js", "pdf-export.js", "page.js", "palette.js", "scenes.js", "ambient.js")
    ver = {}
    for name in asset_names:
        p = ROOT / name
        if p.exists():
            ver[name] = hashlib.md5(p.read_bytes()).hexdigest()[:8]
    pat = re.compile(r"(style\.css|app\.js|engine\.js|tools\.js|voice\.js|fabgpt-assistant\.js|page\.js|palette\.js|scenes\.js|ambient\.js)(\?v=[0-9a-f]{8})?")
    idx_p = ROOT / "search-index.json"
    idx_hash = hashlib.md5(idx_p.read_bytes()).hexdigest()[:8] if idx_p.exists() else ""
    idx_meta_re = re.compile(r'\n?\s*<meta name="fab-index-v"[^>]*>')
    targets = [ROOT / "index.html", ROOT / "404.html"]
    for sub in ("q", "percorsi", "tools", "porta", "comandi", "trasparenza", "diagnostica", "widget", "embed", "en"):
        targets += sorted((ROOT / sub).rglob("index.html"))
    for f in targets:
        if not f.exists():
            continue
        html_text = f.read_text(encoding="utf-8")
        new = pat.sub(lambda m: f"{m.group(1)}?v={ver[m.group(1)]}" if m.group(1) in ver else m.group(0), html_text)
        if idx_hash:
            new = idx_meta_re.sub("", new)
            new = new.replace(
                '<meta name="referrer" content="no-referrer">',
                f'<meta name="referrer" content="no-referrer">\n<meta name="fab-index-v" content="{idx_hash}">',
                1,
            )
        if new != html_text:
            f.write_text(new, encoding="utf-8")

    # Stamp JSON data hashes + sync canonical/OG/JSON-LD siteUrl into index.html
    data_files = ("faq", "faq-index", "faq-en", "diagrams", "scenes", "ports", "commands", "ground", "dialog", "guard")
    dvers = []
    for key in data_files:
        p = ROOT / f"{key}.json"
        if p.exists():
            dvers.append(f"{key}={hashlib.md5(p.read_bytes()).hexdigest()[:8]}")
    chunks_dir = ROOT / "chunks"
    if chunks_dir.exists():
        for cp in sorted(chunks_dir.glob("faq-*.json")):
            dvers.append(f"{cp.stem}={hashlib.md5(cp.read_bytes()).hexdigest()[:8]}")
    idx = ROOT / "index.html"
    if idx.exists():
        txt = idx.read_text(encoding="utf-8")
        txt = re.sub(r'(<link rel="canonical" href=")[^"]+(">)', rf'\g<1>{site}/\g<2>', txt)
        txt = re.sub(r'(<meta property="og:url" content=")[^"]+(">)', rf'\g<1>{site}/\g<2>', txt)
        txt = re.sub(r'(<meta property="og:image" content=")[^"]+(">)', rf'\g<1>{site}/og/default.png\g<2>', txt)
        txt = re.sub(r'(<meta name="twitter:image" content=")[^"]+(">)', rf'\g<1>{site}/og/default.png\g<2>', txt)
        # Stamp live entry count into #hero-count at build time for 0ms zero-CLS first paint
        n_entries = len(json.loads((ROOT / "faq.json").read_text(encoding="utf-8"))["entries"])
        n_fmt = f"{n_entries:,}".replace(",", ".")
        txt = re.sub(r'(<span id="hero-count">)[^<]*(</span>)', rf'\g<1>{n_fmt} risposte curate\g<2>', txt)
        if dvers:
            meta_tag = f'<meta name="fab-data-v" content="{"&".join(dvers)}">'
            txt = re.sub(r'\n?\s*<meta name="fab-data-v"[^>]*>', "", txt)
            txt = txt.replace(
                '<meta name="referrer" content="no-referrer">',
                f'<meta name="referrer" content="no-referrer">\n  {meta_tag}',
                1,
            )
        idx.write_text(txt, encoding="utf-8")

    # Also stamp fab-data-v into embed/index.html so air-gapped embeds use immutable ?v=<hash> URLs
    emb = ROOT / "embed" / "index.html"
    if emb.exists() and dvers:
        etxt = emb.read_text(encoding="utf-8")
        meta_tag = f'<meta name="fab-data-v" content="{"&".join(dvers)}">'
        etxt = re.sub(r'\n?\s*<meta name="fab-data-v"[^>]*>', "", etxt)
        etxt = etxt.replace(
            '<meta name="referrer" content="no-referrer">',
            f'<meta name="referrer" content="no-referrer">\n  {meta_tag}',
            1,
        )
        emb.write_text(etxt, encoding="utf-8")

    return "/".join(ver[n] for n in asset_names if n in ver)


REPO_LINK = re.compile(r"github\.com/fabriziosalmi/([A-Za-z0-9_.-]+)")


def solution_box(e, answer_md: str, by_id: dict) -> str:
    """Refined funnel card: when the answer links one of Fabrizio's repos,
    promote it to a small 'ready-made solution' card below the answer.
    Skipped on the repo's own portfolio page (it would be self-referential)."""
    for repo in REPO_LINK.findall(answer_md):
        repo = repo.removesuffix(".git").rstrip(".")
        if repo == e["id"]:
            continue
        pe = by_id.get(repo)
        gh = f"https://github.com/fabriziosalmi/{repo}"
        if pe is not None:
            desc = html.escape(pe["question"])
            scheda = f'<a href="../{pe["slug"]}/">La scheda completa →</a>'
        else:
            desc = "Progetto open source di Fabrizio Salmi, citato in questa risposta."
            scheda = ""
        return (
            '<aside class="sol-box">'
            '<span class="sol-kicker">La soluzione pronta</span>'
            f"<strong>{html.escape(repo)}</strong>"
            f"<p>{desc}</p>"
            f'<div class="sol-links">{scheda}'
            f'<a href="{gh}" target="_blank" rel="noopener">GitHub ↗</a></div>'
            "</aside>"
        )
    return ""


def ref3p_box(e: dict) -> str:
    """Authoritative third-party link: always last, at most 1 per entry,
    distinct styling, new tab + explicit leaving-site warning tooltip."""
    r = e.get("ref3p")
    if not isinstance(r, dict) or not r.get("url") or not r.get("label"):
        return ""
    url = html.escape(r["url"], quote=True)
    lbl = html.escape(r["label"])
    warn = "Stai uscendo da chat.fabriziosalmi.com verso un sito di terze parti (si apre in una nuova scheda)"
    return (
        '<div class="ref3p-row">'
        f'<a class="ref3p-link" href="{url}" target="_blank" rel="noopener noreferrer" '
        f'title="{warn}" data-warn="Stai uscendo verso un sito di terze parti (nuova scheda)">'
        '<span class="ref3p-tag">Terze parti</span>'
        f'<span class="ref3p-lbl">{lbl}</span>'
        '<span class="ref3p-ext" aria-hidden="true">↗</span>'
        '</a></div>'
    )


def assemble_tools_js() -> None:
    """Deterministically assemble tools.js from modular tools_src/*.js files."""
    src_dir = ROOT / "tools_src"
    if not src_dir.is_dir():
        return
    parts = sorted(src_dir.glob("*.js"))
    if not parts:
        return
    bundle = "\n\n".join(p.read_text(encoding="utf-8").rstrip() for p in parts) + "\n"
    (ROOT / "tools.js").write_text(bundle, encoding="utf-8")


def build_en_q(entries, en_map, site, verticals) -> list:
    """Render /en/q/ hub and /en/q/<en-slug>/ pages for curated English FAQs."""
    if not en_map:
        return []
    by_id = {e["id"]: e for e in entries}
    en_root = ROOT / "en" / "q"
    en_root.mkdir(parents=True, exist_ok=True)
    urls = [f"{site}/en/q/"]
    en_by_vert: dict[str, list[tuple[dict, dict]]] = {}

    for eid, en_data in en_map.items():
        it_e = by_id.get(eid)
        if not it_e:
            continue
        en_slug = en_data["slug"]
        en_q = en_data["question"]
        en_ans = en_data["answer"]
        en_url = f"{site}/en/q/{en_slug}/"
        it_url = f"{site}/q/{it_e['slug']}/"
        vkey = it_e.get("vertical") or "security"
        vlabel = verticals.get(vkey, vkey.title())
        en_by_vert.setdefault(vkey, []).append((it_e, en_data))
        hreflang = (
            f'<link rel="alternate" hreflang="en" href="{en_url}">\n'
            f'<link rel="alternate" hreflang="it" href="{it_url}">\n'
            f'<link rel="alternate" hreflang="x-default" href="{it_url}">\n'
        )
        en_jsonld = [
            {
                "@context": "https://schema.org",
                "@type": "TechArticle",
                "headline": en_q,
                "description": meta_description(en_ans),
                "mainEntityOfPage": {"@type": "WebPage", "@id": en_url},
                "image": f"{site}/og/default.png",
                "author": {
                    "@type": "Person",
                    "name": "Fabrizio Salmi",
                    "url": "https://github.com/fabriziosalmi",
            "logo": f"{site}/brand/fs-solid.svg",
                    "sameAs": [
                        "https://github.com/fabriziosalmi",
                        "https://www.linkedin.com/in/fabriziosalmi",
                        "https://fabriziosalmi.github.io/identity/",
                    ],
                },
                "publisher": {"@type": "Organization", "name": "FabGPT-FAQ", "url": f"{site}/"},
                "inLanguage": "en",
                "articleSection": vlabel,
            },
            {
                "@context": "https://schema.org",
                "@type": "FAQPage",
                "mainEntity": [{
                    "@type": "Question",
                    "name": en_q,
                    "acceptedAnswer": {"@type": "Answer", "text": md_to_plain(en_ans)},
                }],
            },
            {
                "@context": "https://schema.org",
                "@type": "BreadcrumbList",
                "itemListElement": [
                    {"@type": "ListItem", "position": 1, "name": "FabGPT-FAQ", "item": f"{site}/?lang=en"},
                    {"@type": "ListItem", "position": 2, "name": "Questions (EN)", "item": f"{site}/en/q/"},
                    {"@type": "ListItem", "position": 3, "name": en_q, "item": en_url},
                ],
            },
        ]
        rel_items = []
        for oid, odata in en_map.items():
            if oid == eid:
                continue
            oe = by_id.get(oid)
            if oe and oe.get("vertical") == vkey:
                rel_items.append(f'<li><a href="../{odata["slug"]}/">{html.escape(odata["question"])}</a></li>')
            if len(rel_items) >= 5:
                break
        if len(rel_items) < 4:
            for oid, odata in en_map.items():
                if oid == eid:
                    continue
                item = f'<li><a href="../{odata["slug"]}/">{html.escape(odata["question"])}</a></li>'
                if item not in rel_items:
                    rel_items.append(item)
                if len(rel_items) >= 5:
                    break

        page = path_head(
            title=html.escape(seo_title(en_q)),
            description=html.escape(meta_description(en_ans)),
            canonical=en_url,
            base="../../../",
            site=site,
            jsonld=json.dumps(en_jsonld, ensure_ascii=False),
            section="q/",
            lang="en",
            extra_head=hreflang,
        )
        page += f"""  <nav class="crumbs" aria-label="Breadcrumb"><a href="../../../?lang=en">FabGPT</a> / <a href="../">Questions (EN)</a> / <span>{html.escape(vlabel)}</span></nav>
  <article>
    <div class="meta-line">
      <span class="meta-dot"></span>
      <span>Runbook · EN</span>
      <span>·</span>
      <span>{html.escape(vlabel)}</span>
      <span>·</span>
      <a href="../../../q/{it_e['slug']}/">Leggi in Italiano</a>
    </div>
    <h1 id="page-question">{html.escape(en_q)}</h1>
    <div class="answer" id="page-answer">{render_md(en_ans).replace('Copia codice', 'Copy code to clipboard')}</div>
    <div class="qa-actions" style="margin-top:20px">
      <button type="button" class="qa-pdf-btn" id="export-pdf-btn" title="Export runbook to editorial PDF offline" aria-label="Export runbook to PDF">
        <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><polyline points="14 2 14 8 20 8"/><line x1="12" y1="18" x2="12" y2="12"/><polyline points="9 15 12 18 15 15"/></svg>
        <span>PDF</span>
      </button>
      <button type="button" class="qa-pdf-btn qa-typ-btn" id="export-typ-btn" title="Download Typst source (.typ)" aria-label="Download Typst source">
        <span>.typ</span>
      </button>
      <a class="cta" href="../../../?lang=en&amp;q={html.escape(eid)}">{icon("chat")} Open in chat</a>
    </div>
  </article>
  <section class="related" aria-label="Related English questions">
    <h2>Related questions (EN)</h2>
    <ul>{"".join(rel_items)}</ul>
  </section>
<script src="../../../pdf-export.js" defer></script>
"""
        page += close_page("../../../")
        d = en_root / en_slug
        d.mkdir(parents=True, exist_ok=True)
        (d / "index.html").write_text(page, encoding="utf-8")
        urls.append(en_url)

    hub_hreflang = (
        f'<link rel="alternate" hreflang="en" href="{site}/en/q/">\n'
        f'<link rel="alternate" hreflang="it" href="{site}/q/">\n'
        f'<link rel="alternate" hreflang="x-default" href="{site}/q/">\n'
    )
    hub_jsonld = [{
        "@context": "https://schema.org",
        "@type": "CollectionPage",
        "name": "Core Technical Questions (EN) | FabGPT-FAQ",
        "url": f"{site}/en/q/",
        "inLanguage": "en",
        "description": "Curated English technical runbooks on cybersecurity, AI/LLM security, Proxmox VE, Cloudflare, and deterministic infrastructure.",
    }]
    hub_sections = []
    for vkey, items in en_by_vert.items():
        vlabel = verticals.get(vkey, vkey.title())
        lis = "".join(
            f'<li><a href="{odata["slug"]}/">{html.escape(odata["question"])}</a></li>'
            for _, odata in items
        )
        hub_sections.append(f'<section class="idx-sec"><h2>{html.escape(vlabel)} ({len(items)})</h2><ul>{lis}</ul></section>')

    hub = path_head(
        title="Technical Questions (EN)",
        description="Curated English technical runbooks on cybersecurity, AI/LLM security, Proxmox VE, Cloudflare, and open-source infrastructure.",
        canonical=f"{site}/en/q/",
        base="../../",
        site=site,
        jsonld=json.dumps(hub_jsonld, ensure_ascii=False),
        section="q/",
        lang="en",
        extra_head=hub_hreflang,
    )
    hub += f"""  <nav class="crumbs" aria-label="Breadcrumb"><a href="../../?lang=en">FabGPT</a> / <span>Questions (EN)</span></nav>
  <h1>Core Technical Questions (EN)</h1>
  <p class="lead">{len(en_map)} curated English runbooks on cybersecurity, AI &amp; LLM defense, Proxmox VE, Cloudflare, and deterministic infrastructure. <a href="../../q/">Browse all {len(entries)} Italian entries →</a></p>
  {"".join(hub_sections)}
"""
    hub += close_page("../../")
    (en_root / "index.html").write_text(hub, encoding="utf-8")

    # /en/ landing hub (prevents 404 on /en/ and exposes EN chat, runbooks, tools, llms-en.txt)
    en_home_hreflang = (
        f'<link rel="alternate" hreflang="en" href="{site}/en/">\n'
        f'<link rel="alternate" hreflang="it" href="{site}/">\n'
        f'<link rel="alternate" hreflang="x-default" href="{site}/">\n'
    )
    en_home_jsonld = [{
        "@context": "https://schema.org",
        "@type": "CollectionPage",
        "name": "FabGPT-FAQ (English)",
        "url": f"{site}/en/",
        "inLanguage": "en",
        "description": "Deterministic technical assistant by Fabrizio Salmi: curated English runbooks, offline diagnostic tools, and no generated text while you read.",
    }]
    en_home = path_head(
        title="FabGPT-FAQ (English)",
        description="Deterministic technical assistant by Fabrizio Salmi: curated English runbooks, offline diagnostic tools, and no generated text while you read.",
        canonical=f"{site}/en/",
        base="../",
        site=site,
        jsonld=json.dumps(en_home_jsonld, ensure_ascii=False),
        section="en/",
        lang="en",
        extra_head=en_home_hreflang,
    )
    en_home += f"""  <nav class="crumbs" aria-label="Breadcrumb"><a href="../?lang=en">FabGPT</a> / <span>English</span></nav>
  <h1>FabGPT-FAQ (English)</h1>
  <p class="lead">Deterministic technical assistant by Fabrizio Salmi: curated runbooks, offline browser tools, and no generated text while you read. <a href="../">Italian edition →</a></p>
  <section class="idx-sec">
    <h2>Entry Points</h2>
    <ul>
      <li><a href="../?lang=en">Interactive Deterministic Chat (EN)</a></li>
      <li><a href="q/">Core Technical Runbooks ({len(en_map)} curated English entries)</a></li>
      <li><a href="tools/">Offline Deterministic Tools ({len(TOOLS)} air-gapped browser tools)</a></li>
      <li><a href="../llms-en.txt">AI / LLM Context Index (llms-en.txt)</a></li>
    </ul>
  </section>
"""
    en_home += close_page("../")
    (ROOT / "en" / "index.html").write_text(en_home, encoding="utf-8")
    urls.insert(0, f"{site}/en/")
    return urls


def stamp_readme(numbers: dict) -> None:
    """Write the counts README.md states between an opening comment "n:key" and
    a closing comment "/n".

    Counts the build can compute are written here, so the build freshness
    check catches a stale one. Counts only a gate knows (how many checks it ran)
    are compared by that gate with the README: see MEASURED."""
    mark = re.compile(r"(<!-{2}n:(\w+)-{2}>)[^<]*(<!-{2}/n-{2}>)")
    path = ROOT / "README.md"
    text = path.read_text(encoding="utf-8")
    keys = {m.group(2) for m in mark.finditer(text)}
    unknown = keys - set(numbers) - MEASURED
    assert not unknown, f"README.md uses counts nobody provides: {sorted(unknown)}"
    unused = (set(numbers) | MEASURED) - keys
    assert not unused, f"counts provided but not in README.md: {sorted(unused)}"

    def stamp(m):
        return m.group(0) if m.group(2) in MEASURED else f"{m.group(1)}{numbers[m.group(2)]:,}{m.group(3)}"

    path.write_text(mark.sub(stamp, text), encoding="utf-8")


# Compared with the README by tools_test.mjs, dialogcheck.py and uicheck.mjs.
MEASURED = {"unit", "parity", "ui"}


def _resolve_build_commit() -> str:
    """Return deterministic source commit identifier (GITHUB_SHA or git rev-parse)."""
    env_sha = (os.environ.get("GITHUB_SHA") or "").strip()
    if env_sha:
        return env_sha[:12]
    try:
        out = subprocess.check_output(["git", "rev-parse", "--short=12", "HEAD"], cwd=ROOT, text=True, stderr=subprocess.DEVNULL)
        return out.strip()
    except Exception:
        return "unknown"


def _finalize_sw_and_readme(entries, en_map, paths_meta, urls, sidx, by_vertical, sw_src, sw_ver, stamped, stamp_code, stamp_html) -> None:
    """Write Service Worker, version.json, stamp provenance headers across all HTML surfaces, and update README counters."""
    (ROOT / "sw.js").write_text(sw_src, encoding="utf-8")
    if "--write-version" in sys.argv:
        build_commit = _resolve_build_commit()
        (ROOT / "dist").mkdir(exist_ok=True)
        (ROOT / "dist" / "version.json").write_text(
            json.dumps({"build_commit": build_commit, "sw_version": sw_ver, "entries": len(entries)}, indent=2) + "\n",
            encoding="utf-8",
        )
    stamp_code(ROOT / "sw.js")
    for _top_html in ("index.html", "404.html"):
        stamp_html(ROOT / _top_html)
    for _html_dir in ("q", "tools", "en", "comandi", "percorsi", "porta", "diagnostica", "trasparenza", "widget"):
        _d = ROOT / _html_dir
        if _d.is_dir():
            for _hf in sorted(_d.rglob("*.html")):
                stamp_html(_hf)

    def read(name):
        return json.loads((ROOT / name).read_text(encoding="utf-8"))

    convos = read("convos.json")
    stamp_readme({
        "entries": len(entries),
        "en": len(en_map),
        "paths": len(paths_meta),
        "tools": len(TOOLS),
        "offline": len(TOOLS) - len(CONNECTED_TOOLS),
        "ports": len(read("ports.json")["ports"]),
        "sitemap": len(urls),
        "cmdk": len(sidx),
        "topics": len(by_vertical),
        "tests": len(read("tests.json")),
        "tests_en": len(read("tests_en.json")),
        "turns": max(len(c["turns"]) for c in (convos["convos"] if isinstance(convos, dict) else convos)),
        "known": len(read("tests.json")) + len(read("tests_en.json")) + len(entries) + len(read("tests_commands.json")),
        "blind": sum(len(v) for v in read("blind.json")["sets"].values()),
    })
    print(f"Built {len(entries)} pages + {len(paths_meta)} percorsi + index + search-index ({len(sidx)} items) + sitemap ({len(urls)} URLs) + llms.txt + llms-full.txt + 404 + CSP + sw.js ({sw_ver}) + provenance. Assets v: {stamped}")


def build_site() -> None:
    assemble_tools_js()
    db = json.loads((ROOT / "faq.json").read_text(encoding="utf-8"))
    en_path = ROOT / "faq-en.json"
    en_map = json.loads(en_path.read_text(encoding="utf-8")).get("entries", {}) if en_path.exists() else {}
    site = db["config"]["siteUrl"].rstrip("/")
    entries = db["entries"]
    ids = [e["id"] for e in entries]
    slugs = [e["slug"] for e in entries]
    if len(set(ids)) != len(ids):
        raise ValueError(f"duplicate entry id detected ({len(ids) - len(set(ids))} duplicates)")
    if len(set(slugs)) != len(slugs):
        raise ValueError(f"duplicate entry slug detected ({len(slugs) - len(set(slugs))} duplicates)")
    # '{n}' in any answer resolves to the live entry count (mirrors app.js):
    # no hardcoded numbers that drift stale as the knowledge base grows
    DEEP.update(badges.deep_ids(entries, badges.context(FACT_OK)))
    REVIEWED.update(badges.reviewed(entries))   # before {n} is replaced: the hash is of what the file says
    for e in entries:
        e["answers"] = [a.replace("{n}", str(len(entries))) for a in e["answers"]]
    verticals = {v["id"]: v["label"] for v in db.get("verticals", [])}
    dpath = ROOT / "diagrams.json"
    diagrams = json.loads(dpath.read_text(encoding="utf-8")) if dpath.exists() else {}
    spath = ROOT / "scenes.json"
    scenes = json.loads(spath.read_text(encoding="utf-8")) if spath.exists() else {}
    for sid, sc in scenes.items():
        if sid not in diagrams:
            diagrams[sid] = render_scene_svg(sc)

    q_stage = ROOT / ".q.staging"
    if q_stage.exists():
        shutil.rmtree(q_stage)
    q_stage.mkdir()

    # --- one page per question ---
    by_slug = {e["slug"]: e for e in entries}
    by_id_entry = {e["id"]: e for e in entries}
    entries_by_vert: dict[str, list[dict]] = {}
    for _e in entries:
        entries_by_vert.setdefault(_e["vertical"], []).append(_e)
    for e in entries:
        answer_md = e["answers"][0]
        words = len(md_to_plain(answer_md).split())
        reading_time = max(1, math.ceil(words / 140))

        # Prev / Next in same vertical (pre-grouped O(1) lookup, PERF-05)
        vert_list = entries_by_vert.get(e["vertical"], [])
        try:
            curr_idx = next(i for i, x in enumerate(vert_list) if x["id"] == e["id"])
            prev_entry = vert_list[curr_idx - 1] if curr_idx > 0 else None
            next_entry = vert_list[curr_idx + 1] if curr_idx < len(vert_list) - 1 else None
        except StopIteration:
            prev_entry = None
            next_entry = None

        page_nav_parts = ['<nav class="page-nav" aria-label="Navigazione tra domande">']
        if prev_entry:
            page_nav_parts.append(
                f'<a class="page-nav-card prev" href="../{prev_entry["slug"]}/">'
                f'<span class="nav-dir">← Precedente</span>'
                f'<span class="nav-title">{html.escape(prev_entry["question"])}</span></a>'
            )
        else:
            page_nav_parts.append('<div class="page-nav-card placeholder"></div>')
        if next_entry:
            page_nav_parts.append(
                f'<a class="page-nav-card next" href="../{next_entry["slug"]}/">'
                f'<span class="nav-dir">Successiva →</span>'
                f'<span class="nav-title">{html.escape(next_entry["question"])}</span></a>'
            )
        else:
            page_nav_parts.append('<div class="page-nav-card placeholder"></div>')
        page_nav_parts.append("</nav>")
        page_nav = "".join(page_nav_parts)

        # Related = the curated `suggest` cross-references first, then same-vertical, then others, up to 6.
        seen = {e["slug"]}
        others = []
        for slug in e.get("suggest", []):
            o = by_slug.get(slug)
            if o and o["slug"] not in seen:
                others.append(o)
                seen.add(o["slug"])
        for o in entries:
            if o["slug"] not in seen and o["vertical"] == e["vertical"]:
                others.append(o)
                seen.add(o["slug"])
        for o in entries:
            if o["slug"] not in seen:
                others.append(o)
                seen.add(o["slug"])
        related = "".join(
            f'<li><a href="../{o["slug"]}/">{html.escape(o["question"])}</a></li>' for o in others[:6]
        )
        vlabel = verticals.get(e["vertical"], "")
        d = q_stage / e["slug"]
        d.mkdir(parents=True, exist_ok=True)
        # concept diagram (inline SVG) after the answer, in a <figure>
        dg = diagrams.get(e["id"], "")
        figure = (
            (
                f'<figure class="diagram" aria-label="Schema: {html.escape(e["question"])}">'
                f'<button type="button" class="copy-diagram-btn" aria-label="Copia codice SVG dello schema">'
                f'<svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="9" y="9" width="13" height="13" rx="2" ry="2"></rect><path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"></path></svg>'
                f"<span>SVG</span></button>"
                f"{dg}</figure>"
            )
            if dg
            else ""
        )
        # PNG OG card priority: tailored diagram PNG -> vertical PNG -> default PNG
        if dg:
            (d / "og.svg").write_text(og_card(e["question"], dg), encoding="utf-8")
        if (ROOT / "og" / "q" / f"{e['slug']}.png").exists():
            ogimg = f"{site}/og/q/{e['slug']}.png"
        elif (ROOT / "og" / f"v-{e['vertical']}.png").exists():
            ogimg = f"{site}/og/v-{e['vertical']}.png"
        else:
            ogimg = f"{site}/og/default.png"
        canon = f"{site}/q/{e['slug']}/"
        jsonld = [
            {
                "@context": "https://schema.org",
                "@type": "TechArticle",
                "headline": e["question"],
                "description": meta_description(answer_md),
                "mainEntityOfPage": {"@type": "WebPage", "@id": canon},
                "image": ogimg,
                "author": {
                    "@type": "Person",
                    "name": "Fabrizio Salmi",
                    "url": "https://github.com/fabriziosalmi",
                    "sameAs": [
                        "https://github.com/fabriziosalmi",
                        "https://www.linkedin.com/in/fabriziosalmi",
                        "https://fabriziosalmi.github.io/identity/",
                    ],
                },
                "publisher": {
                    "@type": "Organization",
                    "name": "FabGPT-FAQ",
                    "url": f"{site}/",
            "logo": f"{site}/brand/fs-solid.svg",
                },
                "inLanguage": "it",
                "articleSection": vlabel,
                "speakable": {
                    "@type": "SpeakableSpecification",
                    "cssSelector": ["h1", ".answer"],
                },
            },
            {
                "@context": "https://schema.org",
                "@type": "FAQPage",
                "mainEntity": [
                    {
                        "@type": "Question",
                        "name": e["question"],
                        "acceptedAnswer": {"@type": "Answer", "text": md_to_plain(answer_md)},
                    }
                ],
            },
            {
                "@context": "https://schema.org",
                "@type": "BreadcrumbList",
                "itemListElement": [
                    {"@type": "ListItem", "position": 1, "name": "FabGPT-FAQ", "item": f"{site}/"},
                    {"@type": "ListItem", "position": 2, "name": "Tutte le domande", "item": f"{site}/q/"},
                    {"@type": "ListItem", "position": 3, "name": vlabel, "item": canon},
                ],
            },
        ]
        share_x = f"https://x.com/intent/tweet?text={quote(e['question'] + ' | FabGPT-FAQ')}&url={quote(canon)}"
        share_li = f"https://www.linkedin.com/sharing/share-offsite/?url={quote(canon)}"
        en_item = en_map.get(e["id"])
        page_hreflang = (
            f'<link rel="alternate" hreflang="it" href="{canon}">\n'
            f'<link rel="alternate" hreflang="en" href="{site}/en/q/{en_item["slug"]}/">\n'
            f'<link rel="alternate" hreflang="x-default" href="{canon}">\n'
            if en_item else ""
        )
        page = PAGE.format(
            title=html.escape(seo_title(e["question"])),
            ogtitle=html.escape(e["question"]),
            description=html.escape(meta_description(answer_md)),
            canonical=canon,
            extra_head=page_hreflang,
            base="../../",
            site=site,
            ogimg=ogimg,
            theme_head=THEME_HEAD,
            top_controls=TOPBAR_CONTROLS,
            share_x=share_x,
            share_li=share_li,
            jsonld=json.dumps(jsonld, ensure_ascii=False),
            vertical=html.escape(vlabel),
            glyph_svg=glyph(e["vertical"]),
            reading_time=reading_time,
            sbar=section_bar("../../", "q/"),
            foot=footer("../../"),
            ic_clock=icon("clock"),
            fact_badge=fact_badge(e["id"]),
            class_badges=class_badges(e["id"]),
            ic_check=icon("check"),
            ic_chat=icon("chat"),
            toolbanner=(
                f'<a class="tool-pill-soft" href="{TOOL_BANNERS[e["id"]][0]}">{icon(TOOL_BANNERS[e["id"]][1])} <span>{TOOL_BANNERS[e["id"]][2]}</span></a>'
                if e["id"] in TOOL_BANNERS else ""
            ),
            question=html.escape(e["question"]),
            answer=render_md(answer_md).replace('href="q/', 'href="../') + figure,
            id=e["id"],
            solution=solution_box(e, answer_md, by_id_entry) + ref3p_box(e),
            page_nav=page_nav,
            related=related,
        )
        (d / "index.html").write_text(page, encoding="utf-8")

    for old_slug, new_slug in RETIRED_Q.items():
        assert old_slug not in by_slug, f"retired slug {old_slug} is still a live entry"
        assert new_slug in by_slug, f"retired slug {old_slug} points to missing {new_slug}"
        write_redirect(q_stage / old_slug, f"../{new_slug}/", f"{site}/q/{new_slug}/", by_slug[new_slug]["question"])

    # --- index page with full FAQPage JSON-LD, instant search & vertical chips ---


    total = len(entries)
    by_vertical = {vid: [e for e in entries if e["vertical"] == vid] for vid in verticals}
    by_vertical = {vid: es for vid, es in by_vertical.items() if es}
    chips_html = f'<button type="button" class="filter-chip active" data-v="all">Tutti ({total})</button>'
    sections = ""
    for vid, es in by_vertical.items():
        label = html.escape(verticals[vid])
        chips_html += f'<button type="button" class="filter-chip" data-v="{vid}">{label} ({len(es)})</button>'
        items = "".join(f'<li><a href="{e["slug"]}/">{html.escape(e["question"])}</a></li>' for e in es)
        sections += (
            f'<div class="v-sec" data-v="{vid}">\n'
            f'<h2>{glyph(vid)}<span><a href="argomenti/{vid}/">{label}</a></span></h2>\n'
            f"<ul>{items}</ul>\n"
            f"</div>\n"
        )

    def topic_url(vid):
        return f"{site}/q/argomenti/{vid}/"

    # The answers live in their own pages, each with its FAQPage block: the
    # index only says what is there. It used to repeat all of them.
    index_jsonld = [
        {
            "@context": "https://schema.org",
            "@type": "WebSite",
            "name": "FabGPT-FAQ",
            "alternateName": ["FabGPT", "chat.fabriziosalmi.com"],
            "url": f"{site}/",
            "sameAs": [
                "https://github.com/fabriziosalmi/fabgpt-faq",
                "https://fabriziosalmi.github.io/fabgpt-faq/",
            ],
            "inLanguage": "it",
            "description": "chat.fabriziosalmi.com è la nuova sede canonica di FabGPT-FAQ: assistente tecnico deterministico di Fabrizio Salmi (ecosistema FabGPT insieme a FabGPT-coder su code.fabriziosalmi.com).",
        },
        {
            "@context": "https://schema.org",
            "@type": "Organization",
            "name": "Fabrizio Salmi",
            "url": "https://github.com/fabriziosalmi",
        },
        {
            "@context": "https://schema.org",
            "@type": "CollectionPage",
            "name": "Tutte le domande",
            "url": f"{site}/q/",
            "inLanguage": "it",
            "hasPart": [
                {"@type": "CollectionPage", "name": verticals[vid], "url": topic_url(vid)} for vid in by_vertical
            ],
        },
    ]

    topics_root = q_stage / "argomenti"
    assert "argomenti" not in by_slug, "an entry slug collides with /q/argomenti/"
    write_redirect(topics_root, "../", f"{site}/q/", "Tutte le domande")
    for vid, es in by_vertical.items():
        label = verticals[vid]
        items = "".join(
            f'<li><a href="../../{e["slug"]}/">{html.escape(e["question"])}</a>'
            f"<p>{html.escape(meta_description(md_to_plain(e['answers'][0])))}</p></li>"
            for e in es
        )
        d = topics_root / vid
        d.mkdir(parents=True, exist_ok=True)
        (d / "index.html").write_text(
            INDEX.format(
                base="../../../",
                title=html.escape(f"Domande su {label}"),
                description=html.escape(f"{len(es)} domande e risposte su {label}: elenco completo con una riga di sintesi per ciascuna."),
                canonical=topic_url(vid),
                extra_head="",
                site=site,
                total=len(es),
                theme_head=THEME_HEAD,
                top_controls=TOPBAR_CONTROLS,
                sbar=section_bar("../../../", "q/"),
                foot=footer("../../../"),
                crumbs='<p class="crumbs"><a href="../../">Tutte le domande</a></p>\n  ',
                intro=f"{len(es)} risposte curate, una pagina per domanda.",
                percorsi="",
                chips=f'<button type="button" class="filter-chip active" data-v="all">Tutti ({len(es)})</button>',
                jsonld=json.dumps(
                    [
                        {
                            "@context": "https://schema.org",
                            "@type": "CollectionPage",
                            "name": f"Domande su {label}",
                            "url": topic_url(vid),
                            "inLanguage": "it",
                            "isPartOf": {"@type": "CollectionPage", "name": "Tutte le domande", "url": f"{site}/q/"},
                        },
                        {
                            "@context": "https://schema.org",
                            "@type": "BreadcrumbList",
                            "itemListElement": [
                                {"@type": "ListItem", "position": 1, "name": "FabGPT-FAQ", "item": f"{site}/"},
                                {"@type": "ListItem", "position": 2, "name": "Tutte le domande", "item": f"{site}/q/"},
                                {"@type": "ListItem", "position": 3, "name": label, "item": topic_url(vid)},
                            ],
                        },
                    ],
                    ensure_ascii=False,
                ),
                sections=f'<div class="v-sec" data-v="{vid}">\n<ul>{items}</ul>\n</div>\n',
            ),
            encoding="utf-8",
        )
    # --- percorsi (guided paths), tools, porte ---
    path_urls = build_paths(db, entries, site)
    path_urls += build_tools(db, entries, site)
    path_urls += build_en_q(entries, en_map, site, verticals)
    path_urls += build_ports(db, entries, site)
    path_urls += build_commands(db, entries, site)
    path_urls += build_transparency(site)
    path_urls += build_diagnostics(site, path_head, close_page)
    path_urls += build_widget_builder(site, path_head, close_page)
    build_feed(site, entries, md_to_plain)
    paths_meta = (
        json.loads((ROOT / "paths.json").read_text(encoding="utf-8"))["paths"]
        if (ROOT / "paths.json").exists() else []
    )
    percorsi_strip = ""
    if paths_meta:
        cards = "".join(
            f'<a class="path-card" href="../percorsi/{p["slug"]}/">'
            f'<span class="n">{len(p["steps"])} tappe</span><br><b>{html.escape(p["title"])}</b>'
            f"<p>{html.escape(p['tagline'])}</p></a>"
            for p in paths_meta
        )
        percorsi_strip = f'<div class="paths-strip">{cards}</div>'

    hub_q_hreflang = (
        f'<link rel="alternate" hreflang="it" href="{site}/q/">\n'
        f'<link rel="alternate" hreflang="en" href="{site}/en/q/">\n'
        f'<link rel="alternate" hreflang="x-default" href="{site}/q/">\n'
        if en_map else ""
    )
    (q_stage / "index.html").write_text(
        INDEX.format(
            description="Tutte le domande e risposte di FabGPT-FAQ: cybersecurity, AI, Proxmox, Cloudflare e i progetti open source di Fabrizio Salmi.",
            base="../",
            title="Tutte le domande",
            crumbs="",
            intro="La knowledge base completa di FabGPT-FAQ: cybersecurity, AI, Proxmox, Cloudflare e i progetti open source di Fabrizio Salmi.",
            canonical=f"{site}/q/",
            extra_head=hub_q_hreflang,
            site=site,
            total=len(entries),
            theme_head=THEME_HEAD,
            top_controls=TOPBAR_CONTROLS,
            sbar=section_bar("../", "q/"),
            foot=footer("../"),
            percorsi=percorsi_strip,
            chips=chips_html,
            jsonld=json.dumps(index_jsonld, ensure_ascii=False),
            sections=sections,
        ),
        encoding="utf-8",
    )
    q_prev = ROOT / ".q.prev"
    if q_prev.exists():
        shutil.rmtree(q_prev)
    if OUT.exists():
        OUT.rename(q_prev)
    q_stage.rename(OUT)
    if q_prev.exists():
        shutil.rmtree(q_prev)

    # --- faq-index.json + chunks/faq-<vertical>.json: split boot index from answer payloads ---
    chunks_dir = ROOT / "chunks"
    chunks_dir.mkdir(exist_ok=True)
    by_vert_chunks: dict[str, dict[str, list[str]]] = {}
    index_entries = []
    for e in entries:
        v = e.get("vertical") or "other"
        by_vert_chunks.setdefault(v, {})[e["id"]] = e.get("answers", [])
        slim = {k: val for k, val in e.items() if k != "answers"}
        slim["ac"] = len(e.get("answers", []))
        if e["id"] in FACT_OK:
            slim["fc"] = 1
        if e["id"] in DEEP:
            slim["dp"] = 1
        if e["id"] in REVIEWED:
            slim["rv"] = REVIEWED[e["id"]]
        if e["id"] in en_map:
            en_e = en_map[e["id"]]
            slim["en"] = {"slug": en_e["slug"], "q": en_e["question"]}
            existing_kw = {k.lower() for k in slim.get("keywords", [])}
            extra_kw = [k for k in en_e.get("keywords", []) if k.lower() not in existing_kw]
            if extra_kw:
                slim["keywords"] = list(slim.get("keywords", [])) + extra_kw
        index_entries.append(slim)
    lex_path = ROOT / "lexicon.json"
    lex_data = json.loads(lex_path.read_text(encoding="utf-8")) if lex_path.exists() else {}
    cmds_path = ROOT / "commands.json"
    cmds_cards = json.loads(cmds_path.read_text(encoding="utf-8")).get("cards", []) if cmds_path.exists() else []
    grd_path = ROOT / "ground.json"
    grd_raw = json.loads(grd_path.read_text(encoding="utf-8")) if grd_path.exists() else []
    grd_entries = grd_raw.get("entries", []) if isinstance(grd_raw, dict) else grd_raw
    sem_data = build_static_embeddings(entries, cmds_cards, grd_entries)

    # --- Unified Entity Graph (Phase 3): FAQ/ground <-> commands, tools, diagnostics, OSS repos ---
    TOOL_RULES = [
        ("verifica-csp", "Verifica CSP", ("csp", "content security policy", "strict-dynamic", "nonce")),
        ("verifica-spf-dmarc", "Verifica SPF & DMARC", ("spf", "dmarc", "dkim", "email-routing", "email-spoofing", "deliverability")),
        ("verifica-caa-mta-sts", "Verifica CAA & MTA-STS", ("caa", "mta-sts", "tls-rpt", "dane")),
        ("acme-dns-01", "ACME DNS-01", ("acme", "dns-01", "certbot", "wildcard")),
        ("calcolatore-rinnovo-47-giorni", "Rinnovo 47 giorni", ("47 giorni", "47-day", "ari", "sc-081")),
        ("verifica-ca-p256-chrome", "Verifica CA P-256", ("p-256", "p256", "chrome 2027", "we1")),
        ("decoder-certificato-pem", "Decoder PEM/X.509", ("pem", "x509", "certificato", "tls", "ssl", "chain", "san")),
        ("decodifica-jwt", "Decoder JWT", ("jwt", "json web token", "jwk", "alg none")),
        ("tester-regex", "Tester Regex", ("regex", "espressioni regolari", "redos")),
        ("spiega-cron", "Spiega Cron", ("cron", "crontab", "systemd timer")),
        ("calcolatore-subnet", "Calcolatore Subnet", ("subnet", "cidr", "netmask", "vlan", "ip")),
        ("calcolatore-ipv6", "Normalizzatore IPv6", ("ipv6", "rfc 5952", "ula", "slaac")),
        ("calcolatore-chmod", "Calcolatore chmod", ("chmod", "permessi", "umask", "setuid", "acl")),
        ("calcolatore-zfs", "Calcolatore ZFS", ("zfs", "openzfs", "raidz", "ashift", "arc")),
        ("calcolatore-vram-llm", "Calcolatore VRAM LLM", ("vram", "quantizzazione", "gguf", "mlx", "kv cache", "llm", "moe", "offload", "llama.cpp")),
        ("linter-docker-compose", "Linter Compose", ("docker compose", "docker-compose", "compose.yaml")),
        ("verifica-systemd", "Verifica systemd", ("systemd", "unit file", "journalctl", "daemon")),
        ("audit-bash", "Audit Bash", ("bash", "shellcheck", "pipe to sh", "scripting")),
        ("prompt-injection-guard", "Prompt Injection Guard", ("prompt injection", "jailbreak", "llm security", "aidlp")),
        ("verifica-eol-lts", "Verifica EOL/LTS", ("eol", "lts", "debian", "ubuntu", "alpine")),
        ("verifica-header-http", "Verifica Header HTTP", ("hsts", "x-frame-options", "header http", "sicurezza http")),
        ("codici-stato-http", "Codici HTTP", ("502", "522", "429", "504", "stato http")),
        ("validatore-hostname-san", "Validatore SAN", ("hostname", "rfc 6125", "subject alternative name")),
        ("validatore-json", "Validatore JSON", ("json", "yaml", "schema")),
        ("dns-lookup", "DNS Lookup", ("dns", "mx", "txt", "nslookup", "dig", "propagazione")),
        ("password-compromessa", "Check Password", ("password", "hibp", "credential stuffing", "passkey")),
        ("timestamp-unix", "Timestamp Unix", ("epoch", "unix timestamp", "iso 8601", "ntp")),
        ("calcolatore-trasferimento", "Calcolatore Banda", ("banda", "throughput", "trasferimento", "latency")),
    ]
    DIAG_RULES = [
        ("tls", "Diagnostica TLS & Certificati", ("tls", "ssl", "certificat", "acme", "https", "pem", "mtls")),
        ("dns", "Diagnostica DNS & Email", ("dns", "spf", "dkim", "dmarc", "mx", "propagazione", "unbound")),
        ("cf", "Diagnostica Cloudflare Edge", ("cloudflare", "522", "521", "waf", "tunnel", "cdn", "origin")),
        ("docker", "Diagnostica Docker & Linux", ("docker", "container", "systemd", "cgroup", "oom", "linux", "firewall")),
        ("proxmox", "Diagnostica Proxmox & Storage", ("proxmox", "pve", "lxc", "zfs", "pbs", "ceph", "ha-proxmox")),
    ]
    OSS_REPOS = ("certmate", "caddy-waf", "proxxx", "wildbox", "slopless", "l0-memory", "aidlp", "flareover", "zion", "rainlogs", "agssh", "patterns", "blacklists")
    cmd_by_slug = {}
    for c in cmds_cards:
        for rel in (c.get("related") or []):
            cmd_by_slug.setdefault(rel, []).append({"id": c["id"], "q": c["q"]})
    entry_ids = {e["id"] for e in entries}
    entity_graph = {}
    for e in entries + grd_entries:
        eid = e["id"]
        slug = e.get("slug", "")
        hay = (eid + " " + slug + " " + e.get("question", "") + " " + " ".join(e.get("keywords", []))).lower()
        node = {}
        if slug and slug in cmd_by_slug:
            node["cmd"] = cmd_by_slug[slug][:2]
        t_hits = [tslug for tslug, _, kws in TOOL_RULES if any(k in hay for k in kws)]
        if t_hits:
            node["tool"] = t_hits[:2]
        d_hits = [dkey for dkey, _, kws in DIAG_RULES if any(k in hay for k in kws)]
        if d_hits:
            node["diag"] = d_hits[0]
        r_hits = [r for r in OSS_REPOS if r != eid and r in entry_ids and (r in hay or r in (e.get("suggest") or []))]
        if r_hits:
            node["repo"] = r_hits[0]
        if node:
            entity_graph[eid] = node
    graph_meta = {
        "tools": {tslug: tlbl for tslug, tlbl, _ in TOOL_RULES},
        "diag": {dkey: dlbl for dkey, dlbl, _ in DIAG_RULES},
    }

    typing_cfg = db.get("config", {}).get("typing")
    if isinstance(typing_cfg, dict) and any(k in typing_cfg for k in ("minDelay", "maxDelay", "wordsPerTick")):
        # Deterministic <1ms rendering ignores legacy typing animation delays; keep config validated.
        _ = (typing_cfg.get("minDelay"), typing_cfg.get("maxDelay"), typing_cfg.get("wordsPerTick"))
    faq_index = {
        "provenance": {
            "author": "Fabrizio Salmi",
            "origin": f"{site}/",
            "repo": "https://github.com/fabriziosalmi/fabgpt-faq",
        },
        "config": db.get("config", {}),
        "lexicon": lex_data,
        "sem": sem_data,
        "graph": entity_graph,
        "graph_meta": graph_meta,
        "fallbacks": db.get("fallbacks", []),
        "smalltalk": db.get("smalltalk", []),
        "entries": index_entries,
    }
    idx_path = ROOT / "faq-index.json"
    idx_path.write_text(
        json.dumps(faq_index, ensure_ascii=False, separators=(",", ":")),
        encoding="utf-8",
    )
    # Enforce index size budget so mobile boot stays fast (SCAL-01)
    faq_index_size_budget = 1_500_000
    idx_bytes = idx_path.stat().st_size
    if idx_bytes > faq_index_size_budget:
        raise ValueError(f"faq-index.json exceeds size budget ({idx_bytes} > {faq_index_size_budget} bytes)")
    for old_chunk in chunks_dir.glob("faq-*.json"):
        if old_chunk.stem.removeprefix("faq-") not in by_vert_chunks:
            old_chunk.unlink()
    for v, mapping in sorted(by_vert_chunks.items()):
        (chunks_dir / f"faq-{v}.json").write_text(
            json.dumps(mapping, ensure_ascii=False, separators=(",", ":")),
            encoding="utf-8",
        )

    # --- packs/<vertical>.json: compact self-contained per-vertical packs for <fabgpt-assistant pack="..."> ---
    packs_dir = ROOT / "packs"
    packs_dir.mkdir(exist_ok=True)
    for v in sorted(by_vert_chunks.keys()):
        v_entries = []
        for e in entries:
            if (e.get("vertical") or "other") != v:
                continue
            item = dict(e)
            if e["id"] in en_map:
                en_e = en_map[e["id"]]
                item["en"] = {"slug": en_e["slug"], "q": en_e["question"]}
                ex_kw = {k.lower() for k in item.get("keywords", [])}
                extra_kw = [k for k in en_e.get("keywords", []) if k.lower() not in ex_kw]
                if extra_kw:
                    item["keywords"] = list(item.get("keywords", [])) + extra_kw
            v_entries.append(item)
        pack_obj = {
            "schema": "fabgpt-pack-v1",
            "vertical": v,
            "config": db.get("config", {}),
            "entries": v_entries,
        }
        (packs_dir / f"{v}.json").write_text(
            json.dumps(pack_obj, ensure_ascii=False, separators=(",", ":")),
            encoding="utf-8",
        )

    # --- search-index.json: lightweight unified index for global Cmd+K palette ---
    sidx = [
        {"k": "tool", "t": "Diagnostica guidata interattiva (5 alberi)", "g": "Diagnostica", "u": "diagnostica/"},
        {"k": "tool", "t": "Embed Widget Builder (Shadow DOM)", "g": "Widget", "u": "widget/"},
        {"k": "q", "t": f"Indice completo FAQ ({len(entries)} voci)", "g": "Indice", "u": "q/"},
        {"k": "q", "t": f"English Technical Runbooks ({len(en_map)} entries)", "g": "Index (EN)", "u": "en/q/"},
        {"k": "tool", "t": f"Tool deterministici offline ({len(TOOLS)} tool)", "g": "Tools", "u": "tools/"},
        {"k": "tool", "t": f"Offline Deterministic Tools ({len(TOOLS)} tools)", "g": "Tools (EN)", "u": "en/tools/"},
        {"k": "cmd", "t": "Comandi pronti & cheat-sheet", "g": "Comandi", "u": "comandi/"},
        {"k": "path", "t": f"Percorsi guidati ({len(paths_meta)} runbook)", "g": "Percorsi", "u": "percorsi/"},
        {"k": "port", "t": "Porte TCP/UDP well-known", "g": "Porte", "u": "porta/"},
    ]
    for vid, es in by_vertical.items():
        sidx.append({"k": "q", "t": f"Domande su {verticals[vid]} ({len(es)})", "g": "Indice", "u": f"q/argomenti/{vid}/"})
    for t in TOOLS:
        sidx.append({"k": "tool", "t": t["title"], "g": "Tool", "u": f"tools/{t['slug']}/"})
        en_t_title, _ = TOOLS_EN.get(t["slug"], (t["title"], t["tagline"]))
        sidx.append({"k": "tool", "t": en_t_title, "g": "Tool (EN)", "u": f"en/tools/{t['slug']}/"})
    for p in paths_meta:
        sidx.append({"k": "path", "t": p["title"], "g": f"{len(p['steps'])} tappe", "u": f"percorsi/{p['slug']}/"})
    for e in entries:
        sidx.append({"k": "q", "t": e["question"], "g": verticals.get(e["vertical"], ""), "u": f"q/{e['slug']}/"})
        if e["id"] in en_map:
            en_e = en_map[e["id"]]
            sidx.append({"k": "q", "t": en_e["question"], "g": "EN · " + verticals.get(e["vertical"], ""), "u": f"en/q/{en_e['slug']}/"})
    if (ROOT / "commands.json").exists():
        _cd2 = json.loads((ROOT / "commands.json").read_text(encoding="utf-8"))
        _gmap = {g["slug"]: g["title"] for g in _cd2["groups"]}
        for c in _cd2["cards"]:
            sidx.append({"k": "cmd", "t": c["q"], "g": _gmap.get(c["group"], c["group"]), "u": f"comandi/{c['group']}/#{c['id']}"})
    if (ROOT / "ports.json").exists():
        _p2 = json.loads((ROOT / "ports.json").read_text(encoding="utf-8"))["ports"]
        for p in sorted(_p2.values(), key=lambda x: x["port"]):
            sidx.append({"k": "port", "t": f"Porta {p['port']}: {p['service']}", "g": p.get("proto", "TCP"), "u": f"porta/{p['port']}/"})
    (ROOT / "search-index.json").write_text(json.dumps(sidx, ensure_ascii=False, separators=(",", ":")), encoding="utf-8")

    # --- sitemap.xml + robots.txt ---
    # Omit global commit-date <lastmod> (Google ignores identical bulk lastmod churn).
    urls = [f"{site}/", f"{site}/q/"] + [topic_url(v) for v in by_vertical] + path_urls + [f"{site}/q/{e['slug']}/" for e in entries]
    sitemap = (
        '<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n'
    )
    sitemap += "".join(f"  <url><loc>{u}</loc></url>\n" for u in urls)
    sitemap += "</urlset>\n"
    (ROOT / "sitemap.xml").write_text(sitemap, encoding="utf-8")
    (ROOT / "robots.txt").write_text(
        f"User-agent: *\nAllow: /\n\nSitemap: {site}/sitemap.xml\n", encoding="utf-8"
    )

    # --- llms.txt (compact <20 KB AEO map) + llms-<vertical>.txt (per-vertical indexes) ---
    lt = [
        "# FabGPT-FAQ (chat.fabriziosalmi.com)\n",
        "> **chat.fabriziosalmi.com** è la sede canonica di **FabGPT-FAQ**: motore tecnico deterministico "
        "di Fabrizio Salmi su cybersecurity, AI, Proxmox, Cloudflare e infrastruttura. Risposte già scritte, "
        "nessun testo generato mentre leggi. Ecosistema FabGPT insieme a **FabGPT-coder** (code.fabriziosalmi.com).\n",
        f"- Chat interattiva: {site}/",
        f"- Indice completo ({len(entries)} voci): {site}/q/",
        f"- Tool deterministici offline ({len(TOOLS)} tool): {site}/tools/",
        f"- Comandi pronti & cheat-sheet: {site}/comandi/",
        f"- Percorsi guidati ({len(paths_meta)} runbook): {site}/percorsi/",
        f"- Diagnostica guidata (5 alberi): {site}/diagnostica/",
        f"- Embed Widget Builder: {site}/widget/",
        f"- Corpus integrale per LLM: {site}/llms-full.txt",
        f"- Trasparenza e metodologia: {site}/trasparenza/",
        f"- English hub ({len(en_map)} core runbooks + {len(TOOLS)} offline tools): {site}/en/q/ · {site}/en/tools/ · {site}/llms-en.txt",
        f"- Brand Kit SVG: {site}/brand/fs-solid.svg · {site}/brand/fs-favicon.svg",
        f"- Identity Graph autore: https://fabriziosalmi.github.io/identity/graph.json\n",
        "## Indici per verticale (AEO)\n",
    ]
    if en_map:
        en_llms = [
            "# FabGPT-FAQ (English Index)\n",
            f"> Deterministic, air-gapped technical Q&A and offline tools by Fabrizio Salmi. Canonical site: {site}/\n",
            f"## Core Technical Runbooks ({len(en_map)} entries)\n",
        ]
        for eid, edata in en_map.items():
            en_llms.append(f"- [{edata['question']}]({site}/en/q/{edata['slug']}/)")
        en_llms.append(f"\n## Offline Tools ({len(TOOLS)} tools)\n")
        for t in TOOLS:
            et_title, _ = TOOLS_EN.get(t["slug"], (t["title"], t["tagline"]))
            en_llms.append(f"- [{et_title}]({site}/en/tools/{t['slug']}/)")
        (ROOT / "llms-en.txt").write_text("\n".join(en_llms) + "\n", encoding="utf-8")
    for vid, label in verticals.items():
        ventries = [e for e in entries if e["vertical"] == vid]
        if not ventries:
            continue
        vfile = f"llms-{vid}.txt"
        lt.append(f"- [{label} ({len(ventries)} voci)]({site}/{vfile})")
        vlines = [
            f"# FabGPT-FAQ: {label} ({len(ventries)} voci)\n",
            f"Indice verticale completo. Home: {site}/ · Corpus integrale: {site}/llms-full.txt\n",
        ]
        for e in ventries:
            vlines.append(f"- [{e['question']}]({site}/q/{e['slug']}/)")
        (ROOT / vfile).write_text("\n".join(vlines) + "\n", encoding="utf-8")
    if paths_meta:
        lt.append("\n## Percorsi guidati\n")
        for p in paths_meta:
            lt.append(f"- [{p['title']}]({site}/percorsi/{p['slug']}/): {p['tagline']}")
    if (ROOT / "commands.json").exists():
        _cd = json.loads((ROOT / "commands.json").read_text(encoding="utf-8"))
        lt.append("\n## Comandi pronti\n")
        for g in _cd["groups"]:
            n = sum(1 for c in _cd["cards"] if c["group"] == g["slug"])
            if n:
                lt.append(f"- [{g['title']}]({site}/comandi/{g['slug']}/): {g['tagline']} ({n} comandi)")
    lt.append("\n## Tools deterministici offline\n")
    for t in TOOLS:
        lt.append(f"- [{t['title']}]({site}/tools/{t['slug']}/): {t['tagline']}")
    lt.append(f"- [Diagnostica guidata interattiva]({site}/diagnostica/): 5 alberi decisionali offline")
    lt.append(f"- [Porte TCP/UDP well-known]({site}/porta/): riferimento porte di rete e rischi operativi")
    (ROOT / "llms.txt").write_text("\n".join(lt) + "\n", encoding="utf-8")

    # --- llms-full.txt: every Q&A as plain text (full corpus for citation) ---
    lf = [
        "# FabGPT-FAQ: knowledge base completa\n",
        "Domande e risposte curate. Fonte: https://github.com/fabriziosalmi\n",
        f"Hub principali: {site}/q/ · {site}/tools/ · {site}/comandi/ · {site}/percorsi/ · {site}/diagnostica/ · {site}/en/q/\n",
    ]
    for vid, label in verticals.items():
        ventries = [e for e in entries if e["vertical"] == vid]
        if not ventries:
            continue
        lf.append(f"\n\n# {label}")
        for e in ventries:
            lf.append(f"\n\n## {e['question']}\n{site}/q/{e['slug']}/\n\n{md_to_plain(e['answers'][0], preserve_blocks=True)}")
    (ROOT / "llms-full.txt").write_text("".join(lf) + "\n", encoding="utf-8")

    # --- 404 page ---
    notfound = """<!DOCTYPE html>
<html lang="it">
<head>
<meta charset="UTF-8">
<meta name="viewport" content="width=device-width, initial-scale=1.0">
<meta name="referrer" content="no-referrer">
<title>Pagina non trovata | FabGPT-FAQ</title>
<meta name="robots" content="noindex">
<link rel="stylesheet" href="/style.css">
<link rel="icon" href="brand/fs-favicon.svg" type="image/svg+xml">
<style>
  .nf { max-width: 620px; margin: 12vh auto; padding: 0 16px; text-align: center; }
  .nf h1 { font-size: 64px; margin: 0; color: var(--accent); }
  .nf p { color: var(--text-dim); }
  .nf a { color: var(--link); text-decoration: none; }
  .nf .actions { margin-top: 24px; display: flex; gap: 12px; justify-content: center; flex-wrap: wrap; }
  .nf .btn { background: var(--accent); color: var(--accent-text); border-radius: 999px; padding: 9px 18px; font-weight: 600; }
  .nf .btn.ghost { background: transparent; color: var(--link); border: 1px solid var(--border); }
</style>
</head>
<body>
<main class="nf">
  <h1>404</h1>
  <p>Questa pagina si è persa nel labirinto. Ma la risposta che cerchi è probabilmente qui.</p>
  <div class="actions">
    <a class="btn" href="/">Chiedi in chat</a>
    <a class="btn ghost" href="/q/">Tutte le domande</a>
  </div>
</main>
"""+footer("./")+"""
</body>
</html>
"""
    (ROOT / "404.html").write_text(notfound, encoding="utf-8")

    import hashlib as _hl

    # Deterministic, idempotent provenance watermark (head + tail, 100% SEO-safe, 0 drift)
    _c_open = "<!" + ("-" * 2)
    _c_close = ("-" * 2) + ">"
    _js_head_re = re.compile(r"^/\* @fabgpt-provenance \|[^\n]*\*/\n")
    _js_tail_re = re.compile(r"\n?/\* @fabgpt-provenance-end \|[^\n]*\*/\n?$")
    _html_head_re = re.compile(rf"^{re.escape(_c_open)} @fabgpt-provenance \|[^\n]*{re.escape(_c_close)}\n", re.MULTILINE)
    _html_tail_re = re.compile(rf"\n?{re.escape(_c_open)} @fabgpt-provenance-end \|[^\n]*{re.escape(_c_close)}\n?$")

    def _stamp_code_file(path: Path) -> None:
        if not path.exists():
            return
        raw = path.read_text(encoding="utf-8")
        clean = _js_tail_re.sub("", _js_head_re.sub("", raw, count=1), count=1).rstrip("\n") + "\n"
        fp = _hl.sha256(clean.encode("utf-8")).hexdigest()[:16]
        rel = path.relative_to(ROOT).as_posix()
        head = f"/* @fabgpt-provenance | Fabrizio Salmi | https://chat.fabriziosalmi.com/ | https://github.com/fabriziosalmi/fabgpt-faq | file:{rel} | fp:{fp} */\n"
        tail = f"\n/* @fabgpt-provenance-end | file:{rel} | fp:{fp} | https://chat.fabriziosalmi.com/ */\n"
        out = head + clean + tail
        if out != raw:
            path.write_text(out, encoding="utf-8")

    def _stamp_html_file(path: Path) -> None:
        if not path.exists():
            return
        raw = path.read_text(encoding="utf-8")
        clean = _html_tail_re.sub("", _html_head_re.sub("", raw, count=1), count=1).rstrip("\n") + "\n"
        fp = _hl.sha256(clean.encode("utf-8")).hexdigest()[:16]
        rel = path.relative_to(ROOT).as_posix()
        head = f"{_c_open} @fabgpt-provenance | Fabrizio Salmi | https://chat.fabriziosalmi.com/ | path:{rel} | fp:{fp} {_c_close}\n"
        tail = f"{_c_open} @fabgpt-provenance-end | path:{rel} | fp:{fp} | https://chat.fabriziosalmi.com/ {_c_close}\n"
        if clean.startswith("<!DOCTYPE html>\n"):
            out = "<!DOCTYPE html>\n" + head + clean[len("<!DOCTYPE html>\n"):] + tail
        else:
            out = head + clean + tail
        if out != raw:
            path.write_text(out, encoding="utf-8")

    # --- /embed/ minimal air-gapped iframe/drawer assistant ---
    embed_dir = ROOT / "embed"
    embed_dir.mkdir(exist_ok=True)
    embed_html = f"""<!DOCTYPE html>
<html lang="it" data-base="../">
<head>
  <meta charset="UTF-8">
  <meta name="color-scheme" content="light dark">
  <meta name="theme-color" content="#f8f7f4">
  <script>try{{var p=new URLSearchParams(location.search).get("skin");var k=p||localStorage.getItem("fab-skin")||localStorage.getItem("color-scheme");if(!k)k=window.matchMedia("(prefers-color-scheme: dark)").matches?"obsidian":"paper";var s=(k==="obsidian"||k==="dark")?"obsidian":(k==="eink"?"eink":"paper");document.documentElement.dataset.skin=s;}}catch(e){{}}</script>
  <meta name="viewport" content="width=device-width, initial-scale=1.0, viewport-fit=cover">
  <meta name="referrer" content="no-referrer">
  <meta name="robots" content="noindex,follow">
  <title>FabGPT Embed · Air-Gapped Assistant</title>
  <link rel="stylesheet" href="../style.css">
  <style>
    body.is-embed .embed-bar{{position:sticky;top:0;z-index:20;display:flex;align-items:center;justify-content:space-between;padding:8px 14px;border-bottom:1px solid var(--border);background:var(--bg);font-size:12px}}
    body.is-embed .embed-brand{{display:inline-flex;align-items:center;gap:7px;font-weight:600;color:var(--text);text-decoration:none}}
    body.is-embed .embed-badge{{font-size:11px;color:var(--muted);padding:2px 7px;border:1px solid var(--border);border-radius:999px}}
    body.is-embed .embed-ext{{font-size:11.5px;color:var(--muted);text-decoration:none}}
    body.is-embed .embed-ext:hover{{color:var(--accent)}}
    body.is-embed .hero-card{{padding:28px 16px 8px}}
    body.is-embed .hero-card h1{{font-size:22px}}
    body.is-embed .composer-hint{{display:none}}
  </style>
</head>
<body class="is-empty is-embed">
  <header class="embed-bar">
    <a class="embed-brand" id="brand-home" href="./" title="Nuova sessione">
      <span class="brand-dot" style="width:20px;height:20px"><svg width="16" height="13" viewBox="0 0 240 200" fill="currentColor" aria-hidden="true"><path d="M 24 134 L 24 74 C 24 42 46 20 80 20 L 132 20 C 110 26 98 40 96 58 L 80 58 C 66 58 58 66 58 78 L 58 88 C 38 96 28 112 24 134 Z"/><path d="M 24 180 L 24 134 C 28 112 38 96 58 88 C 64 85 72 84 82 84 L 100 84 C 104 98 112 108 124 116 L 82 116 C 66 116 58 124 58 138 L 58 144 C 58 164 44 180 24 180 Z"/><path d="M 132 20 L 216 20 C 214 44 196 58 170 58 L 146 58 C 136 58 130 63 130 71 C 130 79 136 84 148 84 L 164 84 C 198 84 216 104 216 132 C 216 162 194 180 158 180 L 88 180 C 90 156 108 142 134 142 L 158 142 C 172 142 180 136 180 128 C 180 120 172 116 156 116 L 124 116 C 112 108 104 98 100 84 C 97 76 96 67 96 58 C 98 40 110 26 132 20 Z"/></svg></span>
      <span>FabGPT</span>
      <span class="embed-badge">air-gapped · &lt;1ms</span>
    </a>
    <a class="embed-ext" href="{site}/" target="_blank" rel="noopener noreferrer">Apri completo ↗</a>
  </header>

  <main id="chat" class="chat" aria-live="polite">
    <section class="hero-card" id="hero-card" aria-label="Assistente air-gapped">
      <h1>Assistente tecnico <em>deterministico.</em></h1>
      <p class="hero-sub">Zero LLM, zero rete esterna. Cerca runbook o usa i tool offline.</p>
    </section>
  </main>

  <footer class="composer">
    <button type="button" id="jump-bottom" class="jump-bottom" hidden aria-label="Torna in fondo">↓ Torna in basso</button>
    <div id="suggestbox" class="suggestbox" role="listbox" aria-label="Suggerimenti" hidden></div>
    <button type="button" id="omnibar" class="omnibar" hidden aria-live="polite" aria-label="Risultato rapido"></button>
    <form id="composer-form" class="composer-inner" autocomplete="off">
      <textarea id="input" rows="1" placeholder="Chiedi o incolla: CIDR, cron, JWT, porta..." aria-label="Scrivi una domanda" enterkeyhint="send" spellcheck="false"></textarea>
      <button id="mic-btn" type="button" class="mic-btn" hidden aria-label="Dettatura vocale" aria-pressed="false">
        <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 1a3 3 0 0 0-3 3v8a3 3 0 0 0 6 0V4a3 3 0 0 0-3-3z"/><path d="M19 10v2a7 7 0 0 1-14 0v-2"/><line x1="12" y1="19" x2="12" y2="23"/><line x1="8" y1="23" x2="16" y2="23"/></svg>
      </button>
      <button id="send" type="submit" aria-label="Invia" disabled>
        <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 19V5"/><path d="M5 12l7-7 7 7"/></svg>
      </button>
    </form>
    <p class="composer-note" id="composer-note"></p>
  </footer>

  <script src="../tools.js"></script>
  <script src="../engine.js"></script>
  <script src="../voice.js"></script>
  <script src="../app.js"></script>
</body>
</html>
"""
    (embed_dir / "index.html").write_text(embed_html, encoding="utf-8")

    for _code_name in ("app.js", "engine.js", "tools.js", "voice.js", "fabgpt-assistant.js", "pdf-export.js", "palette.js", "page.js", "style.css"):
        _stamp_code_file(ROOT / _code_name)
    # Re-emit widget/index.html after code stamping so SRI hashes match final bytes on pass 1
    build_widget_builder(site, path_head, close_page)

    inject_csp()
    stamped = stamp_assets(site)
    # Deterministic Airlock v1 snapshot (single static GET for WAF/datacenter 1-shot sync)
    airlock_dir = ROOT / "airlock"
    airlock_dir.mkdir(exist_ok=True)
    airlock_payload = {
        "schema": "fabgpt-airlock-v1",
        "generated_at": "2026-11-29T00:00:00Z",
        "tables": {
            "lts_versions": {
                "debian:11": {"name": "Debian 11 Bullseye", "eol": "2026-08-31", "status": "eol", "next": "Debian 12 / 13"},
                "debian:12": {"name": "Debian 12 Bookworm", "eol": "2028-06-30", "status": "lts", "next": "Debian 13 Trixie"},
                "debian:13": {"name": "Debian 13 Trixie", "eol": "2030-06-30", "status": "supported", "next": "Corrente"},
                "ubuntu:20.04": {"name": "Ubuntu 20.04 LTS Focal", "eol": "2025-05-31", "status": "eol", "next": "Ubuntu 24.04 LTS"},
                "ubuntu:22.04": {"name": "Ubuntu 22.04 LTS Jammy", "eol": "2027-06-01", "status": "supported", "next": "Ubuntu 24.04 LTS"},
                "ubuntu:24.04": {"name": "Ubuntu 24.04 LTS Noble", "eol": "2029-05-31", "status": "supported", "next": "Corrente"},
                "proxmox:7": {"name": "Proxmox VE 7.x", "eol": "2024-07-31", "status": "eol", "next": "Proxmox VE 8.x"},
                "proxmox:8": {"name": "Proxmox VE 8.x", "eol": "2026-08-31", "status": "security_only", "next": "Proxmox VE 9.x"},
                "proxmox:9": {"name": "Proxmox VE 9.x", "eol": "2028-08-31", "status": "supported", "next": "Corrente"},
                "postgres:13": {"name": "PostgreSQL 13", "eol": "2025-11-13", "status": "eol", "next": "PostgreSQL 16 / 17"},
                "postgres:14": {"name": "PostgreSQL 14", "eol": "2026-11-12", "status": "eol", "next": "PostgreSQL 16 / 17"},
                "postgres:15": {"name": "PostgreSQL 15", "eol": "2027-11-11", "status": "supported", "next": "PostgreSQL 17"},
                "postgres:16": {"name": "PostgreSQL 16", "eol": "2028-11-09", "status": "supported", "next": "PostgreSQL 17"},
                "postgres:17": {"name": "PostgreSQL 17", "eol": "2029-11-08", "status": "supported", "next": "Corrente"},
                "openssl:1.1.1": {"name": "OpenSSL 1.1.1", "eol": "2023-09-11", "status": "eol", "next": "OpenSSL 3.0 LTS / 3.5 LTS"},
                "openssl:3.0": {"name": "OpenSSL 3.0 LTS", "eol": "2026-09-07", "status": "eol", "next": "OpenSSL 3.5 LTS"},
                "openssl:3.5": {"name": "OpenSSL 3.5 LTS", "eol": "2030-04-08", "status": "supported", "next": "Corrente"},
                "nginx:1.24": {"name": "Nginx 1.24", "eol": "2024-05-29", "status": "eol", "next": "Nginx 1.28 Stable"},
                "nginx:1.26": {"name": "Nginx 1.26", "eol": "2025-04-23", "status": "eol", "next": "Nginx 1.28 Stable"},
                "nginx:1.28": {"name": "Nginx 1.28 Stable", "eol": "2026-04-22", "status": "security_only", "next": "Nginx 1.30 Stable"},
                "caddy:2": {"name": "Caddy 2.x", "eol": "rolling", "status": "supported", "next": "Ultima minor 2.x"}
            },
            "cab_milestones": {
                "sc081v3_200d": "2026-03-15",
                "sc081v3_100d": "2027-03-15",
                "sc081v3_47d": "2029-03-15"
            }
        }
    }
    airlock_canon = json.dumps(airlock_payload, sort_keys=True, separators=(",", ":"), ensure_ascii=False)
    airlock_sha = _hl.sha256(airlock_canon.encode("utf-8")).hexdigest()
    airlock_bundle = dict(airlock_payload, sha256=airlock_sha)
    (airlock_dir / "snapshot-v1.json").write_text(
        json.dumps(airlock_bundle, indent=2, sort_keys=True, ensure_ascii=False) + "\n",
        encoding="utf-8",
    )
    sw_ver = _hl.sha256(stamped.encode("utf-8")).hexdigest()[:10]
    sw_src = f"""/* FabGPT-FAQ: minimal offline-first Service Worker (auto-generated by build.py).
 * Zero external deps. Cache version tied 1:1 to build.py content hashes.
 */
'use strict';
const CACHE = 'fabgpt-{sw_ver}';
const TYPST_CACHE = 'fabgpt-typst-v1';
const CORE = [
  './',
  './index.html',
  './style.css',
  './app.js',
  './engine.js',
  './tools.js',
  './voice.js',
  './pdf-export.js',
  './fabgpt-assistant.js',
  './palette.js',
  './faq-index.json',
  './faq-en.json',
  './ports.json',
  './commands.json',
  './dialog.json',
  './guard.json',
  './brand/fs-favicon.svg',
  './brand/fs-solid.svg'
];

self.addEventListener('install', (e) => {{
  e.waitUntil(
    caches.open(CACHE)
      .then((c) => c.addAll(CORE))
      .then(() => self.skipWaiting())
  );
}});

self.addEventListener('activate', (e) => {{
  e.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((k) => k.startsWith('fabgpt-') && k !== CACHE && k !== TYPST_CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim())
  );
}});

self.addEventListener('fetch', (e) => {{
  const req = e.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return;

  // Lazy Typst WASM & static fonts: never precached at boot; cached on first PDF export for offline use
  if (url.pathname.includes('/vendor/typst/')) {{
    e.respondWith(
      caches.open(TYPST_CACHE).then((c) => c.match(req).then((hit) => hit || fetch(req).then((r) => {{
        if (r && r.ok) c.put(req, r.clone()).catch(() => {{}});
        return r;
      }})))
    );
    return;
  }}

  // Versioned (?v=) static assets: cache-first for 0ms boot
  if (url.searchParams.has('v')) {{
    e.respondWith(
      caches.match(req).then((hit) => hit || fetch(req).then((r) => {{
        if (r && r.ok) {{
          const cp = r.clone();
          caches.open(CACHE).then((c) => c.put(req, cp)).catch(() => {{}});
        }}
        return r;
      }}))
    );
    return;
  }}

  // HTML navigations & on-demand JSON chunks: network-first with 4s deadline and cache fallback (REL-03)
  const netWithDeadline = new Promise((resolve, reject) => {{
    const timer = setTimeout(() => reject(new Error('sw-timeout')), 4000);
    fetch(req).then((r) => {{
      clearTimeout(timer);
      if (r && r.ok) {{
        const cp = r.clone();
        caches.open(CACHE).then((c) => c.put(req, cp)).catch(() => {{}});
        resolve(r);
      }} else {{
        reject(new Error('sw-http-' + (r ? r.status : 0)));
      }}
    }}, (err) => {{
      clearTimeout(timer);
      reject(err);
    }});
  }});
  e.respondWith(
    netWithDeadline.catch(() => caches.match(req).then((hit) => hit || (req.mode === 'navigate' ? caches.match('./index.html') : Response.error())))
  );
}});
"""
    _finalize_sw_and_readme(entries, en_map, paths_meta, urls, sidx, by_vertical, sw_src, sw_ver, stamped, _stamp_code_file, _stamp_html_file)


if __name__ == "__main__":
    build_site()
