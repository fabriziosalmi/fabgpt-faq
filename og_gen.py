#!/usr/bin/env python3
"""Generate crisp 1200x630 PNG Open Graph cards under og/ for social sharing
(LinkedIn, X, WhatsApp, Telegram, Slack, Discord do not render SVG og:image).

Outputs:
  og/default.png       - main brand card
  og/v-<vertical>.png  - per-vertical editorial cards
  og/q/<slug>.png      - tailored cards for entries with a concept diagram
"""
import json
import re
import shutil
import subprocess
import tempfile
from pathlib import Path
from PIL import Image, ImageChops, ImageDraw, ImageFont
from scene_svg import render_scene_svg

ROOT = Path(__file__).parent
OG_DIR = ROOT / "og"
OG_Q_DIR = OG_DIR / "q"

W, H = 1200, 630
BG = (11, 14, 20)
SURFACE = (20, 25, 36)
BORDER = (38, 46, 62)
INK = (242, 244, 248)
MUTED = (148, 155, 168)
ACCENT = (16, 163, 127)
ACCENT_SOFT = (20, 184, 138)

VERT_COLORS = {
    "security": (16, 163, 127),
    "ai": (99, 102, 241),
    "proxmox": (245, 158, 11),
    "cloudflare": (249, 115, 22),
    "tools": (14, 165, 233),
    "creative": (236, 72, 153),
    "meta": (16, 163, 127),
}


def load_font(size: int, bold: bool = False, mono: bool = False):
    candidates = (
        ["/System/Library/Fonts/SFNSMono.ttf", "/System/Library/Fonts/Menlo.ttc"]
        if mono
        else (
            [
                "/System/Library/Fonts/Supplemental/Arial Bold.ttf",
                "/System/Library/Fonts/HelveticaNeue.ttc",
                "/System/Library/Fonts/SFNS.ttf",
            ]
            if bold
            else [
                "/System/Library/Fonts/HelveticaNeue.ttc",
                "/System/Library/Fonts/SFNS.ttf",
                "/System/Library/Fonts/Supplemental/Arial.ttf",
            ]
        )
    )
    for path in candidates:
        p = Path(path)
        if p.exists():
            try:
                return ImageFont.truetype(str(p), size=size)
            except Exception:
                continue
    return ImageFont.load_default()


def wrap_lines(draw, text: str, font, max_w: int, max_lines: int = 3):
    words = text.split()
    lines, cur = [], ""
    for w in words:
        cand = (cur + " " + w).strip()
        if draw.textlength(cand, font=font) <= max_w or not cur:
            cur = cand
        else:
            lines.append(cur)
            cur = w
            if len(lines) == max_lines - 1:
                break
    if cur:
        lines.append(cur)
    return lines[:max_lines]


# Sizes tried for a question, largest first: (font size, line height, lines).
TITLE_FITS = ((44, 56, 2), (40, 50, 2), (36, 45, 2), (36, 44, 3), (32, 40, 3))


def fit_title(draw, text: str, max_w: int):
    """The whole question at the largest size that holds it: a card never shows a cut question."""
    text = " ".join(text.replace("`", "").split())
    for size, step, max_lines in TITLE_FITS:
        font = load_font(size, bold=True)
        lines = wrap_lines(draw, text, font, max_w, max_lines)
        if " ".join(lines) == text and all(draw.textlength(li, font=font) <= max_w for li in lines):
            return lines, font, step
    raise ValueError(f"The question does not fit on its card: {text}")


def base_canvas(accent=ACCENT):
    img = Image.new("RGB", (W, H), BG)
    draw = ImageDraw.Draw(img)
    # Subtle architectural dot grid
    for x in range(48, W, 36):
        for y in range(48, H, 36):
            draw.point((x, y), fill=(28, 34, 46))
    # Top accent hairline
    draw.rectangle([0, 0, W, 8], fill=accent)
    # Subtle outer frame
    draw.rounded_rectangle([32, 32, W - 32, H - 32], radius=20, outline=BORDER, width=2)
    return img, draw


