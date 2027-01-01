/* @fabgpt-provenance | Fabrizio Salmi | https://chat.fabriziosalmi.com/ | https://github.com/fabriziosalmi/fabgpt-faq | file:pdf-export.js | fp:3a727601860f7b92 */
/* FabGPT-FAQ: Lazy-loaded client-side Typst WASM PDF and .typ exporter (Enterprise v2).
 * Zero bytes of WASM or fonts are fetched on page load; assets load strictly on first PDF click.
 */
(() => {
  'use strict';

  const BRAND = {
    name: 'FabGPT',
    domain: 'chat.fabriziosalmi.com',
    engineVersion: 'v1.9.0',
    classification: 'AIR-GAPPED',
    paper: 'a4',
    accents: {
      security: '#b91c1c',
      proxmox: '#0f766e',
      cloudflare: '#c2410c',
      ai: '#4338ca',
      tools: '#1d4ed8',
      creative: '#7e22ce',
      meta: '#334155',
      default: '#0f766e',
      danger: '#dc2626',
      caution: '#d97706',
      safe: '#15803d',
    },
  };

  const FONT_FILES = [
    'Inter-Regular.ttf',
    'Inter-SemiBold.ttf',
    'Inter-Bold.ttf',
    'Inter-Italic.ttf',
    'JetBrainsMono-Regular.ttf',
    'JetBrainsMono-Bold.ttf',
  ];

  const ICONS = {
    book: '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" width="12" height="12" fill="none" stroke="CURRENT" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M4 19.5A2.5 2.5 0 0 1 6.5 17H20"/><path d="M6.5 2H20v20H6.5A2.5 2.5 0 0 1 4 19.5v-15A2.5 2.5 0 0 1 6.5 2z"/></svg>',
    shield: '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" width="12" height="12" fill="none" stroke="CURRENT" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z"/></svg>',
    chat: '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" width="12" height="12" fill="none" stroke="CURRENT" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z"/></svg>',
    alertTri: '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" width="11" height="11" fill="none" stroke="CURRENT" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M10.29 3.86L1.82 18a2 2 0 0 0 1.71 3h16.94a2 2 0 0 0 1.71-3L13.71 3.86a2 2 0 0 0-3.42 0z"/><line x1="12" y1="9" x2="12" y2="13"/><line x1="12" y1="17" x2="12.01" y2="17"/></svg>',
    checkCircle: '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" width="11" height="11" fill="none" stroke="CURRENT" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M22 11.08V12a10 10 0 1 1-5.93-9.14"/><polyline points="22 4 12 14.01 9 11.01"/></svg>',
    terminal: '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" width="12" height="12" fill="none" stroke="CURRENT" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><polyline points="4 17 10 11 4 5"/><line x1="12" y1="19" x2="20" y2="19"/></svg>',
    compass: '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" width="12" height="12" fill="none" stroke="CURRENT" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="10"/><polygon points="16.24 7.76 14.12 14.12 7.76 16.24 9.88 9.88 16.24 7.76"/></svg>',
  };

  function iconSvg(name, color) {
    return (ICONS[name] || ICONS.book).replace(/CURRENT/g, color);
  }

  function getBase() {
    const b = document.documentElement.getAttribute('data-base');
    if (b !== null) return b;
    return '';
  }

  function getLang() {
    const l = (document.documentElement.lang || 'it').toLowerCase();
    return l.startsWith('en') ? 'en' : 'it';
  }

  function esc(s) {
    return String(s || '').replace(/([\\#*_$@`<>\[\]])/g, '\\$1');
  }

  function cleanTypo(s) {
    return String(s || '')
      .replace(/(\d+)\s*(%|s\b|ms\b|MB\b|GB\b|KB\b)/g, '$1~$2');
  }

  function slugify(s) {
    return String(s || 'fabgpt-export')
      .toLowerCase()
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '')
      .slice(0, 64) || 'fabgpt-export';
  }

  function formatDateHuman(d, lang) {
    const monthsIt = ['Gen', 'Feb', 'Mar', 'Apr', 'Mag', 'Giu', 'Lug', 'Ago', 'Set', 'Ott', 'Nov', 'Dic'];
    const monthsEn = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
    const m = (lang === 'en' ? monthsEn : monthsIt)[d.getUTCMonth()];
    const day = String(d.getUTCDate()).padStart(2, '0');
    const hh = String(d.getUTCHours()).padStart(2, '0');
    const mm = String(d.getUTCMinutes()).padStart(2, '0');
    return `${day} ${m} ${d.getUTCFullYear()} · ${hh}:${mm} UTC`;
  }

  async function sha256Hex(text) {
    const data = new TextEncoder().encode(String(text || ''));
    if (window.crypto && window.crypto.subtle) {
      const hash = await window.crypto.subtle.digest('SHA-256', data);
      return Array.from(new Uint8Array(hash)).map((b) => b.toString(16).padStart(2, '0')).join('');
    }
    // Lightweight deterministic FNV-1a fallback on insecure origins without SubtleCrypto
    let h1 = 0x811c9dc5;
    let h2 = 0x01000193;
    for (let i = 0; i < data.length; i++) {
      h1 ^= data[i];
      h1 = Math.imul(h1, 0x01000193);
      h2 ^= data[i] + i;
      h2 = Math.imul(h2, 0x85ebca6b);
    }
    return ((h1 >>> 0).toString(16).padStart(8, '0') + (h2 >>> 0).toString(16).padStart(8, '0')).repeat(4);
  }

  function formatHashShort(hex) {
    return `${hex.slice(0, 8)}...${hex.slice(-8)}`;
  }

  function formatHashGrouped(hex) {
    return (hex.match(/.{1,8}/g) || [hex]).join(' ');
  }

  // Convert a DOM node tree (rendered answer / tool output) into clean Typst markup
  function inlineDomToTypst(node, refs) {
    if (!node) return '';
    if (node.nodeType === 3) {
      return esc(cleanTypo(node.nodeValue || '')).replace(/\\~/g, '~');
    }
    if (node.nodeType !== 1) return '';
    const tag = node.tagName.toLowerCase();
    if (tag === 'button' || node.classList.contains('copy-code-btn') || node.classList.contains('copy-diagram-btn') || node.classList.contains('code-expand-btn')) {
      return '';
    }
    if (tag === 'code') {
      const raw = (node.textContent || '').replace(/\\/g, '\\\\').replace(/"/g, '\\"');
      return `#box(fill: rgb("#f1f5f9"), stroke: 0.4pt + rgb("#e2e8f0"), inset: (x: 3pt, y: 1.2pt), outset: (y: 1pt), radius: 2pt)[#raw("${raw}")]`;
    }
    if (tag === 'strong' || tag === 'b') {
      const inner = Array.from(node.childNodes).map((c) => inlineDomToTypst(c, refs)).join('');
      return inner ? `*${inner}*` : '';
    }
    if (tag === 'em' || tag === 'i') {
      const inner = Array.from(node.childNodes).map((c) => inlineDomToTypst(c, refs)).join('');
      return inner ? `_${inner}_` : '';
    }
    if (tag === 'br') return ' \\\n';
    if (tag === 'a') {
      const label = (node.textContent || '').trim();
      const rawHref = node.getAttribute('href') || '';
      if (!label) return '';
      let url = rawHref;
      try {
        url = new URL(rawHref, window.location.href).href;
      } catch (_) {}
      if (!/^https?:\/\//i.test(url)) return esc(label);
      if (refs) {
        let refNum = refs.findIndex((r) => r.url === url) + 1;
        if (refNum === 0) {
          refs.push({ label, url });
          refNum = refs.length;
        }
        return `#link("${url.replace(/"/g, '%22')}")[#underline(stroke: 0.5pt + rgb("#94a3b8"), offset: 1.8pt)[${esc(label)}]]#super[#text(size: 6.5pt, weight: "semibold", fill: rgb("#475569"), number-width: "tabular")[\\[${refNum}\\]]]`;
      }
      return `#link("${url.replace(/"/g, '%22')}")[${esc(label)}]`;
    }
    return Array.from(node.childNodes).map((c) => inlineDomToTypst(c, refs)).join('');
  }

  function blockDomToTypst(container, { refs, shadows, lang }) {
    if (!container) return '';
    const out = [];
    const linesWord = lang === 'en' ? 'lines' : 'righe';
    let diagIdx = 0;

    function walk(el) {
      for (const child of Array.from(el.children)) {
        const tag = child.tagName.toLowerCase();
        // The line under an answer is for the screen; on paper only its third-party source is worth keeping.
        if (child.classList.contains('turn-line')) {
          const src = child.querySelector('a.ref3p-link');
          const label = src && src.querySelector('.ref3p-lbl');
          if (label) {
            const a = document.createElement('a');
            a.href = src.href;
            a.textContent = label.textContent;
            out.push(`${lang === 'en' ? 'Third party' : 'Terze parti'}: ${inlineDomToTypst(a, refs)}\n`);
          }
          continue;
        }
        if (
          child.classList.contains('tool-out-actions') ||
          child.classList.contains('msg-actions') ||
          child.classList.contains('chips') ||
          child.classList.contains('qa-actions') ||
          child.matches('.code-fold > summary') ||
          child.classList.contains('next-choices') ||
          child.hidden
        ) {
          continue;
        }

        if (tag === 'h2' || tag === 'h3' || tag === 'h4') {
          const level = tag === 'h2' ? '==' : '===';
          const txt = inlineDomToTypst(child, null).trim();
          if (txt) out.push(`${level} ${txt}`);
          continue;
        }

        if (tag === 'p') {
          const txt = inlineDomToTypst(child, refs).trim();
          if (txt) out.push(txt + '\n');
          continue;
        }

        if (tag === 'ul' || tag === 'ol') {
          const prefix = tag === 'ol' ? '+ ' : '- ';
          for (const li of Array.from(child.children)) {
            if (li.tagName.toLowerCase() !== 'li') continue;
            const txt = inlineDomToTypst(li, refs).trim();
            if (txt) out.push(prefix + txt);
          }
          out.push('');
          continue;
        }

        if (tag === 'pre' || child.classList.contains('code-block')) {
          const codeEl = child.querySelector('code') || child;
          const rawCode = (codeEl.textContent || '').replace(/\r\n/g, '\n').replace(/\n$/, '');
          const cls = (codeEl.className || '') + ' ' + (child.className || '');
          const langMatch = cls.match(/language-([a-z0-9_+-]+)/i);
          const codeLang = langMatch ? langMatch[1].toLowerCase() : 'text';
          const codeLines = rawCode.split('\n');
          const firstComment = codeLines[0]?.match(/^#\s*([\w.\-\/]+)/);
          const fileName = firstComment ? firstComment[1] : (codeLang === 'text' ? 'snippet' : `snippet.${codeLang}`);
          const safeBody = rawCode.replace(/```/g, '`\\`\\`');
          out.push(
            `#code_card("${esc(fileName)}", "${codeLang.toUpperCase()}", "${codeLines.length} ${linesWord}")[\n\`\`\`${codeLang}\n${safeBody}\n\`\`\`\n]\n`
          );
          continue;
        }

        if (tag === 'table') {
          const rows = Array.from(child.querySelectorAll('tr'));
          if (!rows.length) continue;
          const colCount = Math.max(...rows.map((r) => r.children.length), 1);
          const colSpec = Array(colCount).fill('auto').map((_, i) => (i === colCount - 1 ? '1fr' : 'auto')).join(', ');
          const thRow = rows[0].querySelectorAll('th').length ? rows[0] : null;
          const bodyRows = thRow ? rows.slice(1) : rows;
          const parts = [];
          if (thRow) {
            const cells = Array.from(thRow.children).map((c) => `text(size: 7.6pt, weight: "bold")[${inlineDomToTypst(c, null).trim()}]`);
            parts.push(`table.header(${cells.join(', ')}),`);
          }
          for (const r of bodyRows) {
            const cells = Array.from(r.children).map((c) => `[${inlineDomToTypst(c, refs).trim()}]`);
            while (cells.length < colCount) cells.push('[]');
            parts.push(cells.join(', ') + ',');
          }
          const breakable = bodyRows.length <= 8 ? 'false' : 'true';
          out.push(
            `#block(breakable: ${breakable})[\n  #table(\n    columns: (${colSpec}),\n    inset: (x: 6pt, y: 4.5pt),\n    align: left,\n    fill: (_, y) => if y == 0 { rgb("#f1f5f9") } else if calc.odd(y) { white } else { rgb("#fafbfc") },\n    stroke: 0.45pt + border_c,\n    ${parts.join('\n    ')}\n  )\n]\n`
          );
          continue;
        }

        if (child.classList.contains('diagram') || tag === 'figure') {
          const svg = child.querySelector('svg:not(.copy-diagram-btn svg)');
          if (svg && shadows) {
            const clone = svg.cloneNode(true);
            if (!clone.getAttribute('xmlns')) clone.setAttribute('xmlns', 'http://www.w3.org/2000/svg');
            const pathKey = `/diag-${diagIdx++}.svg`;
            shadows[pathKey] = clone.outerHTML;
            const cap = child.querySelector('figcaption');
            out.push(`#block(breakable: false)[#image("${pathKey}", width: 100%)${cap ? `\n#align(center)[#text(size: 7.4pt, style: "italic", fill: ink_subtle)[${esc(cap.textContent.trim())}]]` : ''}]\n`);
            continue;
          }
        }

        if (tag === 'blockquote') {
          const txt = inlineDomToTypst(child, refs).trim();
          if (txt) {
            out.push(`#block(breakable: false, width: 100%, fill: surface, stroke: (left: 2.5pt + accent, rest: 0.45pt + border_c), radius: (right: 4pt, left: 0pt), inset: (x: 9pt, y: 6pt))[${txt}]\n`);
          }
          continue;
        }

        if (child.children && child.children.length > 0) {
          walk(child);
        } else {
          const txt = inlineDomToTypst(child, refs).trim();
          if (txt) out.push(txt + '\n');
        }
      }
    }

    walk(container);
    return out.join('\n');
  }

  function designPreamble({ accent, docTitle, docId, docLabel, lang, marginX = '18mm', bodySize = '9.2pt' }) {
    const pageWord = lang === 'en' ? 'Page' : 'Pagina';
    const ofWord = lang === 'en' ? 'of' : 'di';
    return `
#set document(title: "${esc(docTitle)}", author: "${BRAND.name} (${BRAND.domain})")

#let accent = rgb("${accent}")
#let ink = rgb("#1e293b")
#let ink_strong = rgb("#0f172a")
#let ink_muted = rgb("#475569")
#let ink_subtle = rgb("#64748b")
#let border_c = rgb("#e2e8f0")
#let surface = rgb("#f8fafc")

#set page(
  paper: "${BRAND.paper}",
  margin: (x: ${marginX}, top: 15mm, bottom: 18mm),
  header: context [
    #if counter(page).get().first() > 1 [
      #grid(
        columns: (1fr, auto),
        text(size: 7.2pt, weight: "semibold", fill: ink_subtle, tracking: 0.6pt)[${esc(docLabel)}],
        text(size: 7.2pt, fill: ink_subtle)[${BRAND.domain}]
      )
      #v(-4pt)
      #line(length: 100%, stroke: 0.5pt + border_c)
    ]
  ],
  footer: context [
    #line(length: 100%, stroke: 0.5pt + border_c)
    #v(3pt)
    #grid(
      columns: (1fr, auto, 1fr),
      align: (left, center, right),
      text(size: 7.2pt, fill: ink_subtle)[${esc(docId)}],
      text(size: 6.8pt, weight: "semibold", fill: ink_subtle, tracking: 0.6pt)[${BRAND.classification}],
      text(size: 7.2pt, weight: "medium", fill: ink_muted, number-width: "tabular")[${pageWord} #counter(page).display((p, t) => [#p ${ofWord} #t], both: true)]
    )
  ]
)

#set text(font: "Inter", size: ${bodySize}, fill: ink, lang: "${lang}")
#set par(leading: 0.72em, spacing: 9.5pt)
#show raw: set text(font: "JetBrains Mono", size: 7.9pt)
#show link: set text(fill: rgb("#1e40af"))
#show heading: set block(sticky: true, above: 13pt, below: 5pt)
#show heading.where(level: 2): it => [#text(size: 10.2pt, weight: "bold", fill: ink_strong)[#it.body]]
#show heading.where(level: 3): it => [#text(size: 9.3pt, weight: "bold", fill: ink)[#it.body]]

#let pill(bg, fg, body) = box(
  fill: bg,
  inset: (x: 5.5pt, y: 2.2pt),
  radius: 3pt,
  text(size: 6.8pt, weight: "bold", fill: fg, tracking: 0.5pt)[#body]
)

#let icon_pill(bg, fg, icon_path, label) = box(
  fill: bg,
  inset: (x: 5.5pt, y: 2.2pt),
  radius: 3pt,
  stack(dir: ltr, spacing: 3.5pt,
    move(dy: 0.8pt, image(icon_path, width: 7.5pt)),
    text(size: 6.8pt, weight: "bold", fill: fg, tracking: 0.5pt)[#label]
  )
)

#let header_card(body) = block(
  width: 100%,
  clip: true,
  radius: 5pt,
  fill: surface,
  stroke: 0.6pt + border_c,
)[
  #block(width: 100%, height: 3pt, fill: accent, below: 0pt)[]
  #pad(x: 14pt, y: 10pt)[#body]
]

#let code_card(filename, lang_label, meta_right, body) = block(
  breakable: false,
  width: 100%,
  clip: true,
  radius: 4pt,
  fill: white,
  stroke: 0.6pt + border_c,
)[
  #block(
    width: 100%,
    fill: surface,
    stroke: (bottom: 0.5pt + border_c),
    inset: (x: 9pt, y: 4.5pt),
    below: 0pt,
  )[
    #grid(
      columns: (1fr, auto),
      align: horizon,
      text(font: "JetBrains Mono", size: 7.4pt, weight: "semibold", fill: ink)[#filename],
      text(size: 6.8pt, weight: "semibold", fill: ink_subtle, tracking: 0.4pt, number-width: "tabular")[#lang_label  ·  #meta_right]
    )
  ]
  #pad(x: 9pt, y: 7pt)[#body]
]

#let colophon(text_body) = block(
  breakable: false,
  width: 100%,
  fill: surface,
  stroke: 0.5pt + border_c,
  radius: 4pt,
  inset: (x: 10pt, y: 6.5pt),
)[
  #text(size: 7pt, fill: ink_muted, number-width: "tabular")[#text_body]
]
`;
  }

  // ============================================================================
  // Builder 1: Verified Runbook (/q/ and /en/q/)
  // ============================================================================
  async function buildRunbookFromDom() {
    const lang = getLang();
    const title = (document.getElementById('page-question')?.innerText || document.title || 'Runbook').trim();
    const answerEl = document.getElementById('page-answer');
    const vertical = (document.querySelector('.page-meta-badge.vert span')?.textContent || 'infra').trim();
    const canonical = document.querySelector('link[rel="canonical"]')?.href || window.location.href;
    const slug = slugify(title);
    const vKey = vertical.toLowerCase();
    const accent = BRAND.accents[vKey] || BRAND.accents.default;
    const now = new Date();
    const tsHuman = formatDateHuman(now, lang);
    const tsIso = now.toISOString().replace(/\.\d+Z$/, 'Z');
    const sha = await sha256Hex(title + '\n' + (answerEl?.innerText || ''));

    const refs = [];
    const shadows = {
      '/icon-book.svg': iconSvg('book', '#115e59'),
    };
    const bodyTyp = blockDomToTypst(answerEl, { refs, shadows, lang });

    const refBlock = refs.length
      ? `#v(4pt)\n#colophon[\n  *${lang === 'en' ? 'References (Print-Aware)' : 'Riferimenti (Print-Aware)'}:* ${refs
          .map((r, i) => `*[${i + 1}]* ${esc(r.label)}: #link("${r.url}")[${esc(r.url.replace(/^https?:\/\//, ''))}]`)
          .join(' · ')}\n]`
      : '';

    const typ = `${designPreamble({
      accent,
      docTitle: title,
      docId: `${BRAND.name} Runbook · ${slug.slice(0, 28)}`,
      docLabel: `RUNBOOK · ${vertical.toUpperCase()}`,
      lang,
      marginX: '20mm',
      bodySize: '9.2pt',
    })}

#place(hide[#heading(level: 1, outlined: true)[${esc(title)}]])

#header_card[
  #grid(
    columns: (1fr, auto),
    align: horizon,
    [
      #icon_pill(rgb("#ccfbf1"), rgb("#115e59"), "/icon-book.svg", "RUNBOOK")
      #h(4pt)
      #pill(rgb("#e2e8f0"), rgb("#334155"), "${esc(vertical.toUpperCase())}")
      #h(4pt)
      #pill(rgb("#e2e8f0"), rgb("#334155"), "${lang.toUpperCase()}")
    ],
    text(size: 7.4pt, fill: ink_subtle, number-width: "tabular")[${tsHuman}]
  )
  #v(5pt)
  #text(size: 13.8pt, weight: "bold", fill: ink_strong)[${esc(title)}]
  #v(3pt)
  #text(size: 7.5pt, fill: ink_muted)[#link("${canonical}")[${esc(canonical.replace(/^https?:\/\//, ''))}]]
]

#v(6pt)

${bodyTyp}

${refBlock}

#v(4pt)
#colophon[
  *${lang === 'en' ? 'Deterministic Provenance' : 'Sigillo di provenienza deterministica'}:* Engine ${BRAND.engineVersion} · Zero-LLM · Air-Gapped · ISO-8601: \`${tsIso}\` · SHA-256: \`${formatHashShort(sha)}\`
]
`;
    return { typ, shadows, filename: `fabgpt-runbook-${slug}` };
  }

  // ============================================================================
  // Builder 2: Technical Audit / Tool Report (/tools/ and /en/tools/)
  // ============================================================================
  async function buildToolReportFromDom() {
    const lang = getLang();
    const h1 = (document.querySelector('main h1')?.innerText || document.title || 'Tool Report').trim();
    const inEl = document.getElementById('tool-in') || document.querySelector('.tool-box textarea, .tool-box input');
    const rawInput = (inEl && typeof inEl.value === 'string' ? inEl.value : '').trim();
    const outEl = document.getElementById('tool-out');
    const outText = (outEl?.innerText || '').trim();
    const canonical = document.querySelector('link[rel="canonical"]')?.href || window.location.href;
    const now = new Date();
    const tsHuman = formatDateHuman(now, lang);
    const tsIso = now.toISOString().replace(/\.\d+Z$/, 'Z');
    const sha = await sha256Hex(rawInput || outText);

    // Detect deterministic verdict from output text
    let verdict = lang === 'en' ? 'COMPUTED' : 'VERIFICATO';
    let accent = BRAND.accents.tools;
    let verdictBg = '#eff6ff';
    let verdictFg = '#1e40af';
    let verdictIcon = '/icon-check.svg';

    if (/\b(DANGEROUS|CRITICAL|FAIL|VULNERABLE|COMPROMISED|UNSAFE|ERROR)\b/i.test(outText)) {
      verdict = 'DANGEROUS';
      accent = BRAND.accents.danger;
      verdictBg = '#fef2f2';
      verdictFg = '#991b1b';
      verdictIcon = '/icon-alert.svg';
    } else if (/\b(CAUTION|WARN|WARNING|MEDIUM|PARTIAL)\b/i.test(outText)) {
      verdict = 'CAUTION';
      accent = BRAND.accents.caution;
      verdictBg = '#fffbeb';
      verdictFg = '#92400e';
      verdictIcon = '/icon-alert.svg';
    } else if (/\b(SAFE|CLEAN|PASS|VALID|OK|GRADE:\s*A\+?)\b/i.test(outText)) {
      verdict = 'SAFE';
      accent = BRAND.accents.safe;
      verdictBg = '#f0fdf4';
      verdictFg = '#166534';
      verdictIcon = '/icon-check.svg';
    }

    const shadows = {
      '/icon-shield.svg': iconSvg('shield', verdictFg),
      '/icon-alert.svg': iconSvg('alertTri', verdictFg),
      '/icon-check.svg': iconSvg('checkCircle', verdictFg),
    };
    const refs = [];
    const bodyTyp = blockDomToTypst(outEl, { refs, shadows, lang });
    const inputLines = rawInput ? rawInput.split('\n').length : 0;
    const safeInput = rawInput.replace(/```/g, '`\\`\\`');

    const typ = `${designPreamble({
      accent,
      docTitle: h1,
      docId: `${BRAND.name} Audit · ${slugify(h1).slice(0, 24)}`,
      docLabel: 'TECHNICAL AUDIT EVIDENCE',
      lang,
      marginX: '18mm',
      bodySize: '9.1pt',
    })}

#place(hide[#heading(level: 1, outlined: true)[${esc(h1)}]])

#header_card[
  #grid(
    columns: (1fr, auto),
    align: horizon,
    [
      #icon_pill(rgb("${verdictBg}"), rgb("${verdictFg}"), "/icon-shield.svg", "TECHNICAL AUDIT REPORT")
      #h(4pt)
      #pill(rgb("#e2e8f0"), rgb("#334155"), "ZERO LLM · OFFLINE")
    ],
    text(size: 7.4pt, fill: ink_subtle, number-width: "tabular")[${tsHuman}]
  )
  #v(5pt)
  #text(size: 13.8pt, weight: "bold", fill: ink_strong)[${esc(h1)}]
  #v(2pt)
  #text(size: 7.6pt, fill: ink_muted)[#link("${canonical}")[${esc(canonical.replace(/^https?:\/\//, ''))}]]
]

#v(7pt)

#grid(
  columns: (1fr, 1fr, 1.3fr),
  gutter: 8pt,
  block(width: 100%, height: 40pt, fill: rgb("${verdictBg}"), stroke: 0.7pt + rgb("${accent}"), radius: 4pt, inset: 8pt)[
    #text(size: 6.6pt, weight: "bold", fill: ink_subtle, tracking: 0.5pt)[${lang === 'en' ? 'VERDICT' : 'VERDETTO'}]
    #v(1fr)
    #stack(dir: ltr, spacing: 4.5pt,
      move(dy: 1.4pt, image("${verdictIcon}", width: 9.5pt)),
      text(size: 11.2pt, weight: "bold", fill: rgb("${verdictFg}"))[${verdict}]
    )
  ],
  block(width: 100%, height: 40pt, fill: white, stroke: 0.6pt + border_c, radius: 4pt, inset: 8pt)[
    #text(size: 6.6pt, weight: "bold", fill: ink_subtle, tracking: 0.5pt)[${lang === 'en' ? 'INPUT LINES' : 'RIGHE INPUT'}]
    #v(1fr)
    #text(size: 11.2pt, weight: "bold", fill: ink_strong, number-width: "tabular")[${inputLines}]
  ],
  block(width: 100%, height: 40pt, fill: white, stroke: 0.6pt + border_c, radius: 4pt, inset: 8pt)[
    #text(size: 6.6pt, weight: "bold", fill: ink_subtle, tracking: 0.5pt)[SHA-256 INPUT]
    #v(1fr)
    #text(font: "JetBrains Mono", size: 8.2pt, weight: "semibold", fill: ink, number-width: "tabular")[${formatHashShort(sha)}]
  ]
)

${
  rawInput
    ? `== ${lang === 'en' ? 'Analyzed Input' : 'Input analizzato'}
#code_card("input.txt", "RAW", "${inputLines} ${lang === 'en' ? 'lines' : 'righe'}")[
\`\`\`text
${safeInput}
\`\`\`
]`
    : ''
}

== ${lang === 'en' ? 'Deterministic Output' : 'Risultato deterministico'}
${bodyTyp}

#v(4pt)
#colophon[
  *${lang === 'en' ? 'Deterministic Provenance' : 'Sigillo di provenienza deterministica'}:* Engine ${BRAND.engineVersion} · Zero-LLM · Air-Gapped · ISO-8601: \`${tsIso}\`. \\
  *SHA-256:* \`${formatHashGrouped(sha)}\`
]
`;
    return { typ, shadows, filename: `fabgpt-audit-${slugify(h1)}` };
  }

  // ============================================================================
  // Builder 3: Chat Session Dossier (/)
  // ============================================================================
  async function buildChatSessionFromDom() {
    const lang = getLang();
    const chat = document.getElementById('chat');
    const msgs = chat ? Array.from(chat.querySelectorAll('.msg')) : [];
    const now = new Date();
    const tsHuman = formatDateHuman(now, lang);
    const tsIso = now.toISOString().replace(/\.\d+Z$/, 'Z');
    const refs = [];
    const shadows = {
      '/icon-chat.svg': iconSvg('chat', '#1e3a8a'),
    };

    const turns = [];
    let current = null;
    for (const m of msgs) {
      if (m.classList.contains('msg-user') || m.classList.contains('user')) {
        const q = (m.querySelector('.bubble, .content')?.innerText || m.innerText || '').trim();
        if (q) {
          current = { q, aEl: null };
          turns.push(current);
        }
      } else if (m.classList.contains('msg-bot') || m.classList.contains('bot')) {
        const aEl = m.querySelector('.content, .bubble') || m;
        if (!current) {
          current = { q: lang === 'en' ? 'Assistant note' : 'Nota assistente', aEl };
          turns.push(current);
        } else {
          current.aEl = aEl;
        }
      }
    }

    const sha = await sha256Hex(turns.map((t) => t.q).join('\n'));
    const tocBlock =
      turns.length >= 3
        ? `#block(breakable: false, width: 100%, fill: surface, stroke: 0.5pt + border_c, radius: 4pt, inset: (x: 10pt, y: 7pt))[\n  #text(size: 7pt, weight: "bold", fill: ink_subtle, tracking: 0.6pt)[${lang === 'en' ? 'SESSION INDEX' : 'INDICE SESSIONE'}]\n  #v(2pt)\n  ${turns.map((t, i) => `+ *${esc(t.q.slice(0, 96))}*`).join('\n  ')}\n]\n`
        : '';

    const turnBlocks = turns
      .map((t, idx) => {
        const num = String(idx + 1).padStart(2, '0');
        const ansTyp = t.aEl ? blockDomToTypst(t.aEl, { refs, shadows, lang }) : '';
        return `== ${num}. ${esc(t.q)}
#block(width: 100%, fill: rgb("#eff6ff"), stroke: (left: 2.5pt + rgb("#1d4ed8"), rest: 0.45pt + rgb("#bfdbfe")), radius: (right: 4pt, left: 0pt), inset: (x: 9pt, y: 6pt))[
  #text(size: 7pt, weight: "bold", fill: rgb("#1e40af"), tracking: 0.5pt)[${lang === 'en' ? 'QUERY' : 'DOMANDA'} #${num}]
  #v(-2pt)
  #text(weight: "semibold", fill: ink_strong)[${esc(t.q)}]
]
#v(2pt)
${ansTyp}
`;
      })
      .join('\n');

    const title = lang === 'en' ? 'FabGPT Session Dossier' : 'FabGPT Session Dossier';
    const typ = `${designPreamble({
      accent: '#1d4ed8',
      docTitle: title,
      docId: `${BRAND.name} Session · ${turns.length} ${lang === 'en' ? 'turns' : 'turni'}`,
      docLabel: 'SESSION DOSSIER',
      lang,
      marginX: '18mm',
      bodySize: '9.1pt',
    })}

#place(hide[#heading(level: 1, outlined: true)[${title}]])

#header_card[
  #grid(
    columns: (1fr, auto),
    align: horizon,
    [
      #icon_pill(rgb("#dbeafe"), rgb("#1e3a8a"), "/icon-chat.svg", "SESSION DOSSIER")
      #h(4pt)
      #pill(rgb("#e2e8f0"), rgb("#334155"), "${turns.length} ${lang === 'en' ? 'TURNS' : 'TURNI'}")
    ],
    text(size: 7.4pt, fill: ink_subtle, number-width: "tabular")[${tsHuman}]
  )
  #v(5pt)
  #text(size: 13.8pt, weight: "bold", fill: ink_strong)[${title}]
  #v(2pt)
  #text(size: 7.8pt, fill: ink_muted)[${BRAND.domain} · ${lang === 'en' ? 'Deterministic runbooks and offline tools' : 'Runbook e strumenti deterministici offline'}]
]

#v(6pt)
${tocBlock}
${turnBlocks || (lang === 'en' ? '_No messages in this session._' : '_Nessun messaggio in questa sessione._')}

#v(4pt)
#colophon[
  *${lang === 'en' ? 'Deterministic Provenance' : 'Sigillo di provenienza deterministica'}:* Engine ${BRAND.engineVersion} · Zero-LLM · Air-Gapped · ISO-8601: \`${tsIso}\` · SHA-256: \`${formatHashShort(sha)}\`
]
`;
    return { typ, shadows, filename: `fabgpt-session-${now.toISOString().slice(0, 10)}` };
  }

  // ============================================================================
  // Builder 4: 2-Column A4 Reference Cheat-Sheet (/comandi/<slug>/)
  // ============================================================================
  function smartWrapCli(cmd) {
    if (!cmd || cmd.length <= 50) return cmd || '';
    if (cmd.includes(' | ')) {
      const segs = cmd.split(' | ');
      if (segs.length >= 2) {
        const lines = [segs[0] + ' \\'];
        for (let i = 1; i < segs.length; i++) {
          lines.push('  | ' + segs[i] + (i < segs.length - 1 ? ' \\' : ''));
        }
        return lines.join('\n');
      }
    }
    return cmd;
  }

  async function buildCheatSheetFromDom() {
    const lang = getLang();
    const title = (document.querySelector('main h1')?.innerText || document.title || 'Cheat-Sheet').trim();
    const canonical = document.querySelector('link[rel="canonical"]')?.href || window.location.href;
    const now = new Date();
    const tsHuman = formatDateHuman(now, lang);
    const tsIso = now.toISOString().replace(/\.\d+Z$/, 'Z');
    const cardEls = Array.from(document.querySelectorAll('.cmd-card'));
    const cards = cardEls.map((el) => {
      const h2 = el.querySelector('h2');
      const h2Txt = h2 ? h2.textContent.replace(/^#\s*/, '').trim() : '';
      const cmd = (el.querySelector('pre code')?.textContent || el.querySelector('pre')?.textContent || '').trim();
      const note = (el.querySelector('.cmd-note')?.textContent || '').trim();
      const relA = el.querySelector('.cmd-rel a');
      let relHref = '';
      if (relA) {
        try { relHref = new URL(relA.getAttribute('href') || '', window.location.href).href; } catch (_) {}
      }
      return { title: h2Txt, cmd, note, relHref, relLabel: relA ? relA.textContent.trim() : '' };
    });

    const sha = await sha256Hex(title + '\n' + cards.map((c) => c.cmd).join('\n'));
    const shadows = { '/icon-term.svg': iconSvg('terminal', '#991b1b') };
    const cardBlocks = cards.map((c, idx) => {
      const num = String(idx + 1).padStart(2, '0');
      const cmdClean = smartWrapCli(c.cmd).replace(/```/g, '`\\`\\`');
      return `block(
  breakable: false,
  width: 100%,
  fill: white,
  stroke: 0.6pt + border_c,
  radius: 4.5pt,
  inset: (x: 9pt, y: 8pt),
)[
  #grid(
    columns: (auto, 1fr),
    gutter: 6pt,
    align: top,
    box(fill: accent, inset: (x: 4.5pt, y: 2pt), radius: 2.5pt)[
      #text(font: "JetBrains Mono", size: 7pt, weight: "bold", fill: white, number-width: "tabular")[${num}]
    ],
    text(size: 8.4pt, weight: "bold", fill: ink_strong)[${esc(c.title)}]
  )
  #v(4pt)
  #block(
    width: 100%,
    radius: (right: 3.5pt, left: 0pt),
    fill: surface,
    stroke: (left: 2.2pt + accent, rest: 0.5pt + border_c),
    inset: (x: 7pt, y: 5pt),
  )[
    #set text(font: "JetBrains Mono", size: 7.2pt, fill: ink_strong)
    \`\`\`bash
${cmdClean}
\`\`\`
  ]
  #v(3pt)
  #text(size: 7.6pt, fill: ink_muted)[${esc(c.note)}]
  ${c.relHref ? `#v(2pt)\n  #text(size: 6.8pt, fill: ink_subtle)[Runbook: #link("${c.relHref}")[${esc(c.relLabel)}]]` : ''}
]`;
    });

    const typ = `${designPreamble({
      accent: '#b91c1c',
      docTitle: title,
      docId: `${BRAND.name} Cheat-Sheet · ${slugify(title).slice(0, 24)}`,
      docLabel: 'A4 REFERENCE CHEAT-SHEET',
      lang,
      marginX: '12mm',
      bodySize: '8.3pt',
    })}

#place(hide[#heading(level: 1, outlined: true)[${esc(title)}]])

#header_card[
  #grid(
    columns: (1fr, auto),
    align: horizon,
    [
      #icon_pill(rgb("#fee2e2"), rgb("#991b1b"), "/icon-term.svg", "A4 REFERENCE CHEAT-SHEET")
      #h(4pt)
      #pill(rgb("#e2e8f0"), rgb("#334155"), "${cards.length} ${lang === 'en' ? 'COMMANDS' : 'COMANDI'}")
    ],
    text(size: 7.2pt, fill: ink_subtle, number-width: "tabular")[${tsHuman}]
  )
  #v(4pt)
  #text(size: 13pt, weight: "bold", fill: ink_strong)[${esc(title)}]
  #v(2pt)
  #text(size: 7.3pt, fill: ink_muted)[#link("${canonical}")[${esc(canonical.replace(/^https?:\/\//, ''))}]]
]

#v(7pt)

#grid(
  columns: (1fr, 1fr),
  gutter: 8pt,
  ${cardBlocks.join(',\n  ')}
)

#v(6pt)
#colophon[
  *${lang === 'en' ? 'Deterministic Provenance' : 'Sigillo di provenienza deterministica'}:* Engine ${BRAND.engineVersion} · Zero-LLM · Air-Gapped · ISO-8601: \`${tsIso}\` · SHA-256: \`${formatHashShort(sha)}\`
]
`;
    return { typ, shadows, filename: `fabgpt-cheatsheet-${slugify(title)}` };
  }

  // ============================================================================
  // Builder 5: Well-Known Ports Reference Sheet (/porta/)
  // ============================================================================
  async function buildPortsSheetFromDom() {
    const lang = getLang();
    const title = (document.querySelector('main h1')?.innerText || 'Porte well-known').trim();
    const canonical = document.querySelector('link[rel="canonical"]')?.href || window.location.href;
    const now = new Date();
    const tsHuman = formatDateHuman(now, lang);
    const tsIso = now.toISOString().replace(/\.\d+Z$/, 'Z');
    const trs = Array.from(document.querySelectorAll('table.pt tbody tr'));
    const rows = trs.map((tr) => {
      const tds = Array.from(tr.querySelectorAll('td'));
      return {
        port: (tds[0]?.textContent || '').trim(),
        proto: (tds[1]?.textContent || '').trim(),
        svc: (tds[2]?.textContent || '').trim(),
        desc: (tds[3]?.textContent || '').trim(),
      };
    });
    const sha = await sha256Hex(rows.map((r) => `${r.port}/${r.proto}`).join(','));
    const shadows = { '/icon-term.svg': iconSvg('terminal', '#1e40af') };

    const rowTyp = rows
      .map(
        (r) =>
          `  text(font: "JetBrains Mono", size: 7.5pt, weight: "bold", fill: ink_strong, number-width: "tabular")[${esc(r.port)}], text(font: "JetBrains Mono", size: 7.2pt, fill: ink_subtle)[${esc(r.proto)}], text(size: 7.8pt, weight: "semibold", fill: ink_strong)[${esc(r.svc)}], text(size: 7.5pt, fill: ink_muted)[${esc(r.desc)}],`
      )
      .join('\n');

    const typ = `${designPreamble({
      accent: '#1d4ed8',
      docTitle: title,
      docId: `${BRAND.name} Ports · ${rows.length} ports`,
      docLabel: 'WELL-KNOWN PORTS REFERENCE SHEET',
      lang,
      marginX: '14mm',
      bodySize: '8.4pt',
    })}

#place(hide[#heading(level: 1, outlined: true)[${esc(title)}]])

#header_card[
  #grid(
    columns: (1fr, auto),
    align: horizon,
    [
      #icon_pill(rgb("#dbeafe"), rgb("#1e40af"), "/icon-term.svg", "A4 PORTS REFERENCE SHEET")
      #h(4pt)
      #pill(rgb("#e2e8f0"), rgb("#334155"), "${rows.length} PORTE TCP/UDP")
    ],
    text(size: 7.2pt, fill: ink_subtle, number-width: "tabular")[${tsHuman}]
  )
  #v(4pt)
  #text(size: 13pt, weight: "bold", fill: ink_strong)[${esc(title)}]
  #v(2pt)
  #text(size: 7.4pt, fill: ink_muted)[#link("${canonical}")[${esc(canonical.replace(/^https?:\/\//, ''))}]]
]

#v(6pt)

#table(
  columns: (auto, auto, auto, 1fr),
  inset: (x: 6pt, y: 4pt),
  align: (right, center, left, left),
  fill: (_, y) => if y == 0 { rgb("#f1f5f9") } else if calc.odd(y) { white } else { rgb("#fafbfc") },
  stroke: 0.45pt + border_c,
  table.header(
    text(size: 7.5pt, weight: "bold")[Porta],
    text(size: 7.5pt, weight: "bold")[Proto],
    text(size: 7.5pt, weight: "bold")[Servizio],
    text(size: 7.5pt, weight: "bold")[Descrizione operativa],
  ),
${rowTyp}
)

#v(5pt)
#colophon[
  *Sigillo di provenienza deterministica:* Engine ${BRAND.engineVersion} · Zero-LLM · Air-Gapped · ISO-8601: \`${tsIso}\` · SHA-256: \`${formatHashShort(sha)}\`
]
`;
    return { typ, shadows, filename: 'fabgpt-porte-well-known' };
  }

  // ============================================================================
  // Builder 6: Multi-Page Playbook with Automatic #outline() (/percorsi/<slug>/)
  // ============================================================================
  async function buildPlaybookFromDom() {
    const lang = getLang();
    const title = (document.querySelector('main h1')?.innerText || document.title || 'Playbook').trim();
    const intro = (document.querySelector('main p.intro')?.innerText || '').trim();
    const canonical = document.querySelector('link[rel="canonical"]')?.href || window.location.href;
    const now = new Date();
    const tsHuman = formatDateHuman(now, lang);
    const tsIso = now.toISOString().replace(/\.\d+Z$/, 'Z');
    const stepEls = Array.from(document.querySelectorAll('#steps li'));
    const steps = stepEls.map((li) => {
      const a = li.querySelector('a');
      const p = li.querySelector('p');
      const chk = li.querySelector('.step-check');
      let href = '';
      if (a) {
        try { href = new URL(a.getAttribute('href') || '', window.location.href).href; } catch (_) {}
      }
      return {
        title: a ? a.textContent.trim() : '',
        href,
        desc: p ? p.textContent.trim() : '',
        done: !!(chk && chk.checked),
      };
    });
    const sha = await sha256Hex(title + '\n' + steps.map((s) => s.title).join('\n'));
    const shadows = { '/icon-compass.svg': iconSvg('compass', '#3730a3') };

    const stepBlocks = steps
      .map((s, idx) => {
        const num = String(idx + 1).padStart(2, '0');
        const boxStyle = s.done
          ? `box(width: 8pt, height: 8pt, fill: rgb("#16a34a"), stroke: 0.7pt + rgb("#15803d"), radius: 1.5pt, baseline: 1.5pt)[#align(center + horizon)[#text(size: 6pt, weight: "bold", fill: white)[✓]]]`
          : `box(width: 8pt, height: 8pt, stroke: 0.8pt + ink_subtle, radius: 1.5pt, baseline: 1.5pt)`;
        return `== Tappa ${num} · ${esc(s.title)}
#block(
  breakable: false,
  width: 100%,
  fill: white,
  stroke: (left: 2.5pt + accent, rest: 0.5pt + border_c),
  radius: (right: 4pt, left: 0pt),
  inset: (x: 10pt, y: 7pt),
)[
  #grid(
    columns: (auto, 1fr),
    gutter: 7pt,
    align: top,
    ${boxStyle},
    [
      #text(size: 8.8pt, fill: ink)[${esc(s.desc)}]
      ${s.href ? `#v(3pt)\n      #text(size: 7.4pt, fill: ink_subtle)[Runbook completo: #link("${s.href}")[${esc(s.href.replace(/^https?:\/\//, ''))}]]` : ''}
    ]
  )
]`;
      })
      .join('\n\n');

    const typ = `${designPreamble({
      accent: '#4338ca',
      docTitle: title,
      docId: `${BRAND.name} Playbook · ${slugify(title).slice(0, 24)}`,
      docLabel: 'OPERATIONAL PLAYBOOK',
      lang,
      marginX: '18mm',
      bodySize: '9.1pt',
    })}

#place(hide[#heading(level: 1, outlined: true)[${esc(title)}]])

#header_card[
  #grid(
    columns: (1fr, auto),
    align: horizon,
    [
      #icon_pill(rgb("#e0e7ff"), rgb("#3730a3"), "/icon-compass.svg", "OPERATIONAL PLAYBOOK")
      #h(4pt)
      #pill(rgb("#e2e8f0"), rgb("#334155"), "${steps.length} TAPPE VERIFICATE")
    ],
    text(size: 7.4pt, fill: ink_subtle, number-width: "tabular")[${tsHuman}]
  )
  #v(5pt)
  #text(size: 14pt, weight: "bold", fill: ink_strong)[${esc(title)}]
  ${intro ? `#v(3pt)\n  #text(size: 8.5pt, fill: ink_muted)[${esc(intro)}]` : ''}
  #v(3pt)
  #text(size: 7.4pt, fill: ink_subtle)[#link("${canonical}")[${esc(canonical.replace(/^https?:\/\//, ''))}]]
]

#v(6pt)

#block(breakable: false, width: 100%, fill: surface, stroke: 0.5pt + border_c, radius: 4pt, inset: (x: 11pt, y: 8pt))[
  #outline(
    title: text(size: 7.6pt, weight: "bold", fill: ink_subtle, tracking: 0.6pt)[INDICE DEL PERCORSO],
    depth: 2,
    indent: 0.8em,
  )
]

#v(4pt)

${stepBlocks}

#v(6pt)
#colophon[
  *Sigillo di provenienza deterministica:* Engine ${BRAND.engineVersion} · Zero-LLM · Air-Gapped · ISO-8601: \`${tsIso}\` · SHA-256: \`${formatHashShort(sha)}\`
]
`;
    return { typ, shadows, filename: `fabgpt-playbook-${slugify(title)}` };
  }

  // ============================================================================
  // Lazy Typst WASM Compiler Singleton (0 bytes loaded until first PDF click)
  // ============================================================================
  let compilerPromise = null;

  async function getCompiler() {
    if (compilerPromise) return compilerPromise;
    compilerPromise = (async () => {
      const base = getBase();
      const modUrl = new URL(`${base}vendor/typst/typst_ts_web_compiler.mjs`, window.location.href).href;
      const wasmUrl = new URL(`${base}vendor/typst/typst_ts_web_compiler_bg.wasm`, window.location.href).href;
      const mod = await import(modUrl);
      const wasmResp = await fetch(wasmUrl);
      if (!wasmResp.ok) throw new Error('WASM fetch failed: ' + wasmResp.status);
      await mod.default({ module_or_path: wasmResp });

      const builder = new mod.TypstCompilerBuilder();
      builder.set_dummy_access_model();
      const fontBuffers = await Promise.all(
        FONT_FILES.map(async (fn) => {
          const r = await fetch(new URL(`${base}vendor/typst/fonts/${fn}`, window.location.href).href);
          if (!r.ok) throw new Error('Font fetch failed: ' + fn);
          return new Uint8Array(await r.arrayBuffer());
        })
      );
      for (const fb of fontBuffers) {
        await builder.add_raw_font(fb);
      }
      return await builder.build();
    })().catch((err) => {
      compilerPromise = null;
      throw err;
    });
    return compilerPromise;
  }

  async function compileToPdfBytes(docSpec) {
    const t0 = performance.now();
    const compiler = await getCompiler();
    compiler.reset_shadow();
    compiler.add_source('/main.typ', docSpec.typ);
    const enc = new TextEncoder();
    for (const [k, v] of Object.entries(docSpec.shadows || {})) {
      compiler.map_shadow(k, typeof v === 'string' ? enc.encode(v) : v);
    }
    const world = compiler.snapshot(undefined, '/main.typ', undefined);
    const comp = world.compile(0, 2);
    const art = world.get_artifact(1, 2);
    world.free();
    const bytes = art instanceof Uint8Array ? art : art?.result;
    if (!bytes) {
      const msg = (comp?.diagnostics || art?.diagnostics || ['Typst compile failed']).join('; ');
      throw new Error(msg);
    }
    return { bytes, ms: Math.round(performance.now() - t0) };
  }

  function triggerDownload(blob, filename) {
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 4000);
  }

  // A copy of what a button shows, to put back once the export is done.
  function keepContent(btn) {
    const kept = Array.from(btn.childNodes, (n) => n.cloneNode(true));
    return () => btn.replaceChildren(...kept);
  }

  async function exportPdf(docSpecOrFn, btn) {
    const lang = getLang();
    const restore = btn ? keepContent(btn) : null;
    if (btn) {
      btn.disabled = true;
      btn.classList.add('is-busy');
      const sp = btn.querySelector('span');
      if (sp) sp.textContent = compilerPromise ? (lang === 'en' ? 'Building…' : 'Compilazione…') : (lang === 'en' ? 'Loading PDF…' : 'Carico PDF…');
    }
    try {
      const spec = typeof docSpecOrFn === 'function' ? await docSpecOrFn() : docSpecOrFn;
      const res = await compileToPdfBytes(spec);
      triggerDownload(new Blob([res.bytes], { type: 'application/pdf' }), `${spec.filename}.pdf`);
      if (btn) {
        const sp = btn.querySelector('span');
        if (sp) sp.textContent = '✓ PDF';
        setTimeout(() => {
          restore();
          btn.disabled = false;
          btn.classList.remove('is-busy');
        }, 1600);
      }
      return res;
    } catch (err) {
      console.error('[FabPdf]', err);
      if (btn) {
        const sp = btn.querySelector('span');
        if (sp) sp.textContent = lang === 'en' ? 'PDF error' : 'Errore PDF';
        setTimeout(() => {
          restore();
          btn.disabled = false;
          btn.classList.remove('is-busy');
        }, 2200);
      }
      throw err;
    }
  }

  async function exportTyp(docSpecOrFn, btn) {
    const spec = typeof docSpecOrFn === 'function' ? await docSpecOrFn() : docSpecOrFn;
    triggerDownload(new Blob([spec.typ], { type: 'text/plain;charset=utf-8' }), `${spec.filename}.typ`);
    if (btn) {
      const restore = keepContent(btn);
      const sp = btn.querySelector('span');
      if (sp) sp.textContent = '✓ .typ';
      setTimeout(restore, 1400);
    }
    return spec;
  }

  // Event delegation for Runbook, Tool, and Chat export buttons
  document.addEventListener('click', (e) => {
    const runbookPdf = e.target.closest('#export-pdf-btn');
    if (runbookPdf) {
      e.preventDefault();
      exportPdf(buildRunbookFromDom, runbookPdf);
      return;
    }
    const runbookTyp = e.target.closest('#export-typ-btn');
    if (runbookTyp) {
      e.preventDefault();
      exportTyp(buildRunbookFromDom, runbookTyp);
      return;
    }
    const toolPdf = e.target.closest('.tool-pdf-btn');
    if (toolPdf) {
      e.preventDefault();
      exportPdf(buildToolReportFromDom, toolPdf);
      return;
    }
    const toolTyp = e.target.closest('.tool-typ-btn');
    if (toolTyp) {
      e.preventDefault();
      exportTyp(buildToolReportFromDom, toolTyp);
      return;
    }
    const chatPdf = e.target.closest('#export-chat-pdf');
    if (chatPdf) {
      e.preventDefault();
      exportPdf(buildChatSessionFromDom, chatPdf);
      return;
    }
    const csPdf = e.target.closest('#export-cheatsheet-pdf');
    if (csPdf) {
      e.preventDefault();
      exportPdf(buildCheatSheetFromDom, csPdf);
      return;
    }
    const csTyp = e.target.closest('#export-cheatsheet-typ');
    if (csTyp) {
      e.preventDefault();
      exportTyp(buildCheatSheetFromDom, csTyp);
      return;
    }
    const portsPdf = e.target.closest('#export-ports-pdf');
    if (portsPdf) {
      e.preventDefault();
      exportPdf(buildPortsSheetFromDom, portsPdf);
      return;
    }
    const portsTyp = e.target.closest('#export-ports-typ');
    if (portsTyp) {
      e.preventDefault();
      exportTyp(buildPortsSheetFromDom, portsTyp);
      return;
    }
    const pbPdf = e.target.closest('#export-playbook-pdf');
    if (pbPdf) {
      e.preventDefault();
      exportPdf(buildPlaybookFromDom, pbPdf);
      return;
    }
    const pbTyp = e.target.closest('#export-playbook-typ');
    if (pbTyp) {
      e.preventDefault();
      exportTyp(buildPlaybookFromDom, pbTyp);
      return;
    }
  });

  // Automatically enhance any .tool-out-actions bar OR custom #tool-out across all 27 tools
  function enhanceToolActions(root) {
    const lang = getLang();
    const scope = root || document;
    let bars = Array.from(scope.querySelectorAll('.tool-out-actions'));
    if (!bars.length && root && root.id === 'tool-out') {
      const hasRealOut =
        root.children.length > 0 &&
        !(root.children.length === 1 && root.firstElementChild.classList.contains('tool-empty')) &&
        root.innerText.trim().length > 0;
      if (hasRealOut && !root.querySelector('.tool-pdf-btn')) {
        const autoBar = document.createElement('div');
        autoBar.className = 'tool-out-actions';
        root.appendChild(autoBar);
        bars = [autoBar];
      }
    }
    bars.forEach((bar) => {
      if (bar.querySelector('.tool-pdf-btn')) return;
      const pdfBtn = document.createElement('button');
      pdfBtn.type = 'button';
      pdfBtn.className = 'tool-copy-btn tool-pdf-btn';
      pdfBtn.appendChild(document.createElement('span')).textContent = lang === 'en' ? 'Export PDF' : 'Esporta PDF';
      const typBtn = document.createElement('button');
      typBtn.type = 'button';
      typBtn.className = 'tool-copy-btn tool-typ-btn';
      typBtn.title = lang === 'en' ? 'Download Typst source (.typ)' : 'Scarica sorgente Typst (.typ)';
      typBtn.appendChild(document.createElement('span')).textContent = '.typ';
      bar.appendChild(pdfBtn);
      bar.appendChild(typBtn);
    });
  }

  const toolOut = document.getElementById('tool-out');
  if (toolOut) {
    enhanceToolActions(toolOut);
    new MutationObserver(() => enhanceToolActions(toolOut)).observe(toolOut, { childList: true, subtree: true });
  }

  window.FabPdf = {
    BRAND,
    buildRunbookFromDom,
    buildToolReportFromDom,
    buildChatSessionFromDom,
    buildCheatSheetFromDom,
    buildPortsSheetFromDom,
    buildPlaybookFromDom,
    compileToPdfBytes,
    exportPdf,
    exportTyp,
    isLoaded: () => Boolean(compilerPromise),
  };
})();

/* @fabgpt-provenance-end | file:pdf-export.js | fp:3a727601860f7b92 | https://chat.fabriziosalmi.com/ */
