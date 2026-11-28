/* FabGPT-FAQ: global Cmd+K command palette (<dialog>) + two-state theme toggle. */
(() => {
  'use strict';

  const BASE = document.documentElement.getAttribute('data-base') || '';

  /* ---------- two-state dark/light theme toggle (meta color-scheme) ---------- */
  const META = document.querySelector('meta[name="color-scheme"]');
  const STORAGE_KEY = 'color-scheme';
  const mql = window.matchMedia('(prefers-color-scheme: dark)');

  function currentSystem() {
    return mql.matches ? 'dark' : 'light';
  }

  function applyScheme(stored) {
    if (!META) return;
    META.content = stored === 'dark' || stored === 'light' ? stored : 'light dark';
  }

  function toggleTheme() {
    let stored = null;
    try { stored = localStorage.getItem(STORAGE_KEY); } catch (_) {}
    const rendered = (stored === 'dark' || stored === 'light') ? stored : currentSystem();
    const target = rendered === 'dark' ? 'light' : 'dark';
    const sys = currentSystem();
    if (target === sys) {
      try { localStorage.removeItem(STORAGE_KEY); } catch (_) {}
      applyScheme(null);
    } else {
      try { localStorage.setItem(STORAGE_KEY, target); } catch (_) {}
      applyScheme(target);
    }
  }

  window.addEventListener('storage', (e) => {
    if (e.key === STORAGE_KEY) applyScheme(e.newValue);
  });

  document.addEventListener('click', (e) => {
    if (e.target.closest('#theme-toggle')) toggleTheme();
  });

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

  function esc(s) {
    return (s || '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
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
        '<h1 id="cmdk-title" class="sr-only">Cerca in FabGPT-FAQ</h1>' +
        '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="11" cy="11" r="8"/><line x1="21" y1="21" x2="16.65" y2="16.65"/></svg>' +
        '<input id="cmdk-input" type="search" placeholder="Cerca domande, comandi, porte, tool, percorsi..." autocomplete="off" spellcheck="false" autofocus>' +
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
        window.location.href = BASE + items[activeIdx].u;
      }
    });

    return dialogEl;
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

  function renderResults(raw) {
    const q = norm(raw.trim());
    const terms = q ? q.split(/\s+/).filter(Boolean) : [];
    const pool = INDEX || [];
    let matched = [];
    if (!terms.length) {
      matched = pool.filter(x => x.k === 'tool' || x.k === 'path').slice(0, 10);
    } else {
      for (const item of pool) {
        const hay = item._h || (item._h = norm(item.t + ' ' + item.g));
        let score = 0;
        let ok = true;
        for (const t of terms) {
          const pos = hay.indexOf(t);
          if (pos === -1) { ok = false; break; }
          score += pos === 0 ? 4 : (pos < 20 ? 2 : 1);
        }
        if (ok) {
          if (item.k === 'tool' || item.k === 'path') score += 0.5;
          matched.push([score, item]);
        }
      }
      matched.sort((a, b) => b[0] - a[0]);
      matched = matched.slice(0, 14).map(x => x[1]);
    }
    items = matched;
    activeIdx = items.length ? 0 : -1;
    if (!items.length) {
      listEl.innerHTML = '<div class="cmdk-empty">Nessun risultato per "' + esc(raw.trim()) + '"</div>';
      return;
    }
    const kindLabel = { q: 'Q&A', cmd: 'Comando', tool: 'Tool', path: 'Percorso', port: 'Porta' };
    listEl.innerHTML = items.map((it, i) =>
      '<a class="cmdk-item' + (i === 0 ? ' on' : '') + '" role="option" aria-selected="' + (i === 0 ? 'true' : 'false') + '" href="' + BASE + esc(it.u) + '">' +
        '<span class="cmdk-badge cmdk-k-' + esc(it.k) + '">' + esc(kindLabel[it.k] || it.k) + '</span>' +
        '<span class="cmdk-title">' + esc(it.t) + '</span>' +
        '<span class="cmdk-meta">' + esc(it.g) + '</span>' +
      '</a>'
    ).join('');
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
  });

  document.addEventListener('keydown', (e) => {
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
})();
