/* FabGPT-FAQ: diegetic animated SVG scene renderer (~6 KB, zero dependencies).
 * 6 atomic archetypes: PipelineFlow, CompareSplit, ArchitectureStack,
 * DecisionRouter, TimelineSequence, ConceptSpotlight.
 * Rules: zero video-player chrome, plays once and rests on final frame,
 * respects prefers-reduced-motion, every FlowNode with `ask` is click-to-drill-down.
 */
(() => {
  'use strict';

  const NS = 'http://www.w3.org/2000/svg';
  const REDUCED = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;

  function el(tag, attrs, text) {
    const n = document.createElementNS(NS, tag);
    if (attrs) {
      for (const [k, v] of Object.entries(attrs)) {
        if (v !== undefined && v !== null) n.setAttribute(k, String(v));
      }
    }
    if (text !== undefined) n.textContent = text;
    return n;
  }

  function esc(s) {
    return String(s || '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  }

  /* ---------- layout ----------
   * layout(scene, compact) -> { W, H, items }: plain numbers, no DOM. scene_svg.py holds the same
   * algorithm for the static pages and the OG cards; scenecheck.mjs compares the two on every scene
   * and fails if a text leaves its box or meets another one. Widths come from a table, not from a
   * canvas, so both sides agree and a wider font on another system still fits. */
  const CW = [["ijlI.,:;'|!`", 0.32], ['frt()[]{}/\\-" *', 0.42], ['mwMW%@', 0.98], ['ABCDEFGHJKLNOPQRSTUVXYZ&+<>=~', 0.74]];
  const r1 = v => Math.floor(v * 10 + 0.5) / 10;

  function textW(s, size, bold) {
    let w = 0;
    for (const ch of s) {
      let k = 0.6;
      for (const [set, v] of CW) if (set.includes(ch)) { k = v; break; }
      w += k;
    }
    return w * size * (bold ? 1.05 : 1);
  }

  // Wrap at spaces, at most maxLines, and shrink down to min only when that is not enough.
  function fit(text, size, bold, maxW, maxLines, min) {
    const words = String(text || '').split(' ').filter(Boolean);
    for (let s = size; ; s = r1(s - 0.3)) {
      const lines = [];
      let cur = '';
      for (const w of words) {
        const next = cur ? cur + ' ' + w : w;
        if (cur && textW(next, s, bold) > maxW) { lines.push(cur); cur = w; } else cur = next;
      }
      if (cur) lines.push(cur);
      const fits = lines.length <= maxLines && lines.every(l => textW(l, s, bold) <= maxW);
      if (fits || s <= min) {
        // Two lines of similar length read better than a full one and a lone word.
        if (lines.length === 2) {
          let best = null;
          for (let i = 1; i < words.length; i++) {
            const a = words.slice(0, i).join(' '), b = words.slice(i).join(' ');
            const m = Math.max(textW(a, s, bold), textW(b, s, bold));
            if (m <= maxW && (!best || m < best.m)) best = { m, l: [a, b] };
          }
          if (best) return { size: s, lines: best.l };
        }
        return { size: s, lines };
      }
    }
  }

  function layout(scene, compact) {
    const arch = scene.archetype;
    const nodes = scene.nodes || [];
    const edges = scene.edges || [];
    const W = compact ? 340 : 680;
    const items = [];
    const text = (x, y, t, size, cls, anchor) => ({ x: r1(x), y: r1(y), t, size, cls, anchor: anchor || 'middle' });

    // side: the badge has its own column on the left, as in the stacks.
    function measure(node, w, side) {
      const inner = w - (side ? 184 : 18);
      const label = fit(node.label, 12.5, true, inner, 3, 9.5);
      const sub = node.sub ? fit(node.sub, 10.5, false, inner, 3, 9) : null;
      const badge = !!node.badge && !side;
      return { label, sub, badge, side, h: 16 + (badge ? 14 : 0) + label.lines.length * 15 + (sub ? sub.lines.length * 13 : 0) };
    }
    function node(i, x, y, w, h, m, step) {
      const n = nodes[i], texts = [];
      let ty = y + (h - m.h) / 2 + 8;
      if (m.badge) { texts.push(text(x + w / 2, ty + 9, n.badge.toUpperCase(), 9.5, 'badge')); ty += 14; }
      if (m.side && n.badge) texts.push(text(x + 14, y + h / 2 + 3.5, n.badge.toUpperCase(), 9.5, 'badge', 'start'));
      for (const l of m.label.lines) { texts.push(text(x + w / 2, ty + 11.5, l, m.label.size, 'label')); ty += 15; }
      if (m.sub) for (const l of m.sub.lines) { texts.push(text(x + w / 2, ty + 9.5, l, m.sub.size, 'sub')); ty += 13; }
      items.push({ k: 'node', i, x: r1(x), y: r1(y), w: r1(w), h: r1(h), texts, step });
    }
    function edge(x1, y1, x2, y2, accent, step, label, arrow) {
      items.push({ k: 'edge', x1: r1(x1), y1: r1(y1), x2: r1(x2), y2: r1(y2), accent: !!accent, arrow: arrow !== false, texts: label ? [label] : [], step });
    }
    const hi = i => !!(nodes[i] && nodes[i].highlight);
    const tallest = ms => ms.reduce((a, m) => Math.max(a, m.h), 0);

    let y = 14;
    if (scene.caption) {
      const c = fit(scene.caption, 12, true, W - 24, 4, 10.5);
      c.lines.forEach((l, i) => items.push({ k: 'text', step: -1, texts: [text(W / 2, 20 + i * 15, l, c.size, 'cap')] }));
      y = 20 + (c.lines.length - 1) * 15 + 16;
    }

    const flow = arch === 'PipelineFlow' || arch === 'TimelineSequence';
    if (compact && (flow || arch === 'ArchitectureStack' || arch === 'CompareSplit')) {
      const x = 10, w = W - 20;
      nodes.forEach((n, i) => {
        const m = measure(n, w);
        node(i, x, y, w, m.h, m, i);
        y += m.h;
        if (i === nodes.length - 1) return;
        if (arch === 'CompareSplit') {
          if (i === 0) items.push({ k: 'text', step: 0.5, texts: [text(W / 2, y + 16, 'VS', 12, 'vs')] });
          y += i === 0 ? 24 : 12;
        } else {
          const l = flow && edges[i];
          edge(W / 2, y, W / 2, y + 24, hi(i) || (flow && hi(i + 1)), i + 0.5, l && text(W / 2 + 10, y + 15.5, l, 10, 'edge', 'start'));
          y += 26;
        }
      });
    } else if (compact) {
      // Router and spotlight: the first box, then the others on a rail.
      const m0 = measure(nodes[0] || {}, W - 20);
      node(0, 10, y, W - 20, m0.h, m0, 0);
      y += m0.h;
      const from = y;
      let last = y;
      nodes.slice(1, 5).forEach((n, i) => {
        const l = arch === 'DecisionRouter' && edges[i], w = W - 56, m = measure(n, w);
        y += l ? 24 : 12;
        last = y + m.h / 2;
        edge(26, last, 44, last, n.highlight, i + 0.5, l && text(48, y - 6, l, 10, 'edge', 'start'));
        node(i + 1, 46, y, w, m.h, m, i + 1);
        y += m.h;
      });
      edge(26, from, 26, last, false, 0.5, null, false);
    } else if (flow) {
      const n = Math.min(nodes.length, 5), gap = 30, pad = 22;
      const w = Math.floor((W - pad * 2 - gap * (n - 1)) / n);
      const ms = nodes.slice(0, n).map(nd => measure(nd, w)), h = tallest(ms);
      if (edges.length) y += 18;
      for (let i = 0; i < n; i++) {
        const x = pad + i * (w + gap);
        node(i, x, y, w, h, ms[i], i);
        if (i < n - 1) edge(x + w, y + h / 2, x + w + gap - 2, y + h / 2, hi(i) || hi(i + 1), i + 0.5, edges[i] && text(x + w + gap / 2, y - 8, edges[i], 10, 'edge'));
      }
      y += h;
    } else if (arch === 'CompareSplit') {
      const ms = nodes.slice(0, 2).map(nd => measure(nd, 286)), h = tallest(ms);
      ms.forEach((m, i) => node(i, i ? 366 : 28, y, 286, h, m, i));
      items.push({ k: 'text', step: 0.5, texts: [text(W / 2, y + h / 2 + 4, 'VS', 12, 'vs')] });
      y += h;
      if (nodes[2]) { const m = measure(nodes[2], 624); y += 14; node(2, 28, y, 624, m.h, m, 2); y += m.h; }
    } else if (arch === 'ArchitectureStack') {
      nodes.forEach((n, i) => {
        const m = measure(n, 580, true);
        node(i, 50, y, 580, m.h, m, i);
        y += m.h;
        if (i < nodes.length - 1) { edge(W / 2, y, W / 2, y + 18, hi(i), i + 0.5); y += 20; }
      });
    } else if (arch === 'DecisionRouter') {
      // A rail instead of oblique arrows: every edge label sits on its own straight line.
      const bs = nodes.slice(1, 5), ms = bs.map(b => measure(b, 346));
      const H = ms.reduce((a, m) => a + m.h, 0) + 14 * (ms.length - 1), m0 = measure(nodes[0] || {}, 168), mid = y + H / 2;
      node(0, 22, mid - m0.h / 2, 168, m0.h, m0, 0);
      const ats = [];
      bs.forEach((b, i) => {
        const at = y + ms[i].h / 2, l = edges[i];
        ats.push(at);
        edge(206, at, 310, at, b.highlight, i + 0.5, l && text(256, at - 6, l, 10, 'edge'));
        node(i + 1, 312, y, 346, ms[i].h, ms[i], i + 1);
        y += ms[i].h + 14;
      });
      edge(190, mid, 206, mid, false, 0.5, null, false);
      edge(206, ats[0], 206, ats[ats.length - 1], false, 0.5, null, false);
      y -= 14;
    } else if (arch === 'ConceptSpotlight') {
      const ss = nodes.slice(1, 5), ms = ss.map(s => measure(s, 186)), m0 = measure(nodes[0] || {}, 206), h = tallest(ms);
      const rows = Math.ceil(ss.length / 2), H = Math.max(m0.h, rows * h + (rows - 1) * 22), mid = y + H / 2;
      node(0, 237, mid - m0.h / 2, 206, m0.h, m0, 0);
      ss.forEach((s, i) => {
        const left = i % 2 === 0, row = Math.floor(i / 2);
        const sy = mid - (rows * h + (rows - 1) * 22) / 2 + row * (h + 22);
        const off = rows > 1 ? (row ? 1 : -1) * m0.h / 4 : 0;
        edge(left ? 237 : 443, mid + off, left ? 210 : 470, sy + h / 2, s.highlight, i + 0.5);
        node(i + 1, left ? 22 : 472, sy, 186, h, ms[i], i + 1);
      });
      y += H;
    }

    if (scene.footnote) {
      const f = fit(scene.footnote, 11, false, W - 24, 4, 10);
      f.lines.forEach((l, i) => items.push({ k: 'text', step: nodes.length, texts: [text(W / 2, y + 22 + i * 14, l, f.size, 'foot')] }));
      y += 22 + (f.lines.length - 1) * 14;
    }
    return { W, H: Math.ceil(y + 12), items };
  }

  const TEXT = {
    badge: { 'font-weight': 700, fill: 'var(--accent)', 'letter-spacing': '0.04em' },
    label: { 'font-weight': 600, fill: 'var(--text)' },
    sub: { fill: 'var(--text-dim)' },
    edge: { fill: 'var(--text-dim)', stroke: 'var(--bg-soft)', 'stroke-width': 3, 'paint-order': 'stroke' },
    cap: { 'font-weight': 600, fill: 'var(--accent)' },
    vs: { 'font-weight': 700, fill: 'var(--text-dim)' },
    foot: { fill: 'var(--text-dim)' },
  };

  function buildSvg(scene, compact, onNodeClick, onNodeHover) {
    const L = layout(scene, compact);
    const svg = el('svg', {
      class: 'scene-svg' + (compact ? ' is-column' : ''),
      viewBox: `0 0 ${L.W} ${L.H}`,
      width: '100%',
      role: 'img',
      'aria-label': scene.title || 'Diagramma interattivo',
    });

    const defs = el('defs');
    for (const [id, fill] of [['sc-ah', 'var(--accent)'], ['sc-ah-dim', 'var(--text-dim)']]) {
      const marker = el('marker', { id, markerWidth: 7, markerHeight: 7, refX: 6, refY: 3.5, orient: 'auto' });
      marker.appendChild(el('path', { d: 'M0,0.5 L6.5,3.5 L0,6.5 Z', fill }));
      defs.appendChild(marker);
    }
    svg.appendChild(defs);

    const animEls = [];
    const texts = (parent, list) => list.forEach(t => parent.appendChild(el('text', { x: t.x, y: t.y, 'text-anchor': t.anchor, 'font-size': t.size, class: 'sc-t-' + t.cls, ...TEXT[t.cls] }, t.t)));

    function interactive(g, node) {
      if (node.lines && Array.isArray(node.lines) && node.lines.length === 2 && onNodeHover) {
        if (!node.ask) {
          g.setAttribute('tabindex', '0');
          g.setAttribute('role', 'button');
          g.setAttribute('aria-label', (node.label || '') + ': evidenzia codice');
          let pinned = false;
          const toggle = () => { pinned = !pinned; onNodeHover(pinned ? node.lines : null); };
          g.addEventListener('click', toggle);
          g.addEventListener('keydown', e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); toggle(); } });
        }
        g.addEventListener('mouseenter', () => onNodeHover(node.lines));
        g.addEventListener('mouseleave', () => onNodeHover(null));
        g.addEventListener('focus', () => onNodeHover(node.lines));
        g.addEventListener('blur', () => onNodeHover(null));
      }
      if (node.ask) {
        g.setAttribute('tabindex', '0');
        g.setAttribute('role', 'button');
        g.setAttribute('aria-label', (node.label || '') + ': approfondisci');
        const fire = () => { if (onNodeClick) onNodeClick(node.ask); };
        g.addEventListener('click', fire);
        g.addEventListener('keydown', e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); fire(); } });
      }
    }

    for (const it of L.items) {
      let g;
      if (it.k === 'node') {
        const node = scene.nodes[it.i];
        g = el('g', {
          class: 'sc-node' + (node.highlight ? ' is-hi' : '') + (node.ask ? ' is-click' : '') + (node.lines ? ' is-spot' : ''),
          'data-step': it.step,
        });
        interactive(g, node);
        g.appendChild(el('rect', {
          x: it.x, y: it.y, width: it.w, height: it.h, rx: 10, fill: 'var(--bg-raised)',
          stroke: node.highlight ? 'var(--accent)' : 'var(--border)', 'stroke-width': node.highlight ? 2 : 1.3,
        }));
      } else if (it.k === 'edge') {
        g = el('g', { class: 'sc-edge', 'data-step': it.step });
        g.appendChild(el('line', {
          x1: it.x1, y1: it.y1, x2: it.x2, y2: it.y2,
          stroke: it.accent ? 'var(--accent)' : 'var(--text-dim)',
          'stroke-width': it.accent ? 1.8 : 1.4, 'stroke-dasharray': '5 4', class: 'dg-flow',
          'marker-end': !it.arrow ? null : it.accent ? 'url(#sc-ah)' : 'url(#sc-ah-dim)',
        }));
      } else {
        g = el('g', { class: it.texts[0].cls === 'cap' ? 'sc-cap' : 'sc-node' });
      }
      texts(g, it.texts);
      svg.appendChild(g);
      if (it.step >= 0) animEls.push({ el: g, step: it.step });
    }
    return { svg, animEls };
  }

  function mountScene(scene, onNodeClick, instantFinal, onNodeHover) {
    const fig = document.createElement('figure');
    fig.className = 'scene-card';
    fig.setAttribute('aria-label', 'Schema interattivo: ' + (scene.title || ''));

    // On a phone the 680-unit drawing would shrink its text to about 6 px: boxes go in a column.
    const narrow = window.matchMedia ? window.matchMedia('(max-width: 600px)') : null;
    let { svg, animEls } = buildSvg(scene, !!(narrow && narrow.matches), onNodeClick, onNodeHover);
    fig.appendChild(svg);

    const bar = document.createElement('div');
    bar.className = 'scene-prog';
    const fill = document.createElement('span');
    bar.appendChild(fill);
    fig.appendChild(bar);

    const controls = document.createElement('div');
    controls.className = 'scene-ctrl';
    const hasAsk = (scene.nodes || []).some(n => n.ask);
    const hasLines = (scene.nodes || []).some(n => n.lines);
    const touch = !!(window.matchMedia && window.matchMedia('(hover: none)').matches);
    const hintText = hasLines
      ? (touch ? 'Tocca un nodo per illuminare il codice' : 'Passa su un nodo per illuminare il codice · clicca per approfondire')
      : (hasAsk ? (touch ? 'Tocca' : 'Clicca') + ' un nodo per approfondire' : '');
    if (hintText) {
      const hint = document.createElement('span');
      hint.className = 'scene-hint';
      hint.textContent = hintText;
      controls.appendChild(hint);
    }
    const replay = document.createElement('button');
    replay.type = 'button';
    replay.className = 'scene-replay';
    replay.setAttribute('aria-label', 'Rivedi animazione');
    replay.textContent = '↺ Replay';
    controls.appendChild(replay);
    fig.appendChild(controls);

    const maxStep = animEls.reduce((m, x) => Math.max(m, x.step), 1);

    function play(skip) {
      if (skip || REDUCED) {
        animEls.forEach(x => { x.el.style.transition = 'none'; x.el.style.opacity = '1'; x.el.style.transform = 'none'; });
        fill.style.transition = 'none';
        fill.style.transform = 'scaleX(1)';
        return;
      }
      animEls.forEach(x => {
        x.el.style.transition = 'none';
        x.el.style.opacity = '0';
        x.el.style.transform = 'translateY(5px)';
      });
      fill.style.transition = 'none';
      fill.style.transform = 'scaleX(0)';
      requestAnimationFrame(() => {
        const dur = Math.min(3200, Math.max(1400, (maxStep + 1) * 420));
        fill.style.transition = `transform ${dur}ms cubic-bezier(.22,1,.36,1)`;
        fill.style.transform = 'scaleX(1)';
        animEls.forEach(x => {
          const delay = Math.round(x.step * 340);
          x.el.style.transition = `opacity 380ms cubic-bezier(.22,1,.36,1) ${delay}ms, transform 380ms cubic-bezier(.22,1,.36,1) ${delay}ms`;
          x.el.style.opacity = '1';
          x.el.style.transform = 'none';
        });
      });
    }

    controls.querySelector('.scene-replay').addEventListener('click', () => play(false));
    play(!!instantFinal);
    if (narrow && narrow.addEventListener) {
      const redraw = () => {
        if (!fig.isConnected) { narrow.removeEventListener('change', redraw); return; }
        const next = buildSvg(scene, narrow.matches, onNodeClick, onNodeHover);
        svg.replaceWith(next.svg);
        svg = next.svg;
        animEls = next.animEls;
        play(true);
      };
      narrow.addEventListener('change', redraw);
    }
    return fig;
  }

  window.FabScenes = { mount: mountScene, layout, textW, esc };
})();
