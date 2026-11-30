/* FabGPT-FAQ: Procedural Deterministic Margin Topology Field.
 * Desktop-only (>= 1120px, fine pointer), zero-CPU when idle (self-halting rAF),
 * strictly excluded from the central reading corridor, disabled in E-Ink & prefers-reduced-motion.
 */
(() => {
  'use strict';

  const mqDesktop = window.matchMedia('(min-width: 1120px) and (pointer: fine)');
  const mqReduced = window.matchMedia('(prefers-reduced-motion: reduce)');

  const VERTICAL_RGB = {
    security:   [34, 184, 134],
    ai:         [148, 122, 232],
    proxmox:    [214, 152, 62],
    cloudflare: [78, 162, 218],
    tools:      [54, 174, 168],
    creative:   [204, 114, 168],
    default:    [34, 184, 134],
  };

  const STEP = 36;
  const CORRIDOR_MAX_HALF = 450;
  const CORRIDOR_GUTTER = 56;
  const EDGE_FADE_PX = 76;
  const MAX_WAYPOINTS = 12;

  let canvas = null;
  let ctx = null;
  let vw = 0;
  let vh = 0;
  let dpr = 1;
  let rafId = null;
  let lastTs = 0;
  let enabled = false;

  // Pointer & active energy state (sparse map keyed by "gx,gy")
  const energies = new Map();
  let pointerX = -9999;
  let pointerY = -9999;
  let pointerEnergy = 0;

  // Session deterministic path waypoints (left/right margins)
  let waypoints = [];
  let activePulse = null; // { x, y, rgb, t, dur }

  function isSkinDark() {
    const skin = document.documentElement.dataset.skin;
    if (skin === 'obsidian') return true;
    if (skin === 'paper' || skin === 'eink') return false;
    return window.matchMedia('(prefers-color-scheme: dark)').matches;
  }

  function isEink() {
    return document.documentElement.dataset.skin === 'eink';
  }

  function activeRgb(vert) {
    const v = vert || document.documentElement.dataset.vert || 'default';
    return VERTICAL_RGB[v] || VERTICAL_RGB.default;
  }

  function shouldRun() {
    return mqDesktop.matches && !mqReduced.matches && !isEink() && !document.hidden;
  }

  function corridorHalf() {
    return Math.min(CORRIDOR_MAX_HALF, vw * 0.40) + CORRIDOR_GUTTER;
  }

  function marginFade(x) {
    const dist = Math.abs(x - vw * 0.5) - corridorHalf();
    if (dist <= 0) return 0;
    return dist >= EDGE_FADE_PX ? 1 : dist / EDGE_FADE_PX;
  }

  function ensureCanvas() {
    if (canvas) return;
    canvas = document.createElement('canvas');
    canvas.id = 'ambient-field';
    canvas.setAttribute('aria-hidden', 'true');
    document.body.prepend(canvas);
    ctx = canvas.getContext('2d', { alpha: true });
  }

  function resize() {
    if (!canvas) return;
    vw = window.innerWidth;
    vh = window.innerHeight;
    dpr = Math.min(window.devicePixelRatio || 1, 2);
    canvas.width = Math.round(vw * dpr);
    canvas.height = Math.round(vh * dpr);
    canvas.style.width = vw + 'px';
    canvas.style.height = vh + 'px';
    if (ctx) ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  }

  function stopLoop() {
    if (rafId !== null) {
      cancelAnimationFrame(rafId);
      rafId = null;
    }
    lastTs = 0;
  }

  function clearCanvas() {
    if (ctx && canvas) {
      ctx.clearRect(0, 0, vw, vh);
    }
  }

  function wake() {
    if (!enabled || rafId !== null) return;
    lastTs = performance.now();
    rafId = requestAnimationFrame(tick);
  }

  function rgba(rgb, a) {
    return `rgba(${rgb[0]},${rgb[1]},${rgb[2]},${a.toFixed(4)})`;
  }

  function drawFrame(now, dt) {
    if (!ctx) return false;
    ctx.clearRect(0, 0, vw, vh);

    const dark = isSkinDark();
    const baseRgb = dark ? [228, 228, 224] : [30, 30, 28];
    const accRgb = activeRgb();
    const baseDotAlpha = dark ? 0.065 : 0.055;
    const baseCrossAlpha = dark ? 0.095 : 0.078;

    const cols = Math.ceil(vw / STEP);
    const rows = Math.ceil(vh / STEP);
    const offsetX = Math.floor((vw % STEP) * 0.5);
    const offsetY = 64; // start cleanly below topbar

    // 1. Quiet architectural margin lattice
    for (let gy = 0; gy <= rows; gy++) {
      const y = offsetY + gy * STEP;
      if (y > vh - 16) break;
      for (let gx = 0; gx <= cols; gx++) {
        const x = offsetX + gx * STEP;
        const fade = marginFade(x);
        if (fade <= 0) continue;

        const isMajor = (gx % 4 === 0 && gy % 4 === 0);
        if (isMajor) {
          ctx.strokeStyle = rgba(baseRgb, baseCrossAlpha * fade);
          ctx.lineWidth = 1;
          ctx.beginPath();
          ctx.moveTo(x - 3, y);
          ctx.lineTo(x + 3, y);
          ctx.moveTo(x, y - 3);
          ctx.lineTo(x, y + 3);
          ctx.stroke();
        } else {
          ctx.fillStyle = rgba(baseRgb, baseDotAlpha * fade);
          ctx.fillRect(x - 0.75, y - 0.75, 1.5, 1.5);
        }
      }
    }

    // 2. Subtle pointer horizon tick when cursor is inside the reading corridor
    let stillActive = false;
    if (pointerEnergy > 0.004) {
      pointerEnergy *= Math.pow(0.08, dt);
      if (pointerEnergy > 0.004) stillActive = true;
      else pointerEnergy = 0;

      if (pointerY > offsetY && pointerY < vh - 24) {
        const ch = corridorHalf();
        const leftEdge = vw * 0.5 - ch - 18;
        const rightEdge = vw * 0.5 + ch + 18;
        const tickAlpha = (dark ? 0.14 : 0.11) * pointerEnergy;
        ctx.strokeStyle = rgba(accRgb, tickAlpha);
        ctx.lineWidth = 1;
        ctx.beginPath();
        if (leftEdge > 24) {
          ctx.moveTo(leftEdge - 10, pointerY);
          ctx.lineTo(leftEdge, pointerY);
        }
        if (rightEdge < vw - 24) {
          ctx.moveTo(rightEdge, pointerY);
          ctx.lineTo(rightEdge + 10, pointerY);
        }
        ctx.stroke();
      }
    }

    // 3. Decaying pointer-woken margin nodes + orthogonal routing traces
    const activeNodes = [];
    const decay = Math.pow(0.05, dt);
    for (const [key, node] of energies.entries()) {
      node.e *= decay;
      if (node.e < 0.004) {
        energies.delete(key);
        continue;
      }
      stillActive = true;
      const fade = marginFade(node.x);
      if (fade <= 0) continue;
      activeNodes.push({ x: node.x, y: node.y, e: node.e * fade });
    }

    if (activeNodes.length) {
      activeNodes.sort((a, b) => b.e - a.e);
      const top = activeNodes.slice(0, 10);

      // Orthogonal Manhattan traces from peak node to up to 3 nearby nodes
      const peak = top[0];
      ctx.lineWidth = 1;
      for (let i = 1; i < Math.min(top.length, 4); i++) {
        const nb = top[i];
        const dist = Math.hypot(nb.x - peak.x, nb.y - peak.y);
        if (dist > STEP * 3.2) continue;
        const a = Math.min(peak.e, nb.e) * (dark ? 0.22 : 0.17);
        ctx.strokeStyle = rgba(accRgb, a);
        ctx.beginPath();
        ctx.moveTo(peak.x, peak.y);
        ctx.lineTo(nb.x, peak.y);
        ctx.lineTo(nb.x, nb.y);
        ctx.stroke();
      }

      // Illuminated nodes + subtle snapped calibration ring on peak
      for (let i = 0; i < top.length; i++) {
        const n = top[i];
        ctx.fillStyle = rgba(accRgb, n.e * (dark ? 0.34 : 0.28));
        ctx.beginPath();
        ctx.arc(n.x, n.y, i === 0 ? 2.2 : 1.5, 0, Math.PI * 2);
        ctx.fill();
      }
      if (peak.e > 0.12) {
        ctx.strokeStyle = rgba(accRgb, peak.e * (dark ? 0.24 : 0.19));
        ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.arc(peak.x, peak.y, 6, 0, Math.PI * 2);
        ctx.stroke();
      }
    }

    // 4. Committed session deterministic waypoints (story along margins)
    if (waypoints.length) {
      for (let i = 0; i < waypoints.length; i++) {
        const wp = waypoints[i];
        const fade = marginFade(wp.x);
        if (fade <= 0) continue;

        if (i > 0) {
          const prev = waypoints[i - 1];
          if (prev.side === wp.side && marginFade(prev.x) > 0) {
            ctx.strokeStyle = rgba(wp.rgb, (dark ? 0.14 : 0.11) * fade);
            ctx.lineWidth = 1;
            ctx.beginPath();
            ctx.moveTo(prev.x, prev.y);
            ctx.lineTo(prev.x, wp.y);
            ctx.lineTo(wp.x, wp.y);
            ctx.stroke();
          }
        }
        const isLast = i === waypoints.length - 1;
        ctx.fillStyle = rgba(wp.rgb, (isLast ? (dark ? 0.36 : 0.30) : (dark ? 0.20 : 0.16)) * fade);
        ctx.beginPath();
        ctx.arc(wp.x, wp.y, isLast ? 2.6 : 1.9, 0, Math.PI * 2);
        ctx.fill();
        if (isLast) {
          ctx.strokeStyle = rgba(wp.rgb, (dark ? 0.22 : 0.17) * fade);
          ctx.lineWidth = 1;
          ctx.beginPath();
          ctx.arc(wp.x, wp.y, 6.5, 0, Math.PI * 2);
          ctx.stroke();
        }
      }
    }

    // 5. Single quiet pulse on resolved turn
    if (activePulse) {
      const p = Math.max(0, (now - activePulse.t) / activePulse.dur);
      if (p >= 1) {
        activePulse = null;
      } else {
        stillActive = true;
        const fade = marginFade(activePulse.x);
        if (fade > 0) {
          const ease = 1 - Math.pow(1 - p, 3);
          const r = 6 + ease * 42;
          if (r > 0) {
            const a = (1 - p) * (dark ? 0.20 : 0.16) * fade;
            ctx.strokeStyle = rgba(activePulse.rgb, a);
            ctx.lineWidth = 1;
            ctx.beginPath();
            ctx.arc(activePulse.x, activePulse.y, r, 0, Math.PI * 2);
            ctx.stroke();
          }
        }
      }
    }

    return stillActive;
  }

  function tick(now) {
    if (!enabled) {
      stopLoop();
      return;
    }
    const dt = Math.min(0.05, Math.max(0.001, (now - lastTs) / 1000));
    lastTs = now;
    const keepGoing = drawFrame(now, dt);
    if (keepGoing) {
      rafId = requestAnimationFrame(tick);
    } else {
      rafId = null;
    }
  }

  function renderStatic() {
    if (!enabled) return;
    drawFrame(performance.now(), 0.016);
  }

  function onPointerMove(e) {
    if (!enabled) return;
    pointerX = e.clientX;
    pointerY = e.clientY;
    pointerEnergy = 1;

    const fade = marginFade(pointerX);
    if (fade > 0) {
      const offsetX = Math.floor((vw % STEP) * 0.5);
      const offsetY = 64;
      const cx = Math.round((pointerX - offsetX) / STEP);
      const cy = Math.round((pointerY - offsetY) / STEP);
      const radius = 148;
      for (let dy = -3; dy <= 3; dy++) {
        for (let dx = -3; dx <= 3; dx++) {
          const gx = cx + dx;
          const gy = cy + dy;
          const x = offsetX + gx * STEP;
          const y = offsetY + gy * STEP;
          if (y < offsetY || y > vh - 16) continue;
          if (marginFade(x) <= 0) continue;
          const d = Math.hypot(x - pointerX, y - pointerY);
          if (d > radius) continue;
          const boost = Math.pow(1 - d / radius, 1.8);
          const key = gx + ',' + gy;
          const prev = energies.get(key);
          if (!prev || boost > prev.e) {
            energies.set(key, { x, y, e: boost });
          }
        }
      }
    }
    wake();
  }

  function addWaypoint(vertical) {
    if (!enabled) return;
    const ch = corridorHalf();
    const leftSpace = vw * 0.5 - ch;
    if (leftSpace < 72) return;

    const idx = waypoints.length;
    const side = idx % 2 === 0 ? 'left' : 'right';
    const offsetX = Math.floor((vw % STEP) * 0.5);
    const offsetY = 64;

    // Place cleanly inside margin band, descending with slight deterministic column offset
    const colShift = (idx % 3) * STEP;
    const rawX = side === 'left'
      ? Math.max(STEP, vw * 0.5 - ch - 72 - colShift)
      : Math.min(vw - STEP, vw * 0.5 + ch + 72 + colShift);
    const rawY = offsetY + ((idx + 2) % Math.max(4, Math.floor((vh - 160) / STEP))) * STEP;

    const x = offsetX + Math.round((rawX - offsetX) / STEP) * STEP;
    const y = offsetY + Math.round((rawY - offsetY) / STEP) * STEP;
    const rgb = activeRgb(vertical);

    waypoints.push({ x, y, side, rgb });
    if (waypoints.length > MAX_WAYPOINTS) {
      waypoints = waypoints.slice(-MAX_WAYPOINTS);
    }
    activePulse = { x, y, rgb, t: performance.now(), dur: 680 };
    wake();
  }

  function syncState() {
    const next = shouldRun();
    if (next === enabled) {
      if (enabled) renderStatic();
      return;
    }
    enabled = next;
    if (enabled) {
      ensureCanvas();
      resize();
      renderStatic();
    } else {
      stopLoop();
      energies.clear();
      activePulse = null;
      clearCanvas();
    }
  }

  // Bind listeners (all lightweight & passive)
  window.addEventListener('pointermove', onPointerMove, { passive: true });
  window.addEventListener('resize', () => {
    if (!enabled) {
      syncState();
      return;
    }
    resize();
    renderStatic();
  }, { passive: true });

  document.addEventListener('visibilitychange', () => {
    if (document.hidden) {
      stopLoop();
    } else {
      syncState();
    }
  });

  if (mqDesktop.addEventListener) {
    mqDesktop.addEventListener('change', syncState);
    mqReduced.addEventListener('change', syncState);
  }

  // React immediately to skin (Paper / Obsidian / E-Ink) and vertical tint changes
  const obs = new MutationObserver(() => syncState());
  obs.observe(document.documentElement, { attributes: true, attributeFilter: ['data-skin', 'data-vert'] });

  // Session story events emitted by app.js
  window.addEventListener('fabgpt:turn', (e) => {
    addWaypoint(e && e.detail ? e.detail.vertical : null);
  });
  window.addEventListener('fabgpt:reset', () => {
    waypoints = [];
    activePulse = null;
    energies.clear();
    if (enabled) renderStatic();
  });

  // Boot after first paint so LCP is completely untouched
  if ('requestIdleCallback' in window) {
    requestIdleCallback(() => syncState(), { timeout: 600 });
  } else {
    setTimeout(syncState, 120);
  }
})();
