"""Static SVG compiler for scenes.json (final frame, theme-aware CSS variables).
Shared by build.py (for /q/<slug>/ pages) and og_gen.py (for 1200x630 PNG OG cards).
"""
import html


def _node_svg(x, y, w, h, node):
    stroke = "var(--accent)" if node.get("highlight") else "var(--border)"
    sw = "2" if node.get("highlight") else "1.3"
    parts = [
        f"<rect x='{x}' y='{y}' width='{w}' height='{h}' rx='10' fill='var(--bg-soft)' stroke='{stroke}' stroke-width='{sw}'/>"
    ]
    badge = node.get("badge")
    label = node.get("label", "")
    sub = node.get("sub")
    if badge:
        parts.append(
            f"<text x='{x + w/2:.1f}' y='{y + 17}' text-anchor='middle' font-size='9.5' font-weight='700' fill='var(--accent)'>{html.escape(badge.upper())}</text>"
        )
    cy = (y + h * 0.56 if badge else y + h * 0.44) if sub else (y + h * 0.66 if badge else y + h * 0.55)
    parts.append(
        f"<text x='{x + w/2:.1f}' y='{cy:.1f}' text-anchor='middle' font-size='12.5' font-weight='600' fill='var(--text)'>{html.escape(label)}</text>"
    )
    if sub:
        parts.append(
            f"<text x='{x + w/2:.1f}' y='{cy + 15:.1f}' text-anchor='middle' font-size='10.5' fill='var(--text-dim)'>{html.escape(sub)}</text>"
        )
    return "".join(parts)


def _edge_svg(x1, y1, x2, y2, label="", accent=False):
    col = "var(--accent)" if accent else "var(--text-dim)"
    mh = "url(#sc-ah)" if accent else "url(#sc-ah-dim)"
    out = f"<line x1='{x1:.1f}' y1='{y1:.1f}' x2='{x2:.1f}' y2='{y2:.1f}' stroke='{col}' stroke-width='1.5' stroke-dasharray='5 4' class='dg-flow' marker-end='{mh}'/>"
    if label:
        out += f"<text x='{(x1+x2)/2:.1f}' y='{(y1+y2)/2 - 7:.1f}' text-anchor='middle' font-size='10' fill='var(--text-dim)'>{html.escape(label)}</text>"
    return out


def render_scene_svg(scene: dict) -> str:
    arch = scene.get("archetype", "PipelineFlow")
    nodes = scene.get("nodes", [])
    edges = scene.get("edges", [])
    W = 680
    H = max(210, 44 + len(nodes) * 46) if arch == "ArchitectureStack" else 240
    body = [
        "<defs>"
        "<marker id='sc-ah' markerWidth='7' markerHeight='7' refX='6' refY='3.5' orient='auto'><path d='M0,0.5 L6.5,3.5 L0,6.5 Z' fill='var(--accent)'/></marker>"
        "<marker id='sc-ah-dim' markerWidth='7' markerHeight='7' refX='6' refY='3.5' orient='auto'><path d='M0,0.5 L6.5,3.5 L0,6.5 Z' fill='var(--text-dim)'/></marker>"
        "</defs>"
    ]
    if scene.get("caption"):
        body.append(
            f"<text x='{W/2:.1f}' y='22' text-anchor='middle' font-size='12' font-weight='600' fill='var(--accent)'>{html.escape(scene['caption'])}</text>"
        )
    if arch in ("PipelineFlow", "TimelineSequence"):
        n = min(len(nodes), 5)
        gap, pad = 30, 22
        nw = (W - pad * 2 - gap * (n - 1)) // max(1, n)
        nh, y = 74, 78
        for i in range(n):
            x = pad + i * (nw + gap)
            body.append(_node_svg(x, y, nw, nh, nodes[i]))
            if i < n - 1:
                lbl = edges[i] if i < len(edges) else ""
                acc = bool(nodes[i].get("highlight") or nodes[i + 1].get("highlight"))
                body.append(_edge_svg(x + nw, y + nh / 2, x + nw + gap - 2, y + nh / 2, lbl, acc))
        if scene.get("footnote"):
            body.append(
                f"<text x='{W/2:.1f}' y='{H - 24}' text-anchor='middle' font-size='11' fill='var(--text-dim)'>{html.escape(scene['footnote'])}</text>"
            )
    elif arch == "CompareSplit":
        if len(nodes) >= 2:
            body.append(_node_svg(28, 52, 286, 94, nodes[0]))
            body.append(_node_svg(366, 52, 286, 94, nodes[1]))
            body.append(f"<text x='{W/2:.1f}' y='104' text-anchor='middle' font-size='12' font-weight='700' fill='var(--text-dim)'>VS</text>")
        if len(nodes) >= 3:
            body.append(_node_svg(120, 168, 440, 52, nodes[2]))
    elif arch == "ArchitectureStack":
        pad_x, nh = 70, 38
        nw = W - pad_x * 2
        for i, nd in enumerate(nodes):
            y = 38 + i * 46
            body.append(_node_svg(pad_x, y, nw, nh, nd))
            if i < len(nodes) - 1:
                body.append(_edge_svg(W / 2, y + nh, W / 2, y + 44, "", bool(nd.get("highlight"))))
    elif arch == "DecisionRouter":
        if nodes:
            body.append(_node_svg(24, 82, 168, 72, nodes[0]))
            for i, b in enumerate(nodes[1:4]):
                y = 38 + i * 64
                lbl = edges[i] if i < len(edges) else ""
                body.append(_edge_svg(192, 118, 294, y + 25, lbl, bool(b.get("highlight"))))
                body.append(_node_svg(296, y, 360, 50, b))
    elif arch == "ConceptSpotlight":
        if nodes:
            body.append(_node_svg(235, 84, 210, 72, nodes[0]))
            pos = [
                (24, 42, 174, 52, 198, 68, 235, 102),
                (482, 42, 174, 52, 482, 68, 445, 102),
                (24, 152, 174, 52, 198, 178, 235, 138),
                (482, 152, 174, 52, 482, 178, 445, 138),
            ]
            for i, s in enumerate(nodes[1:5]):
                p = pos[i]
                body.append(_edge_svg(p[6], p[7], p[4], p[5], "", bool(s.get("highlight"))))
                body.append(_node_svg(p[0], p[1], p[2], p[3], s))

    return (
        f"<svg class='diagram-svg' viewBox='0 0 {W} {H}' width='100%' role='img' "
        f"xmlns='http://www.w3.org/2000/svg' font-family='-apple-system,BlinkMacSystemFont,Segoe UI,Roboto,Helvetica,Arial,sans-serif'>"
        + "".join(body)
        + "</svg>"
    )
