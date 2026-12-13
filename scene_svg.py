"""Static SVG compiler for scenes.json (final frame, theme-aware CSS variables).
Shared by the site build (for /q/<slug>/ pages) and og_gen.py (for 1200x630 PNG OG cards).

layout() is the same algorithm as layout() in scenes.js, number for number: change both.
scenecheck.mjs compares the two on every scene, wide and compact.
"""
import html
import math

CW = [("ijlI.,:;'|!`", 0.32), ("frt()[]{}/\\-\" *", 0.42), ("mwMW%@", 0.98), ("ABCDEFGHJKLNOPQRSTUVXYZ&+<>=~", 0.74)]


def _r1(v):
    v = math.floor(v * 10 + 0.5) / 10
    return int(v) if v == int(v) else v


def text_w(s, size, bold):
    w = 0
    for ch in s:
        w += next((v for chars, v in CW if ch in chars), 0.6)
    return w * size * (1.05 if bold else 1)


def _fit(text, size, bold, max_w, max_lines, lo):
    """Wrap at spaces, at most max_lines, and shrink down to lo only when that is not enough."""
    words = [w for w in (text or "").split(" ") if w]
    s = size
    while True:
        lines, cur = [], ""
        for w in words:
            nxt = cur + " " + w if cur else w
            if cur and text_w(nxt, s, bold) > max_w:
                lines.append(cur)
                cur = w
            else:
                cur = nxt
        if cur:
            lines.append(cur)
        if (len(lines) <= max_lines and all(text_w(x, s, bold) <= max_w for x in lines)) or s <= lo:
            # Two lines of similar length read better than a full one and a lone word.
            if len(lines) == 2:
                best = None
                for i in range(1, len(words)):
                    a, b = " ".join(words[:i]), " ".join(words[i:])
                    m = max(text_w(a, s, bold), text_w(b, s, bold))
                    if m <= max_w and (best is None or m < best[0]):
                        best = (m, [a, b])
                if best:
                    return s, best[1]
            return s, lines
        s = _r1(s - 0.3)


def _text(x, y, t, size, cls, anchor="middle"):
    return {"x": _r1(x), "y": _r1(y), "t": t, "size": size, "cls": cls, "anchor": anchor}


def _measure(node, w, side=False):
    inner = w - (184 if side else 18)
    label = _fit(node.get("label"), 12.5, True, inner, 3, 9.5)
    sub = _fit(node["sub"], 10.5, False, inner, 3, 9) if node.get("sub") else None
    badge = bool(node.get("badge")) and not side
    h = 16 + (14 if badge else 0) + len(label[1]) * 15 + (len(sub[1]) * 13 if sub else 0)
    return {"label": label, "sub": sub, "badge": badge, "side": side, "h": h}