def draw_brand_header(draw, site_host: str, badge_text: str, accent=ACCENT):
    f_logo = load_font(30, bold=True)
    f_brand = load_font(28, bold=True)
    f_badge = load_font(20, bold=True, mono=True)
    # F dot
    draw.ellipse([72, 68, 124, 120], fill=accent)
    draw.text((98, 94), "F", fill=(255, 255, 255), font=f_logo, anchor="mm")
    draw.text((142, 94), "FabGPT-FAQ", fill=INK, font=f_brand, anchor="lm")
    # Right pill badge
    bw = int(draw.textlength(badge_text, font=f_badge)) + 32
    bx0 = W - 72 - bw
    draw.rounded_rectangle([bx0, 74, W - 72, 114], radius=20, fill=SURFACE, outline=accent, width=2)
    draw.text((bx0 + bw // 2, 94), badge_text, fill=ACCENT_SOFT if accent == ACCENT else accent, font=f_badge, anchor="mm")
    # Footer bar
    f_foot = load_font(22, mono=True)
    draw.line([72, H - 96, W - 72, H - 96], fill=BORDER, width=1)
    draw.text((72, H - 64), site_host, fill=MUTED, font=f_foot, anchor="lm")
    draw.text((W - 72, H - 64), "Risposte già scritte, niente generato mentre leggi", fill=ACCENT_SOFT, font=f_foot, anchor="rm")


def make_default_card(n_entries: int, site_host: str, out_path: Path):
    img, draw = base_canvas(ACCENT)
    draw_brand_header(draw, site_host, f"{n_entries} Q&A CURATE", ACCENT)
    f_h1 = load_font(62, bold=True)
    f_sub = load_font(30)
    f_pill = load_font(22, mono=True)
    draw.text((72, 185), "Chiedere è lecito,", fill=INK, font=f_h1)
    draw.text((72, 260), "rispondere è cortesia.", fill=ACCENT_SOFT, font=f_h1)
    draw.text(
        (72, 355),
        "Cybersecurity, AI & LLM, Proxmox, Cloudflare e infrastruttura.",
        fill=MUTED,
        font=f_sub,
    )
    pills = ["Deterministico", "Quality Gate in CI", "Zero Tracking", "Open Source"]
    px = 72
    for p in pills:
        pw = int(draw.textlength(p, font=f_pill)) + 28
        draw.rounded_rectangle([px, 430, px + pw, 472], radius=10, fill=SURFACE, outline=BORDER, width=1)
        draw.text((px + pw // 2, 451), p, fill=INK, font=f_pill, anchor="mm")
        px += pw + 14
    img.save(out_path, format="PNG", optimize=True)


def make_vertical_card(vid: str, label: str, count: int, site_host: str, out_path: Path):
    accent = VERT_COLORS.get(vid, ACCENT)
    img, draw = base_canvas(accent)
    draw_brand_header(draw, site_host, f"{count} SCHEDE", accent)
    f_kicker = load_font(24, bold=True, mono=True)
    f_h1 = load_font(66, bold=True)
    f_sub = load_font(28)
    draw.text((72, 200), "VERTICALE TECNICO", fill=accent, font=f_kicker)
    lines = wrap_lines(draw, label, f_h1, W - 144, max_lines=2)
    y = 250
    for line in lines:
        draw.text((72, y), line, fill=INK, font=f_h1)
        y += 78
    draw.text(
        (72, y + 18),
        "Risposte già scritte e comandi pronti.",
        fill=MUTED,
        font=f_sub,
    )
    img.save(out_path, format="PNG", optimize=True)


def render_svg_diagram_card(question: str, vertical_label: str, vid: str, diagram_svg: str, site_host: str, out_path: Path):
    accent = VERT_COLORS.get(vid, ACCENT)
    img, draw = base_canvas(accent)
    draw_brand_header(draw, site_host, vertical_label.upper(), accent)
    lines, f_h1, step = fit_title(draw, question, W - 144)
    y = 148
    for line in lines:
        draw.text((72, y), line, fill=INK, font=f_h1)
        y += step

    ql = shutil.which("qlmanage")
    rsvg = shutil.which("rsvg-convert")
    if not rsvg and not ql:
        raise RuntimeError(f"Cannot render SVG diagram for {out_path.name}: neither rsvg-convert nor qlmanage is installed")
    d = (
        diagram_svg.replace("var(--accent)", "#14b88a")
        .replace("var(--text-dim)", "#949ba8")
        .replace("var(--text)", "#f1f3f5")
        .replace("var(--border)", "#2d3548")
        .replace("var(--bg-soft)", "#141924")
    )
    vb = re.search(r"viewBox=['\"]0\s+0\s+(\d+)\s+(\d+)['\"]", d)
    vw, vh = (vb.group(1), vb.group(2)) if vb else ("640", "200")
    d = re.sub(r"width='100%'", f"width='{vw}' height='{vh}'", d, count=1)
    # Paint dark surface background inside SVG so outer padding crops cleanly
    d = re.sub(r"(<svg\b[^>]*>)", r"\1<rect width='100%' height='100%' fill='#141924'/>", d, count=1)
    with tempfile.TemporaryDirectory() as td:
        svg_p = Path(td) / "d.svg"
        png_p = Path(td) / ("d.png" if rsvg else "d.svg.png")
        svg_p.write_text(d, encoding="utf-8")
        cmd = [rsvg, "-w", "1200", "-o", str(png_p), str(svg_p)] if rsvg else [ql, "-t", "-s", "1200", "-o", str(td), str(svg_p)]
        res = subprocess.run(cmd, capture_output=True)
        if res.returncode != 0 or not png_p.exists():
            raise RuntimeError(f"SVG diagram render failed for {out_path.name} (rc={res.returncode})")
        diag_img = Image.open(png_p).convert("RGB")
        # Crop away outer white canvas if present
        diff = ImageChops.difference(diag_img, Image.new("RGB", diag_img.size, (255, 255, 255)))
        bbox = diff.getbbox()
        if bbox:
            # Three more pixels per side: the last row is the drawing blended with the white canvas.
            diag_img = diag_img.crop((bbox[0] + 3, bbox[1] + 3, bbox[2] - 3, bbox[3] - 3))
        box_top = max(272, y + 14)
        box_bot = H - 116
        draw.rounded_rectangle([72, box_top, W - 72, box_bot], radius=14, fill=SURFACE, outline=BORDER, width=1)
        avail_w = (W - 144) - 40
        avail_h = (box_bot - box_top) - 24
        ratio = min(avail_w / max(1, diag_img.width), avail_h / max(1, diag_img.height))
        new_size = (max(1, int(diag_img.width * ratio)), max(1, int(diag_img.height * ratio)))
        diag_img = diag_img.resize(new_size, Image.Resampling.LANCZOS)
        dx = (W - diag_img.width) // 2
        dy = box_top + (box_bot - box_top - diag_img.height) // 2
        img.paste(diag_img, (dx, dy))
    img.save(out_path, format="PNG", optimize=True)


def main():
    db = json.loads((ROOT / "faq.json").read_text(encoding="utf-8"))
    site = db["config"]["siteUrl"].rstrip("/")
    site_host = re.sub(r"^https?://", "", site)
    entries = db["entries"]
    verticals = {v["id"]: v["label"] for v in db.get("verticals", [])}
    spath = ROOT / "scenes.json"
    scenes = json.loads(spath.read_text(encoding="utf-8")) if spath.exists() else {}
    diagrams = {sid: render_scene_svg(sc, responsive=False) for sid, sc in scenes.items()}

    OG_DIR.mkdir(exist_ok=True)
    OG_Q_DIR.mkdir(exist_ok=True)

    make_default_card(len(entries), site_host, OG_DIR / "default.png")
    for vid, label in verticals.items():
        cnt = sum(1 for e in entries if e["vertical"] == vid)
        if cnt:
            make_vertical_card(vid, label, cnt, site_host, OG_DIR / f"v-{vid}.png")

    diag_count = 0
    for e in entries:
        dg = diagrams.get(e["id"])
        if dg:
            render_svg_diagram_card(
                e["question"],
                verticals.get(e["vertical"], "FabGPT-FAQ"),
                e["vertical"],
                dg,
                site_host,
                OG_Q_DIR / f"{e['slug']}.png",
            )
            diag_count += 1

    print(f"Generated og/default.png + {len(verticals)} vertical PNGs + {diag_count} diagram PNGs.")


if __name__ == "__main__":
    main()
