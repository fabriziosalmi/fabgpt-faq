/* @fabgpt-provenance | Fabrizio Salmi | https://chat.fabriziosalmi.com/ | https://github.com/fabriziosalmi/fabgpt-faq | file:fabgpt-assistant.js | fp:8fd077e26a476eeb */
/* FabGPT-FAQ - <fabgpt-assistant> Shadow DOM Web Component SDK (fabgpt-assistant.js).
 * Zero external dependencies, 100% air-gapped, built on FabEngine (engine.js) + FabTools (tools.js).
 * Usage:
 *   <script src="tools.js"></script>
 *   <script src="engine.js"></script>
 *   <script src="fabgpt-assistant.js"></script>
 *   <fabgpt-assistant base="./" skin="paper" lang="en" plugins="all"></fabgpt-assistant>
 */
(function (root) {
  'use strict';
  if (typeof customElements === 'undefined' || customElements.get('fabgpt-assistant')) return;

  // el('span', { class: 'x' }, [child, 'text']): attributes in the order given, a string child is a text node.
  function el(tag, attrs, kids) {
    const node = document.createElement(tag);
    for (const name in attrs) node.setAttribute(name, attrs[name]);
    (kids || []).forEach((kid) => { if (kid !== null && kid !== '') node.append(kid); });
    return node;
  }

  // Markdown answer -> DOM nodes, never an HTML string. Spans are found with the expressions, and in
  // the order, they had when they were turned into HTML (code, then bold, then links). Each span keeps
  // its text in place between an opening and a closing marker, as its tags did, so every later
  // expression sees the same characters as before; a span closed across another one is split the way
  // the HTML parser splits it. Paragraphs come out as the parser built them from <p>...</p>: a code
  // block closes the paragraph it sits in, what follows it stays outside any paragraph, and the stray
  // </p> leaves an empty one.
  const MARK = /\uE002(\d+)\uE003|\uE004(\d+)\uE005/g;
  const BLOCK = /\uE000(\d+)\uE001/;

  function renderMiniMd(md) {
    let text = String(md || '');
    const blocks = [];
    const tokens = [];
    const wrap = (token, inner) => {
      const id = tokens.push(token) - 1;
      return '\uE002' + id + '\uE003' + inner + '\uE004' + id + '\uE005';
    };
    // What a link target held was markup by then: the tags of the spans inside it.
    const asMarkup = (raw) => raw.replace(MARK, (_, opened, closed) => (
      opened !== undefined ? '<' + tokens[+opened].tag + '>' : '</' + tokens[+closed].tag + '>'
    ));
    const spans = (raw, into) => {
      const stacks = [{ node: into }];
      let pendings = [];
      const open = (index) => {
        const token = tokens[index];
        const node = el(token.tag, token.attrs || null);
        stacks[stacks.length - 1].node.append(node);
        stacks.push({ index: index, node: node });
      };
      const reopen = () => {
        pendings.forEach(open);
        pendings = [];
      };
      const put = (nodes) => {
        if (!nodes.length) return;
        reopen();
        const top = stacks[stacks.length - 1].node;
        nodes.forEach((node) => top.append(node));
      };
      const lines = (chunk) => {
        const parts = [];
        chunk.replace(/\n- /g, '\n• ').split('\n').forEach((part, index) => {
          if (index) parts.push(el('br'));
          if (part) parts.push(part);
        });
        return parts;
      };
      const close = (index) => {
        let depth = -1;
        for (let level = stacks.length - 1; level > 0 && depth < 0; level--) {
          if (stacks[level].index === index) depth = level;
        }
        if (depth > 0) {
          pendings = stacks.splice(depth).slice(1).map((entry) => entry.index).concat(pendings);
        } else {
          pendings = pendings.filter((other) => other !== index);
        }
      };
      let last = 0;
      raw.replace(MARK, (match, opened, closed, at) => {
        put(lines(raw.slice(last, at)));
        if (opened !== undefined) {
          reopen();
          open(+opened);
        } else {
          close(+closed);
        }
        last = at + match.length;
        return match;
      });
      put(lines(raw.slice(last)));
      return into;
    };
    text = text.replace(/```([a-z0-9_-]*)\n([\s\S]*?)```/gi, (_, lang, code) => {
      blocks.push(code.trim());
      return '\uE000' + (blocks.length - 1) + '\uE001';
    });
    text = text
      .replace(/`([^`\n]+)`/g, (_, inner) => wrap({ tag: 'code' }, inner))
      .replace(/\*\*([^*\n]+)\*\*/g, (_, inner) => wrap({ tag: 'strong' }, inner))
      .replace(/\[([^\]]+)\]\((https?:\/\/[^)]+)\)/g, (_, inner, href) => (
        wrap({ tag: 'a', attrs: { href: asMarkup(href), target: '_blank', rel: 'noopener noreferrer' } }, inner)
      ));
    const out = document.createDocumentFragment();
    text.split(/\n\n+/).forEach((para) => {
      const pieces = para.split(BLOCK);
      out.append(spans(pieces[0], el('p')));
      for (let index = 1; index < pieces.length; index += 2) {
        out.append(el('pre', null, [el('code', null, [blocks[+pieces[index]]])]));
        out.append(spans(pieces[index + 1], document.createDocumentFragment()));
      }
      if (pieces.length > 1) out.append(el('p'));
    });
    out.normalize();
    return out;
  }

  var STYLES = [
    ':host{display:block;font-family:-apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,sans-serif;color-scheme:light dark}',
    '.wrap{border:1px solid var(--fab-border,#e5e4df);border-radius:14px;background:var(--fab-bg,#f8f7f4);color:var(--fab-text,#171717);overflow:hidden;display:flex;flex-direction:column;height:var(--fab-height,440px);box-shadow:0 4px 18px rgba(0,0,0,.05)}',
    '.wrap[data-skin="obsidian"]{--fab-bg:#0d0f13;--fab-surface:#14171d;--fab-border:#252a34;--fab-text:#eceef2;--fab-muted:#949ba8;--fab-code:#1b2029;--fab-accent:#10a37f}',
    '.wrap[data-skin="eink"]{--fab-bg:#f4f3ee;--fab-surface:#f4f3ee;--fab-border:#1a1a1a;--fab-text:#111;--fab-muted:#444;--fab-code:#eae8e0;--fab-accent:#111}',
    '.wrap[data-skin="paper"]{--fab-bg:#f8f7f4;--fab-surface:#ffffff;--fab-border:#e5e4df;--fab-text:#171717;--fab-muted:#666560;--fab-code:#efeee9;--fab-accent:#10a37f}',
    '.hd{display:flex;align-items:center;justify-content:space-between;padding:10px 14px;border-bottom:1px solid var(--fab-border);background:var(--fab-surface);font-size:13px;font-weight:600}',
    '.hd-l{display:flex;align-items:center;gap:8px}',
    '.dot{width:20px;height:20px;border-radius:6px;background:var(--fab-accent);color:#fff;display:inline-flex;align-items:center;justify-content:center;font-size:11px;font-weight:700}',
    '.badge{font-size:11px;font-weight:500;color:var(--fab-muted);border:1px solid var(--fab-border);border-radius:999px;padding:1px 7px}',
    '.clr{background:transparent;border:1px solid var(--fab-border);color:var(--fab-muted);border-radius:7px;padding:3px 8px;font-size:11.5px;cursor:pointer}',
    '.clr:hover{color:var(--fab-text);border-color:var(--fab-accent)}',
    '.log{flex:1;overflow-y:auto;padding:14px;display:flex;flex-direction:column;gap:10px;font-size:13.5px;line-height:1.55}',
    '.empty{color:var(--fab-muted);font-size:13px;margin:auto;text-align:center;max-width:320px}',
    '.msg-u{align-self:flex-end;background:var(--fab-code);padding:7px 12px;border-radius:12px;max-width:85%;font-size:13px}',
    '.msg-b{align-self:flex-start;background:var(--fab-surface);border:1px solid var(--fab-border);padding:10px 12px;border-radius:12px;max-width:95%}',
    '.msg-b .meta{font-size:11px;color:var(--fab-accent);font-weight:600;margin-bottom:4px}',
    '.msg-b p{margin:0 0 8px}.msg-b p:last-child{margin-bottom:0}',
    '.msg-b code{background:var(--fab-code);padding:1px 4px;border-radius:4px;font-family:ui-monospace,SFMono-Regular,Menlo,monospace;font-size:.88em}',
    '.msg-b pre{background:var(--fab-code);padding:8px 10px;border-radius:8px;overflow-x:auto;margin:6px 0}',
    '.msg-b a{color:var(--fab-accent);text-decoration:underline}',
    '.fm{display:flex;gap:8px;padding:10px;border-top:1px solid var(--fab-border);background:var(--fab-surface)}',
    '.fm input{flex:1;min-width:0;border:1px solid var(--fab-border);border-radius:9px;padding:8px 10px;font-size:13.5px;background:var(--fab-bg);color:var(--fab-text);outline:none}',
    '.fm input:focus{border-color:var(--fab-accent)}',
    '.fm button{border:none;border-radius:9px;padding:0 14px;background:var(--fab-accent);color:#fff;font-weight:600;font-size:13px;cursor:pointer}'
  ].join('\n');

  var VERSION = '1.0.0';

  class FabGPTAssistant extends HTMLElement {
    static get VERSION() { return VERSION; }
    get version() { return VERSION; }
    static get observedAttributes() {
      return ['skin', 'lang', 'placeholder', 'title', 'base', 'pack', 'plugins'];
    }

    constructor() {
      super();
      this._shadow = this.attachShadow({ mode: 'open' });
      this._engine = (typeof FabEngine !== 'undefined') ? FabEngine.create() : null;
      this._db = null;
      this._enPack = null;
      this._ports = {};
      this._guard = null;
      this._guardFailed = false;
      this._loaded = false;
      this._bootPromise = null;
      this._injAttempts = 0;
      this._renderShell();
    }

    connectedCallback() {
      this._syncAttrs();
      this._boot();
    }

    attributeChangedCallback() {
      this._syncAttrs();
    }

    _baseUrl() {
      var b = this.getAttribute('base') || './';
      return b.endsWith('/') ? b : (b + '/');
    }

    _skin() {
      var s = this.getAttribute('skin') || 'paper';
      return (s === 'obsidian' || s === 'eink') ? s : 'paper';
    }

    _lang() {
      return (this.getAttribute('lang') || 'it').toLowerCase() === 'en' ? 'en' : 'it';
    }

    _renderShell() {
      this._shadow.replaceChildren(
        el('style', null, [STYLES]),
        el('div', { class: 'wrap', 'data-skin': 'paper' }, [
          el('div', { class: 'hd' }, [
            el('div', { class: 'hd-l' }, [
              el('span', { class: 'dot' }, ['F']),
              el('span', { class: 'hd-t' }, ['FabGPT']),
              el('span', { class: 'badge' }, ['air-gapped · <1ms'])]),
            el('button', { type: 'button', class: 'clr' }, ['Reset'])]),
          el('div', { class: 'log', part: 'log' }, [el('div', { class: 'empty' })]),
          el('form', { class: 'fm', autocomplete: 'off' }, [
            el('input', { type: 'text', spellcheck: 'false', 'aria-label': 'Ask FabGPT' }),
            el('button', { type: 'submit' }, ['Go'])])]));
      this._wrap = this._shadow.querySelector('.wrap');
      this._log = this._shadow.querySelector('.log');
      this._empty = this._shadow.querySelector('.empty');
      this._titleEl = this._shadow.querySelector('.hd-t');
      this._input = this._shadow.querySelector('.fm input');
      this._btn = this._shadow.querySelector('.fm button');
      this._shadow.querySelector('.clr').addEventListener('click', () => this.clear());
      this._shadow.querySelector('.fm').addEventListener('submit', (e) => {
        e.preventDefault();
        var q = this._input.value.trim();
        if (!q) return;
        this._input.value = '';
        this.ask(q);
      });
    }

    _syncAttrs() {
      if (!this._wrap) return;
      var lang = this._lang();
      this._wrap.dataset.skin = this._skin();
      this._titleEl.textContent = this.getAttribute('title') || 'FabGPT';
      this._input.placeholder = this.getAttribute('placeholder') ||
        (lang === 'en' ? 'Ask or paste: 10.0.0.0/22, cron, what is a waf?' : 'Chiedi o incolla: 10.0.0.0/22, cron, WAF...');
      this._btn.textContent = lang === 'en' ? 'Ask' : 'Invia';
      if (this._empty) {
        this._empty.textContent = lang === 'en'
          ? 'Deterministic air-gapped assistant. Zero LLM, zero external calls.'
          : 'Assistente deterministico air-gapped. Zero LLM, zero chiamate esterne.';
      }
    }

    async _boot() {
      if (this._loaded) return;
      if (this._bootPromise) return this._bootPromise;
      var base = this._baseUrl();
      var packUrl = this.getAttribute('pack');
      var mkOpts = function () {
        return (typeof AbortSignal !== 'undefined' && typeof AbortSignal.timeout === 'function')
          ? { signal: AbortSignal.timeout(10000) }
          : {};
      };
      var fetchOpt = function (url) {
        return fetch(url, mkOpts()).then(function (r) { return r.ok ? r.json() : null; }).catch(function () { return null; });
      };
      var fetchReq = function (url) {
        return fetch(url, mkOpts()).then(function (r) {
          if (!r.ok) throw new Error(url + ' HTTP ' + r.status);
          return r.json();
        });
      };
      this._bootPromise = (async () => {
        try {
          var res = await Promise.all([
            fetchReq(packUrl || (base + 'faq-index.json')),
            fetchOpt(base + 'ports.json'),
            fetchOpt(base + 'faq-en.json'),
            fetchReq(base + 'guard.json'),
          ]);
          this._db = res[0];
          this._ports = (res[1] && res[1].ports) || {};
          this._enPack = (res[2] && res[2].entries) || {};
          var g = res[3];
          this._guard = (g && Array.isArray(g.phrases) && g.phrases.length)
            ? { id: 'guard/rifiuto', question: 'rifiuto', keywords: g.phrases, answers: [g.refusal], suggest: [], kind: 'guard' }
            : null;
          this._guardFailed = !this._guard;
          if (this._engine && this._db) {
            this._engine.setData({
              db: this._db,
              ports: this._ports,
              guard: this._guard,
              tools: typeof FabTools !== 'undefined' ? FabTools : null,
            });
          }
          if (this._db && !this._guardFailed) {
            this._loaded = true;
          }
        } catch (err) {
          this._bootPromise = null;
          this._guardFailed = !this._guard;
          console.error('[fabgpt-assistant] boot failed:', err);
          if (this._empty) {
            this._empty.textContent = this._lang() === 'en'
              ? 'Unable to load assistant data. Retry in a moment.'
              : 'Impossibile caricare i dati dell\'assistente. Riprova tra poco.';
          }
        }
      })();
      return this._bootPromise;
    }

    _pluginAllowed(kind) {
      var attr = (this.getAttribute('plugins') || 'all').trim();
      if (!attr || attr === 'all') return true;
      var allow = attr.toLowerCase().split(',').map(s => s.trim()).filter(Boolean);
      if (allow.indexOf(kind) !== -1) return true;
      if (typeof FabTools !== 'undefined' && FabTools.listPlugins) {
        var pl = FabTools.listPlugins().find(p => p.id === kind);
        if (pl && allow.indexOf(pl.category) !== -1) return true;
      }
      return false;
    }

    setSkin(skin) { this.setAttribute('skin', skin); }
    setLang(lang) { this.setAttribute('lang', lang); }

    clear() {
      this._injAttempts = 0;
      if (this._engine) this._engine.resetCtx();
      this._log.replaceChildren(el('div', { class: 'empty' }));
      this._empty = this._log.querySelector('.empty');
      this._syncAttrs();
    }

    async ask(question) {
      var q = String(question || '').trim();
      if (!q) return null;
      if (!this._loaded) await this._boot();
      if (this._empty) { this._empty.remove(); this._empty = null; }

      var uEl = document.createElement('div');
      uEl.className = 'msg-u';
      uEl.textContent = q;
      this._log.appendChild(uEl);

      var lang = this._lang();
      var reqLang = (typeof FabTools !== 'undefined' && FabTools.detectLang) ? FabTools.detectLang(q) : lang;
      var wantEn = lang === 'en' || reqLang === 'en';
      var layer = 'none', answer = '', entryId = null, kind = null;

      if (this._guardFailed) {
        layer = 'Guard · Fail-closed';
        answer = wantEn
          ? 'Refusal guard (`guard.json`) is unavailable. Answers are paused fail-closed.'
          : 'Guardia di rifiuto (`guard.json`) non disponibile. Le risposte restano bloccate fail-closed.';
      }

      if (!answer && typeof FabTools !== 'undefined') {
        var fp = FabTools.detect(q, { ports: this._ports, injAttempts: this._injAttempts, lang: wantEn ? 'en' : 'it' });
        if (fp && this._pluginAllowed(fp.kind)) {
          if (fp.kind === 'ai_guard') this._injAttempts += 1;
          layer = fp.kind === 'ai_guard' ? ('Prompt Injection Guard · ' + (fp.owasp || 'OWASP LLM01')) : 'Deterministic tool · <1ms';
          answer = fp.answer;
          kind = fp.kind;
        }
      }

      if (!answer && this._engine && this._db) {
        var entry = this._engine.match(q);
        if (!entry || !this._engine.isConfident(entry, q)) {
          var again = this._engine.respell(q);
          var e2 = again && this._engine.match(again);
          if (e2 && this._engine.isConfident(e2, again)) { entry = e2; q = again; }
        }
        if (entry && !this._engine.isConfident(entry, q)) {
          var cands = (entry.slug || entry.kind === 'command') ? this._engine.candidates(entry, q, 3) : [];
          if (cands.length) {
            layer = wantEn ? 'Not sure' : 'Non sicuro';
            answer = (wantEn ? 'No answer I can stand behind. Closest entries:\n\n' : 'Non ho una risposta sicura. Le voci più vicine:\n\n') +
              cands.map(c => '- [' + c.question + '](q/' + c.slug + '/)').join('\n');
          }
          entry = null;
        }
        if (entry) {
          entryId = entry.id;
          if (wantEn && this._enPack && this._enPack[entry.id]) {
            layer = 'Runbook · EN';
            answer = this._enPack[entry.id].answer;
          } else {
            if (!entry.answers && entry.vertical) {
              try {
                var ch = await fetch(this._baseUrl() + 'chunks/faq-' + entry.vertical + '.json').then(r => r.ok ? r.json() : null);
                if (ch && ch[entry.id]) entry.answers = ch[entry.id];
              } catch (_) {}
            }
            layer = entry.slug ? 'Runbook' : 'FabGPT';
            answer = (entry.answers && entry.answers[0]) || entry.question;
          }
          if (entry.slug) this._engine.setCtx(entry);
        }
      }

      if (!answer) {
        layer = 'Fallback';
        answer = wantEn
          ? 'No entry for this query. Try 2-3 technical keywords (WAF, Proxmox, CertMate, SSH) or paste a CIDR/cron/JWT.'
          : 'Nessuna voce per questa richiesta. Prova con 2-3 parole chiave tecniche (WAF, Proxmox, CertMate, SSH) o incolla un CIDR/cron/JWT.';
      }

      var bEl = document.createElement('div');
      bEl.className = 'msg-b';
      bEl.append(el('div', { class: 'meta' }, [layer]), renderMiniMd(answer));
      this._log.appendChild(bEl);
      this._log.scrollTop = this._log.scrollHeight;

      var detail = { q: q, layer: layer, answer: answer, entryId: entryId, kind: kind };
      this.dispatchEvent(new CustomEvent('fabgpt:answer', { detail: detail, bubbles: true, composed: true }));
      return detail;
    }
  }

  customElements.define('fabgpt-assistant', FabGPTAssistant);
  root.FabGPTAssistant = FabGPTAssistant;
})(typeof self !== 'undefined' ? self : this);

/* @fabgpt-provenance-end | file:fabgpt-assistant.js | fp:8fd077e26a476eeb | https://chat.fabriziosalmi.com/ */