def layout(scene: dict, compact: bool = False) -> dict:
    arch = scene.get("archetype")
    nodes = scene.get("nodes") or []
    edges = scene.get("edges") or []
    W = 340 if compact else 680
    items = []

    def node(i, x, y, w, h, m, step):
        n, texts = nodes[i], []
        ty = y + (h - m["h"]) / 2 + 8
        if m["badge"]:
            texts.append(_text(x + w / 2, ty + 9, n["badge"].upper(), 9.5, "badge"))
            ty += 14
        if m["side"] and n.get("badge"):
            texts.append(_text(x + 14, y + h / 2 + 3.5, n["badge"].upper(), 9.5, "badge", "start"))
        for ln in m["label"][1]:
            texts.append(_text(x + w / 2, ty + 11.5, ln, m["label"][0], "label"))
            ty += 15
        if m["sub"]:
            for ln in m["sub"][1]:
                texts.append(_text(x + w / 2, ty + 9.5, ln, m["sub"][0], "sub"))
                ty += 13
        items.append({"k": "node", "i": i, "x": _r1(x), "y": _r1(y), "w": _r1(w), "h": _r1(h), "texts": texts, "step": step})

    def edge(x1, y1, x2, y2, accent, step, label=None, arrow=True):
        items.append({"k": "edge", "x1": _r1(x1), "y1": _r1(y1), "x2": _r1(x2), "y2": _r1(y2),
                      "accent": bool(accent), "arrow": arrow, "texts": [label] if label else [], "step": step})

    def hi(i):
        return i < len(nodes) and bool(nodes[i].get("highlight"))

    def edge_label(i):
        return edges[i] if i < len(edges) else None

    def tallest(ms):
        return max([m["h"] for m in ms] or [0])

    y = 14
    if scene.get("caption"):
        size, lines = _fit(scene["caption"], 12, True, W - 24, 4, 10.5)
        for i, ln in enumerate(lines):
            items.append({"k": "text", "step": -1, "texts": [_text(W / 2, 20 + i * 15, ln, size, "cap")]})
        y = 20 + (len(lines) - 1) * 15 + 16

    flow = arch in ("PipelineFlow", "TimelineSequence")
    if compact and (flow or arch in ("ArchitectureStack", "CompareSplit")):
        x, w = 10, W - 20
        for i, n in enumerate(nodes):
            m = _measure(n, w)
            node(i, x, y, w, m["h"], m, i)
            y += m["h"]
            if i == len(nodes) - 1:
                break
            if arch == "CompareSplit":
                if i == 0:
                    items.append({"k": "text", "step": 0.5, "texts": [_text(W / 2, y + 16, "VS", 12, "vs")]})
                y += 24 if i == 0 else 12
            else:
                lb = edge_label(i) if flow else None
                edge(W / 2, y, W / 2, y + 24, hi(i) or (flow and hi(i + 1)), i + 0.5,
                     _text(W / 2 + 10, y + 15.5, lb, 10, "edge", "start") if lb else None)
                y += 26
    elif compact:
        # Router and spotlight: the first box, then the others on a rail.
        m0 = _measure(nodes[0], W - 20)
        node(0, 10, y, W - 20, m0["h"], m0, 0)
        y += m0["h"]
        start = last = y
        for i, n in enumerate(nodes[1:5]):
            lb = edge_label(i) if arch == "DecisionRouter" else None
            w = W - 56
            m = _measure(n, w)
            y += 24 if lb else 12
            last = y + m["h"] / 2
            edge(26, last, 44, last, n.get("highlight"), i + 0.5, _text(48, y - 6, lb, 10, "edge", "start") if lb else None)
            node(i + 1, 46, y, w, m["h"], m, i + 1)
            y += m["h"]
        edge(26, start, 26, last, False, 0.5, None, False)
    elif flow:
        n, gap, pad = min(len(nodes), 5), 30, 22
        w = (W - pad * 2 - gap * (n - 1)) // n
        ms = [_measure(nd, w) for nd in nodes[:n]]
        h = tallest(ms)
        if edges:
            y += 18
        for i in range(n):
            x = pad + i * (w + gap)
            node(i, x, y, w, h, ms[i], i)
            if i < n - 1:
                lb = edge_label(i)
                edge(x + w, y + h / 2, x + w + gap - 2, y + h / 2, hi(i) or hi(i + 1), i + 0.5,
                     _text(x + w + gap / 2, y - 8, lb, 10, "edge") if lb else None)
        y += h
    elif arch == "CompareSplit":
        ms = [_measure(nd, 286) for nd in nodes[:2]]
        h = tallest(ms)
        for i, m in enumerate(ms):
            node(i, 366 if i else 28, y, 286, h, m, i)
        items.append({"k": "text", "step": 0.5, "texts": [_text(W / 2, y + h / 2 + 4, "VS", 12, "vs")]})
        y += h
        if len(nodes) > 2:
            m = _measure(nodes[2], 624)
            y += 14
            node(2, 28, y, 624, m["h"], m, 2)
            y += m["h"]
    elif arch == "ArchitectureStack":
        for i, n in enumerate(nodes):
            m = _measure(n, 580, True)
            node(i, 50, y, 580, m["h"], m, i)
            y += m["h"]
            if i < len(nodes) - 1:
                edge(W / 2, y, W / 2, y + 18, hi(i), i + 0.5)
                y += 20
    elif arch == "DecisionRouter":
        # A rail instead of oblique arrows: every edge label sits on its own straight line.
        bs = nodes[1:5]
        ms = [_measure(b, 346) for b in bs]
        H = sum(m["h"] for m in ms) + 14 * (len(ms) - 1)
        m0 = _measure(nodes[0], 168)
        mid = y + H / 2
        node(0, 22, mid - m0["h"] / 2, 168, m0["h"], m0, 0)
        ats = []
        for i, b in enumerate(bs):
            at, lb = y + ms[i]["h"] / 2, edge_label(i)
            ats.append(at)
            edge(206, at, 310, at, b.get("highlight"), i + 0.5, _text(256, at - 6, lb, 10, "edge") if lb else None)
            node(i + 1, 312, y, 346, ms[i]["h"], ms[i], i + 1)
            y += ms[i]["h"] + 14
        edge(190, mid, 206, mid, False, 0.5, None, False)
        edge(206, ats[0], 206, ats[-1], False, 0.5, None, False)
        y -= 14
    elif arch == "ConceptSpotlight":
        ss = nodes[1:5]
        ms = [_measure(s, 186) for s in ss]
        m0 = _measure(nodes[0], 206)
        h = tallest(ms)
        rows = (len(ss) + 1) // 2
        H = max(m0["h"], rows * h + (rows - 1) * 22)
        mid = y + H / 2
        node(0, 237, mid - m0["h"] / 2, 206, m0["h"], m0, 0)
        for i, s in enumerate(ss):
            left, row = i % 2 == 0, i // 2
            sy = mid - (rows * h + (rows - 1) * 22) / 2 + row * (h + 22)
            off = (1 if row else -1) * m0["h"] / 4 if rows > 1 else 0
            edge(237 if left else 443, mid + off, 210 if left else 470, sy + h / 2, s.get("highlight"), i + 0.5)
            node(i + 1, 22 if left else 472, sy, 186, h, ms[i], i + 1)
        y += H

    if scene.get("footnote"):
        size, lines = _fit(scene["footnote"], 11, False, W - 24, 4, 10)
        for i, ln in enumerate(lines):
            items.append({"k": "text", "step": len(nodes), "texts": [_text(W / 2, y + 22 + i * 14, ln, size, "foot")]})
        y += 22 + (len(lines) - 1) * 14
    return {"W": W, "H": math.ceil(y + 12), "items": items}


