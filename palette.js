/* @fabgpt-provenance | Fabrizio Salmi | https://chat.fabriziosalmi.com/ | https://github.com/fabriziosalmi/fabgpt-faq | file:palette.js | fp:a4d920ccc1e0acdb */
/* FabGPT-FAQ: global Cmd+K command palette (<dialog>) + two-state theme toggle. */
(() => {
  'use strict';

  const BASE = document.documentElement.getAttribute('data-base') || '';

  /* ---------- DOM building: markup is made of nodes, text only ever becomes text nodes ---------- */
  function appendKids(node, kids) {
    for (const k of kids) {
      if (k === null || k === undefined || k === false) continue;
      if (Array.isArray(k)) appendKids(node, k);
      else node.append(k);
    }
    return node;
  }
  // el('span', { class: 'x' }, child, 'text'): attributes in the order given, a string child is a text node.
  function el(tag, attrs, ...kids) {
    const node = document.createElement(tag);
    for (const k in attrs) node.setAttribute(k, attrs[k]);
    return appendKids(node, kids);
  }
  function svgEl(tag, attrs, ...kids) {
    const node = document.createElementNS('http://www.w3.org/2000/svg', tag);
    for (const k in attrs) node.setAttribute(k, attrs[k]);
    return appendKids(node, kids);
  }
  function strokeIcon(attrs, shapes) {
    return svgEl('svg', attrs, shapes.map(([tag, a]) => svgEl(tag, a)));
  }

  /* ---------- 3-skin hardware switcher (Paper / Obsidian / E-Ink, 0ms CSS) ---------- */
  const META = document.querySelector('meta[name="color-scheme"]');
  const STORAGE_KEY = 'fab-skin';
  const SKINS = ['paper', 'obsidian', 'eink'];
  const SKIN_LABELS = { paper: 'Paper', obsidian: 'Obsidian', eink: 'E-Ink' };
  const mql = window.matchMedia('(prefers-color-scheme: dark)');

  function defaultSkin() {
    return mql.matches ? 'obsidian' : 'paper';
  }

  function currentSkin() {
    const attr = document.documentElement.dataset.skin;
    if (SKINS.includes(attr)) return attr;
    let stored = null;
    try { stored = localStorage.getItem(STORAGE_KEY) || localStorage.getItem('color-scheme'); } catch (_) {}
    if (stored === 'dark') return 'obsidian';
    if (stored === 'light') return 'paper';
    if (SKINS.includes(stored)) return stored;
    return defaultSkin();
  }

  const SKIN_THEME_COLOR = { paper: '#f8f7f4', obsidian: '#0b0c0e', eink: '#f4f3ee' };
  const SKIN_ICONS = {
    paper: () => strokeIcon({ width: '14', height: '14', viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor', 'stroke-width': '2', 'stroke-linecap': 'round', 'stroke-linejoin': 'round' }, [['circle', { cx: '12', cy: '12', r: '4' }], ['path', { d: 'M12 2v2M12 20v2M4.93 4.93l1.41 1.41M17.66 17.66l1.41 1.41M2 12h2M20 12h2M6.34 17.66l-1.41 1.41M19.07 4.93l-1.41 1.41' }]]),
    obsidian: () => strokeIcon({ width: '14', height: '14', viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor', 'stroke-width': '2', 'stroke-linecap': 'round', 'stroke-linejoin': 'round' }, [['path', { d: 'M21 12.79A9 9 0 1 1 11.21 3 7 7 0 0 0 21 12.79z' }]]),
    eink: () => strokeIcon({ width: '14', height: '14', viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor', 'stroke-width': '2', 'stroke-linecap': 'round', 'stroke-linejoin': 'round' }, [['circle', { cx: '12', cy: '12', r: '9' }], ['path', { d: 'M12 3v18a9 9 0 0 0 0-18z', fill: 'currentColor', stroke: 'none' }]]),
  };

  function updateThemeColor(skin) {
    const color = SKIN_THEME_COLOR[skin] || '#f8f7f4';
    document.querySelectorAll('meta[name="theme-color"]').forEach(m => m.setAttribute('content', color));
  }

  function applySkin(skin, persist) {
    const valid = SKINS.includes(skin) ? skin : defaultSkin();
    document.documentElement.dataset.skin = valid;
    if (META) META.content = valid === 'obsidian' ? 'dark' : 'light';
    updateThemeColor(valid);
    const ic = document.getElementById('skin-icon');
    if (ic) ic.replaceChildren((SKIN_ICONS[valid] || SKIN_ICONS.paper)());
    const lbl = document.getElementById('skin-label');
    if (lbl) lbl.textContent = SKIN_LABELS[valid];
    const toggleBtn = document.getElementById('theme-toggle');
    if (toggleBtn) {
      toggleBtn.setAttribute('aria-label', 'Cambia tema visivo (attuale: ' + SKIN_LABELS[valid] + ')');
      toggleBtn.setAttribute('title', 'Tema: ' + SKIN_LABELS[valid] + ' (clicca per cambiare)');
    }
    if (persist) {
      try {
        localStorage.setItem(STORAGE_KEY, valid);
        localStorage.setItem('color-scheme', valid === 'obsidian' ? 'dark' : 'light');
      } catch (_) {}
    }
  }

  function cycleSkin(e) {
    const cur = currentSkin();
    const next = SKINS[(SKINS.indexOf(cur) + 1) % SKINS.length];
    const reduce = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    if (!reduce && typeof document.startViewTransition === 'function' && e) {
      const x = e.clientX || window.innerWidth - 40;
      const y = e.clientY || 26;
      const endR = Math.hypot(Math.max(x, window.innerWidth - x), Math.max(y, window.innerHeight - y));
      const vt = document.startViewTransition(() => applySkin(next, true));
      vt.ready.then(() => {
        document.documentElement.animate(
          { clipPath: [`circle(0px at ${x}px ${y}px)`, `circle(${endR}px at ${x}px ${y}px)`] },
          { duration: 280, easing: 'cubic-bezier(0.16, 1, 0.3, 1)', pseudoElement: '::view-transition-new(root)' }
        );
      }).catch(() => {});
      return;
    }
    applySkin(next, true);
  }

  applySkin(currentSkin(), false);

  window.addEventListener('storage', (e) => {
    if (e.key === STORAGE_KEY) applySkin(e.newValue, false);
  });

  document.addEventListener('click', (e) => {
    if (e.target.closest('#theme-toggle')) cycleSkin(e);
  });

  /* ---------- Minimal IT / EN Language Switcher (0ms UI chrome + /tools/ <-> /en/tools/) ---------- */
  const LANG_KEY = 'fab-lang';
  const I18N_NAV = {
    it: ['Chat', 'Percorsi', 'Comandi', 'Tools', 'Porte', 'Domande'],
    en: ['Chat', 'Paths', 'Commands', 'Tools', 'Ports', 'Questions']
  };
  const I18N_HOME = {
    it: {
      h1: 'Chiedere è lecito, <em>rispondere è cortesia.</em>',
      sub: 'Cybersecurity, AI & LLM, Proxmox, Cloudflare e infrastruttura.',
      placeholder: 'Cerca tra le risposte curate o incolla CIDR, cron, PEM, JSON, curl -sI…',
      hint: 'Invio invia · Shift+Invio a capo · ↑ modifica ultimo · ⌘K cerca tutto',
      jump: '↓ Torna in basso'
    },
    en: {
      h1: 'Asking is fair, <em>answering is courtesy.</em>',
      sub: 'Cybersecurity, AI & LLM, Proxmox, Cloudflare, and infrastructure.',
      placeholder: 'Ask a technical question or paste CIDR, cron, PEM, JSON, curl -sI…',
      hint: 'Enter sends · Shift+Enter newline · ↑ edit last · ⌘K search all',
      jump: '↓ Jump to bottom'
    }
  };

  function getLang() {
    const qp = new URLSearchParams(location.search).get('lang');
    if (qp === 'en' || qp === 'it') return qp;
    if (location.pathname.indexOf('/en/') === 0) return 'en';
    try {
      const s = localStorage.getItem(LANG_KEY);
      if (s === 'en' || s === 'it') return s;
    } catch (_) {}
    return document.documentElement.lang === 'en' ? 'en' : 'it';
  }

  function applyLang(lang, persist) {
    const l = lang === 'en' ? 'en' : 'it';
    document.documentElement.lang = l;
    document.documentElement.dataset.lang = l;
    if (persist) {
      try { localStorage.setItem(LANG_KEY, l); } catch (_) {}
    }
    const btn = document.getElementById('lang-toggle');
    if (btn) {
      btn.textContent = l === 'en' ? 'IT' : 'EN';
      btn.setAttribute('title', l === 'en' ? 'Passa a Italiano (IT)' : 'Switch to English (EN)');
      btn.setAttribute('aria-label', l === 'en' ? 'Passa a Italiano' : 'Switch to English');
    }
    const pdfChatBtn = document.getElementById('export-chat-pdf');
    if (pdfChatBtn) {
      pdfChatBtn.setAttribute('title', l === 'en' ? 'Export chat session to offline PDF' : 'Esporta sessione chat in PDF offline');
      pdfChatBtn.setAttribute('aria-label', l === 'en' ? 'Export chat session to PDF' : 'Esporta sessione chat in PDF');
    }
    const tipCopy = l === 'en' ? 'Copy code to clipboard' : 'Copia codice';
    document.querySelectorAll('.copy-code-btn:not(.copied)').forEach((cb) => {
      cb.setAttribute('data-tip', tipCopy);
      cb.setAttribute('aria-label', tipCopy);
    });
    const navLinks = document.querySelectorAll('.topbar-links a');
    if (navLinks.length === 6) {
      const labels = I18N_NAV[l];
      navLinks.forEach((a, i) => {
        a.textContent = labels[i];
        if (i === 3) {
          const curHref = a.getAttribute('href') || '';
          if (l === 'en' && /(?:^|\/)tools\/$/.test(curHref) && curHref.indexOf('en/tools/') === -1) {
            a.setAttribute('href', curHref.replace(/tools\/$/, 'en/tools/'));
          } else if (l === 'it' && /en\/tools\/$/.test(curHref)) {
            a.setAttribute('href', curHref.replace(/en\/tools\/$/, 'tools/'));
          }
        } else if (i === 5) {
          const curHref = a.getAttribute('href') || '';
          if (l === 'en' && /(?:^|\/)q\/$/.test(curHref) && curHref.indexOf('en/q/') === -1) {
            a.setAttribute('href', curHref.replace(/q\/$/, 'en/q/'));
          } else if (l === 'it' && /en\/q\/$/.test(curHref)) {
            a.setAttribute('href', curHref.replace(/en\/q\/$/, 'q/'));
          }
        }
      });
    }
    const hero = document.getElementById('hero-card');
    if (hero) {
      const copy = I18N_HOME[l];
      const h1 = hero.querySelector('h1');
      const sub = hero.querySelector('.hero-sub');
      // The motto is written as index.html shows it: text, then one <em> span. Only that tag is read
      // out of the string, as an element; every other character stays text.
      const motto = copy.h1.split(/<em>|<\/em>/).map((part, i) => (i % 2 ? el('em', null, part) : part));
      if (h1) h1.replaceChildren(...motto.filter(Boolean));
      if (sub) sub.textContent = copy.sub;
      const inp = document.getElementById('input');
      if (inp) inp.setAttribute('placeholder', copy.placeholder);
      const hint = document.querySelector('.composer-hint');
      if (hint) hint.textContent = copy.hint;
      const jb = document.getElementById('jump-bottom');
      if (jb) jb.textContent = copy.jump;
      // The starter pills relabel themselves on fabgpt:lang (app.js, STARTERS).
    }
    window.dispatchEvent(new CustomEvent('fabgpt:lang', { detail: { lang: l } }));
  }

  applyLang(getLang(), false);
  // app.js calls this after it puts back copy saved in another language (leaving Online mode).
  window.FabLang = { get: getLang, apply: () => applyLang(getLang(), false) };

  document.addEventListener('click', (e) => {
    const lb = e.target.closest('#lang-toggle');
    if (!lb) return;
    const next = getLang() === 'en' ? 'it' : 'en';
    try { localStorage.setItem(LANG_KEY, next); } catch (_) {}
    // Direct route swap via hreflang alternate link when present (/q/<slug>/ <-> /en/q/<slug>/, /tools/ <-> /en/tools/).
    // On the interactive chat home (/), keep 0ms in-place chrome translation instead of navigating to /en/.
    const isChatHome = !!document.getElementById('chat') && !document.body.classList.contains('is-embed');
    const altLink = document.querySelector('link[rel="alternate"][hreflang="' + next + '"]');
    if (!isChatHome && altLink && altLink.href) {
      try {
        const u = new URL(altLink.href);
        if (u.pathname && u.pathname !== location.pathname) {
          location.href = u.pathname;
          return;
        }
      } catch (_) {}
    }
    // Fallback route swap between /tools/ and /en/tools/
    if (/^\/en\/tools\/(.*)$/.test(location.pathname)) {
      location.href = location.pathname.replace(/^\/en\/tools\//, '/tools/');
      return;
    }
    if (/^\/tools\/(.*)$/.test(location.pathname) && next === 'en') {
      location.href = location.pathname.replace(/^\/tools\//, '/en/tools/');
      return;
    }
    applyLang(next, true);
  });

  /* ---------- interactive 13-Gate Popover ---------- */
  let gatePop = null;
  const GATES_LIST = [
    'G1 Integrità KB', 'G2 Canoniche 100%', 'G3 Typo >=90%', 'G4 Batteria 899',
    'G5 Negativi 100%', 'T1-T5 Grafo', 'T6 Tools 58/58', 'T7 Comandi 230',
    'T8 Maratone', 'T9 Ground Truth', 'T10 Dialogue Acts', 'T11 Refusal Guard',
    'T12-T13 Dash+SVG'
  ];

  function closeGatePop() {
    if (gatePop) { gatePop.remove(); gatePop = null; }
  }

  function openGatePop(anchor) {
    closeGatePop();
    const r = anchor.getBoundingClientRect();
    gatePop = document.createElement('div');
    gatePop.className = 'gate-popover';
    gatePop.setAttribute('role', 'dialog');
    gatePop.setAttribute('aria-label', '13 quality gate verificati');
    gatePop.append(
      el('div', { class: 'gate-pop-head' },
        el('span', null, '13/13 Quality Gate verificati'),
        el('span', { class: 'gate-meter', 'aria-hidden': 'true' }, GATES_LIST.map(() => el('i')))),
      el('ul', { class: 'gate-pop-list' }, GATES_LIST.map(g => el('li', null, g))),
      el('div', { class: 'gate-pop-foot' },
        el('span', null, 'Nessun testo generato mentre leggi · CI attiva'),
        el('a', { href: BASE + 'trasparenza/' }, 'Report completo →')));
    document.body.appendChild(gatePop);
    const pw = gatePop.offsetWidth;
    const left = Math.max(12, Math.min(window.innerWidth - pw - 12, r.left));
    const top = Math.min(window.innerHeight - gatePop.offsetHeight - 12, r.bottom + 8);
    gatePop.style.left = left + 'px';
    gatePop.style.top = Math.max(12, top) + 'px';
  }

  document.addEventListener('click', (e) => {
    const trigger = e.target.closest('.hero-pill, .layer-pill');
    if (trigger && trigger.querySelector('.gate-meter')) {
      e.preventDefault();
      if (gatePop) closeGatePop();
      else openGatePop(trigger);
      return;
    }
    if (gatePop && !e.target.closest('.gate-popover')) closeGatePop();
  });
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && gatePop) closeGatePop();
  });

  /* ---------- zero-line header at rest -> frosted hairline on scroll ---------- */
  const topbarEl = document.querySelector('.topbar-unified');
  if (topbarEl) {
    const chatBox = document.getElementById('chat');
    const syncScroll = () => {
      const y = (chatBox ? chatBox.scrollTop : 0) || window.scrollY || 0;
      topbarEl.classList.toggle('is-scrolled', y > 8);
    };
    window.addEventListener('scroll', syncScroll, { passive: true });
    if (chatBox) chatBox.addEventListener('scroll', syncScroll, { passive: true });
    syncScroll();
  }

  /* ---------- global Cmd+K / Ctrl+K command palette (native <dialog>) ---------- */
  let INDEX = null;
  let dialogEl = null;
  let inputEl = null;
  let listEl = null;
  let items = [];
  let activeIdx = -1;

  function norm(s) {
    return (s || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '');
  }

  async function ensureIndex() {
    if (INDEX) return INDEX;
    try {
      const metaV = document.querySelector('meta[name="fab-index-v"]');
      const v = metaV ? '?v=' + metaV.getAttribute('content') : '';
      const res = await fetch(BASE + 'search-index.json' + v);
      if (res.ok) INDEX = await res.json();
    } catch (_) {
      INDEX = [];
    }
    return INDEX || [];
  }

  function ensureDialog() {
    if (dialogEl) return dialogEl;
    dialogEl = document.createElement('dialog');
    dialogEl.id = 'cmdk';
    dialogEl.setAttribute('closedby', 'any');
    dialogEl.setAttribute('aria-labelledby', 'cmdk-title');
    dialogEl.innerHTML =
      '<div class="cmdk-head">' +
        '<h2 id="cmdk-title" class="sr-only">Cerca in FabGPT-FAQ</h2>' +
        '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="11" cy="11" r="8"/><line x1="21" y1="21" x2="16.65" y2="16.65"/></svg>' +
        '<input id="cmdk-input" type="search" placeholder="Cerca domande, comandi, porte, tool, percorsi..." autocomplete="off" spellcheck="false" autofocus>' +
        '<span id="cmdk-count" class="cmdk-count" aria-live="polite"></span>' +
        '<form method="dialog"><button type="submit" class="cmdk-close" aria-label="Chiudi">Esc</button></form>' +
      '</div>' +
      '<div id="cmdk-list" class="cmdk-list" role="listbox" aria-label="Risultati"></div>' +
      '<div class="cmdk-foot"><span>↑↓ naviga</span><span>↵ apri</span><span>Esc chiudi</span></div>';
    document.body.appendChild(dialogEl);

    inputEl = dialogEl.querySelector('#cmdk-input');
    listEl = dialogEl.querySelector('#cmdk-list');

    // Progressive enhancement fallback for closedby="any" where unsupported (Safari)
    if (!('closedBy' in HTMLDialogElement.prototype)) {
      const outside = (e) => {
        const r = dialogEl.getBoundingClientRect();
        return e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom;
      };
      let pressedOutside = false;
      dialogEl.addEventListener('pointerdown', (e) => { pressedOutside = outside(e); });
      dialogEl.addEventListener('pointerup', (e) => { if (pressedOutside && outside(e)) dialogEl.close(); });
    }

    dialogEl.addEventListener('close', () => {
      dialogEl.returnValue = '';
    });

    inputEl.addEventListener('input', () => renderResults(inputEl.value));
    inputEl.addEventListener('keydown', (e) => {
      if (e.key === 'ArrowDown') {
        e.preventDefault();
        if (items.length) setActive((activeIdx + 1) % items.length);
      } else if (e.key === 'ArrowUp') {
        e.preventDefault();
        if (items.length) setActive(activeIdx <= 0 ? items.length - 1 : activeIdx - 1);
      } else if (e.key === 'Enter' && activeIdx >= 0 && items[activeIdx]) {
        e.preventDefault();
        runItem(items[activeIdx]);
      }
    });

    listEl.addEventListener('click', (e) => {
      const btn = e.target.closest('button[data-act]');
      if (btn) runItem(items[+btn.getAttribute('data-act')]);
    });

    listEl.addEventListener('pointerenter', (e) => {
      const a = e.target.closest('a.cmdk-item');
      if (!a || !a.href) return;
      let link = document.getElementById('fab-prefetch');
      if (!link) {
        link = document.createElement('link');
        link.id = 'fab-prefetch';
        link.rel = 'prefetch';
        document.head.appendChild(link);
      }
      if (link.href !== a.href) link.href = a.href;
    }, true);

    return dialogEl;
  }

  // Hover-intent prefetch for Cmd+K search index (0ms open)
  const cmdkBtn = document.getElementById('cmdk-trigger');
  if (cmdkBtn) {
    cmdkBtn.addEventListener('pointerenter', () => { ensureIndex(); }, { once: true, passive: true });
    cmdkBtn.addEventListener('focus', () => { ensureIndex(); }, { once: true, passive: true });
  }

  function setActive(idx) {
    activeIdx = idx;
    const rows = listEl.querySelectorAll('.cmdk-item');
    rows.forEach((el, i) => {
      const on = i === idx;
      el.classList.toggle('on', on);
      el.setAttribute('aria-selected', on ? 'true' : 'false');
      if (on) el.scrollIntoView({ block: 'nearest' });
    });
  }

  const CMDK_ACTIONS = [
    { k: 'act', t: 'Skin: Paper (Carta tecnica)', g: 'Tema', act: () => applySkin('paper', true) },
    { k: 'act', t: 'Skin: Obsidian (Grafite scura)', g: 'Tema', act: () => applySkin('obsidian', true) },
    { k: 'act', t: 'Skin: E-Ink (Monocromatico)', g: 'Tema', act: () => applySkin('eink', true) },
    { k: 'act', t: 'Nuova chat (torna alla Home)', g: 'Azione', act: () => { window.location.href = BASE || './'; } },
    { k: 'act', t: 'Copia link di questa pagina', g: 'Azione', act: () => { if (navigator.clipboard) navigator.clipboard.writeText(window.location.href); } },
  ];

  function runItem(it) {
    if (!it) return;
    if (it.act) {
      dialogEl.close();
      it.act();
      return;
    }
    window.location.href = BASE + it.u;
  }

  // The title as text, with every search term found in it inside a <mark>.
  function highlightTitle(title, terms) {
    title = title || '';
    if (!terms.length) return [title];
    const pat = terms.map(t => t.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).filter(t => t.length >= 2);
    if (!pat.length) return [title];
    return title.split(new RegExp('(' + pat.join('|') + ')', 'gi')).map((part, i) => (i % 2 ? el('mark', null, part) : part)).filter(Boolean);
  }

  function liveConnectorItems() {
    if (typeof window.FabTools === 'undefined' || !window.FabTools.connectors || typeof window.FabTools.connectors.catalog !== 'function') return [];
    const isConn = window.FabTools.connectors.getMode() === 'connected';
    return window.FabTools.connectors.catalog().map(c => ({
      k: 'tool',
      t: c.title + ' · ' + c.example,
      g: 'Live · ' + c.group + (isConn ? ' (attivo)' : ' (Airgap)'),
      act: () => {
        const inp = document.getElementById('input');
        const form = document.getElementById('composer-form');
        if (inp && form) {
          inp.value = c.example;
          inp.dispatchEvent(new Event('input', { bubbles: true }));
          form.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
        } else {
          window.location.href = (BASE || './') + '?q=' + encodeURIComponent(c.example);
        }
      },
    }));
  }

  function renderResults(raw) {
    const q = norm(raw.trim());
    const terms = q ? q.split(/\s+/).filter(Boolean) : [];
    const pool = CMDK_ACTIONS.concat(liveConnectorItems(), INDEX || []);
    let matched = [];
    let totalCount = 0;
    if (!terms.length) {
      matched = CMDK_ACTIONS.slice(0, 3).concat((INDEX || []).filter(x => x.k === 'tool' || x.k === 'path').slice(0, 8));
      totalCount = matched.length;
    } else {
      for (const item of pool) {
        const tNorm = item._tn || (item._tn = norm(item.t));
        const hay = item._h || (item._h = tNorm + ' ' + norm(item.g));
        let score = 0;
        let ok = true;
        for (const t of terms) {
          const pos = hay.indexOf(t);
          if (pos === -1) { ok = false; break; }
          score += pos === 0 ? 4 : (pos < 20 ? 2 : 1);
        }
        if (ok) {
          if (tNorm === q) score += 14;
          else if (tNorm.startsWith(q)) score += 9;
          else if (tNorm.includes(' ' + q) || tNorm.includes(q)) score += 4;
          if (item.k === 'q' && tNorm.includes(q)) score += 2.5;
          else if (item.k === 'act' || item.k === 'tool') score += 0.5;
          matched.push([score, item]);
        }
      }
      totalCount = matched.length;
      matched.sort((a, b) => b[0] - a[0]);
      matched = matched.slice(0, 14).map(x => x[1]);
    }
    const countEl = dialogEl && dialogEl.querySelector('#cmdk-count');
    if (countEl) countEl.textContent = terms.length ? (totalCount + (totalCount === 1 ? ' risultato' : ' risultati')) : '';
    items = matched;
    activeIdx = items.length ? 0 : -1;
    if (!items.length) {
      listEl.replaceChildren(el('div', { class: 'cmdk-empty' }, 'Nessun risultato per "' + raw.trim() + '"'));
      return;
    }
    const kindLabel = { q: 'Q&A', cmd: 'Comando', tool: 'Tool', path: 'Percorso', port: 'Porta', act: 'Azione' };
    listEl.replaceChildren(...items.map((it, i) => {
      const cls = 'cmdk-item' + (i === 0 ? ' on' : '');
      const sel = i === 0 ? 'true' : 'false';
      const kids = [
        el('span', { class: 'cmdk-badge cmdk-k-' + (it.act ? 'tool' : (it.k || '')) }, kindLabel[it.k] || it.k || ''),
        el('span', { class: 'cmdk-title' }, highlightTitle(it.t, terms)),
        el('span', { class: 'cmdk-meta' }, it.g || ''),
      ];
      return it.act
        ? el('button', { type: 'button', class: cls, role: 'option', 'data-act': String(i), 'aria-selected': sel, title: it.t || '' }, kids)
        : el('a', { class: cls, role: 'option', 'aria-selected': sel, title: it.t || '', href: BASE + (it.u || '') }, kids);
    }));
  }

  async function openPalette() {
    const dlg = ensureDialog();
    if (!dlg.open) dlg.showModal();
    inputEl.value = '';
    listEl.innerHTML = '<div class="cmdk-empty">Caricamento indice...</div>';
    await ensureIndex();
    renderResults('');
    inputEl.focus();
  }

  document.addEventListener('click', (e) => {
    if (e.target.closest('#cmdk-trigger')) openPalette();
    document.querySelectorAll('details.brand-switch[open]').forEach(d => {
      if (!d.contains(e.target)) d.removeAttribute('open');
    });
    const preCopy = e.target.closest('.pre-copy-btn');
    if (preCopy) {
      e.stopPropagation();
      const pre = preCopy.closest('pre');
      const code = pre && (pre.querySelector('code')?.textContent || pre.innerText || '').trim();
      if (code && navigator.clipboard) {
        navigator.clipboard.writeText(code).then(() => {
          if (navigator.vibrate) navigator.vibrate(12);
          preCopy.classList.add('copied');
          preCopy.textContent = '✓ Copiato';
          setTimeout(() => { preCopy.classList.remove('copied'); preCopy.textContent = 'Copia'; }, 1400);
        });
      }
      return;
    }
    const toolCopy = e.target.closest('.tool-copy-btn');
    if (toolCopy && !toolCopy.classList.contains('tool-pdf-btn') && !toolCopy.classList.contains('tool-typ-btn')) {
      const out = document.getElementById('tool-out');
      if (out && navigator.clipboard) {
        const clone = out.cloneNode(true);
        clone.querySelectorAll('.tool-out-actions').forEach(el => el.remove());
        const txt = (clone.innerText || clone.textContent || '').trim();
        if (txt) {
          const isEn = (document.documentElement.lang || '').startsWith('en');
          navigator.clipboard.writeText(txt).then(() => {
            if (navigator.vibrate) navigator.vibrate(12);
            toolCopy.classList.add('copied');
            toolCopy.textContent = isEn ? 'Copied' : 'Copiato';
            setTimeout(() => { toolCopy.classList.remove('copied'); toolCopy.textContent = isEn ? 'Copy result' : 'Copia risultato'; }, 1400);
          });
        }
      }
      return;
    }
    const toolShare = e.target.closest('.tool-share-btn');
    if (toolShare) {
      const customHash = toolShare.getAttribute('data-share-hash');
      const inp = document.getElementById('tool-in');
      if (customHash) {
        try { history.replaceState(null, '', '#' + customHash); } catch (_) { location.hash = customHash; }
      } else if (inp && inp.value.trim()) {
        const h = '#q=' + encodeURIComponent(inp.value.trim());
        try { history.replaceState(null, '', h); } catch (_) { location.hash = h; }
      }
      const isEn = (document.documentElement.lang || '').startsWith('en');
      if (navigator.clipboard) {
        navigator.clipboard.writeText(window.location.href).then(() => {
          toolShare.classList.add('copied');
          toolShare.textContent = isEn ? 'Link copied' : 'Link copiato';
          setTimeout(() => { toolShare.classList.remove('copied'); toolShare.textContent = isEn ? 'Share link' : 'Condividi link'; }, 1400);
        });
      }
    }
  });

  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') {
      document.querySelectorAll('details.brand-switch[open]').forEach(d => d.removeAttribute('open'));
    }
    if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
      e.preventDefault();
      if (dialogEl && dialogEl.open) dialogEl.close();
      else openPalette();
    } else if (e.key === '/' && !e.metaKey && !e.ctrlKey && !e.altKey) {
      const tag = (document.activeElement && document.activeElement.tagName || '').toLowerCase();
      if (tag !== 'input' && tag !== 'textarea' && !document.activeElement?.isContentEditable) {
        e.preventDefault();
        openPalette();
      }
    }
  });

  /* ---------- 1-click Copy button on static <pre> blocks (/comandi/, /porta/) ---------- */
  document.querySelectorAll('.cmd-card pre, .page pre').forEach((pre) => {
    if (pre.closest('.code-block') || pre.querySelector('.pre-copy-btn')) return;
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'pre-copy-btn';
    btn.setAttribute('aria-label', 'Copia comando');
    btn.textContent = 'Copia';
    pre.appendChild(btn);
  });
})();

/* @fabgpt-provenance-end | file:palette.js | fp:a4d920ccc1e0acdb | https://chat.fabriziosalmi.com/ */
