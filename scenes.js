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

  function buildSvg(scene, onNodeClick, onNodeHover) {
    const arch = scene.archetype;
    const nodes = scene.nodes || [];
    const W = 680;
    const H = arch === 'ArchitectureStack' ? Math.max(210, 44 + nodes.length * 46) : 240;
    const svg = el('svg', {
      class: 'scene-svg',
      viewBox: `0 0 ${W} ${H}`,
      width: '100%',
      role: 'img',
      'aria-label': scene.title || 'Diagramma interattivo',
    });

    const defs = el('defs');
    const marker = el('marker', { id: 'sc-ah', markerWidth: 7, markerHeight: 7, refX: 6, refY: 3.5, orient: 'auto' });
    marker.appendChild(el('path', { d: 'M0,0.5 L6.5,3.5 L0,6.5 Z', fill: 'var(--accent)' }));
    defs.appendChild(marker);
    const markerDim = el('marker', { id: 'sc-ah-dim', markerWidth: 7, markerHeight: 7, refX: 6, refY: 3.5, orient: 'auto' });
    markerDim.appendChild(el('path', { d: 'M0,0.5 L6.5,3.5 L0,6.5 Z', fill: 'var(--text-dim)' }));
    defs.appendChild(markerDim);
    svg.appendChild(defs);

    // Subtle title / caption
    if (scene.caption) {
      svg.appendChild(el('text', {
        x: W / 2, y: 22, 'text-anchor': 'middle', 'font-size': 12,
        'font-weight': 600, fill: 'var(--accent)', class: 'sc-cap',
      }, scene.caption));
    }

    const animEls = [];

    function addNode(x, y, w, h, node, stepIdx) {
      const g = el('g', {
        class: 'sc-node' + (node.highlight ? ' is-hi' : '') + (node.ask ? ' is-click' : '') + (node.lines ? ' is-spot' : ''),
        'data-step': stepIdx,
      });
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
      g.appendChild(el('rect', {
        x, y, width: w, height: h, rx: 10,
        fill: 'var(--bg-raised)',
        stroke: node.highlight ? 'var(--accent)' : 'var(--border)',
        'stroke-width': node.highlight ? 2 : 1.3,
      }));
      if (node.badge) {
        g.appendChild(el('text', {
          x: x + w / 2, y: y + 17, 'text-anchor': 'middle', 'font-size': 9.5,
          'font-weight': 700, fill: 'var(--accent)', 'letter-spacing': '0.05em',
        }, node.badge.toUpperCase()));
      }
      const cy = node.sub ? (node.badge ? y + h * 0.56 : y + h * 0.44) : (node.badge ? y + h * 0.66 : y + h * 0.55);
      g.appendChild(el('text', {
        x: x + w / 2, y: cy, 'text-anchor': 'middle', 'font-size': 12.5,
        'font-weight': 600, fill: 'var(--text)',
      }, node.label || ''));
      if (node.sub) {
        g.appendChild(el('text', {
          x: x + w / 2, y: cy + 15, 'text-anchor': 'middle', 'font-size': 10.5,
          fill: 'var(--text-dim)',
        }, node.sub));
      }
      svg.appendChild(g);
      animEls.push({ el: g, step: stepIdx });
    }

    function addEdge(x1, y1, x2, y2, label, accent, stepIdx) {
      const g = el('g', { class: 'sc-edge', 'data-step': stepIdx });
      g.appendChild(el('line', {
        x1, y1, x2, y2,
        stroke: accent ? 'var(--accent)' : 'var(--text-dim)',
        'stroke-width': accent ? 1.8 : 1.4,
        'stroke-dasharray': '5 4',
        class: 'dg-flow',
        'marker-end': accent ? 'url(#sc-ah)' : 'url(#sc-ah-dim)',
      }));
      if (label) {
        g.appendChild(el('text', {
          x: (x1 + x2) / 2, y: (y1 + y2) / 2 - 7, 'text-anchor': 'middle',
          'font-size': 10, fill: 'var(--text-dim)',
        }, label));
      }
      svg.appendChild(g);
      animEls.push({ el: g, step: stepIdx });
    }

    if (arch === 'PipelineFlow' || arch === 'TimelineSequence') {
      const n = Math.min(nodes.length, 5);
      const gap = 30;
      const pad = 22;
      const nw = Math.floor((W - pad * 2 - gap * (n - 1)) / n);
      const nh = 74;
      const y = 78;
      for (let i = 0; i < n; i++) {
        const x = pad + i * (nw + gap);
        addNode(x, y, nw, nh, nodes[i], i);
        if (i < n - 1) {
          addEdge(x + nw, y + nh / 2, x + nw + gap - 2, y + nh / 2, (scene.edges && scene.edges[i]) || '', nodes[i].highlight || nodes[i + 1].highlight, i + 0.5);
        }
      }
      if (scene.footnote) {
        const f = el('text', { x: W / 2, y: H - 24, 'text-anchor': 'middle', 'font-size': 11, fill: 'var(--text-dim)', class: 'sc-node' }, scene.footnote);
        svg.appendChild(f);
        animEls.push({ el: f, step: n });
      }
    } else if (arch === 'CompareSplit') {
      const left = nodes[0] || {}, right = nodes[1] || {}, verdict = nodes[2];
      addNode(28, 52, 286, 94, left, 0);
      addNode(366, 52, 286, 94, right, 1);
      const vs = el('text', { x: W / 2, y: 104, 'text-anchor': 'middle', 'font-size': 12, 'font-weight': 700, fill: 'var(--text-dim)', class: 'sc-node' }, 'VS');
      svg.appendChild(vs);
      animEls.push({ el: vs, step: 0.5 });
      if (verdict) {
        addNode(120, 168, 440, 52, verdict, 2);
      }
    } else if (arch === 'ArchitectureStack') {
      const padX = 70;
      const nw = W - padX * 2;
      const nh = 38;
      for (let i = 0; i < nodes.length; i++) {
        const y = 38 + i * 46;
        addNode(padX, y, nw, nh, nodes[i], i);
        if (i < nodes.length - 1) {
          addEdge(W / 2, y + nh, W / 2, y + 44, '', nodes[i].highlight, i + 0.5);
        }
      }
    } else if (arch === 'DecisionRouter') {
      const root = nodes[0] || {};
      const branches = nodes.slice(1, 4);
      addNode(24, 82, 168, 72, root, 0);
      const by0 = 38;
      const bh = 50;
      const bgap = 14;
      branches.forEach((b, i) => {
        const y = by0 + i * (bh + bgap);
        addEdge(192, 118, 294, y + bh / 2, (scene.edges && scene.edges[i]) || '', b.highlight, i + 0.5);
        addNode(296, y, 360, bh, b, i + 1);
      });
    } else if (arch === 'ConceptSpotlight') {
      const center = nodes[0] || {};
      const sats = nodes.slice(1, 5);
      addNode(235, 84, 210, 72, center, 0);
      const pos = [
        [24, 42, 174, 52, 198, 68, 235, 102],
        [482, 42, 174, 52, 482, 68, 445, 102],
        [24, 152, 174, 52, 198, 178, 235, 138],
        [482, 152, 174, 52, 482, 178, 445, 138],
      ];
      sats.forEach((s, i) => {
        const p = pos[i];
        if (!p) return;
        addEdge(p[6], p[7], p[4], p[5], '', s.highlight, i + 0.5);
        addNode(p[0], p[1], p[2], p[3], s, i + 1);
      });
    }

    return { svg, animEls };
  }

  function mountScene(scene, onNodeClick, instantFinal, onNodeHover) {
    const fig = document.createElement('figure');
    fig.className = 'scene-card';
    fig.setAttribute('aria-label', 'Schema interattivo: ' + (scene.title || ''));

    const { svg, animEls } = buildSvg(scene, onNodeClick, onNodeHover);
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
    const hintText = hasLines
      ? 'Passa su un nodo per illuminare il codice · clicca per approfondire'
      : (hasAsk ? 'Clicca un nodo per approfondire' : '');
    const hint = hintText ? '<span class="scene-hint">' + hintText + '</span>' : '';
    controls.innerHTML = hint + '<button type="button" class="scene-replay" aria-label="Rivedi animazione">↺ Replay</button>';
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
    return fig;
  }

  window.FabScenes = { mount: mountScene, esc };
})();