TEXT = {
    "badge": "font-weight='700' fill='var(--accent)' letter-spacing='0.04em'",
    "label": "font-weight='600' fill='var(--text)'",
    "sub": "fill='var(--text-dim)'",
    "edge": "fill='var(--text-dim)'",
    "cap": "font-weight='600' fill='var(--accent)'",
    "vs": "font-weight='700' fill='var(--text-dim)'",
    "foot": "fill='var(--text-dim)'",
}


def render_scene_svg(scene: dict, responsive: bool = True) -> str:
    """The wide drawing, followed by the one for phones: style.css shows one of the two."""
    wide = _render(scene, False)
    return wide + _render(scene, True) if responsive else wide


def _render(scene: dict, compact: bool) -> str:
    box = layout(scene, compact)
    ah, dim = ("sc-ah-m", "sc-ah-dim-m") if compact else ("sc-ah", "sc-ah-dim")
    body = [
        "<defs>"
        f"<marker id='{ah}' markerWidth='7' markerHeight='7' refX='6' refY='3.5' orient='auto'><path d='M0,0.5 L6.5,3.5 L0,6.5 Z' fill='var(--accent)'/></marker>"
        f"<marker id='{dim}' markerWidth='7' markerHeight='7' refX='6' refY='3.5' orient='auto'><path d='M0,0.5 L6.5,3.5 L0,6.5 Z' fill='var(--text-dim)'/></marker>"
        "</defs>"
    ]
    for it in box["items"]:
        if it["k"] == "node":
            on = scene["nodes"][it["i"]].get("highlight")
            stroke, width = ("var(--accent)", "2") if on else ("var(--border)", "1.3")
            body.append(
                f"<rect x='{it['x']}' y='{it['y']}' width='{it['w']}' height='{it['h']}' rx='10' "
                f"fill='var(--bg-soft)' stroke='{stroke}' stroke-width='{width}'/>"
            )
        elif it["k"] == "edge":
            col, mark = ("var(--accent)", ah) if it["accent"] else ("var(--text-dim)", dim)
            end = f" marker-end='url(#{mark})'" if it["arrow"] else ""
            body.append(
                f"<line x1='{it['x1']}' y1='{it['y1']}' x2='{it['x2']}' y2='{it['y2']}' stroke='{col}' "
                f"stroke-width='1.5' stroke-dasharray='5 4' class='dg-flow'{end}/>"
            )
        for t in it["texts"]:
            body.append(
                f"<text x='{t['x']}' y='{t['y']}' text-anchor='{t['anchor']}' font-size='{t['size']}' {TEXT[t['cls']]}>"
                f"{html.escape(t['t'])}</text>"
            )
    return (
        f"<svg class='diagram-svg {'scene-narrow' if compact else 'scene-wide'}' viewBox='0 0 {box['W']} {box['H']}' width='100%' role='img' "
        f"xmlns='http://www.w3.org/2000/svg' font-family='-apple-system,BlinkMacSystemFont,Segoe UI,Roboto,Helvetica,Arial,sans-serif'>"
        + "".join(body)
        + "</svg>"
    )
