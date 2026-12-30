/* @fabgpt-provenance | Fabrizio Salmi | https://chat.fabriziosalmi.com/ | https://github.com/fabriziosalmi/fabgpt-faq | file:app.js | fp:9136776d2ed15f6e */
/* FabGPT – static FAQ engine disguised as an AI chat.
 * No dependencies. Content lives in faq.json.
 */
(() => {
  'use strict';

  const chatEl = document.getElementById('chat');
  const formEl = document.getElementById('composer-form');
  const inputEl = document.getElementById('input');
  const sendEl = document.getElementById('send');
  const noteEl = document.getElementById('composer-note');

  let DB = null;
  let SCENES = {};                           // entry id -> animated scene manifest (scenes.json)
  let PORTS = {};                            // well-known ports dataset (ports.json)
  let COMMANDS = [];                         // command cards (commands.json)
  let GROUND = [];                           // ground-truth layer (ground.json)
  let DIALOG = null;                         // dialogue acts (dialog.json)
  let GUARD = null;                          // refusal layer (guard.json) as a pseudo-entry
  let guardFailed = false;                   // fail-closed flag if guard.json failed to load
  const CMD_MIN = FabEngine.CMD_MIN;
  const GROUND_MIN = FabEngine.GROUND_MIN;
  let streaming = false;
  let askSeq = 0;
  const answerCursor = Object.create(null); // entry id -> next variant index
  let lastEntryId = null;
  let bySlug = null;                         // slug -> entry (built at boot)
  const askedSlugs = new Set();              // thread history: entries already asked
  let vertStreak = { v: null, n: 0 };        // consecutive KB answers in one vertical
  const offeredPaths = new Set();            // percorso invites already shown this session
  let PATHS = null;                          // lazy: paths.json, each with dominant vertical
  const DATA_VERS = Object.create(null);     // dataset key -> content hash from fab-data-v
  const chunkPromises = Object.create(null); // vertical -> Promise<void>
  let groundPromise = null;
  let visualsPromise = null;
  let EN_PACK = null;
  let enPackPromise = null;

  function ensureEnPack() {
    if (enPackPromise) return enPackPromise;
    enPackPromise = fetchJson('faq-en.json', false, 'faq-en').then(d => {
      EN_PACK = (d && d.entries) || {};
      return EN_PACK;
    });
    return enPackPromise;
  }

  const BASE = document.documentElement.dataset.base || '';
  const engine = FabEngine.create();

  function fetchJson(file, required, verKey) {
    const key = verKey || file.replace(/\.json$/, '');
    const v = DATA_VERS[key];
    const url = BASE + (v ? file + '?v=' + v : file);
    const opts = v ? {} : { cache: 'no-cache' };
    if (typeof AbortSignal !== 'undefined' && typeof AbortSignal.timeout === 'function') {
      opts.signal = AbortSignal.timeout(10000);
    }
    return fetch(url, opts).then(r => {
      if (!r.ok) throw new Error(file + ' HTTP ' + r.status);
      return r.json();
    }).catch(err => {
      if (required) throw err;
      return null;
    });
  }

  function ensureAnswers(entry) {
    if (!entry || entry.answers) return Promise.resolve();
    const v = entry.vertical || 'other';
    if (!chunkPromises[v]) {
      const chunkFile = 'chunks/faq-' + v + '.json';
      chunkPromises[v] = fetchJson(chunkFile, false, 'faq-' + v).then(map => {
        if (map && DB && DB.entries) {
          for (const e of DB.entries) {
            if ((e.vertical || 'other') === v && map[e.id]) e.answers = map[e.id];
          }
        }
        if (!entry.answers) {
          return fetchJson('faq.json', true).then(full => {
            if (full && full.entries && DB && DB.entries) {
              const byId = Object.create(null);
              for (const fe of full.entries) byId[fe.id] = fe.answers;
              for (const e of DB.entries) if (!e.answers && byId[e.id]) e.answers = byId[e.id];
            }
          });
        }
      }).catch(err => {
        delete chunkPromises[v];
        console.error('[fabgpt] failed to load answers for vertical ' + v + ':', err);
        throw err;
      });
    }
    return chunkPromises[v];
  }

  function ensureGround() {
    if (groundPromise) return groundPromise;
    groundPromise = fetchJson('ground.json', false).then(g => {
      GROUND = (g && g.entries) || [];
      engine.setData({ ground: GROUND });
    });
    return groundPromise;
  }

  function ensureVisuals() {
    if (visualsPromise) return visualsPromise;
    visualsPromise = fetchJson('scenes.json', false).then(scenes => {
      SCENES = scenes || {};
    });
    return visualsPromise;
  }

  /* ---------- pure zero-DOM matching & dialogue engine (engine.js) ---------- */

  const norm = FabEngine.norm;
  const expandEnTokens = FabEngine.expandEnTokens;
  const cardEntry = FabEngine.cardEntry;
  const scoreEntry = FabEngine.scoreEntry;
  const threadStack = engine.threadStack;
  let ctxEntry = null;

  function buildVocab() { engine.buildVocab(); }
  function tokens(s) { return engine.tokens(s); }
  function match(text) { return engine.match(text); }
  function detectAct(text) { return engine.detectAct(text); }
  function setCtx(entry) { ctxEntry = entry; engine.setCtx(entry); }

  const ACT_EXT = /\[([^\]]+)\]\((https?:\/\/[^)\s]+)\)/g;
  const firstSentence = FabEngine.firstSentence;
  const firstCode = FabEngine.firstCode;

  function extLinks(entry) {
    const seen = new Set(), out = [];
    for (const a of entry.answers) {
      for (const m of a.matchAll(ACT_EXT)) {
        if (!seen.has(m[2])) { seen.add(m[2]); out.push('- [' + m[1] + '](' + m[2] + ')'); }
      }
    }
    return out.slice(0, 4);
  }

  function fill(tpl, kw) {
    for (const k in kw) tpl = tpl.split('{' + k + '}').join(String(kw[k]));
    return tpl;
  }

  function liveSuggest(entry) {
    const alive = (entry.suggest || []).filter(s => bySlug[s] && !askedSlugs.has(s));
    return alive.length ? alive : (DB.config.suggest || []);
  }

  // Serve an act on ctxEntry -> { entry, answer, suggest } or null (fall through to match()).
  async function runAct(act) {
    const T = DIALOG.templates;
    let ctx = ctxEntry;
    await ensureAnswers(ctx);
    const q = ctx.question;
    let idx = answerCursor[ctx.id] ?? 0;
    const slug = ctx.slug;
    let ans;
    if (act === 'breve') {
      const s = firstSentence(ctx.answers[idx % ctx.answers.length]);
      ans = fill(s ? T.breve : T.breveNone, { s: s || '' }) + (slug ? fill(T.breveLink, { slug }) : '');
    } else if (act === 'esempio') {
      const code = firstCode(ctx, idx);
      const card = (!code && slug) ? COMMANDS.find(c => (c.related || []).includes(slug)) : null;
      if (code) ans = fill(T.esempioCode, { q, code });
      else if (card) ans = fill(T.esempioCard, { q }) + cardEntry(card).answers[0];
      else ans = fill(T.esempioNone, { q });
    } else if (act === 'dopo') {
      const nxtSlug = (ctx.suggest || []).find(s => bySlug[s] && !askedSlugs.has(s));
      if (!nxtSlug) {
        lastEntryId = 'act/dopo';
        return { entry: { id: 'act/dopo' }, answer: fill(T.dopoNone, { q }), suggest: DB.config.suggest || [] };
      }
      const nxt = bySlug[nxtSlug];
      await Promise.all([ensureAnswers(nxt), ensureVisuals()]);
      if (!(nxt.id in answerCursor)) answerCursor[nxt.id] = 0;
      servedCount[nxt.id] = (servedCount[nxt.id] || 0) + 1;
      lastEntryId = nxt.id;
      askedSlugs.add(nxt.slug);
      setCtx(nxt);
      return { entry: nxt, answer: fill(T.dopo, { prev: q }) + nxt.answers[0], suggest: nxt.suggest };
    } else if (act === 'fonte') {
      if (slug) ans = fill(T.fontePage, { q, slug });
      else if (ctx.kind === 'command') ans = fill(T.fonteCard, { group: ctx.group, id: ctx.cardId });
      else ans = T.fonteGround;
      const links = extLinks(ctx);
      if (links.length) ans += T.fonteLinks + links.join('\n');
    } else if (act === 'indietro') {
      if (threadStack.length < 2) ans = fill(T.indietroNone, { q });
      else {
        threadStack.pop();
        ctx = threadStack[threadStack.length - 1];
        setCtx(ctx);
        ans = fill(T.indietro, { q: ctx.question });
      }
    } else if (act === 'perche') {
      const n = ctx.answers.length;
      if (n < 2) {
        const nxtSlug = (ctx.suggest || []).find(s => bySlug[s] && !askedSlugs.has(s));
        if (nxtSlug) {
          const nxt = bySlug[nxtSlug];
          await Promise.all([ensureAnswers(nxt), ensureVisuals()]);
          if (!(nxt.id in answerCursor)) answerCursor[nxt.id] = 0;
          servedCount[nxt.id] = (servedCount[nxt.id] || 0) + 1;
          lastEntryId = nxt.id;
          askedSlugs.add(nxt.slug);
          setCtx(nxt);
          return { entry: nxt, answer: fill(T.dopo, { prev: q }) + nxt.answers[0], suggest: nxt.suggest };
        }
        const relCmd = slug ? COMMANDS.find(c => (c.related || []).includes(slug)) : null;
        if (relCmd) {
          const ce = cardEntry(relCmd);
          lastEntryId = ce.id;
          setCtx(ce);
          return { entry: ce, answer: fill(T.esempioCard, { q }) + ce.answers[0], suggest: ce.suggest };
        }
        return null;
      }
      idx = (idx + 1) % n;
      answerCursor[ctx.id] = idx;
      ans = T.perche + ctx.answers[idx];
    } else if (act === 'comandi') {
      const rel = slug ? COMMANDS.filter(c => (c.related || []).includes(slug)).slice(0, 3) : [];
      const code = !rel.length ? firstCode(ctx, idx) : null;
      if (rel.length) {
        const cards = rel.map(c => '**' + c.q + '**\n```bash\n' + c.cmd + '\n```').join('\n\n');
        ans = fill(T.comandiList, { q, cards });
      } else if (code) {
        ans = fill(T.comandiCode, { q, code });
      } else {
        ans = fill(T.comandiNone, { q });
      }
    } else {
      return null;
    }
    lastEntryId = 'act/' + act;
    return { entry: { id: 'act/' + act }, answer: ans, suggest: liveSuggest(ctx) };
  }

  /* ---------- DOM building: markup is made of nodes, text only ever becomes text nodes ---------- */

  const SVG_NS = 'http://www.w3.org/2000/svg';

  function appendKids(node, kids) {
    for (const k of kids) {
      if (k === null || k === undefined || k === false) continue;
      if (Array.isArray(k)) appendKids(node, k);
      else node.append(k);
    }
    return node;
  }

  // el('span', { class: 'x', 'aria-hidden': 'true' }, child, 'text', [more]): attributes in the order given,
  // a string child is a text node. svgEl is the same in the SVG namespace.
  function el(tag, attrs, ...kids) {
    const node = document.createElement(tag);
    for (const k in attrs) if (attrs[k] !== null && attrs[k] !== undefined) node.setAttribute(k, attrs[k]);
    return appendKids(node, kids);
  }

  function svgEl(tag, attrs, ...kids) {
    const node = document.createElementNS(SVG_NS, tag);
    for (const k in attrs) node.setAttribute(k, attrs[k]);
    return appendKids(node, kids);
  }

  function frag(...kids) {
    return appendKids(document.createDocumentFragment(), kids);
  }

  // A 24x24 stroke icon: attrs of the <svg>, then [tag, attrs] for each shape.
  function strokeIcon(attrs, shapes) {
    return svgEl('svg', attrs, shapes.map(([tag, a]) => svgEl(tag, a)));
  }

  /* ---------- minimal markdown rendering, straight to DOM nodes ---------- */

  // Inline spans are found with the same expressions, in the same order, as when they were turned
  // into HTML strings, and nothing is ever parsed as markup. A code span becomes an opaque marker (as
  // its placeholder was); a link, bold or italic span keeps its text in place between an opening and a
  // closing marker (as its tags did), so the later expressions see the same characters as before.
  // buildInline turns the markers into elements; a span closed across another one is split the way
  // the HTML parser splits it.
  const MD_MARK = /\uE000(\d+)\uE001|\uE002(\d+)\uE003|\uE004(\d+)\uE005/g;

  function textNodes(s, br) {
    if (!br || s.indexOf('\n') === -1) return s ? [s] : [];
    const parts = [];
    s.split('\n').forEach((part, i) => {
      if (i) parts.push(el('br'));
      if (part) parts.push(part);
    });
    return parts;
  }

  function buildInline(s, toks, br) {
    const root = document.createDocumentFragment();
    const openSpans = [{ node: root }];
    let pendingSpans = [];                     // closed by an outer span, opened again before what follows
    const open = (i) => {
      const t = toks[i];
      const node = el(t.tag, t.attrs || null);
      openSpans[openSpans.length - 1].node.append(node);
      openSpans.push({ i, node });
    };
    const reopen = () => {
      pendingSpans.forEach(open);
      pendingSpans = [];
    };
    const put = (nodes) => {
      if (!nodes.length) return;
      reopen();
      openSpans[openSpans.length - 1].node.append(...nodes);
    };
    let last = 0;
    for (const match of s.matchAll(MD_MARK)) {
      put(textNodes(s.slice(last, match.index), br));
      if (match[1] !== undefined) {
        put([el('code', null, textNodes(toks[+match[1]].code, br))]);
      } else if (match[2] !== undefined) {
        reopen();
        open(+match[2]);
      } else {
        const n = +match[3];
        const at = openSpans.findIndex((x) => x.i === n);
        if (at > 0) pendingSpans = openSpans.splice(at).slice(1).map((x) => x.i).concat(pendingSpans);
        else pendingSpans = pendingSpans.filter((i) => i !== n);
      }
      last = match.index + match[0].length;
    }
    put(textNodes(s.slice(last), br));
    return root;
  }

  // Markdown inline text -> DocumentFragment. With br, a newline is a <br>.
  function inlineNodes(s, br) {
    const toks = [];
    const code = (c) => '\uE000' + (toks.push({ code: c }) - 1) + '\uE001';
    const wrap = (t, inner) => {
      const n = toks.push(t) - 1;
      return '\uE002' + n + '\uE003' + inner + '\uE004' + n + '\uE005';
    };
    // A code span inside a link target was written into the href as markup.
    const href = (h) => h.replace(MD_MARK, (m, i) => (i !== undefined ? '<code>' + toks[+i].code + '</code>' : ''));
    // Code spans first: bold/italic must never eat the asterisks inside a backtick span
    // (cron expressions, globs, chmod).
    s = s.replace(/`([^`]+)`/g, (_, c) => code(c))
      .replace(/\[([^\]]+)\]\((https?:\/\/[^)\s]+)\)/g, (_, inner, h) => wrap({ tag: 'a', attrs: { href: href(h), target: '_blank', rel: 'noopener' } }, inner))
      .replace(/\[([^\]]+)\]\((mailto:[^)\s]+)\)/g, (_, inner, h) => wrap({ tag: 'a', attrs: { href: href(h) } }, inner))
      // internal links: scheme-less relative paths (convention: "q/<slug>/"), never protocol-relative //host
      .replace(/\[([^\]]+)\]\(((?!\/\/)[^):\s]+)\)/g, (_, inner, h) => wrap({ tag: 'a', attrs: { href: href(h) } }, inner))
      .replace(/\*\*([^*]+)\*\*/g, (_, inner) => wrap({ tag: 'strong' }, inner))
      .replace(/\*([^*\n]+)\*/g, (_, inner) => wrap({ tag: 'em' }, inner));
    return buildInline(s, toks, br);
  }

  const HL_LANGS = new Set(['bash', 'sh', 'shell', 'zsh', 'yaml', 'yml', 'json', 'nginx', 'conf', 'ini', 'sql', 'caddy', 'dockerfile', 'toml', '']);
  const HL_KW = /\b(sudo|apt|apt-get|systemctl|docker|compose|kubectl|helm|zfs|zpool|nft|iptables|ufw|dig|curl|openssl|ssh|git|SELECT|FROM|WHERE|CREATE|INDEX|ALTER|TABLE|server|location|proxy_pass|return|listen|ssl_certificate|upstream|services|volumes|ports|image|environment|restart|true|false|null)\b/g;
  const HL_FLAG = /(\s-{1,2}[a-zA-Z0-9][\w-]*)/g;
  // A quoted string with none of & < > " ' inside: what the expression matched on escaped text.
  const HL_STR = /("[^&<>"']*"|'[^&<>"']*')/g;

  // [text, match, text, match, ..., text] of s split by the global expression re.
  function splitBy(s, re) {
    const pieces = [];
    let last = 0;
    for (const match of s.matchAll(re)) {
      pieces.push(s.slice(last, match.index), match[0]);
      last = match.index + match[0].length;
    }
    pieces.push(s.slice(last));
    return pieces;
  }

  function highlightLine(line) {
    const st = line.trimStart();
    if (st.startsWith('#') || st.startsWith('-' + '- ')) return [el('span', { class: 'hl-cm' }, line)];
    const nodes = [];
    splitBy(line, HL_STR).forEach((a, i) => {
      if (i % 2) {
        nodes.push(el('span', { class: 'hl-str' }, a));
        return;
      }
      splitBy(a, HL_FLAG).forEach((b, j) => {
        if (j % 2) {
          nodes.push(el('span', { class: 'hl-flg' }, b));
          return;
        }
        splitBy(b, HL_KW).forEach((c, k) => {
          if (k % 2) nodes.push(el('span', { class: 'hl-kw' }, c));
          else if (c) nodes.push(c);
        });
      });
    });
    return nodes;
  }

  function highlightCode(code, lang) {
    const lines = code.split('\n');
    const doHl = HL_LANGS.has((lang || '').toLowerCase());
    const plain = (line) => (line ? [line] : []);
    const lineNodes = lines.map(doHl ? highlightLine : plain);
    if (lineNodes.length > 1) return lineNodes.map((l, i) => [i ? '\n' : null, el('span', { class: 'cl' }, l)]);
    return lineNodes[0];
  }

  function copyCodeBtn(tipCopy) {
    return el('button', { type: 'button', class: 'copy-code-btn', 'data-tip': tipCopy, 'aria-label': tipCopy },
      strokeIcon({ class: 'ic-copy', width: '14', height: '14', viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor', 'stroke-width': '2', 'stroke-linecap': 'round', 'stroke-linejoin': 'round', 'aria-hidden': 'true' }, [
        ['rect', { x: '9', y: '9', width: '13', height: '13', rx: '2', ry: '2' }],
        ['path', { d: 'M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1' }],
      ]),
      strokeIcon({ class: 'ic-ok', width: '14', height: '14', viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor', 'stroke-width': '2.4', 'stroke-linecap': 'round', 'stroke-linejoin': 'round', 'aria-hidden': 'true' }, [
        ['polyline', { points: '20 6 9 17 4 12' }],
      ]));
  }

  function codeBlockNode(lang, code, closed) {
    const CODE_CAP = 16;
    const lineCount = code.split('\n').length;
    const clamped = lineCount > CODE_CAP;
    const extra = lineCount - CODE_CAP;
    const classes = [];
    if (lang) classes.push('language-' + lang);
    if (lineCount > 1) classes.push('has-lines');
    const isEnUi = (document.documentElement.dataset.lang || document.documentElement.lang || '').startsWith('en');
    const tipCopy = isEnUi ? 'Copy code to clipboard' : 'Copia codice';
    const expandBar = clamped
      ? el('div', { class: 'code-expand-wrap' },
        el('button', { type: 'button', class: 'code-expand-btn', 'data-extra': String(extra), 'aria-expanded': 'false' }, 'Espandi (+' + extra + ' righe)'),
        copyCodeBtn(tipCopy))
      : (lineCount >= 12 ? el('div', { class: 'code-expand-wrap copy-only' }, copyCodeBtn(tipCopy)) : null);
    const block = el('div', { class: 'code-block' + (clamped ? ' is-clamped' : '') },
      el('div', { class: 'code-header' },
        el('span', { class: 'code-meta' },
          el('span', { class: 'code-status' }, el('span', { class: 'code-dot', 'aria-hidden': 'true' })),
          el('span', { class: 'code-lang' }, (lang || 'CODE').toUpperCase())),
        copyCodeBtn(tipCopy)),
      el('pre', null, el('code', classes.length ? { class: classes.join(' ') } : null, highlightCode(code, lang))),
      expandBar);
    if (!closed) return block;
    return el('details', { class: 'code-fold' },
      el('summary', null,
        el('span', { class: 'when-closed' }, isEnUi ? 'Show the code' : 'Mostra il codice'),
        el('span', { class: 'when-open' }, isEnUi ? 'Hide the code' : 'Nascondi il codice')),
      block);
  }

  // Markdown answer -> DocumentFragment (paragraphs, lists, code blocks, inline spans).
  function renderMd(text, closed) {
    const codeBlocks = [];
    const createBlock = (lang, code) => {
      codeBlocks.push(codeBlockNode(lang, code, closed));
      return `\n\n@@@CODEBLOCK_${codeBlocks.length - 1}@@@\n\n`;
    };

    // Match closed code blocks
    let processed = text.replace(/```([a-zA-Z0-9_-]*)\n([\s\S]*?)```/g, (_, lang, code) => createBlock(lang, code.trim()));

    // Handle unclosed code block during active streaming
    processed = processed.replace(/```([a-zA-Z0-9_-]*)\n([\s\S]*)$/g, (_, lang, code) => createBlock(lang, code));

    const out = document.createDocumentFragment();
    for (const block of processed.split(/\n\n+/)) {
      const trimmed = block.trim();
      if (!trimmed) continue;
      if (/^@@@CODEBLOCK_\d+@@@$/.test(trimmed)) {
        const node = codeBlocks[parseInt(trimmed.replace(/\D/g, ''), 10)];
        if (node) out.append(node);
      } else if (trimmed.split('\n').every(l => /^\s*-\s+/.test(l))) {
        out.append(el('ul', null, trimmed.split('\n').map(l => el('li', null, inlineNodes(l.replace(/^\s*-\s+/, ''), false)))));
      } else {
        out.append(el('p', null, inlineNodes(trimmed, true)));
      }
    }
    out.normalize();
    return out;
  }

  // The live cards come from FabTools.cards as SVG markup: a pure string renderer, shared with the
  // node tests and the tool pages, fed by connector responses. The markup is parsed in an inert
  // document (no script runs, nothing loads) and copied node by node: only the elements and
  // attributes that renderer writes survive, and a link only when it is https.
  const CARD_TAGS = new Set(['div', 'svg', 'g', 'rect', 'circle', 'path', 'text', 'tspan', 'line', 'polyline', 'a']);
  const CARD_ATTRS = new Set(['class', 'xmlns', 'viewBox', 'width', 'height', 'role', 'aria-label', 'x', 'y', 'rx',
    'cx', 'cy', 'r', 'x1', 'y1', 'x2', 'y2', 'd', 'points', 'transform', 'fill', 'stroke', 'stroke-width',
    'stroke-linecap', 'stroke-linejoin', 'font-family', 'font-size', 'font-weight', 'letter-spacing', 'text-anchor']);

  function cardNodes(markup) {
    const doc = new DOMParser().parseFromString('<!DOCTYPE html><body>' + markup, 'text/html');
    const copy = (src) => {
      if (src.nodeType === 3) return document.createTextNode(src.nodeValue);
      if (src.nodeType !== 1 || !CARD_TAGS.has(src.localName)) return null;
      const node = document.createElementNS(src.namespaceURI, src.localName);
      for (const attr of src.attributes) {
        if (attr.name === 'xmlns' && attr.namespaceURI !== 'http://www.w3.org/2000/xmlns/') continue;
        const httpsHref = attr.name === 'href' && /^https:\/\//i.test(attr.value);
        const link = src.localName === 'a' && (attr.name === 'target' || attr.name === 'rel' || httpsHref);
        if (CARD_ATTRS.has(attr.name) || link) node.setAttributeNS(attr.namespaceURI, attr.name, attr.value);
      }
      for (const child of src.childNodes) {
        const copied = copy(child);
        if (copied) node.appendChild(copied);
      }
      return node;
    };
    return frag(Array.from(doc.body.childNodes, copy));
  }

  // Whether the code of this answer starts behind "Mostra il codice": the rule is in engine.js.
  function codeStartsClosed(entryId, asked) {
    const entry = entryId && DB && DB.entries ? DB.entries.find(e => e.id === entryId) : null;
    return !!entry && FabEngine.codeStartsClosed(entry.question, asked);
  }

  /* ---------- chat UI ---------- */

  const jumpBtn = document.getElementById('jump-bottom');
  let userDetached = false;
  let jumpingToBottom = false;
  let jumpSettleTimer = null;
  let lastUserPrompt = '';

  function nearBottom() {
    return chatEl.scrollHeight - chatEl.scrollTop - chatEl.clientHeight < 72;
  }

  function syncJumpBtn() {
    if (!jumpBtn) return;
    jumpBtn.hidden = !userDetached;
  }

  chatEl.addEventListener('scroll', () => {
    if (jumpingToBottom) return;
    userDetached = !nearBottom();
    syncJumpBtn();
  }, { passive: true });

  if (jumpBtn) {
    jumpBtn.addEventListener('click', () => scrollToBottom(true));
  }

  function scrollToBottom(force) {
    if (force) {
      jumpingToBottom = true;
      userDetached = false;
      syncJumpBtn();
      if (jumpSettleTimer) clearTimeout(jumpSettleTimer);
      chatEl.scrollTo({ top: chatEl.scrollHeight, behavior: 'smooth' });
      // After #ctxcrumb / smooth scroll settle, snap to exact 100% bottom
      jumpSettleTimer = setTimeout(() => {
        chatEl.scrollTo({ top: chatEl.scrollHeight, behavior: 'instant' });
        jumpingToBottom = false;
        userDetached = !nearBottom();
        syncJumpBtn();
      }, 360);
      return;
    }
    if (!userDetached) chatEl.scrollTop = chatEl.scrollHeight;
  }

  function recallPrompt(text) {
    inputEl.value = text;
    autoGrow();
    updateSendState();
    inputEl.focus();
    inputEl.setSelectionRange(text.length, text.length);
  }

  let lastUserRow = null;

  function scrollTurnToStart(row) {
    const target = row || lastUserRow;
    if (!target || !target.isConnected) {
      chatEl.scrollTop = 0;
      userDetached = !nearBottom();
      syncJumpBtn();
      syncCrumbVisibility();
      return;
    }
    const padTop = parseFloat(getComputedStyle(chatEl).paddingTop) || 24;
    const delta = target.getBoundingClientRect().top - chatEl.getBoundingClientRect().top - padTop;
    const dest = Math.max(0, Math.round(chatEl.scrollTop + delta));
    if (chatEl.scrollTo) chatEl.scrollTo({ top: dest, behavior: 'instant' });
    else chatEl.scrollTop = dest;
    userDetached = !nearBottom();
    syncJumpBtn();
    syncCrumbVisibility();
  }

  // What the page keeps of a question: on screen, in the session, in the copies and in the exports. The
  // reply still works on the text as typed. A log pasted after the redactor's question has no verb of its own.
  function questionToKeep(text) {
    if (typeof FabTools === 'undefined' || !FabTools.cinquecento) return text;
    const asked = pendingIntent === 'redact' && FabTools.intents && FabTools.intents.fill('redact', text);
    return asked ? FabTools.cinquecento.redactPii(text).redacted : FabTools.cinquecento.questionToKeep(text);
  }

  function addUserMessage(typed) {
    const text = questionToKeep(typed);
    lastUserPrompt = text;
    const row = document.createElement('div');
    row.className = 'msg msg-user';
    const editBtn = document.createElement('button');
    editBtn.type = 'button';
    editBtn.className = 'edit-prompt-btn';
    editBtn.title = 'Modifica domanda';
    editBtn.setAttribute('aria-label', 'Modifica questa domanda');
    editBtn.innerHTML = '<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 20h9"/><path d="M16.5 3.5a2.12 2.12 0 0 1 3 3L7 19l-4 1 1-4Z"/></svg>';
    editBtn.addEventListener('click', () => recallPrompt(text));
    const bubble = document.createElement('div');
    bubble.className = 'bubble';
    bubble.textContent = text;
    row.appendChild(editBtn);
    row.appendChild(bubble);
    chatEl.appendChild(row);
    lastUserRow = row;
    scrollTurnToStart(row);
  }

  // Geometric 3-bar hardware signal mark: gently pulses while streaming,
  // settles into a crisp balanced instrument mark at rest.
  function signalSvg() {
    return strokeIcon({ class: 'sig-mark', viewBox: '0 0 24 24', 'aria-hidden': 'true' }, [
      ['rect', { class: 'sig-b1', x: '6', y: '8', width: '2.2', height: '8', rx: '1.1' }],
      ['rect', { class: 'sig-b2', x: '10.9', y: '5', width: '2.2', height: '14', rx: '1.1' }],
      ['rect', { class: 'sig-b3', x: '15.8', y: '8', width: '2.2', height: '8', rx: '1.1' }],
    ]);
  }

  function addBotRow(layerLabel) {
    const row = document.createElement('div');
    row.className = 'msg msg-bot';
    const body = el('div', { class: 'body' });
    const wrap = el('div', { class: 'content' }, layerLabel ? el('div', { class: 'layer-pill' }, layerLabel) : null, body);
    row.append(el('div', { class: 'avatar' }, signalSvg()), wrap);
    chatEl.appendChild(row);
    return { wrap, body };
  }

  // Suggested questions as clickable chips: resolve `suggest` slugs to entries, drop the ones
  // already asked this session, cap at `max`. Ready-made items (menus, consent, a tool to open)
  // are always kept. A chip asks the entry's canonical question.
  function formatChipLabel(label) {
    return frag(splitBy(String(label || ''), /`([^`]+)`/g).map((part, i) => (i % 2 ? el('code', null, part.slice(1, -1)) : (part || null))));
  }

  function makeChips(suggest, max) {
    if (!suggest || !suggest.length || !bySlug) return [];
    const picks = [];
    let asked = 0;
    for (const item of suggest) {
      if (item && typeof item === 'object' && item.label && (item.q || item.geo || item.intent)) {
        if (picks.length < 7) picks.push(item);
        continue;
      }
      const entry = bySlug[item];
      if (!entry || askedSlugs.has(item) || asked >= max) continue;
      const lbl = curLang() === 'en' && entry.en && entry.en.q ? entry.en.q : entry.question;
      picks.push({ label: lbl, q: lbl });
      asked++;
    }
    return picks.map((item) => {
      const chip = document.createElement('button');
      chip.type = 'button';
      chip.className = item.accent ? 'chip chip-accent' : 'chip';
      chip.append(formatChipLabel(item.label));
      chip.addEventListener('click', () => {
        if (streaming && finishStream) finishStream();
        // once used, the questions of this turn are spent: remove them
        const strip = chip.closest('.turn-strip');
        if (strip) { strip.querySelectorAll('.chip').forEach((c) => c.remove()); strip.dispatchEvent(new Event('scroll')); }
        // a chip carries a complete query: it never fills a question left open
        pendingIntent = null;
        if (item.geo) askWithLocation(item.geo, item.label);
        else if (item.intent) { forcedIntent = item.intent; ask(item.label); }
        else ask(item.q);
      });
      return chip;
    });
  }

  // The one line under an answer: what to do with it (icons), where to go next (lenses and
  // questions, one style), then the third-party source. What does not fit scrolls sideways;
  // a menu, whose items are the answer, wraps instead.
  function turnLine(acts, items, isMenu) {
    const line = document.createElement('div');
    line.className = isMenu ? 'turn-line is-menu' : 'turn-line';
    if (acts) line.appendChild(acts);
    if (!items.length) return acts ? line : null;
    const view = document.createElement('div');
    view.className = 'turn-view';
    const strip = document.createElement('div');
    strip.className = 'turn-strip chips';
    for (const it of items) {
      if (!it.title) it.title = it.textContent.trim();
      strip.appendChild(it);
    }
    view.appendChild(strip);
    if (!isMenu) {
      const edges = () => {
        view.classList.toggle('more-l', strip.scrollLeft > 4);
        view.classList.toggle('more-r', strip.scrollLeft + strip.clientWidth < strip.scrollWidth - 4);
      };
      // For the mouse only: the keyboard reaches every item, and focus scrolls it into view.
      for (const d of [-1, 1]) {
        const b = document.createElement('button');
        b.type = 'button';
        b.className = 'turn-more ' + (d < 0 ? 'is-l' : 'is-r');
        b.tabIndex = -1;
        b.setAttribute('aria-hidden', 'true');
        b.textContent = d < 0 ? '\u2039' : '\u203a';
        b.addEventListener('click', () => strip.scrollBy({ left: d * strip.clientWidth * 0.75 }));
        view.appendChild(b);
      }
      strip.addEventListener('scroll', edges, { passive: true });
      if (typeof ResizeObserver === 'function') new ResizeObserver(edges).observe(strip);
      else requestAnimationFrame(edges);
    }
    line.appendChild(view);
    return line;
  }

  // Three choices: where to go from an answer (choices.json).
  let CHOICES = null, choicesLoading = null;
  let openChoices = null;                    // those of the last answer: what "1", "2" and "3" refer to

  function ensureChoices() {
    if (!choicesLoading) {
      choicesLoading = fetch(BASE + 'choices.json', { cache: 'no-cache' })
        .then(r => (r.ok ? r.json() : {})).then(d => { CHOICES = d.choices || {}; })
        .catch(() => { choicesLoading = null; });
    }
    return choicesLoading;
  }

  // The labels are in Italian, and a guided path has steps of its own.
  function choicesFor(entryId) {
    return (entryId && CHOICES && !activeRunbook && curLang() !== 'en' && CHOICES[entryId]) || null;
  }

  async function takeChoice(c, box) {
    if (box) box.remove();
    openChoices = null;
    pendingIntent = null;
    if (c.tool) { location.assign(BASE + 'tools/' + c.tool + '/'); return; }
    if (c.entry) { await dispatchReply(DB.entries.find(e => e.id === c.entry).question, '', ++askSeq); return; }
    const card = cardEntry(COMMANDS.find(x => x.id === c.command));
    setCtx(card);
    updateWorkingMemFromEntry(card);
    crumbForEntry(card);
    streamAnswer(pickAnswer(card), null, card.suggest, null, card.question, layerLabelFor(card));
  }

  function choicesBox(list) {
    const box = document.createElement('div');
    box.className = 'next-choices';
    box.setAttribute('role', 'group');
    box.setAttribute('aria-label', 'Vuoi continuare?');
    box.innerHTML = '<p>Vuoi continuare? <span>Scegli, oppure scrivi 1, 2 o 3.</span></p><ol></ol>';
    list.forEach((c, i) => {
      const li = document.createElement('li');
      const b = document.createElement('button');
      b.type = 'button';
      b.append(el('span', { class: 'choice-n' }, String(i + 1)), el('span', null, c.label));
      b.addEventListener('click', () => {
        if (streaming && finishStream) finishStream();
        if (!c.tool) addUserMessage(c.label);
        takeChoice(c, box);
      });
      li.appendChild(b);
      box.querySelector('ol').appendChild(li);
    });
    const none = document.createElement('button');
    none.type = 'button';
    none.className = 'choice-none';
    none.textContent = 'Nessuna';
    none.addEventListener('click', () => { box.remove(); openChoices = null; inputEl.focus(); });
    box.appendChild(none);
    openChoices = { list, box };
    return box;
  }

  async function handleChoiceReply(text) {
    const n = openChoices ? FabEngine.pickChoice(text) : null;
    if (n === null) return false;
    const { list, box } = openChoices;
    if (n) { await takeChoice(list[n - 1], box); return true; }
    box.remove();
    streamAnswer('Va bene, ci fermiamo qui. Se ti serve altro, scrivimi.', null, [], null, text, 'Scelta');
    return true;
  }

  // After 3 answers in the same vertical, offer the matching guided path once
  // per session: a refined nudge from browsing to a structured journey.
  async function maybeOfferPath(wrap) {
    if (vertStreak.n < 3 || !vertStreak.v) return;
    if (!PATHS) {
      try {
        const raw = (await (await fetch(BASE + 'paths.json', { cache: 'no-cache' })).json()).paths;
        const byId = {};
        for (const e of DB.entries) byId[e.id] = e;
        for (const pt of raw) {
          const counts = {};
          for (const st of pt.steps) {
            const en = byId[st.entry];
            if (en && en.vertical) counts[en.vertical] = (counts[en.vertical] || 0) + 1;
          }
          pt.vert = (Object.entries(counts).sort((a, b) => b[1] - a[1])[0] || [null])[0];
        }
        PATHS = raw;
      } catch (_) { PATHS = []; }
    }
    if (!wrap || !wrap.isConnected) return;
    const p = PATHS.find(x => x.vert === vertStreak.v && !offeredPaths.has(x.slug));
    if (!p) return;
    offeredPaths.add(p.slug);
    const a = document.createElement('a');
    a.className = 'chip chip-path';
    a.href = BASE + 'percorsi/' + p.slug + '/';
    a.textContent = 'Percorso guidato: ' + p.title + ' (' + p.steps.length + ' tappe) →';
    a.title = a.textContent;
    wrap.insertBefore(a, wrap.querySelector('.ref3p-link'));
  }

  // Type `text` into a fresh bot row, re-rendering partial markdown each tick.
  let finishStream = null; // set while streaming: fast-forwards to the full answer

  // Track complete dialogue turns for incremental session export & F5 survival
  const sessionTurns = [];
  const SESSION_KEY = 'fabgpt_session_v1';
  // The language the answers on screen were given in: switching language re-asks them (replayInLanguage).
  let chatLang = null;
  const curLang = () => ((document.documentElement.dataset.lang || document.documentElement.lang) === 'en' ? 'en' : 'it');

  function saveSession() {
    try {
      const compact = sessionTurns.slice(-25).map(t => ({ q: t.q, a: t.a, card: t.card || null, id: t.diagramId || null, closed: !!t.closed, lang: t.lang || null }));
      sessionStorage.setItem(SESSION_KEY, JSON.stringify(compact));
    } catch (_) {}
  }

  function clearSession() {
    try { sessionStorage.removeItem(SESSION_KEY); } catch (_) {}
  }

  function formatSessionMd(snapshot) {
    const sep = '\n\n' + '-'.repeat(3) + '\n\n';
    const mdTurns = snapshot.map((t, idx) => `### ${idx + 1}. ${t.q}\n\n${t.a}`).join(sep);
    return `# Sessione FabGPT-FAQ (${snapshot.length} turni)\n\n${mdTurns}\n`;
  }

  // Copy this turn, copy the session so far, download it as Markdown: icons, with the name shown
  // on hover, on keyboard focus and, once pressed, as the confirmation.
  const ACT_ICONS = {
    qa: [['rect', { x: '9', y: '9', width: '13', height: '13', rx: '2', ry: '2' }], ['path', { d: 'M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1' }]],
    session: [['path', { d: 'M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z' }], ['polyline', { points: '14 2 14 8 20 8' }], ['line', { x1: '16', y1: '13', x2: '8', y2: '13' }], ['line', { x1: '16', y1: '17', x2: '8', y2: '17' }], ['polyline', { points: '10 9 9 9 8 9' }]],
    md: [['path', { d: 'M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4' }], ['polyline', { points: '7 10 12 15 17 10' }], ['line', { x1: '12', y1: '15', x2: '12', y2: '3' }]],
  };
  function actButton(cls, icon, name, done, run) {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = cls;
    b.setAttribute('aria-label', name);
    b.append(
      strokeIcon({ width: '15', height: '15', viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor', 'stroke-width': '2', 'stroke-linecap': 'round', 'stroke-linejoin': 'round', 'aria-hidden': 'true' }, ACT_ICONS[icon]),
      el('span', { class: 'act-tip', role: 'status' }));
    const tip = b.querySelector('.act-tip');
    tip.textContent = name;
    b.addEventListener('click', async () => {
      try { if ((await run()) === false) return; } catch (_) { return; }
      b.classList.add('copied');
      tip.textContent = done;
      setTimeout(() => { b.classList.remove('copied'); tip.textContent = name; }, 1500);
    });
    return b;
  }
  const toClipboard = (t) => (navigator.clipboard ? navigator.clipboard.writeText(t) : false);

  function turnActions(questionText, answerText, history) {
    const en = curLang() === 'en', n = history.length;
    const bar = document.createElement('div');
    bar.className = 'qa-actions';
    bar.appendChild(actButton('copy-qa-btn', 'qa', en ? 'Copy Q&A' : 'Copia Q&A', en ? 'Copied' : 'Copiato',
      () => toClipboard(`Q: ${questionText}\n\nA:\n${answerText}`)));
    if (n > 1) {
      bar.appendChild(actButton('copy-session-btn', 'session', en ? `Copy session (${n} turns)` : `Copia sessione (${n} turni)`,
        en ? 'Session copied' : 'Sessione copiata', () => toClipboard(formatSessionMd(history))));
      bar.appendChild(actButton('copy-session-btn export-md-btn', 'md', en ? 'Download .md' : 'Scarica .md', en ? 'Downloaded' : 'Scaricato', () => {
        const url = URL.createObjectURL(new Blob([formatSessionMd(history)], { type: 'text/markdown;charset=utf-8' }));
        const a = document.createElement('a');
        a.href = url;
        a.download = 'fabgpt-session-' + new Date().toISOString().slice(0, 10) + '.md';
        document.body.appendChild(a);
        a.click();
        a.remove();
        setTimeout(() => URL.revokeObjectURL(url), 1000);
      }));
    }
    return bar;
  }

  // R13 - condensazione: wrap the tail of the freshest text node (the words
  // appended this tick) in a fading span. The next tick's re-render dissolves
  // the span back into plain, fully opaque text, so only the stream head
  // condenses and settled words never flicker.
  function condense(root, k) {
    if (!k) return;
    let node = root;
    while (node && node.lastChild) node = node.lastChild;
    if (!node || node.nodeType !== 3) return;
    const t = node.nodeValue;
    const tail = t.slice(Math.max(0, t.length - k));
    if (!tail.trim()) return;
    node.nodeValue = t.slice(0, t.length - tail.length);
    const span = document.createElement('span');
    span.className = 'cond';
    span.textContent = tail;
    node.parentNode.appendChild(span);
  }

  function streamAnswer(text, onDone, suggest, diagramId, questionText, layerLabel, disambig, cardSpec) {
    // '{n}' in any bot text resolves to the live entry count: no hardcoded
    // numbers that drift stale as the knowledge base grows
    text = String(text).replace(/\{n\}/g, DB && DB.entries ? DB.entries.length : '');
    streaming = false;
    finishStream = null;
    updateSendState();
    const { wrap: contentEl, body: target } = addBotRow(layerLabel);
    const closed = codeStartsClosed(diagramId, lastUserPrompt);
    const alts = disambig && disambig.alts ? disambig.alts.filter((x) => x.slug).map((x) => x.slug) : [];
    // The bar at the top already names the question answered: say it here only when another reading came close.
    if (alts.length && disambig.near && !disambig.family) {
      const read = document.createElement('span');
      read.className = 'read-as';
      read.textContent = ' \u00b7 ' + (curLang() === 'en' ? 'read as: ' : 'letta come: ') + String(disambig.chosen).replace(/`/g, '');
      const pill = contentEl.querySelector('.layer-pill');
      if (pill) pill.appendChild(read);
    }
    // Instant <1ms deterministic render (zero fake word-by-word streaming)
    const cardSpecs = cardSpec ? (Array.isArray(cardSpec) ? cardSpec : [cardSpec]).filter(Boolean) : [];
    const stack = document.createElement('div');
    stack.className = 'live-svg-stack';
    let mountedCards = 0;
    for (const spec of cardSpecs) {
      if (spec.type === 'media_card' && typeof FabTools !== 'undefined' && FabTools.media && typeof FabTools.media.mountCard === 'function') {
        const fig = document.createElement('figure');
        fig.className = 'live-svg-card';
        FabTools.media.mountCard(fig, spec);
        stack.appendChild(fig);
        mountedCards++;
      } else if (typeof FabTools !== 'undefined' && FabTools.cards) {
        const svgStr = FabTools.cards.renderResponsive ? FabTools.cards.renderResponsive(spec) : FabTools.cards.renderSvg(spec);
        if (svgStr) {
          const fig = document.createElement('figure');
          fig.className = 'live-svg-card';
          fig.append(cardNodes(svgStr));
          stack.appendChild(fig);
          mountedCards++;
        }
      }
    }
    if (mountedCards) {
      contentEl.insertBefore(stack, target);
      if (text && text.trim()) {
        const det = document.createElement('details');
        det.className = 'live-card-md';
        det.append(el('summary', null, 'Testo e sorgente'), el('div', { class: 'live-card-md-body' }, renderMd(text)));
        target.replaceChildren(det);
      } else {
        target.replaceChildren();
      }
    } else {
      target.replaceChildren(renderMd(text, closed));
    }
    const makeLensIcon = (kind) => {
      const NS = 'http://www.w3.org/2000/svg';
      const svg = document.createElementNS(NS, 'svg');
      svg.setAttribute('class', 'lens-ico');
      svg.setAttribute('width', '13');
      svg.setAttribute('height', '13');
      svg.setAttribute('viewBox', '0 0 24 24');
      svg.setAttribute('fill', 'none');
      svg.setAttribute('stroke', 'currentColor');
      svg.setAttribute('stroke-width', '2');
      svg.setAttribute('stroke-linecap', 'round');
      svg.setAttribute('stroke-linejoin', 'round');
      svg.setAttribute('aria-hidden', 'true');
      const add = (tag, attrs) => {
        const el = document.createElementNS(NS, tag);
        for (const [k, v] of Object.entries(attrs)) el.setAttribute(k, v);
        svg.appendChild(el);
      };
      if (kind === 'tool') {
        add('path', { d: 'M14.7 6.3a1 1 0 0 0 0 1.4l1.6 1.6a1 1 0 0 0 1.4 0l3.77-3.77a6 6 0 0 1-7.94 7.94l-6.91 6.91a2.12 2.12 0 0 1-3-3l6.91-6.91a6 6 0 0 1 7.94-7.94l-3.76 3.76z' });
      } else if (kind === 'cmd') {
        add('polyline', { points: '4 17 10 11 4 5' });
        add('line', { x1: '12', y1: '19', x2: '20', y2: '19' });
      } else if (kind === 'diag') {
        add('polyline', { points: '22 12 18 12 15 21 9 3 6 12 2 12' });
      } else if (kind === 'repo') {
        add('line', { x1: '6', y1: '3', x2: '6', y2: '15' });
        add('circle', { cx: '18', cy: '6', r: '3' });
        add('circle', { cx: '6', cy: '18', r: '3' });
        add('path', { d: 'M18 9a9 9 0 0 1-9 9' });
      } else {
        add('circle', { cx: '12', cy: '12', r: '2' });
        add('path', { d: 'M16.24 7.76a6 6 0 0 1 0 8.49m-8.48-.01a6 6 0 0 1 0-8.49' });
        add('path', { d: 'M19.07 4.93a10 10 0 0 1 0 14.14m-14.14 0a10 10 0 0 1 0-14.14' });
      }
      return svg;
    };
    const fillLensPill = (el, kind, labelText, titleText, isHtml) => {
      el.appendChild(makeLensIcon(kind));
      const txt = document.createElement('span');
      txt.className = 'lens-txt';
      if (isHtml) txt.append(labelText);
      else txt.textContent = labelText;
      el.appendChild(txt);
      if (titleText) el.title = titleText;
    };
    const isEnLens = (document.documentElement.dataset.lang || document.documentElement.lang || 'it') === 'en'
      || /· EN|\(EN mediated\)/i.test(layerLabel || '');
    // The link that reports a question to this project is not a project the answer cites.
    const repoMatch = text.replace(/github\.com\/fabriziosalmi\/[\w.-]+\/issues\/new/g, '').match(/github\.com\/fabriziosalmi\/([A-Za-z0-9_.-]+)/);
    const citedRepo = repoMatch ? repoMatch[1].replace(/\.git$/, '').replace(/\.$/, '') : '';
    const lenses = [];
    const gNode = diagramId && DB && DB.graph && DB.graph[diagramId];
    if (gNode && (gNode.tool || gNode.cmd || gNode.diag || gNode.repo)) {
      const meta = (DB && DB.graph_meta) || {};
      const tPrefix = BASE + (isEnLens ? 'en/tools/' : 'tools/');
      for (const ts of (gNode.tool || []).slice(0, 2)) {
        const lbl = (meta.tools && meta.tools[ts]) || ts;
        const a = document.createElement('a');
        a.className = 'lens-pill lens-tool';
        a.href = tPrefix + ts + '/';
        fillLensPill(a, 'tool', lbl, (isEnLens ? 'Offline tool: ' : 'Tool offline: ') + lbl, false);
        lenses.push(a);
      }
      if (gNode.cmd && gNode.cmd.length) {
        const c0 = gNode.cmd[0];
        const b = document.createElement('button');
        b.type = 'button';
        b.className = 'lens-pill lens-cmd';
        fillLensPill(b, 'cmd', formatChipLabel(c0.q), (isEnLens ? 'Command: ' : 'Comando: ') + c0.q, true);
        b.addEventListener('click', () => ask('comando ' + c0.q));
        lenses.push(b);
      }
      if (gNode.diag) {
        const dlbl = (meta.diag && meta.diag[gNode.diag]) || (isEnLens ? 'Guided diagnostics' : 'Diagnostica guidata');
        const b = document.createElement('button');
        b.type = 'button';
        b.className = 'lens-pill lens-diag';
        fillLensPill(b, 'diag', dlbl, (isEnLens ? 'Diagnostics: ' : 'Diagnostica: ') + dlbl, false);
        b.addEventListener('click', () => ask('diagnostica guidata'));
        lenses.push(b);
      }
      // a cited repository already has its own card
      if (gNode.repo && gNode.repo !== citedRepo && DB && DB.entries) {
        const re = DB.entries.find(x => x.id === gNode.repo);
        if (re) {
          const b = document.createElement('button');
          b.type = 'button';
          b.className = 'lens-pill lens-repo';
          fillLensPill(b, 'repo', gNode.repo, (isEnLens ? 'OSS Repository: ' : 'Repo OSS: ') + gNode.repo, false);
          b.addEventListener('click', () => ask(re.question));
          lenses.push(b);
        }
      }
    }
    // Contextual KB -> Live Lenses (bridges static runbooks to operational live connectors)
    if (diagramId && typeof FabTools !== 'undefined' && FabTools.connectors) {
      const idLow = String(diagramId).toLowerCase();
      let liveAction = null;
      if (/spf|dmarc|dkim|dnssec|dns/.test(idLow)) liveAction = { lbl: 'DNS Audit live', q: 'dns audit cloudflare.com' };
      else if (/certmate|acme|tls|certificat/.test(idLow)) liveAction = { lbl: 'CT Log live (crt.sh)', q: 'crt fabriziosalmi.com' };
      else if (/hsts|header|csp/.test(idLow)) liveAction = { lbl: 'HSTS Preload live', q: 'hsts fabriziosalmi.com' };
      else if (/cloudflare|522|525/.test(idLow)) liveAction = { lbl: 'Status Cloudflare', q: 'status cloudflare' };
      else if (/supply-chain|cve|dipendenze|lockfile/.test(idLow)) liveAction = { lbl: 'Check OSV live', q: 'osv npm next 14.2.0' };
      else if (/proxmox|debian|ubuntu|eol/.test(idLow)) liveAction = { lbl: 'EOL Debian live', q: 'eol live debian' };
      if (liveAction) {
        const lb = document.createElement('button');
        lb.type = 'button';
        lb.className = 'lens-pill lens-live';
        fillLensPill(lb, 'live', liveAction.lbl, (isEnLens ? 'Live connector: ' : 'Connettore live: ') + liveAction.lbl, false);
        lb.addEventListener('click', () => ask(liveAction.q));
        lenses.push(lb);
      }
    }
    window.dispatchEvent(new CustomEvent('fabgpt:turn', {
      detail: { vertical: document.documentElement.dataset.vert || 'default', layer: layerLabel || '' }
    }));
    const scene = diagramId && SCENES[diagramId];
    if (scene && window.FabScenes) {
      const onHoverLines = (range) => {
        const codeEl = contentEl.querySelector('.code-block pre code.has-lines');
        if (!codeEl) return;
        const lines = codeEl.querySelectorAll('.cl');
        if (!range) {
          codeEl.classList.remove('is-spotlit');
          lines.forEach(l => l.classList.remove('is-hi-line'));
          return;
        }
        codeEl.classList.add('is-spotlit');
        lines.forEach((l, idx) => {
          const n = idx + 1;
          l.classList.toggle('is-hi-line', n >= range[0] && n <= range[1]);
        });
      };
      contentEl.appendChild(window.FabScenes.mount(scene, (q) => ask(q), false, onHoverLines));
    }
    if (citedRepo) {
      const repo = citedRepo;
      if (repo !== diagramId) {
        const pe = DB && DB.entries && DB.entries.find(x => x.id === repo);
        const card = document.createElement('aside');
        card.className = 'sol-box';
        card.append(
          el('span', { class: 'sol-kicker' }, 'Soluzione open source'),
          el('strong', null, repo),
          el('p', null, pe ? pe.question : 'Progetto open source di Fabrizio Salmi citato in questa risposta.'),
          el('div', { class: 'sol-links' },
            pe ? el('button', { type: 'button', class: 'sol-ask-btn' }, 'Approfondisci qui →') : null,
            el('a', { href: 'https://github.com/fabriziosalmi/' + encodeURIComponent(repo), target: '_blank', rel: 'noopener' }, 'GitHub ↗')));
        if (pe) {
          card.querySelector('.sol-ask-btn').addEventListener('click', () => ask(pe.question));
        }
        contentEl.appendChild(card);
      }
    }
    let acts = null;
    if (questionText) {
      questionText = questionToKeep(questionText);
      sessionTurns.push({ q: questionText, a: text, diagramId: diagramId || null, card: cardSpec || null, closed, lang: curLang() });
      chatLang = curLang();
      saveSession();
      acts = turnActions(questionText, text, sessionTurns.slice());
    }
    // An answer with three choices of its own offers those, and keeps in the line only the tool it named, the other readings and the source.
    // Next steps, at most six: other readings of the question when it was in doubt, the lenses, related questions,
    // then the distant readings.
    const isMenu = !!(suggest && suggest.length) && suggest.every((x) => x && typeof x === 'object');
    const readings = isMenu ? [] : makeChips(alts, 4);
    const choices = isMenu ? null : choicesFor(diagramId);
    openChoices = null;
    const inDoubt = !!(disambig && disambig.near);
    const steps = inDoubt ? readings.slice() : [];
    if (!isMenu && !choices) steps.push(...lenses.slice(0, Math.max(1, 5 - readings.length)));
    // With three choices the related questions go, the tool the question named stays.
    steps.push(...makeChips((suggest || []).filter((x) => (choices ? x && typeof x === 'object' : !alts.includes(x))), Math.min(3, Math.max(1, 6 - steps.length - (inDoubt ? 0 : readings.length)))));
    if (!inDoubt) steps.push(...readings);
    if (isMenu) steps.push(...lenses);
    const refEntry = diagramId && DB && DB.entries ? DB.entries.find(x => x.id === diagramId) : null;
    if (refEntry && refEntry.ref3p && refEntry.ref3p.url && refEntry.ref3p.label) {
      const en = curLang() === 'en';
      const r3 = document.createElement('a');
      r3.className = 'ref3p-link';
      r3.href = refEntry.ref3p.url;
      r3.target = '_blank';
      r3.rel = 'noopener noreferrer';
      r3.title = (en ? 'Third party, opens in a new tab: ' : 'Terze parti, si apre in una nuova scheda: ') + refEntry.ref3p.label;
      r3.append(
        el('span', { class: 'ref3p-tag' }, en ? 'Third party' : 'Terze parti'),
        el('span', { class: 'ref3p-lbl' }, refEntry.ref3p.label),
        el('span', { class: 'ref3p-ext', 'aria-hidden': 'true' }, '↗'));
      steps.push(r3);
    }
    if (choices) contentEl.appendChild(choicesBox(choices));
    const line = turnLine(acts, steps, isMenu);
    if (line) {
      contentEl.appendChild(line);
      if (!activeRunbook && !choices && suggest && suggest.length) maybeOfferPath(line.querySelector('.turn-strip'));
    }
    requestAnimationFrame(() => scrollTurnToStart(lastUserRow));
    if (window.matchMedia('(hover: hover) and (pointer: fine)').matches) inputEl.focus();
    if (onDone) onDone();
  }

  const servedCount = Object.create(null);        // entry id -> times served

  function pickAnswer(entry) {
    const n = entry.answers.length;
    const seen = entry.id in answerCursor;          // already answered in this session
    let idx = answerCursor[entry.id] ?? 0;
    if (seen && n > 1) idx = (idx + 1) % n;         // re-asked (anywhere) -> next variant
    answerCursor[entry.id] = idx;
    servedCount[entry.id] = (servedCount[entry.id] || 0) + 1;
    lastEntryId = entry.id;
    let text = entry.answers[idx % n];
    // variants exhausted (or single answer): acknowledge instead of parroting
    if (seen && servedCount[entry.id] > n && (entry.slug || entry.kind === 'command' || entry.kind === 'ground')) {
      text = "*Te l'avevo già raccontata: eccola di nuovo:*\n\n" + text;
    }
    return text;
  }

  let fallbackIdx = -1;
  const EN_FALLBACKS = [
    "I don't have an entry for that exact query yet, and nothing here is generated on the fly. Try rephrasing with technical keywords, run `/tools` for 27 offline deterministic tool pages, or pick a topic below.",
    "No match found for this phrasing. You can paste a CIDR, cron, PEM certificate, `curl -sI` headers, `docker-compose.yml`, JSON, or type `/tools` to see all offline tools."
  ];
  // Opt-in signal: a link to a public GitHub issue, opened only if the visitor
  // clicks. The question is prefilled only when it is one short line in which
  // the secret scanner finds nothing; otherwise the form opens empty.
  function reportLink(text, en) {
    const q = String(text || '').trim();
    const scan = (typeof FabTools !== 'undefined' && FabTools.scanSecrets) ? FabTools.scanSecrets(q) : null;
    const safe = q.length <= 120 && !/\n/.test(q) && typeof FabTools !== 'undefined' && !scan;
    const enc = s => encodeURIComponent(s).replace(/[()]/g, c => '%' + c.charCodeAt(0).toString(16));
    const verMeta = (document.querySelector('meta[name="fab-data-v"]')?.getAttribute('content') || '').slice(0, 120);
    const bodyText = (safe ? q : '') + (verMeta ? (safe ? '\n\n' : '') + 'Data version: ' + verMeta : '');
    const url = 'https://github.com/fabriziosalmi/fabgpt-faq/issues/new?title=' +
      enc(en ? 'Unanswered question' : 'Domanda senza risposta') + (bodyText ? '&body=' + enc(bodyText) : '');
    return '\n\n[' + (en ? 'Report this question on GitHub (public)' : 'Segnala questa domanda su GitHub (pubblico)') + '](' + url + ')';
  }

  function pickFallback(lang) {
    lastEntryId = null;
    if (lang === 'en') {
      fallbackIdx = (fallbackIdx + 1) % EN_FALLBACKS.length;
      return EN_FALLBACKS[fallbackIdx];
    }
    const list = (DB && Array.isArray(DB.fallbacks) && DB.fallbacks.length)
      ? DB.fallbacks
      : ['Nessuna voce per questa domanda (qui non si genera testo). Prova con parole chiave tecniche o digita `/tools` per gli strumenti offline.'];
    fallbackIdx = (fallbackIdx + 1) % list.length;
    return list[fallbackIdx];
  }

  // Fast-path: deterministic micro-tools (tools.js). Recognized patterns
  // (CIDR, cron, chmod, JWT, epoch, well-known ports) are COMPUTED, not
  // matched: zero inference, zero hallucination. Context is left untouched.
  const TOOL_SUGGEST = {
    subnet: ['cos-e-il-subnetting-e-il-cidr', 'segmentare-la-rete-con-vlan', 'nat-statico-dinamico-e-pat'],
    cron: ['cron-la-sintassi-spiegata', 'gestire-servizi-linux-con-systemctl', 'bash-scripting-le-basi-che-servono'],
    chmod: ['permessi-linux-chmod-chown-umask', 'utenti-gruppi-e-sudo-su-linux', 'come-funzionano-le-chiavi-ssh'],
    jwt: ['oauth2-proxy-autenticazione-davanti-ai-servizi', 'vulnerabilita-nei-redirect-oauth', 'come-gestire-i-secrets'],
    epoch: ['dove-sono-i-log-su-linux', 'cron-la-sintassi-spiegata', 'security-logging-fatto-bene'],
    datetime: ['cron-la-sintassi-spiegata', 'dove-sono-i-log-su-linux', 'gestire-servizi-linux-con-systemctl'],
  };

  let injAttempts = 0;
  let lastFpKind = null;
  let lastFpVal = null;
  let lastFpService = null;
  const workingMem = { stack: null, fpKind: null, fpVal: null };
  const STACK_LIST = [
    ['Proxmox', /\b(proxmox|pve|lxc|pbs)\b/i],
    ['Docker', /\b(docker|compose|container)\b/i],
    ['Caddy', /\b(caddy|caddyfile)\b/i],
    ['Cloudflare', /\b(cloudflare|tunnel|522)\b/i],
    ['Nginx', /\bnginx\b/i],
    ['ZFS', /\b(zfs|openzfs|raidz)\b/i],
    ['Kubernetes', /\b(kubernetes|k8s|kubectl)\b/i],
    ['Tailscale', /\btailscale\b/i],
    ['WireGuard', /\bwireguard\b/i],
    ['PostgreSQL', /\b(postgres|postgresql)\b/i],
    ['SSH', /\b(ssh|sshd|openssh)\b/i],
    ['WAF', /\bwaf\b/i],
  ];

  function renderWorkingMem() {
    if (!formEl || !formEl.parentNode) return;
    let bar = document.getElementById('wm-bar');
    const items = [];
    if (workingMem.stack) items.push({ key: 'stack', label: 'Stack: ' + workingMem.stack });
    if (workingMem.fpKind && workingMem.fpVal) {
      items.push({ key: 'fp', label: workingMem.fpKind.toUpperCase() + ': ' + workingMem.fpVal });
    }
    if (!items.length) {
      if (bar) {
        bar.replaceChildren();
        bar.hidden = true;
      }
      return;
    }
    if (!bar) {
      bar = document.createElement('div');
      bar.id = 'wm-bar';
      bar.className = 'wm-bar';
      bar.setAttribute('aria-label', 'Memoria di sessione');
      formEl.parentNode.insertBefore(bar, formEl);
    }
    bar.hidden = false;
    bar.innerHTML = '<span class="wm-lbl">Contesto:</span>';
    for (const it of items) {
      const chip = document.createElement('span');
      chip.className = 'wm-chip';
      chip.textContent = it.label;
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'wm-x';
      btn.setAttribute('aria-label', 'Rimuovi ' + it.label);
      btn.textContent = '×';
      btn.addEventListener('click', () => {
        if (it.key === 'stack') workingMem.stack = null;
        if (it.key === 'fp') {
          workingMem.fpKind = null;
          workingMem.fpVal = null;
          lastFpKind = null;
          lastFpVal = null;
        }
        renderWorkingMem();
      });
      chip.appendChild(btn);
      bar.appendChild(chip);
    }
  }

  function updateWorkingMemFromEntry(entry) {
    if (!entry || (!entry.slug && entry.kind !== 'command')) return;
    const hay = (entry.id || '') + ' ' + (entry.question || '');
    for (const [name, rx] of STACK_LIST) {
      if (rx.test(hay)) {
        workingMem.stack = name;
        renderWorkingMem();
        return;
      }
    }
  }

  function tryFastPath(text, preview = false) {
    if (typeof FabTools === 'undefined') return null;
    const uiLang = document.documentElement.dataset.lang || document.documentElement.lang || 'it';
    const opts = {
      ports: PORTS,
      injAttempts: injAttempts,
      lang: uiLang === 'en' ? 'en' : undefined,
      subnetSuggest: TOOL_SUGGEST.subnet, cronSuggest: TOOL_SUGGEST.cron,
      chmodSuggest: TOOL_SUGGEST.chmod, jwtSuggest: TOOL_SUGGEST.jwt,
      epochSuggest: TOOL_SUGGEST.epoch, datetimeSuggest: TOOL_SUGGEST.datetime,
    };
    let hit = FabTools.detect(text, opts);
    if (!hit && !preview && lastFpKind) {
      const clean = text.trim();
      let synth = null;
      if (lastFpKind === 'port') {
        const m = clean.match(/^(?:e\s+(?:la|il|porta|su)?\s*)?(\d{1,5})\s*\??$/i);
        if (m && +m[1] >= 1 && +m[1] <= 65535) synth = 'porta ' + m[1];
      } else if (lastFpKind === 'chmod') {
        const m = clean.match(/^(?:e\s+(?:il|con)?\s*)?([0-7]{3,4})\s*\??$/i);
        if (m) synth = 'chmod ' + m[1];
      } else if (lastFpKind === 'http') {
        const m = clean.match(/^(?:e\s+(?:il|errore|codice)?\s*)?([1-5]\d{2})\s*\??$/i);
        if (m) synth = 'http ' + m[1];
      } else if (lastFpKind === 'subnet' && lastFpVal) {
        const m = clean.match(/^(?:e\s+(?:in|con|su)?\s*)?(\/\d{1,2})\s*\??$/i);
        const ip = lastFpVal.match(/\d{1,3}(?:\.\d{1,3}){3}/);
        if (m && ip) synth = ip[0] + m[1];
      } else if (lastFpKind === 'service_op') {
        synth = FabTools.serviceFollowUp(clean, lastFpService);
      }
      if (synth) hit = FabTools.detect(synth, opts);
    }
    if (hit && !preview) {
      lastFpKind = hit.kind;
      lastFpService = hit.kind === 'service_op' ? { service: hit.service, op: hit.op } : null;
      lastFpVal = text.trim().slice(0, 32);
      workingMem.fpKind = hit.kind;
      workingMem.fpVal = (hit.label || lastFpVal).replace(/^[^:]+:\s*/, '').slice(0, 28);
      renderWorkingMem();
    }
    return hit || null;
  }

  function layerLabelFor(entry) {
    if (!entry) return '';
    if (entry.kind === 'guard') return 'Policy di sicurezza';
    if (entry.kind === 'command') return 'Command Card';
    if (entry.kind === 'ground') return 'Ground Truth';
    if (entry.slug) {
      const v = ((DB.verticals || []).find(x => x.id === entry.vertical) || {}).label;
      const label = ['Runbook', entry.dp && 'approfondita', entry.rv && 'riletta da Fabrizio, ' + entry.rv].filter(Boolean).join(' · ');
      return v ? label + ' · ' + v : label;
    }
    return '';
  }

  const CODE_OUT_OF_SCOPE_RE = /\b(scrivimi|genera|correggi|debugga|refactor|rifattorizza|fixa)\b.*\b(codice|script|funzione|app|programma|classe|componente|python|javascript|typescript|rust|go|bash)\b/i;

  function isCodingOutOfScope(text) {
    if (text.includes('```') || text.split('\n').length >= 6) return true;
    if (text.length > 260 && /[{};()=>]/.test(text)) return true;
    return CODE_OUT_OF_SCOPE_RE.test(text);
  }

  function codingBridgeReply() {
    return (
      '**Questo spazio è calibrato su risposte tecniche curate e command card deterministiche.**\n\n' +
      'Non eseguo generazione o debugging arbitrario di codice custom qui: per scrivere, rifattorizzare o analizzare codice sorgente è dedicato [FabGPT-coder su code.fabriziosalmi.com](https://code.fabriziosalmi.com/).\n\n' +
      'Se invece ti serve un riferimento rapido pronto da copiare, guarda le [Command Card](comandi/) o i [Tool interattivi](tools/) qui sotto.'
    );
  }

  const omniEl = document.getElementById('omnibar');
  let omniQuery = '';

  function hideOmnibar() {
    if (!omniEl) return;
    omniEl.hidden = true;
    omniEl.replaceChildren();
    omniQuery = '';
  }

  // The omnibar line: a tag, what the query will do, and the key that does it.
  function showOmnibar(tag, val, go) {
    omniEl.replaceChildren(
      el('span', { class: 'omnibar-left' }, el('span', { class: 'omnibar-tag' }, tag), el('span', { class: 'omnibar-val' }, val)),
      el('span', { class: 'omnibar-go' }, go));
    omniEl.hidden = false;
  }

  function stripMdInline(s) {
    return String(s || '')
      .replace(/```[\s\S]*?```/g, '')
      .replace(/\[([^\]]+)\]\([^)]+\)/g, '$1')
      .replace(/\*\*([^*]+)\*\*/g, '$1')
      .replace(/[`#]/g, '')
      .replace(/\s+/g, ' ')
      .trim();
  }

  function updateOmnibar() {
    if (!omniEl || !DB) return;
    const raw = inputEl.value.trim();
    if (raw.length < 2 || raw.length > 140) { hideOmnibar(); return; }
    if (/^\/tools?$/i.test(raw)) {
      hideSuggest();
      const pCnt = (typeof FabTools !== 'undefined' && FabTools.listPlugins) ? FabTools.listPlugins().length : 0;
      omniQuery = raw;
      showOmnibar('✦ live', 'Tool offline (' + pCnt + ' plugin + 27 pagine tool) → esempi 1-click', '↵ Apri');
      return;
    }
    // 1. Deterministic 0ms tools ONLY (CIDR, cron, port, chmod, JWT, epoch, calc).
    // KB suggestions live exclusively in #suggestbox so we never render two duplicate bars.
    const fp = tryFastPath(raw, true);
    if (fp) {
      hideSuggest();
      const firstLine = (fp.answer || '').split('\n').map(l => l.trim()).find(l => l && !l.startsWith('```') && !l.startsWith('['));
      const summary = stripMdInline(firstLine || fp.label).slice(0, 96);
      const displayVal = fp.kind === 'arith'
        ? fp.label
        : (fp.label + ' → ' + summary);
      omniQuery = raw;
      showOmnibar('✦ live', displayVal, '↵ Apri');
      return;
    }
    // 2. Synchronous 0ms Live Connector & Entity-First preview (zero network egress)
    if (typeof FabTools !== 'undefined' && FabTools.connectors) {
      const C = FabTools.connectors;
      const isConn = C.getMode() === 'connected';
      const cHit = C.match(raw);
      if (cHit) {
        hideSuggest();
        const host = (cHit.origins[0] || '').replace(/^https:\/\//, '');
        omniQuery = raw;
        showOmnibar(isConn ? '✦ online' : '✦ airgap', cHit.label + ' → ' + host + (isConn ? '' : ' (consenso richiesto)'), '↵ Esegui');
        return;
      }
      const ent = C.detectEntity ? C.detectEntity(raw) : null;
      if (ent) {
        hideSuggest();
        omniQuery = raw;
        showOmnibar('✦ entità', ent.label + ' → ' + ent.actions.map(a => a.label).slice(0, 3).join(' · '), '↵ Azioni');
        return;
      }
    }
    hideOmnibar();
  }

  if (omniEl) {
    omniEl.addEventListener('click', () => {
      const q = omniQuery || inputEl.value.trim();
      if (!q || !DB) return;
      if (streaming && finishStream) finishStream();
      inputEl.value = '';
      autoGrow();
      updateSendState();
      hideSuggest();
      hideOmnibar();
      ask(q);
    });
  }

  function enterChatMode() {
    document.body.classList.remove('is-empty');
    const heroCard = document.getElementById('hero-card');
    if (heroCard) heroCard.classList.add('dismissed');
    hideOmnibar();
  }

  let activeRunbook = null; // { path, idx } when running a paths.json runbook live in chat
  let pathsLoading = null;

  async function ensurePaths() {
    if (PATHS) return PATHS;
    if (!pathsLoading) {
      pathsLoading = fetch(BASE + 'paths.json', { cache: 'no-cache' })
        .then(r => r.json())
        .then(data => {
          const raw = data.paths || [];
          const byId = {};
          for (const e of DB.entries) byId[e.id] = e;
          for (const pt of raw) {
            const counts = {};
            for (const st of pt.steps) {
              const e = byId[st.entry || st.id];
              if (e && e.vertical) counts[e.vertical] = (counts[e.vertical] || 0) + 1;
            }
            pt.vert = Object.entries(counts).sort((a, b) => b[1] - a[1])[0]?.[0] || '';
          }
          PATHS = raw;
          return PATHS;
        })
        .catch(() => []);
    }
    return pathsLoading;
  }

  const CIAO_CHIPS = [
    { label: 'Risolvi un problema ora →', q: 'diagnostica guidata', accent: true },
    { label: 'Segui un percorso guidato (19 runbook)', q: 'percorsi guidati' },
    { label: 'Usa un tool offline (0ms)', q: 'tool offline' },
    { label: 'Sorprendimi con una perla tecnica', q: 'sorprendimi' },
  ];

  const TRIAGE_AREAS = {
    'triage server': {
      title: 'Server, SSH & Firewall',
      body: 'Dimmi qual è il sintomo o scegli il punto di ingresso: ti porto subito al runbook con comandi pronti.',
      chips: [
        { label: 'Mettere in sicurezza SSH', q: 'Come si mette in sicurezza SSH?' },
        { label: 'Hardening server Linux esposto', q: 'Come si fa l hardening di un server Linux?' },
        { label: 'Firewall ufw / nftables', q: 'ufw o nftables su Linux?' },
        { label: 'Fail2ban e brute-force', q: 'Cos è Fail2ban e come funziona?' },
        { label: '← Tutte le aree diagnostiche', q: 'diagnostica guidata' },
      ],
    },
    'triage cloudflare': {
      title: 'Cloudflare, DNS & 5xx',
      body: 'Su Cloudflare ed Edge il 90% dei problemi è tra origin timeout, SSL mode o propagazione DNS. Da dove partiamo?',
      chips: [
        { label: 'Errori 522 / 524 / 525 Cloudflare', q: 'Come si risolvono gli errori 522 e 524 su Cloudflare?' },
        { label: 'Cloudflare Tunnel (zero porte esposte)', q: 'Cos è Cloudflare Tunnel e come funziona?' },
        { label: 'Diagnosticare DNS e propagazione', q: 'Come si diagnostica la propagazione DNS?' },
        { label: 'DNSSEC e protezione zona', q: 'Cos è DNSSEC e come funziona?' },
        { label: '← Tutte le aree diagnostiche', q: 'diagnostica guidata' },
      ],
    },
    'triage email': {
      title: 'Email & Deliverability',
      body: 'Email che finiscono in spam o rimbalzano: partiamo dall\'autenticazione DNS (SPF, DKIM, DMARC) o dal server?',
      chips: [
        { label: 'SPF, DKIM e DMARC spiegati bene', q: 'Come funzionano SPF, DKIM e DMARC?' },
        { label: 'Avvia percorso: Email che arrivano (6 tappe)', q: 'avvia percorso email-che-arrivano', accent: true },
        { label: '← Tutte le aree diagnostiche', q: 'diagnostica guidata' },
      ],
    },
    'triage docker': {
      title: 'Docker & Container',
      body: 'Container che crashano, immagini pesanti o superficie d\'attacco aperta: scegli il fronte.',
      chips: [
        { label: 'Hardening container Docker', q: 'Come si mette in sicurezza un container Docker?' },
        { label: 'Docker Compose in produzione', q: 'Come si usa Docker Compose in produzione?' },
        { label: 'Avvia percorso: Docker solido (9 tappe)', q: 'avvia percorso docker-solido', accent: true },
        { label: '← Tutte le aree diagnostiche', q: 'diagnostica guidata' },
      ],
    },
    'triage proxmox': {
      title: 'Proxmox, ZFS & HA',
      body: 'Virtualizzazione, storage ZFS, backup PBS o autoscaling: dimmi dove intervenire.',
      chips: [
        { label: 'Cluster Proxmox e quorum', q: 'Come funziona un cluster Proxmox e cos è il quorum?' },
        { label: 'ZFS ARC tuning e RAM', q: 'Come si limita la RAM di ZFS ARC su Proxmox?' },
        { label: 'Proxmox Backup Server (PBS)', q: 'Cos è Proxmox Backup Server?' },
        { label: 'Autoscaling VM e LXC', q: 'Come funziona l autoscaling di VM e LXC su Proxmox?' },
        { label: 'Avvia percorso: Proxmox HA & Edge (11 tappe)', q: 'avvia percorso proxmox-ha-cloudflare-edge-email', accent: true },
      ],
    },
    'triage database': {
      title: 'Database, TLS & Backup',
      body: 'Performance PostgreSQL, certificati in scadenza o strategia backup 3-2-1: scegli il punto.',
      chips: [
        { label: 'PostgreSQL in produzione', q: 'Come si ottimizza PostgreSQL in produzione?' },
        { label: 'Certificati TLS automatici (CertMate)', q: 'Cos è CertMate e come gestisce i certificati TLS?' },
        { label: 'Strategia Backup 3-2-1', q: 'Cos è la regola di backup 3-2-1?' },
        { label: 'Avvia percorso: PostgreSQL (9 tappe)', q: 'avvia percorso postgresql-in-produzione', accent: true },
      ],
    },
  };

  const PATH_GROUPS = {
    'percorsi hardening': {
      title: 'Hardening, Linux & Sysadmin',
      slugs: ['diventare-sysadmin', 'mettere-in-sicurezza-un-server', 'linux-networking-kernel-produzione'],
    },
    'percorsi proxmox': {
      title: 'Proxmox, Self-Hosting & Storage ZFS',
      slugs: ['self-hosting-da-zero', 'proxmox-ha-cloudflare-edge-email', 'storage-ad-alte-prestazioni-e-tuning'],
    },
    'percorsi docker': {
      title: 'Docker, Kubernetes, IaC & Supply Chain',
      slugs: ['docker-solido', 'container-kubernetes-produzione', 'iac-ci-cd-produzione', 'supply-chain-e-gitops-security'],
    },
    'percorsi cloudflare': {
      title: 'Cloudflare, DNS & Email',
      slugs: ['risolvere-errori-cloudflare', 'architettura-dns-e-diagnostica', 'email-che-arrivano'],
    },
    'percorsi ai': {
      title: 'AI, LLM, Agenti & NIS2',
      slugs: ['llm-e-agenti-sicuri', 'agenti-ai-in-regola', 'orchestrare-agenti-ai-multi-llm', 'adeguamento-tecnico-nis2'],
    },
    'percorsi dati': {
      title: 'PostgreSQL, Messaging & Disaster Recovery',
      slugs: ['postgresql-in-produzione', 'dati-messaging-disaster-recovery'],
    },
  };

  async function serveRunbookStep(path, idx, userText) {
    const total = path.steps.length;
    const step = path.steps[idx];
    const stepKey = step && (step.entry || step.id || step.slug);
    const entry = stepKey && (DB.entries.find(e => e.id === stepKey || e.slug === stepKey));
    if (!entry) {
      activeRunbook = null;
      streamAnswer('Percorso completato! Vuoi aprirne un altro o fare una domanda libera?', null, CIAO_CHIPS, null, userText, 'Runbook completato');
      return;
    }
    await Promise.all([ensureAnswers(entry), ensureVisuals()]);
    activeRunbook = { path, idx };
    askedSlugs.add(entry.slug);
    setCtx(entry);
    crumbForEntry(entry);
    const header = `**Tappa ${idx + 1}/${total} · ${path.title}**\n\n`;
    const body = header + pickAnswer(entry);
    const chips = [];
    if (idx + 1 < total) {
      chips.push({ label: `Prossima tappa (${idx + 2}/${total}) →`, q: 'prossima tappa', accent: true });
    } else {
      chips.push({ label: 'Percorso completato! Scegline un altro →', q: 'percorsi guidati', accent: true });
    }
    if (entry.answers && entry.answers.length > 1) {
      chips.push({ label: 'Approfondisci questa tappa', q: 'approfondisci' });
    }
    chips.push({ label: 'Comandi correlati', q: 'comandi' });
    if (idx > 0) chips.push({ label: '← Tappa precedente', q: 'tappa precedente' });
    chips.push({ label: 'Cambia percorso', q: 'percorsi guidati' });
    streamAnswer(body, null, chips, entry.id, entry.question, `Runbook live · ${idx + 1}/${total}`);
  }

  async function tryGuidedFlow(text) {
    const n = norm(text);
    // 1. Live Runbook navigation (natural Italian continuation: ok / avanti / continua / fatto)
    if (activeRunbook) {
      const nextTriggers = new Set(['prossima tappa', 'prossima', 'avanti', 'continua', 'ok', 'fatto', 'step successivo', 'vai', 'prosegui', 'successiva']);
      const prevTriggers = new Set(['tappa precedente', 'indietro', 'precedente', 'torna indietro']);
      if (nextTriggers.has(n)) {
        const nextIdx = activeRunbook.idx + 1;
        if (nextIdx < activeRunbook.path.steps.length) {
          serveRunbookStep(activeRunbook.path, nextIdx, text);
        } else {
          const doneTitle = activeRunbook.path.title;
          activeRunbook = null;
          streamAnswer(`Hai completato tutte le tappe di **${doneTitle}**. Da dove vuoi ripartire?`, null, CIAO_CHIPS, null, text, 'Runbook completato');
        }
        return true;
      }
      if (prevTriggers.has(n)) {
        const prevIdx = Math.max(0, activeRunbook.idx - 1);
        serveRunbookStep(activeRunbook.path, prevIdx, text);
        return true;
      }
      if (n === 'esci dal percorso' || n === 'esci' || n === 'stop percorso') {
        activeRunbook = null;
        streamAnswer('Uscito dal percorso guidato. Chiedimi qualsiasi cosa o scegli un nuovo ramo:', null, CIAO_CHIPS, null, text, 'Modalità libera');
        return true;
      }
    }

    // 1b. English greeting / identity / help (EN-1 bilingual fast-path)
    if (/^(hi|hello|hey|good morning|good afternoon|good evening|who are you|what can you do|help)$/.test(n)) {
      activeRunbook = null;
      const plugs = (typeof FabTools !== 'undefined' && FabTools.listPlugins) ? FabTools.listPlugins().length : 0;
      streamAnswer(
        'Hi! I am **FabGPT-FAQ**, a deterministic technical engine that generates no text while you read (**{n} curated runbooks** + **' + plugs + ' air-gapped plugins**, 100% local in your browser).\n\n' +
        'Ask a technical question (Proxmox, ZFS, Cloudflare, TLS/PKI, Docker, Linux, Security) or paste a CIDR, cron, PEM cert, `curl -sI` headers, `docker-compose.yml`, systemd `.service`, or JSON directly here:',
        null,
        [
          { label: 'Offline tools (0ms) →', q: 'offline tools', accent: true },
          { label: 'What time is it?', q: 'what time is it?' },
          { label: 'ZFS RAIDZ2 · 6x4TB', q: 'zfs raidz2 6x4tb' },
          { label: 'Airlock status (/airlock)', q: '/airlock' },
        ],
        null, text, 'FabGPT-FAQ · EN'
      );
      return true;
    }
    if (n === 'offline tools' || n === 'tools help' || n === 'list tools' || n === 'available tools') {
      activeRunbook = null;
      const plugs = (typeof FabTools !== 'undefined' && FabTools.listPlugins) ? FabTools.listPlugins() : [];
      streamAnswer(
        '**Deterministic air-gapped engine (' + plugs.length + ' plugins + 27 tool pages, <1ms, zero network).**\n\n' +
        '- **Infra & Storage:** ZFS RAIDZ/Mirror, ZFS ARC tuner, Transfer time, Docker Compose & Systemd `.service` Quick-Linter (paste YAML/unit), EOL/LTS lookup (`eol debian 12`)\n' +
        '- **PKI & Security:** PEM/X.509 decoder (paste cert), SC-081v3 47-day renewal (`expires 2029-06-01`), RFC 6125 SAN match, HTTP Headers Grader (paste `curl -sI`), SPF/DMARC/CSP\n' +
        '- **Net & Dev:** CIDR, Netmask & Subnet Split, IPv6 RFC 5952, Cloudflare 5xx/HTTP/DNS RCODE, Cron + Next-5, JSON Validator, ISO-8601 timestamp, LLM VRAM, chmod, JWT, UUID\n\n' +
        'Click an example or paste your input directly:',
        null,
        [
          { label: 'ZFS RAIDZ2 · 6x4TB', q: 'zfs raidz2 6x4tb' },
          { label: 'Transfer · 500GB at 100Mbps', q: '500gb at 100mbps' },
          { label: 'Subnet Split · /22 -> /24', q: '10.0.0.0/22 split /24' },
          { label: 'Cloudflare 522 · debug', q: '522' },
          { label: 'EOL · Debian 12', q: 'eol debian 12' },
          { label: 'LLM VRAM · Qwen4 35B Q4', q: 'qwen4 35b q4 32k' },
          { label: 'JSON Validator', q: '{"host":"pve1","ram_gb":32,"zfs":true}' },
        ],
        null, text, 'Offline tools · ' + plugs.length + ' plugins'
      );
      return true;
    }

    // 2. Diagnostic Triage root & sub-areas
    if (n === 'diagnostica guidata' || n === 'risolvi un problema' || n === 'risolvi un problema ora' || n === 'ho un problema' || n === 'triage') {
      activeRunbook = null;
      streamAnswer(
        'Perfetto, andiamo dritti alla causa. **Su quale area stai intervenendo?**',
        null,
        [
          { label: 'Server, SSH & Firewall', q: 'triage server' },
          { label: 'Cloudflare, DNS & 5xx', q: 'triage cloudflare' },
          { label: 'Email & Deliverability', q: 'triage email' },
          { label: 'Docker & Container', q: 'triage docker' },
          { label: 'Proxmox, ZFS & HA', q: 'triage proxmox' },
          { label: 'Database, TLS & Backup', q: 'triage database' },
        ],
        null, text, 'Triage diagnostico · 6 aree'
      );
      return true;
    }
    if (TRIAGE_AREAS[n]) {
      activeRunbook = null;
      const area = TRIAGE_AREAS[n];
      streamAnswer(`**${area.title}**\n\n${area.body}`, null, area.chips, null, text, `Triage · ${area.title}`);
      return true;
    }

    // 3. Guided Runbooks (all 18 paths.json live in chat)
    if (n === 'percorsi guidati' || n === 'segui un percorso guidato' || n === 'segui un percorso' || n === 'runbook' || n === 'fammi un percorso') {
      activeRunbook = null;
      ensurePaths();
      streamAnswer(
        'Puoi seguire **tutti i 18 percorsi operativi** tappa per tappa direttamente qui in chat (scrivendo anche solo `ok` o `avanti` per passare alla tappa successiva). **Scegli un\'area:**',
        null,
        [
          { label: 'Hardening, Linux & Sysadmin (3)', q: 'percorsi hardening' },
          { label: 'Proxmox, Self-Hosting & ZFS (3)', q: 'percorsi proxmox' },
          { label: 'Docker, K8s, IaC & Supply Chain (4)', q: 'percorsi docker' },
          { label: 'Cloudflare, DNS & Email (3)', q: 'percorsi cloudflare' },
          { label: 'AI, LLM, Agenti & NIS2 (3)', q: 'percorsi ai' },
          { label: 'PostgreSQL, Messaging & DR (2)', q: 'percorsi dati' },
        ],
        null, text, '18 Runbook live in chat'
      );
      return true;
    }
    if (PATH_GROUPS[n]) {
      const grp = PATH_GROUPS[n];
      ensurePaths().then(paths => {
        const chips = [];
        for (const slug of grp.slugs) {
          const p = paths.find(x => x.slug === slug);
          if (p) chips.push({ label: `${p.title} (${p.steps.length} tappe) →`, q: `avvia percorso ${p.slug}`, accent: chips.length === 0 });
        }
        chips.push({ label: '← Tutte le aree percorsi', q: 'percorsi guidati' });
        streamAnswer(`**${grp.title}**\n\nScegli il runbook da avviare live in chat:`, null, chips, null, text, 'Runbook live');
      });
      return true;
    }
    if (n.startsWith('avvia percorso ')) {
      const slug = n.slice('avvia percorso '.length).trim();
      ensurePaths().then(paths => {
        const p = paths.find(x => x.slug === slug || norm(x.slug) === slug);
        if (p) serveRunbookStep(p, 0, text);
        else streamAnswer('Percorso non trovato. Scegli una delle aree disponibili:', null, CIAO_CHIPS, null, text, 'Runbook live');
      });
      return true;
    }

    // 4. Offline Tools Launcher (/tools, "tool offline", etc.)
    const rawTrim = text.trim().toLowerCase();
    if (rawTrim === '/tools' || rawTrim === '/tool' || n === 'tool offline' || n === 'usa un tool offline' || n === 'usa un tool' || n === 'strumenti offline' || n === 'lista tool' || n === 'elenco tool' || n === 'strumenti disponibili') {
      activeRunbook = null;
      const plugs = (typeof FabTools !== 'undefined' && FabTools.listPlugins) ? FabTools.listPlugins() : [];
      const summary =
        '**Motore deterministico air-gapped (' + plugs.length + ' plugin + 16 tool core, <1ms, zero rete).**\n\n' +
        '- **Infra & Storage:** ZFS RAIDZ/Mirror, ZFS ARC tuner, Transfer time, Docker Compose & Systemd `.service` Quick-Linter (incolla YAML/unit)\n' +
        '- **PKI & Security:** PEM/X.509 decoder (incolla certificato), Rinnovo 47g SC-081v3, RFC 6125 SAN match, HTTP Headers Grader (incolla `curl -sI`), SPF/DMARC/CSP\n' +
        '- **Net & Dev:** CIDR, Netmask & Subnet Split, IPv6 RFC 5952, Cloudflare 5xx/HTTP/DNS RCODE, Cron + Next-5, JSON Validator, ISO-8601 log timestamp, VRAM LLM, chmod, JWT, IBAN/CF/PIVA\n\n' +
        'Tocca un esempio per eseguirlo subito o incolla il tuo input direttamente in chat:';
      streamAnswer(
        summary,
        null,
        [
          { label: 'ZFS RAIDZ2 · 6x4TB', q: 'zfs raidz2 6x4tb' },
          { label: 'Transfer · 500GB @ 100Mbps', q: '500gb @ 100mbps' },
          { label: 'Subnet Split · /22 -> /24', q: '10.0.0.0/22 split /24' },
          { label: 'Cloudflare 522 · diagnosi', q: '522' },
          { label: 'RFC 6125 · *.esempio.it', q: '*.esempio.it match api.esempio.it' },
          { label: 'VRAM LLM · Qwen4 35B Q4', q: 'qwen4 35b q4 32k' },
          { label: 'JSON Validator', q: '{"host":"pve1","ram_gb":32,"zfs":true}' },
        ],
        null, text, 'Tool offline · ' + plugs.length + ' plugin'
      );
      return true;
    }

    // 5. Surprise me (entry with diagram or deep-dive)
    if (n === 'sorprendimi' || n === 'sorprendimi con una perla tecnica' || n === 'perla tecnica' || n === 'un altra perla') {
      activeRunbook = null;
      const pool = DB.entries.filter(e => !askedSlugs.has(e.slug) && (SCENES[e.id] || ((e.ac || (e.answers ? e.answers.length : 0)) > 1)));
      const pick = pool.length ? pool[Math.floor(Math.random() * pool.length)] : DB.entries[Math.floor(Math.random() * DB.entries.length)];
      if (pick) {
        await Promise.all([ensureAnswers(pick), ensureVisuals()]);
        askedSlugs.add(pick.slug);
        setCtx(pick);
        crumbForEntry(pick);
        const chips = [
          { label: 'Un\'altra perla →', q: 'sorprendimi', accent: true },
          ...(pick.answers && pick.answers.length > 1 ? [{ label: 'Approfondisci', q: 'approfondisci' }] : []),
          { label: 'Comandi correlati', q: 'comandi' },
          ...((pick.suggest || []).slice(0, 2)),
        ];
        streamAnswer(pickAnswer(pick), null, chips, pick.id, pick.question, 'Perla tecnica');
        return true;
      }
    }

    return false;
  }

  // What a question becomes when its words were typed without spaces or with a
  // slip, if that reading leads somewhere. Only asked when the first one did not.
  // Only a rewrite that leads to an answer is shown. The unsure ones proposed runbooks for pizza and train timetables.
  function secondReading(text) {
    const again = engine.respell(text);
    if (!again) return null;
    if (typeof FabTools !== 'undefined' && FabTools.detect(again, { ports: PORTS })) return again;
    const e = match(again);
    if (!e) return null;
    return engine.isConfident(e, again) ? again : null;
  }

  async function ask(text, seq) {
    const mySeq = seq || ++askSeq;
    enterChatMode();
    addUserMessage(text);
    return dispatchReply(text, '', mySeq);
  }

  async function handleFastPathReply(text, readNote) {
    const fp = tryFastPath(text);
    if (!fp) return false;
    if (fp.kind === 'ai_guard') injAttempts += 1;
    const pn = fp.kind === 'port' && fp.label.match(/\d+/);
    const isEnUi = (document.documentElement.dataset.lang || document.documentElement.lang) === 'en';
    const tp = TOOL_PAGES[fp.kind];
    const tpHref = tp ? (BASE + (isEnUi ? 'en/' + tp : tp)) : null;
    updateCrumb(fp.kind === 'port' ? 'port' : 'tool', fp.label,
      fp.kind === 'port' ? (pn ? BASE + 'porta/' + pn[0] + '/' : null) : tpHref);
    const fpLabel = fp.kind === 'ai_guard'
      ? 'Prompt Injection Guard · ' + (fp.owasp || 'OWASP LLM01') + ' · <1ms'
      : 'Calcolo deterministico · <1ms';
    streamAnswer(readNote + fp.answer, null, fp.suggest, null, text, fpLabel, null, fp.card || null);
    return true;
  }

  async function handleGuardReply(text) {
    if (!guardFailed) return false;
    streamAnswer('**Sicurezza (fail-closed):** la guardia di rifiuto (`guard.json`) non è caricata. Ricarica la pagina per ripristinare le risposte.', null, [], null, text, 'Guard · Fail-closed');
    return true;
  }

  async function handleConnectorReply(text, readNote, mySeq) {
    // 3-mode Live Connectors & Airlock 1-shot sync (browser-pure, fail-closed)
    if (typeof FabTools === 'undefined' || !FabTools.connectors) return false;
    if (true) {
      const C = FabTools.connectors;
      const trimT = text.trim();
      const isEnUi = (document.documentElement.dataset.lang || document.documentElement.lang) === 'en';
      const isEmbedLocked = document.body.classList.contains('is-embed');
      if (isEmbedLocked && (/^\/(?:online|connected|once)\b/i.test(trimT) || /^\/airlock\s+sync\b/i.test(trimT))) {
        streamAnswer(isEnUi
          ? '**Embed locked in AIRGAP:** network mode changes and live egress commands are disabled inside `/embed/`.'
          : '**Embed bloccato in AIRGAP:** i comandi di rete (`/online`, `/once`, `/airlock sync`) sono disabilitati in `/embed/`.', null, [], null, text, 'Embed · AIRGAP locked');
        return true;
      }
      if (/^\/(?:online|connected)(?:\s+(on|off|status))?\s*$/i.test(trimT)) {
        const arg = (trimT.match(/^\/(?:online|connected)(?:\s+(on|off|status))?\s*$/i)[1] || 'status').toLowerCase();
        if (arg === 'on') C.setConnected(true);
        else if (arg === 'off') C.setConnected(false);
        if (typeof syncNetModeUi === 'function') syncNetModeUi();
        if (arg === 'on' && pendingLiveQuery) {
          const resumeQ = pendingLiveQuery;
          pendingLiveQuery = '';
          ask(resumeQ);
          return true;
        }
        const mode = C.getMode().toUpperCase();
        const cs = C.list();
        const orgs = C.declaredOrigins().map(o => '`' + o.replace(/^https:\/\//, '') + '`').join(', ');
        const cstat = C.cacheStats();
        const md = (isEnUi
          ? '**Network Mode:** `' + mode + '` (session-scoped; new tabs always boot in `AIRGAP`)\n\n' +
            '- **Registered connectors (' + cs.length + '):** ' + cs.map(x => '`' + x.id + '`').join(', ') + '\n' +
            '- **Declared HTTPS origins (CSP allowlist):** ' + orgs + '\n' +
            '- **Local TTL cache:** `' + cstat.entries + '` active entries\n' +
            '- **Commands:** `/online on`, `/online off`, `/once <query>`, `/airlock sync`'
          : '**Modalità rete:** `' + mode + '` (valida solo in questa sessione; ogni nuova scheda parte in `AIRGAP`)\n\n' +
            '- **Connector registrati (' + cs.length + '):** ' + cs.map(x => '`' + x.id + '`').join(', ') + '\n' +
            '- **Origini HTTPS dichiarate (allowlist CSP):** ' + orgs + '\n' +
            '- **Cache TTL locale:** `' + cstat.entries + '` voci attive\n' +
            '- **Comandi:** `/online on`, `/online off`, `/once <richiesta>`, `/airlock sync`');
        const modeChips = mode === 'CONNECTED'
          ? [{ label: 'Torna in AIRGAP (/online off)', q: '/online off', accent: true }, { label: 'Meteo Genova', q: 'meteo Genova' }, { label: 'DoH cloudflare.com', q: 'dig cloudflare.com A' }]
          : [{ label: 'Attiva Online (sessione)', q: '/online on', accent: true }, { label: 'Sync Airlock 1-shot', q: '/airlock sync' }, { label: 'Stato Airlock', q: '/airlock' }];
        streamAnswer(md, null, modeChips, null, text, '3-Mode Contract · ' + mode);
        return true;
      }
      if (/^\/airlock\s+sync\s*$/i.test(trimT)) {
        const res = await C.syncAirlock();
        if (typeof syncNetModeUi === 'function') syncNetModeUi();
        if (res.ok) {
          const st = res.status;
          const md = '**Airlock 1-Shot Sync completato** (ritorno immediato in `AIRGAP`):\n\n' +
            '- **Endpoint:** `' + res.endpoint + '`\n' +
            '- **Cutoff snapshot:** `' + st.cutoffDate + '`\n' +
            '- **SHA-256 verificato:** `' + st.sha256.slice(0, 16) + '...' + st.sha256.slice(-8) + '`\n' +
            '- **Modalita attuale:** `' + C.getMode().toUpperCase() + '` (0 byte egress)';
          streamAnswer(md, null, [{ label: 'Stato Airlock', q: '/airlock' }, { label: 'EOL Debian 12', q: 'eol debian 12' }], null, text, 'Airlock 1-Shot · VERIFICATO');
        } else {
          streamAnswer('**Airlock 1-Shot Sync fallito (fail-closed):** ' + res.error + '\n\nLo snapshot locale verificato resta invariato in modalita `AIRGAP`.', null, [{ label: 'Stato Airlock', q: '/airlock' }], null, text, 'Airlock 1-Shot · Fail-closed');
        }
        return true;
      }
      if (/^\/mock(?:\s+(all|weather|advisories|status|dns|fx|wiki))?\s*$/i.test(trimT) && (location.hostname === 'localhost' || location.hostname === '127.0.0.1')) {
        const which = ((trimT.match(/^\/mock(?:\s+(all|weather|advisories|status|dns|fx|wiki))?\s*$/i) || [])[1] || 'all').toLowerCase();
        try {
          const daily = await (await fetch('/__mock/airlock-daily.json', { cache: 'no-store' })).json();
          const dnsMock = await (await fetch('/__mock/dns.json', { cache: 'no-store' })).json();
          const wikiMock = await (await fetch('/__mock/wiki.json', { cache: 'no-store' })).json();
          const t = daily.tables || {};
          const w = t.weather_brief && t.weather_brief.cities && t.weather_brief.cities.genova;
          const allCards = {
            weather: w ? {
              type: 'weather_card', kicker: 'METEO · AIRLOCK MOCK',
              name: w.name, country: w.country, timezone: w.timezone, updatedAt: (t.weather_brief.updated_at || '').slice(11, 16),
              wmoCode: w.wmo_code, condition: w.condition, tempC: w.temp_c, feelsLikeC: w.feels_like_c,
              humidityPct: w.humidity_pct, windKmh: w.wind_kmh, hourly: w.hourly,
            } : null,
            advisories: t.sec_advisories ? {
              type: 'advisory_card', kicker: 'BOLLETTINO SICUREZZA · AIRLOCK MOCK',
              date: t.sec_advisories.date, source: t.sec_advisories.source, items: t.sec_advisories.items,
            } : null,
            status: t.service_status ? {
              type: 'status_card', kicker: 'STATO SERVIZI · AIRLOCK MOCK',
              checkedAt: (t.service_status.checked_at || '').slice(11, 16), services: t.service_status.services,
            } : null,
            dns: {
              type: 'dns_card', domain: 'chat.fabriziosalmi.com', recordType: 'A',
              rcode: dnsMock.Status, ad: !!dnsMock.AD, records: dnsMock.Answer || [],
            },
            fx: t.fx_ecb ? {
              type: 'fx_card', kicker: 'CAMBIO BCE · AIRLOCK MOCK',
              date: t.fx_ecb.date, amount: 100, from: 'EUR', to: 'USD',
              converted: (100 * t.fx_ecb.rates.USD).toFixed(2), unitRate: t.fx_ecb.rates.USD.toFixed(4),
              extras: Object.entries(t.fx_ecb.rates).map(([code, rate]) => ({ code, rate: String(rate) })),
            } : null,
            wiki: {
              type: 'reference_card', kicker: 'CONTESTO VERIFICATO · WIKIPEDIA MOCK',
              host: 'it.wikipedia.org', title: wikiMock.title, description: wikiMock.description,
              extract: wikiMock.extract, url: wikiMock.content_urls && wikiMock.content_urls.desktop ? wikiMock.content_urls.desktop.page : '',
            },
          };
          const picked = which === 'all'
            ? [allCards.weather, allCards.advisories, allCards.status, allCards.dns, allCards.fx, allCards.wiki].filter(Boolean)
            : [allCards[which]].filter(Boolean);
          const mockChips = [
            { label: 'Tutte le 6 card (/mock)', q: '/mock', accent: which !== 'all' },
            { label: 'Meteo', q: '/mock weather' },
            { label: 'Advisory CVE', q: '/mock advisories' },
            { label: 'Stato servizi', q: '/mock status' },
            { label: 'DNS DoH', q: '/mock dns' },
            { label: 'Cambio BCE', q: '/mock fx' },
            { label: 'Wikipedia', q: '/mock wiki' },
          ].filter(c => c.q !== '/mock ' + which);
          streamAnswer(
            'Anteprima SVG da endpoint locale `/__mock/airlock-daily.json` (SHA-256 `' + (daily.sha256 || '').slice(0, 12) + '...`). Cambia skin in alto a destra per confrontare Paper, Obsidian ed E-Ink.',
            null, mockChips.slice(0, 4), null, text, 'Mock SVG Preview · ' + which.toUpperCase(), null, picked
          );
        } catch (err) {
          streamAnswer('Endpoint mock `/__mock/airlock-daily.json` non raggiungibile: avvia il server mock locale su porta 8123.', null, [], null, text, 'Mock Preview · offline');
        }
        return true;
      }
      const onceMatch = trimT.match(/^\/once\s+(.+)$/i);
      const isOnce = !!onceMatch;
      const connQuery = isOnce ? onceMatch[1].trim() : trimT;
      const cHit = C.match(connQuery, { lang: isEnUi ? 'en' : 'it' });
      if (cHit) {
        const reqLangC = (typeof FabTools.detectLang === 'function') ? FabTools.detectLang(connQuery) : 'it';
        const cLang = isEnUi ? 'en' : reqLangC;
        const willFetch = isOnce || C.getMode() === 'connected';
        let pendRow = null;
        let ctrl = null;
        if (willFetch) {
          if (activeLiveCtrl) { try { activeLiveCtrl.abort(); } catch (_) {} }
          ctrl = typeof AbortController !== 'undefined' ? new AbortController() : null;
          activeLiveCtrl = ctrl;
          const pHost = (cHit.origins[0] || '').replace(/^https?:\/\//, '');
          const pr = addBotRow(isEnUi ? 'Live · fetching' : 'Live · interrogazione');
          pr.body.replaceChildren(el('div', { class: 'live-pending' },
            el('span', { class: 'live-pending-dot', 'aria-hidden': 'true' }),
            el('span', null, (isEnUi ? 'Querying ' : 'Connessione a ') + (cHit.origins.length > 1 ? (cHit.origins.length + ' fonti') : pHost) + '...')));
          pendRow = pr.body.closest('.msg');
          requestAnimationFrame(() => scrollTurnToStart(lastUserRow));
        }
        let out;
        try {
          out = await C.execute(cHit, { oneShot: isOnce, lang: cLang, signal: ctrl ? ctrl.signal : undefined });
        } finally {
          if (pendRow) pendRow.remove();
          if (ctrl && activeLiveCtrl === ctrl) activeLiveCtrl = null;
        }
        if ((ctrl && ctrl.signal.aborted) || (mySeq && mySeq !== askSeq)) return true;
        if (out) {
          if (out.consentRequired) {
            pendingLiveQuery = connQuery;
            const consentChips = [
              { label: isEnUi ? 'Allow once (1-shot)' : 'Consenti questa volta (1-shot)', q: '/once ' + connQuery, accent: true },
              { label: isEnUi ? 'Enable Online (session)' : 'Attiva Online (sessione)', q: '/online on' },
              { label: 'Airlock 1-shot sync', q: '/airlock sync' },
            ];
            streamAnswer(readNote + out.answer, null, consentChips, null, text, 'AIRGAP · Consenso richiesto');
            return true;
          }
          const meta = out.meta || {};
          const origList = Array.isArray(meta.origins)
            ? [...new Set(meta.origins.map(o => String(o || '').replace(/^https?:\/\//, '').replace(/\/.*$/, '')).filter(Boolean))]
            : [];
          const srcLabel = origList.length > 1
            ? (origList.length + ' fonti')
            : (origList[0] || (meta.origin || '').replace(/^https?:\/\//, ''));
          const badge = meta.cached
            ? 'Live · ' + srcLabel + ' · cache'
            : ('Live · ' + srcLabel + (typeof meta.latencyMs === 'number' ? ' · ' + meta.latencyMs + 'ms' : '') + (meta.oneShot ? ' · 1-shot' : ''));
          if (out.kind !== 'connector_error') rememberPlace(cHit.params);
          streamAnswer(readNote + out.answer, null, out.suggest || [], null, text, out.kind === 'connector_error' ? out.label : badge, null, out.card || null);
          return true;
        }
      }
      // Entity-First routing: bare domain, GitHub URL, CVE, or 13-digit EAN -> 1-click live actions
      const entHit = !isOnce && C.detectEntity ? C.detectEntity(trimT) : null;
      if (entHit) {
        const modeTxt = C.getMode() === 'connected' ? 'Online attivo' : 'Modalità Airgap (consenso 1-shot al clic)';
        const entMd = '**' + entHit.label + '** rilevata (`' + entHit.value + '`):\n\nScegli un\'azione operativa live qui sotto (' + modeTxt + ').';
        streamAnswer(readNote + entMd, null, entHit.actions, null, text, 'Entity-First · ' + entHit.kind.replace('entity_', '').toUpperCase());
        return true;
      }
    }
    return false;
  }

  async function handleKbReply(text, readNote, mySeq) {
    // Dialogue acts on the active thread (dialog.json, mirrored in dialog.py/traj.py)
    const EN_ACT_MAP = {
      'summary': 'breve', 'summarize': 'breve', 'in short': 'breve', 'short version': 'breve', 'brief': 'breve',
      'example': 'esempio', 'give me an example': 'esempio', 'show example': 'esempio',
      'commands': 'comandi', 'show commands': 'comandi', 'cli': 'comandi',
      'source': 'fonte', 'reference': 'fonte', 'link': 'fonte',
      'next': 'dopo', 'what next': 'dopo', 'follow up': 'dopo',
      'back': 'indietro', 'previous': 'indietro', 'go back': 'indietro',
      'more': 'perche', 'deep dive': 'perche', 'tell me more': 'perche', 'why': 'perche',
    };
    const normActText = text.trim().toLowerCase().replace(/[?!.]+$/g, '');
    const act = ctxEntry ? (detectAct(text) || EN_ACT_MAP[normActText] || null) : null;
    if (act) {
      const hit = await runAct(act);
      if (hit) {
        if (hit.entry.slug) crumbForEntry(hit.entry);
        const isEnAct = !!EN_ACT_MAP[normActText] || (document.documentElement.dataset.lang || document.documentElement.lang) === 'en';
        streamAnswer(hit.answer, null, hit.suggest, hit.entry.slug ? hit.entry.id : null, text, isEnAct ? 'Context action · EN' : 'Azione contesto · derivata');
        return;
      }
    }
    // Concept -> Configuration bridge (Phase 4): "come lo configuro?" on active thread
    if (ctxEntry && /^(?:e\s+)?come\s+(?:lo|la|li|le|si)\s+(?:configur[oi]|impost[oi]|attiv[oi]|install[oi]|us[oi]|avvi[oi])\b|^esempio\s+di\s+configurazione|^come\s+configurarl[oa]/i.test(text.trim())) {
      const gCmd = DB && DB.graph && DB.graph[ctxEntry.id] && DB.graph[ctxEntry.id].cmd && DB.graph[ctxEntry.id].cmd[0];
      const relCard = (gCmd && COMMANDS.find(c => c.id === gCmd.id))
        || (ctxEntry.slug && COMMANDS.find(c => (c.related || []).includes(ctxEntry.slug)));
      if (relCard) {
        const ce = cardEntry(relCard);
        setCtx(ce);
        updateWorkingMemFromEntry(ce);
        crumbForEntry(ce);
        streamAnswer(pickAnswer(ce), null, ce.suggest, null, ce.question, layerLabelFor(ce));
        return;
      }
      const cfgSuggest = (ctxEntry.suggest || [])
        .map(s => bySlug[s])
        .find(e => e && /(config|install|guida|caddyfile|setup|waf|hardening)/i.test(e.slug));
      if (cfgSuggest) {
        await Promise.all([ensureAnswers(cfgSuggest), ensureVisuals()]);
        askedSlugs.add(cfgSuggest.slug);
        setCtx(cfgSuggest);
        updateWorkingMemFromEntry(cfgSuggest);
        crumbForEntry(cfgSuggest);
        streamAnswer(pickAnswer(cfgSuggest), null, cfgSuggest.suggest, cfgSuggest.id, cfgSuggest.question, layerLabelFor(cfgSuggest));
        return;
      }
    }
    await ensureGround();
    let entry = match(text);
    // "approfondisci" on an active thread: serve the next answer variant of
    // the last KB entry instead of the generic smalltalk reply (qa.py mirrors).
    if (entry && entry.id === 'st-approfondisci' && ctxEntry && ((ctxEntry.ac || (ctxEntry.answers ? ctxEntry.answers.length : 0)) > 1)) {
      entry = ctxEntry;
      await Promise.all([ensureAnswers(entry), ensureVisuals()]);
      if (mySeq && mySeq !== askSeq) return true;
      const n = entry.answers.length;
      const idx = ((answerCursor[entry.id] ?? 0) + 1) % n;
      answerCursor[entry.id] = idx;
      lastEntryId = entry.id;
      askedSlugs.add(entry.slug);
      crumbForEntry(entry);
      streamAnswer(entry.answers[idx], null, entry.suggest, entry.id, entry.question, layerLabelFor(entry));
      return;
    }
    // A tool named without its argument: a runbook that answers the word stays (with the tool one
    // tap away); otherwise, or when the intent says the runbooks miss it, the tool asks.
    const bareIntent = (!readNote && typeof FabTools !== 'undefined' && FabTools.intents) ? FabTools.intents.bare(text) : null;
    const bareTool = bareIntent && FabTools.intents.get(bareIntent.id);
    if (bareTool && !(bareTool.kb && entry && (entry.slug || entry.kind === 'command') && engine.isConfident(entry, text))) {
      if (showIntentPrompt(bareIntent.id, text, bareIntent.lang)) return true;
    }
    if (!readNote && (!entry || !engine.isConfident(entry, text))) {
      const again = secondReading(text);
      if (again) {
        const enUi = (document.documentElement.dataset.lang || document.documentElement.lang) === 'en';
        return dispatchReply(again, (enUi ? '*I read it as: ' : '*Ho letto: ') + again + '*\n\n');
      }
      entry = match(text);   // the second reading may have moved the engine's state: take the first one again
    }
    // Nothing vouches for this match: propose, do not answer. Small talk and
    // encyclopedic answers have no page to propose, so they become a fallback.
    if (entry && !engine.isConfident(entry, text)) {
      const cands = (entry.slug || entry.kind === 'command') ? engine.candidates(entry, text, 3) : [];
      if (cands.length) {
        const en = (document.documentElement.dataset.lang || document.documentElement.lang) === 'en';
        const items = cands.map(c => '- [' + c.question + '](q/' + c.slug + '/)').join('\n');
        const candChips = [];   // the entries are already links in the text
        if (typeof FabTools !== 'undefined' && FabTools.connectors && FabTools.connectors.getMode() === 'connected' && text.trim().length <= 80) {
          candChips.push({ label: en ? 'Search Wikipedia context' : 'Cerca contesto su Wikipedia', q: 'wiki ' + text.trim() });
        }
        streamAnswer(readNote + (en
          ? "I don't have an answer I can stand behind for this question. Closest entries:\n\n"
          : 'Non ho una risposta sicura per questa domanda. Le voci più vicine:\n\n') + items + reportLink(text, en),
          null, candChips, null, text, en ? 'Not sure · no answer served' : 'Non sicuro · nessuna risposta servita');
        return;
      }
      entry = null;
    }
    const reqLang = (typeof FabTools !== 'undefined' && FabTools.detectLang) ? FabTools.detectLang(text) : 'it';
    const uiLang = document.documentElement.dataset.lang || document.documentElement.lang || 'it';
    const wantEn = uiLang === 'en' || reqLang === 'en';
    let enEntry = null;
    if (entry && entry.slug) {
      const loaders = [ensureAnswers(entry), ensureVisuals()];
      if (wantEn && entry.en) loaders.push(ensureEnPack());
      await Promise.all(loaders);
      if (wantEn && EN_PACK && EN_PACK[entry.id]) enEntry = EN_PACK[entry.id];
    }
    const codingBridge = !entry && isCodingOutOfScope(text);
    const mediatedIt = !!(wantEn && !enEntry && entry && entry.slug);
    const medPrefix = mediatedIt
      ? '> *English note: this runbook is currently available in Italian; technical commands and configs below apply identically.*\n\n'
      : '';
    const answer = enEntry
      ? readNote + enEntry.answer
      : (entry ? readNote + medPrefix + pickAnswer(entry) : (codingBridge ? codingBridgeReply() : pickFallback(wantEn ? 'en' : reqLang) + reportLink(text, wantEn)));
    // a fallback must never be a dead end: offer the starter hubs to restart
    const fallbackChips = entry ? null : (codingBridge ? ['bash-scripting-le-basi-che-servono', 'docker-compose', 'cos-e-mcp'] : (DB.config.suggest || []));
    const qLabel = enEntry ? enEntry.question : (entry ? (entry.question || text) : text);
    if (entry && (entry.slug || entry.kind === 'command' || entry.kind === 'ground')) {
      if (entry.slug) askedSlugs.add(entry.slug);
      setCtx(entry);                                // cards and ground carry context too
      updateWorkingMemFromEntry(entry);
    }
    if (enEntry) updateCrumb('entry', enEntry.question, BASE + 'en/q/' + enEntry.slug + '/');
    else crumbForEntry(entry);
    // retention: track how long the user stays inside one vertical + ambient micro-tint
    if (entry && entry.vertical) {
      document.documentElement.dataset.vert = entry.vertical;
      vertStreak = (vertStreak.v === entry.vertical)
        ? { v: entry.vertical, n: vertStreak.n + 1 }
        : { v: entry.vertical, n: 1 };
    } else if (!entry) {
      delete document.documentElement.dataset.vert;
      vertStreak = { v: null, n: 0 };
    }
    // a ground answer with no suggestions of its own bridges back to the hubs
    const chips = (entry && (entry.id === 'st-saluto' || entry.id === 'st-capacita'))
      ? CIAO_CHIPS
      : (entry
          ? ((entry.suggest && entry.suggest.length) ? entry.suggest
             : (entry.kind === 'ground' ? (DB.config.suggest || []) : entry.suggest))
          : fallbackChips);
    // Disambiguation: when a short/ambiguous user query matched a KB entry (not an exact canonical question),
    // its runner-ups become steps under the answer: first when they scored close to it, last otherwise.
    let disambig = null;
    if (entry && entry.slug && norm(text) !== norm(entry.question)) {
      const iNorm = norm(text), iTok = expandEnTokens(tokens(text));
      const bestSc = scoreEntry(entry, iNorm, iTok);
      if (bestSc > 0) {
        const scored = [];
        for (const cand of DB.entries) {
          if (cand.id === entry.id) continue;
          const s = scoreEntry(cand, iNorm, iTok);
          if (s >= bestSc * 0.65 && s >= 0.9) scored.push([s, cand]);
        }
        scored.sort((a, b) => b[0] - a[0]);
        if (scored.length) {
          const familyCount = scored.filter(x => x[0] >= bestSc * 0.85).length;
          const isFamily = familyCount >= 2;
          const cap = isFamily ? 4 : 2;
          disambig = { chosen: entry.question, alts: scored.slice(0, cap).map(x => x[1]), family: isFamily, near: familyCount > 0 };
        }
      }
      if (!disambig && engine && typeof engine.rankRRF === 'function') {
        const rrfAlts = engine.rankRRF(text, 4)
          .filter(x => x.entry && x.entry.slug && x.entry.id !== entry.id && x.lex > 0 && x.sem >= 0.55)
          .slice(0, 2)
          .map(x => x.entry);
        if (rrfAlts.length) {
          disambig = { chosen: entry.question, alts: rrfAlts, family: false, near: false };
        }
      }
    }
    const toolChips = (bareTool && entry && entry.id !== undefined)
      ? [{ label: (curLang() === 'en' ? 'Use the tool: ' : 'Usa lo strumento: ') + (curLang() === 'en' ? bareTool.name.en : bareTool.name.it), intent: bareTool.id, accent: true }]
      : [];
    const ansLayer = enEntry
      ? 'Runbook · EN'
      : (mediatedIt ? 'Runbook · IT (EN mediated)' : (codingBridge ? 'Confine di scope · FabGPT-coder' : layerLabelFor(entry)));
    streamAnswer(answer, null, toolChips.concat(chips || []), entry && entry.id, qLabel, ansLayer, disambig);
    return true;
  }

  const REPLY_HANDLERS = [
    handleChoiceReply,
    async function handleGuidedReply(text) { return !!(await tryGuidedFlow(text)); },
    handleIntentReply,
    handleFastPathReply,
    handleGuardReply,
    handleConnectorReply,
    handleKbReply,
  ];

  async function dispatchReply(text, readNote, mySeq) {
    await ensureChoices();
    for (const handler of REPLY_HANDLERS) {
      if (await handler(text, readNote, mySeq)) return;
    }
  }

  // Forget the conversation on screen and what the engine inferred from it (new chat, language replay).
  function resetTurnState() {
    chatEl.querySelectorAll('.msg').forEach(el => el.remove());
    sessionTurns.length = 0;
    chatLang = null;
    injAttempts = 0;
    ctxEntry = null;
    engine.resetCtx();
    _crumbReady = false;
    lastUserRow = null;
    lastEntryId = null;
    activeRunbook = null;
    openChoices = null;
    askedSlugs.clear();
    offeredPaths.clear();
    vertStreak = { v: null, n: 0 };
    lastFpKind = null;
    lastFpVal = null;
    workingMem.stack = null;
    workingMem.fpKind = null;
    workingMem.fpVal = null;
    renderWorkingMem();
  }

  // Show a saved turn as it was answered: session restore, and the turns a language replay does not ask again.
  function renderSavedTurn(turn) {
    addUserMessage(turn.q);
    const { wrap, body } = addBotRow(curLang() === 'en' ? 'Restored session' : 'Sessione ripristinata');
    const rSpecs = turn.card ? (Array.isArray(turn.card) ? turn.card : [turn.card]).filter(Boolean) : [];
    const stack = document.createElement('div');
    stack.className = 'live-svg-stack';
    let rMounted = 0;
    for (const spec of rSpecs) {
      if (spec.type === 'media_card' && typeof FabTools !== 'undefined' && FabTools.media && typeof FabTools.media.mountCard === 'function') {
        const fig = document.createElement('figure');
        fig.className = 'live-svg-card';
        FabTools.media.mountCard(fig, spec);
        stack.appendChild(fig);
        rMounted++;
      } else if (typeof FabTools !== 'undefined' && FabTools.cards) {
        const s = FabTools.cards.renderResponsive ? FabTools.cards.renderResponsive(spec) : FabTools.cards.renderSvg(spec);
        if (s) {
          const fig = document.createElement('figure');
          fig.className = 'live-svg-card';
          fig.append(cardNodes(s));
          stack.appendChild(fig);
          rMounted++;
        }
      }
    }
    if (rMounted) {
      wrap.insertBefore(stack, body);
      const det = document.createElement('details');
      det.className = 'live-card-md';
      det.append(el('summary', null, 'Testo e sorgente'), el('div', { class: 'live-card-md-body' }, renderMd(turn.a)));
      body.replaceChildren(det);
    } else {
      body.replaceChildren(renderMd(turn.a, turn.closed));
    }
    const q = questionToKeep(turn.q);
    sessionTurns.push({ q, a: turn.a, diagramId: turn.id || turn.diagramId || null, card: turn.card || null, closed: !!turn.closed, lang: turn.lang || null });
    wrap.appendChild(turnLine(turnActions(q, turn.a, sessionTurns.slice()), [], false));
  }

  // Ask the turns on screen again in the current language, in their order, so the engine rebuilds the same
  // context. Knowledge-base answers are asked by entry, offline tools by the text typed; anything else (live
  // data, proposals, fallbacks) is shown as it was, so a language switch never goes to the network.
  let replaying = false;
  async function replayInLanguage(turns) {
    if (replaying || !turns.length || !DB) return;
    replaying = true;
    const lang = curLang();
    try {
      if (streaming && finishStream) finishStream();
      if (lang === 'en') { try { await ensureEnPack(); } catch (_) {} }
      resetTurnState();
      for (const k of Object.keys(answerCursor)) delete answerCursor[k];
      for (const k of Object.keys(servedCount)) delete servedCount[k];
      enterChatMode();
      for (const t of turns) {
        const id = t.id || t.diagramId;
        const entry = id ? DB.entries.find(e => e.id === id && e.question) : null;
        if (entry) {
          const en = lang === 'en' && EN_PACK && EN_PACK[entry.id];
          addUserMessage(en ? en.question : entry.question);
          await dispatchReply(entry.question, '', ++askSeq);
        } else if (!(typeof FabTools !== 'undefined' && FabTools.cinquecento && FabTools.cinquecento.isMasked(t.q)) && tryFastPath(t.q)) {
          addUserMessage(t.q); // a masked question is shown as it was: asked again it would find nothing to mask
          await dispatchReply(t.q, '', ++askSeq);
        } else {
          renderSavedTurn(t);
        }
      }
      chatLang = lang;
      saveSession();
      requestAnimationFrame(() => scrollTurnToStart(lastUserRow));
    } finally {
      replaying = false;
    }
    // The language changed again while the replay ran: follow it.
    if (curLang() !== lang && sessionTurns.length) replayInLanguage(sessionTurns.slice());
  }

  window.addEventListener('fabgpt:lang', (e) => {
    const lang = e && e.detail && e.detail.lang === 'en' ? 'en' : 'it';
    if (DB && chatLang && lang !== chatLang && sessionTurns.length) replayInLanguage(sessionTurns.slice());
  });

  /* ---------- composer ---------- */

  const sendSvg = () => strokeIcon({ viewBox: '0 0 24 24', width: '18', height: '18', fill: 'none', stroke: 'currentColor', 'stroke-width': '2.2', 'stroke-linecap': 'round', 'stroke-linejoin': 'round' }, [['path', { d: 'M12 19V5' }], ['path', { d: 'M5 12l7-7 7 7' }]]);
  const stopSvg = () => strokeIcon({ viewBox: '0 0 24 24', width: '16', height: '16', fill: 'currentColor', 'aria-hidden': 'true' }, [['rect', { x: '6', y: '6', width: '12', height: '12', rx: '2.5' }]]);
  const airgapIc = () => strokeIcon({ viewBox: '0 0 24 24', width: '16', height: '16', fill: 'none', stroke: 'currentColor', 'stroke-width': '2', 'stroke-linecap': 'round', 'stroke-linejoin': 'round' }, [['path', { d: 'M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z' }], ['path', { d: 'm9 12 2 2 4-4' }]]);
  const onlineIc = () => strokeIcon({ viewBox: '0 0 24 24', width: '16', height: '16', fill: 'none', stroke: 'currentColor', 'stroke-width': '2', 'stroke-linecap': 'round', 'stroke-linejoin': 'round' }, [['circle', { cx: '12', cy: '12', r: '10' }], ['line', { x1: '2', y1: '12', x2: '22', y2: '12' }], ['path', { d: 'M12 2a15.3 15.3 0 0 1 4 10 15.3 15.3 0 0 1-4 10 15.3 15.3 0 0 1-4-10 15.3 15.3 0 0 1 4-10z' }]]);

  /* ---------- Starter pills: the day's set of 4, then one pill at a time while the home sits idle ---------- */
  // Every pill answers offline (uicheck asks each one). Labels are short enough for the fixed pill width
  // (style.css), so a swap never moves the other pills.
  const starterIcon = (shapes) => strokeIcon({ width: '13', height: '13', viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor', 'stroke-width': '2', 'stroke-linecap': 'round', 'stroke-linejoin': 'round', 'aria-hidden': 'true' }, shapes);
  const STARTER_ICONS = {
    grid: [['rect', { x: '3', y: '3', width: '7', height: '7', rx: '1' }], ['rect', { x: '14', y: '3', width: '7', height: '7', rx: '1' }], ['rect', { x: '14', y: '14', width: '7', height: '7', rx: '1' }], ['rect', { x: '3', y: '14', width: '7', height: '7', rx: '1' }]],
    clock: [['circle', { cx: '12', cy: '12', r: '9' }], ['polyline', { points: '12 7 12 12 15 14' }]],
    shield: [['path', { d: 'M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z' }]],
    server: [['rect', { x: '3', y: '4', width: '18', height: '5', rx: '1.5' }], ['rect', { x: '3', y: '15', width: '18', height: '5', rx: '1.5' }], ['line', { x1: '7', y1: '6.5', x2: '7.01', y2: '6.5' }], ['line', { x1: '7', y1: '17.5', x2: '7.01', y2: '17.5' }]],
    lock: [['rect', { x: '4', y: '11', width: '16', height: '10', rx: '2' }], ['path', { d: 'M8 11V7a4 4 0 0 1 8 0v4' }]],
    terminal: [['polyline', { points: '4 17 10 11 4 5' }], ['line', { x1: '12', y1: '19', x2: '20', y2: '19' }]],
    globe: [['circle', { cx: '12', cy: '12', r: '10' }], ['line', { x1: '2', y1: '12', x2: '22', y2: '12' }], ['path', { d: 'M12 2a15.3 15.3 0 0 1 4 10 15.3 15.3 0 0 1-4 10 15.3 15.3 0 0 1-4-10 15.3 15.3 0 0 1 4-10z' }]],
    chip: [['rect', { x: '6', y: '6', width: '12', height: '12', rx: '2' }], ['path', { d: 'M9 2v4M15 2v4M9 18v4M15 18v4M2 9h4M2 15h4M18 9h4M18 15h4' }]],
    db: [['ellipse', { cx: '12', cy: '5', rx: '8', ry: '3' }], ['path', { d: 'M4 5v14c0 1.7 3.6 3 8 3s8-1.3 8-3V5' }], ['path', { d: 'M4 12c0 1.7 3.6 3 8 3s8-1.3 8-3' }]],
    key: [['circle', { cx: '7.5', cy: '15.5', r: '4.5' }], ['path', { d: 'm10.7 12.3 9.8-9.8M17 6l3 3' }]],
    card: [['rect', { x: '2', y: '5', width: '20', height: '14', rx: '2' }], ['line', { x1: '2', y1: '10', x2: '22', y2: '10' }]],
  };
  const STARTERS = [
    { id: 'cidr', q: '10.0.0.0/22', label: '10.0.0.0/22', code: true, icon: 'grid', title: { it: 'Calcolo subnet CIDR', en: 'CIDR subnet calculator' } },
    { id: 'cron', q: '*/15 * * * *', label: '*/15 * * * *', code: true, icon: 'clock', title: { it: "Spiega un'espressione cron", en: 'Explain a cron expression' } },
    { id: 'waf', q: "Cos'è un WAF (Web Application Firewall) e a cosa serve?", label: { it: 'Schema WAF', en: 'WAF Diagram' }, icon: 'shield', title: { it: 'Diagramma interattivo WAF', en: 'Interactive WAF diagram' } },
    { id: 'pve-lxc', q: "Come funziona l'autoscaling di VM e LXC su Proxmox?", label: 'Proxmox LXC', icon: 'server', title: { it: 'Autoscaling VM e container LXC su Proxmox', en: 'VM and LXC autoscaling on Proxmox' } },
    { id: 'chmod', q: 'chmod 640', label: 'chmod 640', code: true, icon: 'terminal', title: { it: 'Permessi Unix in chiaro', en: 'Unix permissions explained' } },
    { id: 'certmate', q: "Cos'è CertMate e come gestisce i certificati TLS/SSL?", label: 'CertMate', icon: 'lock', title: { it: 'Ciclo di vita dei certificati TLS', en: 'TLS certificate lifecycle' } },
    { id: 'port', q: 'porta 8006', label: { it: 'Porta 8006', en: 'Port 8006' }, icon: 'globe', title: { it: 'A cosa serve una porta TCP', en: 'What a TCP port is for' } },
    { id: 'slog', q: "Cos'è lo SLOG in ZFS e quando serve per accelerare le scritture sincrone?", label: 'ZFS SLOG', icon: 'db', title: { it: 'Quando serve lo SLOG in ZFS', en: 'When ZFS needs a SLOG' } },
    { id: 'http', q: 'http 429', label: 'HTTP 429', code: true, icon: 'globe', title: { it: 'Codice di stato HTTP', en: 'HTTP status code' } },
    { id: 'mcp', q: "Cos'è MCP (Model Context Protocol)?", label: 'MCP', icon: 'chip', title: { it: 'Model Context Protocol', en: 'Model Context Protocol' } },
    { id: 'tunnel', q: "Cos'è Cloudflare Tunnel e a cosa serve?", label: 'Cloudflare Tunnel', icon: 'globe', title: { it: 'Esporre un servizio senza aprire porte', en: 'Expose a service without opening ports' } },
    { id: 'epoch', q: '1700000000', label: '1700000000', code: true, icon: 'clock', title: { it: 'Timestamp Unix in data', en: 'Unix timestamp to date' } },
    { id: 'passkey', q: 'Cosa sono le passkey (e sostituiranno le password)?', label: 'Passkey', icon: 'key', title: { it: 'Login senza password', en: 'Passwordless login' } },
    { id: 'pitr', q: 'Come funziona il Point-in-Time Recovery (PITR) su PostgreSQL con pgBackRest e WAL?', label: 'PostgreSQL PITR', icon: 'db', title: { it: 'Ripristino point-in-time', en: 'Point-in-time recovery' } },
    { id: 'nginx', q: 'come riavvio nginx?', label: { it: 'Riavvio nginx', en: 'Restart nginx' }, icon: 'terminal', title: { it: 'Comandi di servizio verificati', en: 'Verified service commands' } },
    { id: 'vram', q: 'Quanta RAM o VRAM serve per un LLM (7B, 13B, 70B)?', label: { it: 'VRAM per LLM', en: 'VRAM for LLMs' }, icon: 'chip', title: { it: 'Quanta memoria serve a un LLM', en: 'How much memory an LLM needs' } },
    { id: 'wireguard', q: "Cos'è WireGuard (e le mesh VPN come Tailscale)?", label: 'WireGuard', icon: 'lock', title: { it: 'VPN moderne e mesh', en: 'Modern and mesh VPNs' } },
    { id: 'iban', q: 'IT60X0542811101000000123456', label: 'IBAN', icon: 'card', title: { it: 'Verifica IBAN offline (Mod-97)', en: 'Offline IBAN check (Mod-97)' } },
    { id: 'zion', q: "Cos'è Zion, il reverse proxy Rust con WAF integrato?", label: 'Zion', icon: 'shield', title: { it: 'Reverse proxy Rust con WAF', en: 'Rust reverse proxy with a WAF' } },
    { id: 'dnssec', q: "Cos'è DNSSEC?", label: 'DNSSEC', icon: 'globe', title: { it: 'Firme crittografiche sul DNS', en: 'Cryptographic signatures for DNS' } },
    { id: 'mtls', q: "Cos'è mTLS (mutual TLS)?", label: 'mTLS', icon: 'lock', title: { it: 'TLS con certificato anche dal client', en: 'TLS with a client certificate too' } },
    { id: 'pbs', q: "Cos'è Proxmox Backup Server e perché usarlo?", label: 'Proxmox Backup', icon: 'server', title: { it: 'Backup deduplicati per Proxmox', en: 'Deduplicated backups for Proxmox' } },
    { id: 'ollama', q: "Cos'è Ollama e come si usa?", label: 'Ollama', icon: 'chip', title: { it: 'Un LLM locale in un comando', en: 'A local LLM in one command' } },
  ];
  const STARTER_EVERY_MS = 6000;
  const STARTER_FADE_MS = 250;
  // The day decides where the cycle starts: each day opens on a different set of 4.
  const starterOrder = (() => {
    const n = STARTERS.length;
    const off = (Math.floor(Date.now() / 86400000) * 4) % n;
    return STARTERS.map((_, i) => (i + off) % n);
  })();
  let starterNext = 4;   // position in starterOrder of the next pill to show
  let starterSlot = 0;   // which of the 4 pills changes next
  const starterById = (id) => STARTERS.find(s => s.id === id);
  const starterLabel = (s, lang) => (typeof s.label === 'string' ? s.label : s.label[lang]);

  function paintStarter(btn, s, lang) {
    const lbl = starterLabel(s, lang);
    btn.dataset.q = s.q;
    btn.dataset.starter = s.id;
    btn.title = s.title[lang];
    btn.replaceChildren(starterIcon(STARTER_ICONS[s.icon]), el(s.code ? 'code' : 'span', null, lbl));
  }

  function renderStarters() {
    const grid = document.getElementById('starter-grid');
    if (!grid) return;
    const lang = curLang();
    grid.replaceChildren();
    for (let i = 0; i < 4; i++) {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'starter-pill';
      paintStarter(b, STARTERS[starterOrder[i]], lang);
      grid.appendChild(b);
    }
  }

  function relabelStarters() {
    const lang = curLang();
    document.querySelectorAll('#starter-grid .starter-pill[data-starter]').forEach((b) => {
      const s = starterById(b.dataset.starter);
      if (s) paintStarter(b, s, lang);
    });
  }

  // Only on the idle home, in a visible tab, with nobody pointing at, focusing or typing near the pills;
  // never with reduced motion or on E-Ink, and not while Online mode shows its own pills.
  function starterCanRotate() {
    const grid = document.getElementById('starter-grid');
    return !!grid && document.body.classList.contains('is-empty') && document.visibilityState === 'visible'
      && document.documentElement.dataset.skin !== 'eink'
      && !(window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches)
      && !!grid.querySelector('.starter-pill[data-starter]') && !grid.matches(':hover') && !grid.contains(document.activeElement)
      && !(inputEl && inputEl.value.trim());
  }

  function stepStarters(instant) {
    const pills = Array.from(document.querySelectorAll('#starter-grid .starter-pill[data-starter]'));
    if (pills.length !== 4) return false;
    const shown = new Set(pills.map(b => b.dataset.starter));
    let s = null;
    for (let k = 0; k < STARTERS.length && !s; k++) {
      const cand = STARTERS[starterOrder[starterNext % STARTERS.length]];
      starterNext++;
      if (!shown.has(cand.id)) s = cand;
    }
    if (!s) return false;
    const btn = pills[starterSlot % 4];
    starterSlot++;
    if (instant) { paintStarter(btn, s, curLang()); return true; }
    btn.classList.add('is-swapping');
    setTimeout(() => { paintStarter(btn, s, curLang()); btn.classList.remove('is-swapping'); }, STARTER_FADE_MS);
    return true;
  }

  renderStarters();   // before the grid is saved below for coming back from Online mode
  setInterval(() => { if (starterCanRotate()) stepStarters(false); }, STARTER_EVERY_MS);
  window.addEventListener('fabgpt:lang', relabelStarters);
  // Read-only hooks for uicheck.mjs.
  window.FabStarters = {
    ids: STARTERS.map(s => s.id),
    label: (id, lang) => { const s = starterById(id); return s ? starterLabel(s, lang) : null; },
    query: (id) => { const s = starterById(id); return s ? s.q : null; },
    step: () => stepStarters(true),
    canRotate: starterCanRotate,
  };

  const netModeWrap = document.getElementById('net-mode-wrap');
  const netModeBtn = document.getElementById('net-mode-btn');
  const netModeIc = document.getElementById('net-mode-ic');
  const netModeMenu = document.getElementById('net-mode-menu');
  let activeLiveCtrl = null;
  let pendingLiveQuery = '';
  // A tool named without its argument (tools_src/13-intents.js) asks for it; the next message
  // completes the query, once. forcedIntent: a chip that opens a tool's question directly.
  let pendingIntent = null;
  let forcedIntent = null;
  const LAST_PLACE_KEY = 'fabgpt-last-place';

  function lastPlace() {
    try { return sessionStorage.getItem(LAST_PLACE_KEY) || ''; } catch (_) { return ''; }
  }
  // The last town a place connector answered for, kept only for this tab (sessionStorage).
  function rememberPlace(params) {
    const p = params && (params.city || params.place);
    if (!p || params.lat != null || typeof FabTools === 'undefined' || !FabTools.intents.place(p)) return;
    try { sessionStorage.setItem(LAST_PLACE_KEY, p); } catch (_) {}
  }
  function geoAvailable() {
    return !!(navigator.geolocation && window.isSecureContext && !document.body.classList.contains('is-embed'));
  }

  function showIntentPrompt(id, text, lang) {
    const I = FabTools.intents;
    const en = lang === 'en' || (lang !== 'it' && curLang() === 'en');
    const p = I.prompt(id, {
      lang: en ? 'en' : 'it',
      connected: FabTools.connectors.getMode() === 'connected',
      lastPlace: lastPlace(),
      geo: geoAvailable(),
      base: BASE,
    });
    if (!p) return false;
    let md = p.md;
    const see = p.see && bySlug && bySlug[p.see];
    if (see) md += '\n\n' + (en ? 'If you were after the explanation: ' : 'Se cercavi la spiegazione: ') + '[' + see.question + '](q/' + see.slug + '/)';
    pendingIntent = id;
    streamAnswer(md, null, p.chips, null, text, p.label);
    return true;
  }

  // "La mia posizione": the browser asks for permission; only the rounded coordinates are sent,
  // as a visible query ("meteo 44.41,8.93"), and only to the connector of this intent.
  function askWithLocation(id, label) {
    const en = curLang() === 'en';
    const fail = () => {
      enterChatMode();
      addUserMessage(label);
      pendingIntent = id;
      streamAnswer(en
        ? '**Location not available** (permission denied or no fix): type the city instead.'
        : '**Posizione non disponibile** (permesso negato o nessun segnale): scrivi la città.', null, [], null, label, en ? 'Location · not shared' : 'Posizione · non condivisa');
    };
    if (!geoAvailable()) { fail(); return; }
    navigator.geolocation.getCurrentPosition((pos) => {
      const q = FabTools.intents.geoQuery(id, pos.coords.latitude, pos.coords.longitude);
      if (q) ask(q); else fail();
    }, fail, { enableHighAccuracy: false, timeout: 10000, maximumAge: 600000 });
  }

  async function handleIntentReply(text, readNote, mySeq) {
    if (typeof FabTools === 'undefined' || !FabTools.intents) return false;
    const I = FabTools.intents;
    const pend = pendingIntent, forced = forcedIntent;
    pendingIntent = null;
    forcedIntent = null;
    if (readNote) return false;
    if (forced) return showIntentPrompt(forced, text, null);
    const filled = pend ? I.fill(pend, text) : null;
    if (filled) {
      await dispatchReply(filled, '', mySeq);
      return true;
    }
    // A phrase that holds its argument in words the connector grammar does not read.
    const direct = I.direct(text);
    if (direct) {
      const en = curLang() === 'en';
      await dispatchReply(direct, (en ? '*I read it as: ' : '*Ho letto: ') + direct + '*\n\n', mySeq);
      return true;
    }
    return false;
  }
  let airgapPlaceholder = '';
  // The network mode the starter grid and placeholder were last drawn for (null: not yet).
  // They change only when the mode changes: a language change alone leaves them to palette.js and relabelStarters.
  let lastNetModeUi = null;
  const starterGridEl = document.getElementById('starter-grid');
  // The airgap pills as the page drew them, kept to be put back when Online mode ends.
  const airgapStarters = starterGridEl ? Array.from(starterGridEl.childNodes, (n) => n.cloneNode(true)) : [];
  const onlineStarters = () => [
    el('button', { type: 'button', class: 'starter-pill', 'data-q': 'dns audit cloudflare.com', title: 'Audit live DNSSEC, SPF, DMARC, CAA' },
      starterIcon([['circle', { cx: '12', cy: '12', r: '10' }], ['line', { x1: '2', y1: '12', x2: '22', y2: '12' }], ['path', { d: 'M12 2a15.3 15.3 0 0 1 4 10 15.3 15.3 0 0 1-4 10 15.3 15.3 0 0 1-4-10 15.3 15.3 0 0 1 4-10z' }]]), el('code', null, 'dns audit')),
    el('button', { type: 'button', class: 'starter-pill', 'data-q': 'status all', title: 'Stato live 6 provider infrastruttura core' },
      starterIcon([['polyline', { points: '22 12 18 12 15 21 9 3 6 12 2 12' }]]), el('span', null, 'Status infra')),
    el('button', { type: 'button', class: 'starter-pill', 'data-q': 'meteo Genova', title: 'Meteo live, UV e sparkline oraria (Open-Meteo)' },
      starterIcon([['circle', { cx: '12', cy: '12', r: '4' }], ['path', { d: 'M12 2v2M12 20v2M4.93 4.93l1.41 1.41M17.66 17.66l1.41 1.41M2 12h2M20 12h2M6.34 17.66l-1.41 1.41M19.07 4.93l-1.41 1.41' }]]), el('span', null, 'Meteo Genova')),
    el('button', { type: 'button', class: 'starter-pill', 'data-q': 'osv npm next 14.2.0', title: 'Verifica vulnerabilita CVE su OSV.dev' },
      starterIcon([['path', { d: 'M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z' }]]), el('code', null, 'osv npm')),
  ];

  function syncNetModeUi() {
    if (!netModeBtn || typeof FabTools === 'undefined' || !FabTools.connectors) return;
    const isConn = FabTools.connectors.getMode() === 'connected';
    const isEn = (document.documentElement.dataset.lang || document.documentElement.lang || 'it') === 'en';
    netModeBtn.classList.toggle('is-connected', isConn);
    netModeBtn.classList.toggle('is-airgap', !isConn);
    if (netModeIc) netModeIc.replaceChildren(isConn ? onlineIc() : airgapIc());
    const modeChanged = isConn !== lastNetModeUi;
    const backToAirgap = modeChanged && !isConn && lastNetModeUi === true;
    if (starterGridEl && airgapStarters.length) {
      if (modeChanged && isConn) starterGridEl.replaceChildren(...onlineStarters());
      else if (backToAirgap) starterGridEl.replaceChildren(...airgapStarters.map((n) => n.cloneNode(true)));
    }
    if (inputEl) {
      if (isConn) {
        if (modeChanged) airgapPlaceholder = inputEl.placeholder;
        inputEl.placeholder = isEn
          ? 'Online mode · try weather, dns audit, status all, osv, bgp...'
          : 'Modalità Online · prova meteo, dns audit, status all, osv, bgp...';
      } else if (backToAirgap && airgapPlaceholder) {
        inputEl.placeholder = airgapPlaceholder;
      }
    }
    lastNetModeUi = isConn;
    // The restored grid and placeholder were saved in the language of that moment: let palette.js
    // put the current language back on them (it dispatches fabgpt:lang, which lands here with no mode change).
    if (backToAirgap && window.FabLang) window.FabLang.apply();
    netModeBtn.setAttribute('aria-label', isEn
      ? (isConn ? 'Network mode: Online (session)' : 'Network mode: Airgap (0 bytes egress)')
      : (isConn ? 'Modalità rete: Online (sessione)' : 'Modalità rete: Airgap (0 byte egress)'));
    netModeBtn.title = isEn
      ? (isConn ? 'Network mode: Online (CORS enabled)' : 'Network mode: Airgap (0 bytes egress)')
      : (isConn ? 'Modalità rete: Online (CORS attivo)' : 'Modalità rete: Airgap (0 byte egress)');
    if (netModeMenu) {
      const copy = isEn
        ? { airgap: '0 bytes egress (default)', airlock: 'Sync snapshot, back to Airgap', connected: 'Enable CORS for session' }
        : { airgap: '0 byte in rete (default)', airlock: 'Sync snapshot e torna Airgap', connected: 'Abilita CORS in sessione' };
      netModeMenu.querySelectorAll('.nm-opt').forEach(opt => {
        const m = opt.dataset.mode;
        const active = (m === 'connected' && isConn) || (m === 'airgap' && !isConn);
        opt.classList.toggle('is-active', active);
        opt.setAttribute('aria-checked', active ? 'true' : 'false');
        const sm = opt.querySelector('small');
        if (sm && copy[m]) sm.textContent = copy[m];
      });
    }
  }

  if (netModeBtn && netModeMenu) {
    const closeNetMenu = () => {
      netModeMenu.hidden = true;
      netModeBtn.setAttribute('aria-expanded', 'false');
    };
    netModeBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      const willOpen = netModeMenu.hidden;
      if (willOpen) syncNetModeUi();
      netModeMenu.hidden = !willOpen;
      netModeBtn.setAttribute('aria-expanded', willOpen ? 'true' : 'false');
    });
    netModeMenu.querySelectorAll('.nm-opt').forEach(opt => {
      opt.addEventListener('click', () => {
        const m = opt.dataset.mode;
        closeNetMenu();
        if (typeof FabTools === 'undefined' || !FabTools.connectors) return;
        if (m === 'airgap') {
          FabTools.connectors.setConnected(false);
          syncNetModeUi();
        } else if (m === 'connected') {
          FabTools.connectors.setConnected(true);
          syncNetModeUi();
        } else if (m === 'airlock') {
          ask('/airlock sync');
        }
      });
    });
    document.addEventListener('click', (e) => {
      if (!netModeMenu.hidden && netModeWrap && !netModeWrap.contains(e.target)) closeNetMenu();
    });
    document.addEventListener('keydown', (e) => {
      if (e.key === 'Escape' && !netModeMenu.hidden) closeNetMenu();
    });
    window.addEventListener('fabgpt:lang', () => syncNetModeUi());
    syncNetModeUi();
  }

  function updateSendState() {
    const empty = inputEl.value.trim() === '';
    if (streaming && empty) {
      sendEl.disabled = false;
      sendEl.classList.add('is-stop');
      sendEl.setAttribute('aria-label', 'Completa subito la risposta');
      sendEl.title = 'Completa risposta (Esc)';
      sendEl.replaceChildren(stopSvg());
    } else {
      sendEl.classList.remove('is-stop');
      sendEl.disabled = empty;
      sendEl.setAttribute('aria-label', 'Invia');
      sendEl.title = 'Invia';
      sendEl.replaceChildren(sendSvg());
    }
  }

  function autoGrow() {
    inputEl.style.height = 'auto';
    // Only trust scrollHeight when there is text and a real layout width
    // (a zero-width viewport wraps every character and inflates the measure).
    if (inputEl.value !== '' && inputEl.offsetWidth > 0) {
      const h = Math.min(inputEl.scrollHeight, 180);
      inputEl.style.height = h + 'px';
      inputEl.style.overflowY = inputEl.scrollHeight > 180 ? 'auto' : 'hidden';
    } else {
      inputEl.style.overflowY = 'hidden';
    }
  }

  formEl.addEventListener('submit', e => {
    e.preventDefault();
    const text = inputEl.value.trim();
    if (!text) {
      if (streaming && finishStream) finishStream();
      return;
    }
    if (!DB) return;
    if (streaming && finishStream) finishStream(); // impatient user: fast-forward
    inputEl.value = '';
    autoGrow();
    updateSendState();
    hideSuggest();
    const reqSeq = ++askSeq;
    ask(text, reqSeq);
  });

  // Click any inline `code`, `.copy-code-btn`, `.code-expand-btn`, or In-Chat First links.
  chatEl.addEventListener('click', e => {
    const link = e.target.closest('.msg-bot .content a[href]');
    if (link && !link.closest('.sol-links') && !link.classList.contains('ref3p-link') && !link.classList.contains('chip') && !link.classList.contains('share-btn')) {
      const href = link.getAttribute('href') || '';
      // 1. Internal q/<slug>/ link -> keep the conversation inside chat
      const qm = href.match(/^q\/([^/#?]+)\/?$/);
      if (qm && bySlug[qm[1]]) {
        e.preventDefault();
        if (streaming && finishStream) finishStream();
        ask(bySlug[qm[1]].question);
        return;
      }
      // 2. Project repo link -> offer a useful in-chat turn on that project BEFORE sending the user out
      const rm = href.match(/github\.com\/fabriziosalmi\/([A-Za-z0-9_.-]+)/i);
      if (rm && DB && DB.entries) {
        const repo = rm[1].replace(/\.git$/, '').replace(/\.$/, '').toLowerCase();
        const pe = DB.entries.find(x => x.id.toLowerCase() === repo);
        if (pe && (!ctxEntry || ctxEntry.id !== pe.id)) {
          e.preventDefault();
          if (streaming && finishStream) finishStream();
          ask(pe.question);
          return;
        }
      }
    }
    const expBtn = e.target.closest('.code-expand-btn');
    if (expBtn) {
      const block = expBtn.closest('.code-block');
      if (block) {
        const clamped = block.classList.toggle('is-clamped');
        const extra = expBtn.getAttribute('data-extra') || '';
        expBtn.setAttribute('aria-expanded', clamped ? 'false' : 'true');
        expBtn.textContent = clamped ? 'Espandi (+' + extra + ' righe)' : 'Comprimi';
      }
      return;
    }
    const copyCodeBtn = e.target.closest('.copy-code-btn');
    if (copyCodeBtn) {
      const block = copyCodeBtn.closest('.code-block');
      const code = block ? block.querySelector('code')?.textContent : '';
      if (code && navigator.clipboard) {
        navigator.clipboard.writeText(code).then(() => {
          if (navigator.vibrate) navigator.vibrate(12);
          const isEnUi = (document.documentElement.dataset.lang || document.documentElement.lang || '').startsWith('en');
          copyCodeBtn.classList.add('copied');
          copyCodeBtn.setAttribute('data-tip', isEnUi ? 'Copied!' : 'Copiato!');
          setTimeout(() => {
            copyCodeBtn.classList.remove('copied');
            copyCodeBtn.setAttribute('data-tip', isEnUi ? 'Copy code to clipboard' : 'Copia codice');
          }, 1500);
        });
      }
      return;
    }
    const c = e.target.closest('code:not(pre code)');
    if (!c || !navigator.clipboard) return;
    navigator.clipboard.writeText(c.textContent).then(() => {
      c.classList.add('copied');
      setTimeout(() => c.classList.remove('copied'), 900);
    });
  });

  inputEl.addEventListener('input', () => { autoGrow(); updateSendState(); updateOmnibar(); scheduleSuggest(); });
  inputEl.addEventListener('keydown', e => {
    if (suggestNav(e)) return;
    if (e.key === 'Escape' && streaming && finishStream) {
      e.preventDefault();
      finishStream();
      return;
    }
    if (e.key === 'ArrowUp' && inputEl.value === '' && lastUserPrompt) {
      e.preventDefault();
      recallPrompt(lastUserPrompt);
      return;
    }
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      formEl.requestSubmit();
    }
  });

  /* ---------- live search: the composer doubles as a search box ----------
     While typing, the same scorer that answers the chat ranks the knowledge
     base and offers the top matching questions above the composer. Picking
     one asks it in chat (arrows + Enter, or click; Esc closes). */
  const suggestEl = document.getElementById('suggestbox');
  const SUGGEST_MAX = 5;
  const SUGGEST_MIN_SCORE = 1;
  let suggestTimer = null;
  let suggestItems = [];   // [{entry}] currently rendered
  let suggestIdx = -1;     // keyboard cursor (-1 = none)

  function hideSuggest() {
    if (!suggestEl) return;
    suggestEl.hidden = true;
    suggestEl.replaceChildren();
    suggestItems = [];
    suggestIdx = -1;
    inputEl.setAttribute('aria-expanded', 'false');
  }

  function scheduleSuggest() {
    if (suggestTimer) clearTimeout(suggestTimer);
    suggestTimer = setTimeout(updateSuggest, 120);
  }

  function updateSuggest() {
    if (!suggestEl || !DB) return;
    const raw = inputEl.value.trim();
    if (raw.length < 3 || raw.length > 80 || tryFastPath(raw, true)) { hideSuggest(); return; }
    const inputNorm = norm(raw);
    const inputTokens = tokens(raw);
    if (!inputTokens.length) { hideSuggest(); return; }
    const scored = [];
    for (const entry of DB.entries) {
      let s = scoreEntry(entry, inputNorm, inputTokens);
      // typing the question itself must rank it first
      if (inputNorm.length >= 4 && norm(entry.question).includes(inputNorm)) s += 3;
      if (s >= SUGGEST_MIN_SCORE) scored.push([s, scored.length, entry]);
    }
    scored.sort((a, b) => b[0] - a[0] || a[1] - b[1]);
    const top = scored.slice(0, SUGGEST_MAX);
    if (!top.length) { hideSuggest(); return; }
    suggestItems = top.map(t => t[2]);
    suggestIdx = -1;
    suggestEl.replaceChildren(...suggestItems.map((e, i) =>
      el('button', { type: 'button', class: 'sg', role: 'option', id: 'sg-' + i, 'aria-selected': 'false' },
        strokeIcon({ viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor', 'stroke-width': '2', 'stroke-linecap': 'round', 'stroke-linejoin': 'round', 'aria-hidden': 'true' }, [['path', { d: 'M2 3h6a4 4 0 0 1 4 4v14a3 3 0 0 0-3-3H2z' }], ['path', { d: 'M22 3h-6a4 4 0 0 0-4 4v14a3 3 0 0 1 3-3h7z' }]]),
        el('span', null, e.question))));
    suggestEl.hidden = false;
    inputEl.setAttribute('aria-expanded', 'true');
  }

  function pickSuggest(i) {
    const entry = suggestItems[i];
    if (!entry) return;
    hideSuggest();
    if (streaming && finishStream) finishStream();
    inputEl.value = '';
    autoGrow();
    updateSendState();
    ask(entry.question);
  }

  // Arrow keys move the cursor, Enter picks, Esc closes. Returns true when
  // the event was consumed by the suggestion list.
  function suggestNav(e) {
    if (!suggestEl || suggestEl.hidden) return false;
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault();
      const n = suggestItems.length;
      suggestIdx = e.key === 'ArrowDown'
        ? (suggestIdx + 1) % n
        : (suggestIdx <= 0 ? n - 1 : suggestIdx - 1);
      suggestEl.querySelectorAll('.sg').forEach((b, i) => {
        b.classList.toggle('on', i === suggestIdx);
        b.setAttribute('aria-selected', i === suggestIdx ? 'true' : 'false');
      });
      return true;
    }
    if (e.key === 'Enter' && suggestIdx >= 0 && !e.shiftKey) {
      e.preventDefault();
      pickSuggest(suggestIdx);
      return true;
    }
    if (e.key === 'Escape') { hideSuggest(); return true; }
    return false;
  }

  if (suggestEl) {
    // pointerdown fires before the textarea loses focus: no blur race
    suggestEl.addEventListener('pointerdown', e => {
      const b = e.target.closest('.sg');
      if (!b) return;
      e.preventDefault();
      pickSuggest([...suggestEl.querySelectorAll('.sg')].indexOf(b));
    });
    inputEl.addEventListener('blur', () => setTimeout(hideSuggest, 150));
  }

  // Live context breadcrumb in the header bar: every answered turn gets a
  // link to its shareable static page (KB entry, command card or tool).
  const CRUMB_SVG = {
    kb: [['circle', { cx: '12', cy: '12', r: '10' }], ['polygon', { points: '16.24 7.76 14.12 14.12 7.76 16.24 9.88 9.88 16.24 7.76' }]],
    book: [['path', { d: 'M2 3h6a4 4 0 0 1 4 4v14a3 3 0 0 0-3-3H2z' }], ['path', { d: 'M22 3h-6a4 4 0 0 0-4 4v14a3 3 0 0 1 3-3h7z' }]],
    cmd: [['polyline', { points: '4 17 10 11 4 5' }], ['line', { x1: '12', y1: '19', x2: '20', y2: '19' }]],
    tool: [['path', { d: 'M14.7 6.3a1 1 0 0 0 0 1.4l1.6 1.6a1 1 0 0 0 1.4 0l3.77-3.77a6 6 0 0 1-7.94 7.94l-6.91 6.91a2.12 2.12 0 0 1-3-3l6.91-6.91a6 6 0 0 1 7.94-7.94l-3.76 3.76z' }]],
    port: [['path', { d: 'M12 22v-5' }], ['path', { d: 'M9 8V2' }], ['path', { d: 'M15 8V2' }], ['path', { d: 'M18 8v5a4 4 0 0 1-4 4h-4a4 4 0 0 1-4-4V8Z' }]],
  };

  let _crumbReady = false;
  function syncCrumbVisibility() {
    const el = document.getElementById('ctxcrumb');
    if (!el) return;
    if (!_crumbReady) { el.hidden = true; return; }
    const chatEl = document.getElementById('chat');
    const turns = document.querySelectorAll('#chat .msg-user').length;
    const scrolled = chatEl ? chatEl.scrollTop > 40 : false;
    el.hidden = !(turns >= 2 || scrolled);
  }
  const _chatForCrumb = document.getElementById('chat');
  if (_chatForCrumb) _chatForCrumb.addEventListener('scroll', syncCrumbVisibility, { passive: true });

  function updateCrumb(kind, label, href) {
    const el = document.getElementById('ctxcrumb');
    if (!el || !label || !href) return;
    const ic = document.getElementById('ctxcrumb-ic');
    if (ic) {
      ic.replaceChildren(strokeIcon({ viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor', 'stroke-width': '2', 'stroke-linecap': 'round', 'stroke-linejoin': 'round', 'aria-hidden': 'true' }, CRUMB_SVG[kind] || CRUMB_SVG.book));
    }
    document.getElementById('ctxcrumb-tx').textContent = label;
    el.setAttribute('href', href);
    _crumbReady = true;
    syncCrumbVisibility();
  }

  const TOOL_PAGES = {
    subnet: 'tools/calcolatore-subnet/',
    netmask_split: 'tools/calcolatore-subnet/',
    cron: 'tools/spiega-cron/',
    chmod: 'tools/calcolatore-chmod/',
    jwt: 'tools/decodifica-jwt/',
    epoch: 'tools/timestamp-unix/',
    iso_time: 'tools/timestamp-unix/',
    zfs: 'tools/calcolatore-zfs/',
    vram: 'tools/calcolatore-vram-llm/',
    llmcfg: 'tools/calcolatore-vram-llm/',
    docker_compose: 'tools/linter-docker-compose/',
    pem: 'tools/decoder-certificato-pem/',
    renewal: 'tools/calcolatore-rinnovo-47-giorni/',
    san_match: 'tools/validatore-hostname-san/',
    spf: 'tools/verifica-spf-dmarc/',
    dmarc: 'tools/verifica-spf-dmarc/',
    csp: 'tools/verifica-csp/',
    bash_safety: 'tools/audit-bash/',
    caa_mtasts: 'tools/verifica-caa-mta-sts/',
    regex_test: 'tools/tester-regex/',
    ai_guard: 'tools/prompt-injection-guard/',
    eol: 'tools/verifica-eol-lts/',
    http_headers: 'tools/verifica-header-http/',
    systemd_unit: 'tools/verifica-systemd/',
    json_lint: 'tools/validatore-json/',
    ipv6: 'tools/calcolatore-ipv6/',
    status_code: 'tools/codici-stato-http/',
    transfer: 'tools/calcolatore-trasferimento/',
  };

  function crumbForEntry(entry) {
    if (!entry || (!entry.slug && entry.kind !== 'command')) {
      _crumbReady = false;
      const cb = document.getElementById('ctxcrumb');
      if (cb) cb.hidden = true;
      return;
    }
    if (entry.kind === 'command' && entry.group && entry.cardId) {
      updateCrumb('cmd', entry.question, BASE + 'comandi/' + entry.group + '/#' + entry.cardId);
    } else if (entry.slug) {
      const vlabel = ((DB.verticals || []).find(v => v.id === entry.vertical) || {}).label;
      updateCrumb('book', (vlabel ? vlabel + ' › ' : '') + entry.question, BASE + 'q/' + entry.slug + '/');
    }
  }

  /* ---------- boot ---------- */

  function dataVersions() {
    const map = Object.create(null);
    const meta = document.querySelector('meta[name="fab-data-v"]');
    if (!meta) return map;
    for (const pair of (meta.getAttribute('content') || '').split('&')) {
      const idx = pair.indexOf('=');
      if (idx > 0) map[pair.slice(0, idx)] = pair.slice(idx + 1);
    }
    return map;
  }

  async function boot() {
    try {
      Object.assign(DATA_VERS, dataVersions());
      const [faqIdx, ports, commands, dialog, guard] = await Promise.all([
        fetchJson('faq-index.json', true),
        fetchJson('ports.json', false),
        fetchJson('commands.json', false),
        fetchJson('dialog.json', false),
        fetchJson('guard.json', true),
      ]);
      DB = faqIdx;
      PORTS = (ports && ports.ports) || {};
      COMMANDS = (commands && commands.cards) || [];
      DIALOG = dialog || null;
      GUARD = (guard && Array.isArray(guard.phrases) && guard.phrases.length)
        ? { id: 'guard/rifiuto', question: 'rifiuto', keywords: guard.phrases,
            answers: [guard.refusal], suggest: [], kind: 'guard' }
        : null;
      guardFailed = !GUARD;
      if (guardFailed) {
        addBotMsg('**Sicurezza (fail-closed):** impossibile caricare `guard.json`. Le risposte della chat restano bloccate finché la guardia di rifiuto non è disponibile.', [], 'Guard · Fail-closed');
      }
      engine.setData({
        db: DB,
        commands: COMMANDS,
        dialog: DIALOG,
        guard: GUARD,
        ports: PORTS,
        tools: typeof FabTools !== 'undefined' ? FabTools : null,
      });
      // Self-heal a stale cached index.html that predates the tools.js tag.
      if (typeof FabTools === 'undefined') {
        const s = document.createElement('script');
        s.src = BASE + 'tools.js' + (DATA_VERS['faq-index'] ? '?v=' + DATA_VERS['faq-index'] : '');
        document.head.appendChild(s);
      }
    } catch (bootErr) {
      console.error('[fabgpt] boot failed:', bootErr);
      const bootRow = addBotRow('Errore avvio');
      const detail = bootErr && bootErr.message ? bootErr.message : 'errore di rete o inizializzazione';
      const hint = location.protocol === 'file:'
        ? [' In locale avvia un server HTTP (', el('code', null, 'python3 -m http.server'), ').']
        : ' Ricarica la pagina o verifica la connessione.';
      bootRow.body.replaceChildren(el('p', null, 'Impossibile inizializzare i dati della chat (', el('code', null, detail), ').', hint));
      return;
    }
    document.title = DB.config.botName;
    // R4bis - invito mutevole: rotate honest placeholders deterministically
    // by day ({n} = live entry count); config.placeholder stays the fallback.
    // These placeholders are Italian only: on an English home keep the one palette.js set.
    const phs = DB.config.placeholders;
    const isNarrow = window.matchMedia && window.matchMedia('(max-width: 640px)').matches;
    if ((document.documentElement.dataset.lang || document.documentElement.lang) !== 'en') {
      inputEl.placeholder = isNarrow
        ? 'Chiedi o prova: 8006, 10.0.0.0/22...'
        : ((phs && phs.length)
            ? phs[Math.floor(Date.now() / 86400000) % phs.length].replace('{n}', DB.entries.length)
            : (DB.config.placeholder || ''));
    }
    noteEl.replaceChildren(inlineNodes(DB.config.footerNote || '', false));
    // Desktop-only autofocus: zero clicks to start typing on desktop, zero keyboard jitter on mobile
    if (window.matchMedia('(hover: hover) and (pointer: fine)').matches) inputEl.focus();
    bySlug = Object.create(null);
    for (const e of DB.entries) bySlug[e.slug] = e;
    buildVocab();

    const heroCard = document.getElementById('hero-card');
    const heroCount = document.getElementById('hero-count');
    if (heroCount) heroCount.textContent = new Intl.NumberFormat('it-IT').format(DB.entries.length) + ' risposte curate';
    const brandHome = document.getElementById('brand-home');
    if (brandHome) {
      brandHome.addEventListener('click', (e) => {
        if (document.body.classList.contains('is-empty')) {
          e.preventDefault();
          inputEl.focus();
          return;
        }
        e.preventDefault();
        if (streaming && finishStream) finishStream();
        if (heroCard) heroCard.classList.remove('dismissed');
        document.body.classList.add('is-empty');
        const cb = document.getElementById('ctxcrumb');
        if (cb) cb.hidden = true;
        if (jumpBtn) jumpBtn.hidden = true;
        resetTurnState();
        clearSession();
        if (window.location.search) history.replaceState(null, '', window.location.pathname);
        inputEl.value = '';
        inputEl.style.height = 'auto';
        if (sendEl) sendEl.disabled = true;
        hideOmnibar();
        delete document.documentElement.dataset.vert;
        window.dispatchEvent(new CustomEvent('fabgpt:reset'));
        inputEl.focus();
      });
    }
    const starterGrid = document.getElementById('starter-grid');
    if (starterGrid) {
      starterGrid.addEventListener('click', e => {
        const btn = e.target.closest('button[data-q]');
        if (!btn) return;
        if (streaming && finishStream) finishStream();
        ask(btn.getAttribute('data-q'));
      });
    }
    formEl.addEventListener('submit', () => enterChatMode());
    if (typeof FabVoice !== 'undefined') {
      const micBtn = document.getElementById('mic-btn');
      if (micBtn) {
        FabVoice.attach({
          button: micBtn,
          input: inputEl,
          getLang: () => document.documentElement.dataset.lang || document.documentElement.lang || 'it',
          onSubmit: (q) => {
            if (streaming && finishStream) finishStream();
            inputEl.value = '';
            autoGrow();
            updateSendState();
            hideSuggest();
            hideOmnibar();
            ask(q);
          },
        });
      }
    }

    const params = new URLSearchParams(location.search);
    if (document.body.classList.contains('is-embed')) {
      const skinParam = params.get('skin');
      if (skinParam && ['paper', 'obsidian', 'eink'].includes(skinParam)) {
        document.documentElement.dataset.skin = skinParam;
      }
      const phParam = params.get('placeholder');
      if (phParam) inputEl.placeholder = phParam.slice(0, 120);
      let allowedParentOrigin = location.origin;
      if (document.referrer) {
        try {
          const refOrigin = new URL(document.referrer).origin;
          if (refOrigin && refOrigin !== 'null') allowedParentOrigin = refOrigin;
        } catch (_) {}
      }
      window.addEventListener('message', (ev) => {
        const expectedSource = (window.parent && window.parent !== window) ? window.parent : window;
        if (!ev || ev.source !== expectedSource) return;
        if (!ev.origin || ev.origin === 'null' || ev.origin !== allowedParentOrigin) return;
        const msg = ev.data;
        if (!msg || typeof msg !== 'object') return;
        if (msg.type === 'fabgpt:ask' && typeof msg.q === 'string') {
          const cleanQ = msg.q.trim().slice(0, 500);
          if (!cleanQ || cleanQ.startsWith('/')) return;
          if (streaming && finishStream) finishStream();
          ask(cleanQ);
        } else if (msg.type === 'fabgpt:skin' && ['paper', 'obsidian', 'eink'].includes(msg.skin)) {
          document.documentElement.dataset.skin = msg.skin;
        }
      });
    }
    const q = params.get('q');
    const qTrim = q ? q.trim() : '';
    const isEmbedPage = document.body.classList.contains('is-embed');
    const deepEntry = qTrim && DB.entries.find(e => e.id === qTrim || e.slug === qTrim);
    if (deepEntry) {
      if (heroCard) heroCard.classList.add('dismissed');
      ask(deepEntry.question);
    } else if (qTrim && (tryFastPath(qTrim) || (!isEmbedPage && /^\/tools?$/i.test(qTrim)) || (isEmbedPage && !qTrim.startsWith('/')))) {
      if (heroCard) heroCard.classList.add('dismissed');
      ask(qTrim);
    } else if (!qTrim && !isEmbedPage) {
      try {
        const saved = JSON.parse(sessionStorage.getItem(SESSION_KEY) || '[]');
        const turns = Array.isArray(saved) ? saved.filter(t => t && t.q && t.a) : [];
        if (turns.length) {
          // Answers saved in the other language are asked again in this one; the rest is shown as it was.
          if (turns.some(t => t.lang && t.lang !== curLang())) {
            await replayInLanguage(turns);
          } else {
            enterChatMode();
            for (const turn of turns) renderSavedTurn(turn);
            saveSession(); // a session saved before questions were masked is written again, masked
            chatLang = (turns.find(t => t.lang) || {}).lang || curLang();
            requestAnimationFrame(() => scrollTurnToStart(lastUserRow));
          }
        }
      } catch (_) {}
    }

    // Power-user keyboard ergonomics:
    // 1) Type-anywhere autofocus on zero-state
    // 2) Cmd/Ctrl+Shift+C copies latest answer as clean Markdown
    if ('serviceWorker' in navigator && (location.protocol === 'https:' || location.hostname === '127.0.0.1' || location.hostname === 'localhost')) {
      const regSw = () => navigator.serviceWorker.register(BASE + 'sw.js').catch(() => {});
      if (document.readyState === 'complete') regSw();
      else window.addEventListener('load', regSw, { once: true });
    }
    document.addEventListener('keydown', (e) => {
      if ((e.metaKey || e.ctrlKey) && e.shiftKey && e.key.toLowerCase() === 'c') {
        if (sessionTurns.length && navigator.clipboard) {
          e.preventDefault();
          navigator.clipboard.writeText(sessionTurns[sessionTurns.length - 1].a);
        }
        return;
      }
      if (!document.body.classList.contains('is-empty')) return;
      if (e.metaKey || e.ctrlKey || e.altKey || e.key.length !== 1 || e.key === '/') return;
      if (document.querySelector('dialog[open]')) return;
      const tag = (document.activeElement && document.activeElement.tagName || '').toLowerCase();
      if (tag === 'input' || tag === 'textarea' || document.activeElement?.isContentEditable) return;
      inputEl.focus();
    });
  }

  boot();

  // Debug hook: FabGPT.test("question") -> matched entry id (or null).
  window.FabGPT = {
    test: t => { const e = DB && match(t); return e ? e.id : null },
  };
})();

/* @fabgpt-provenance-end | file:app.js | fp:9136776d2ed15f6e | https://chat.fabriziosalmi.com/ */
