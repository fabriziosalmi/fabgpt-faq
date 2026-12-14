/* @fabgpt-provenance | Fabrizio Salmi | https://chat.fabriziosalmi.com/ | https://github.com/fabriziosalmi/fabgpt-faq | file:engine.js | fp:5d5ec331da0cc784 */
/* FabGPT-FAQ - pure zero-DOM matching, context & dialogue-act engine (engine.js).
 * UMD module: works identically in browsers (window.FabEngine), Node.js (require('./engine.js')),
 * Web Components, and embedded air-gapped assistants. Zero DOM, zero network, zero dependencies.
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.FabEngine = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  const VERSION = '1.0.0';
  const DEFAULT_MATCH_THRESHOLD = 0.75;
  const CMD_MIN = 2.0;          // a card must reach this AND strictly beat the KB
  const GROUND_MIN = 2.0;       // same contract for the ground-truth layer
  const CTX_CONFIDENT = 2;      // pass-1 score at/above which context is never consulted
  const SURE_SCORE = 1.1;       // a lone single-keyword hit scores 1.0: not enough by itself
  const SURE_COVERAGE = 0.5;    // ...unless the entry explains at least this share of the question
  const SERVE_COVERAGE = 0.35;  // below this share of the question a match is only proposed
  const GROUND_COVERAGE = 0.55; // an encyclopedic fact answers one question: "oro prezzo" is not about the symbol of gold
  const SERVE_COVERAGE_EN = 0.2; // English words reach the corpus through the bridge, so their weights say less
  const FIT_MIN = 0.6;          // an entry must score this to compete with the best one on specificity
  const FIT_CAP = 2;            // score counted at most once as a full phrase: stacked keywords buy nothing
  const FIT_COVERAGE = 2;       // weight of the share of the question the entry's words explain
  const FIT_TITLE = 1;          // weight of the share its title alone explains
  const CAND_RATIO = 0.5;       // a second proposal explains at least this fraction of what the best one does
  const ACTION_COVERAGE = 0.6;  // a page that does not know the verb of a how-to has to explain this much of the rest
  const CTX_MIN = 2;            // a contextual candidate must reach this combined score
  const CTX_CAP = 24;           // max context tokens carried from the previous entry
  const CTX_MAX_TOKENS = 4;     // context applies to follow-up inputs (<= this many content words)

  const STOPWORDS = new Set(('il lo la i gli le un uno una di a da in con su per tra fra e o ma se che chi cosa come dove quando quanto ' +
    'perche non mi ti si ci vi ne del della dei delle dello degli al allo alla ai agli alle sul sullo sulla sui sugli sulle nel nella nei ' +
    'sono sei e siamo siete ho hai ha abbiamo avete hanno posso puoi puo vorrei voglio sapere dimmi parlami spiegami raccontami esiste esistono ' +
    'c è ce cos cose cioe questo questa questi queste quello quella mio mia tuo tua suo sua piu meno molto poco anche ancora gia solo cose roba ' +
    'the a an of to is are was were be been what who how why when where and or me my your tell about does do can could would please').split(/\s+/));

  // Stems of the verbs people use to ask how to do one thing.
  const ACTIONS = ('riavvi ricaric ferm spegn avvi accend spost copi mett impost configur cambi reindirizz ripristin recuper allarg ingrand aggiung ' +
    'togli rimuov cancell elimin mont collega espon passare passo trasform diventi rinnov schedul pulire pulisco svuot liber').split(' ');

  const EN_WORDS = new Set('the of to is are was were how what why when where who which does do did can should my your and or vs versus with without for from not on'.split(' '));

  // Words that say nothing about the subject: they do not count as part of the
  // question when measuring how much of it an entry explains. Mirrored in qa.py.
  const FILLERS = new Set(('serve servono servire funziona funzionano significa significano usare uso usa protocollo quanta quanti quante on').split(' '));

  // Deterministic EN->IT technical token bridge (mirrored 1:1 in qa.py).
  const EN_TO_IT = {
    leaked: 'compromessa', breached: 'compromessa', compromised: 'compromessa',
    expired: 'scaduto', expiry: 'scadenza', renew: 'rinnovo', renewal: 'rinnovo',
    certificate: 'certificato', certificates: 'certificati',
    reduce: 'ridurre', prevent: 'evitare', avoid: 'evitare',
    hallucinations: 'allucinazioni', hallucination: 'allucinazioni',
    projects: 'progetti',
    expose: 'esporre', opening: 'aprire',
    ports: 'porte', services: 'servizi', without: 'senza',
    redact: 'redazione', redaction: 'redazione', pii: 'sensibili', parallel: 'parallela',
    encode: 'codifica', binary: 'binari',
    archive: 'archiviare', archiving: 'archiviazione', logs: 'log',
    encryption: 'crittografia', encrypted: 'cifrato',
    symmetric: 'simmetrica', asymmetric: 'asimmetrica',
    availability: 'disponibilita',
    sovereignty: 'sovranita', sovereign: 'sovrano', european: 'europeo',
    locally: 'locale', private: 'privato',
    signature: 'firma', verify: 'verificare', downloaded: 'scaricato', slow: 'lento',
    installation: 'installazione',
    difference: 'differenza', differences: 'differenze',
    pros: 'pro', cons: 'contro', attack: 'attacco',
    protect: 'proteggere',
    rules: 'regole', inspect: 'ispezione', requests: 'richieste',
    migration: 'migrazione', replace: 'migrazione',
    disk: 'disco', locked: 'bloccato', blocked: 'bloccato',
    strategy: 'strategia', harden: 'hardening', scratch: 'base',
  };

  function norm(s) {
    return String(s || '').toLowerCase()
      .normalize('NFD').replace(/[\u0300-\u036f]/g, '')
      .replace(/[^a-z0-9\s-]/g, ' ')
      .replace(/[-\s]+/g, ' ')
      .trim();
  }

  let LEX_EN_TO_IT = EN_TO_IT;
  let LEX_SYNONYMS = {};

  function expandEnTokens(toks) {
    const out = toks.slice();
    for (let i = 0; i < toks.length; i++) {
      const t = toks[i];
      const it = LEX_EN_TO_IT[t];
      if (it && out.indexOf(it) === -1) out.push(it);
      const syns = LEX_SYNONYMS[t];
      if (syns) {
        for (let j = 0; j < syns.length; j++) {
          if (out.indexOf(syns[j]) === -1) out.push(syns[j]);
        }
      }
    }
    return out;
  }

  function bigrams(w) {
    const out = [];
    for (let i = 0; i < w.length - 1; i++) out.push(w.slice(i, i + 2));
    return out;
  }

  // Sorensen-Dice similarity between two words, for typo tolerance.
  function dice(a, b) {
    if (a === b) return 1;
    if (a.length < 2 || b.length < 2) return 0;
    const A = bigrams(a), B = new Map();
    for (const g of bigrams(b)) B.set(g, (B.get(g) || 0) + 1);
    let hits = 0;
    for (const g of A) {
      const n = B.get(g) || 0;
      if (n > 0) { hits++; B.set(g, n - 1); }
    }
    return (2 * hits) / (a.length - 1 + b.length - 1);
  }

  // True if a and b are within one edit (incl. adjacent transposition).
  function damerau1(a, b) {
    if (a === b) return true;
    let la = a.length, lb = b.length;
    if (Math.abs(la - lb) > 1) return false;
    if (la === lb) {
      const diffs = [];
      for (let k = 0; k < la; k++) if (a[k] !== b[k]) diffs.push(k);
      if (diffs.length === 1) return true;
      return diffs.length === 2 && diffs[1] === diffs[0] + 1 &&
        a[diffs[0]] === b[diffs[1]] && a[diffs[1]] === b[diffs[0]];
    }
    if (la > lb) { const tmp = a; a = b; b = tmp; const tl = la; la = lb; lb = tl; }
    let i = 0;
    while (i < la && a[i] === b[i]) i++;
    return a.slice(i) === b.slice(i + 1);
  }

  // Two forms of one word: the same stem, and only the ending moves (nodo/nodi,
  // certificato/certificati, aggiornare/aggiornamento). "Sale" and "salt" are not.
  function sameStem(a, b) {
    const la = a.length, lb = b.length;
    let p = 0;
    while (p < la && p < lb && a[p] === b[p]) p++;
    if (p >= 5 && p >= Math.min(la, lb) - 3) return true;
    return p >= 3 && la === lb && p === la - 1 && /[aeiou]/.test(a[p]) && /[aeiou]/.test(b[p]);
  }

  // An everyday word (lexicon.json, "common") is never a typo of a different word:
  // sport is not snort, costa is not posta. Mirrored in qa.py (_is_ordinary).
  let ORDINARY = null;
  let VAGUE = new Set();   // lexicon.json, "vague": words with an everyday meaning next to the technical one
  function isOrdinary(t, w) {
    return !!ORDINARY && ORDINARY.has(t) && !sameStem(t, w);
  }

  // A token the corpus already uses in its questions is a word, not a typo of a
  // different word (server is not semver). Inflections that only change the last
  // letter (nodo/nodi, rete/reti) still match. Mirrored in qa.py (_is_other_word).
  function isOtherWord(t, w) {
    return !!IDF_MAP && IDF_MAP.has(t) && t.slice(0, -1) !== w.slice(0, -1);
  }

  // Best fuzzy match of one keyword word against the input tokens.
  function wordBest(w, inputTokens) {
    let best = 0;
    for (let idx = 0; idx < inputTokens.length; idx++) {
      const t = inputTokens[idx];
      if (t === w) return 1;
      if (t.length <= 3 || w.length <= 3 || Math.abs(t.length - w.length) > 3 || isOrdinary(t, w)) continue;
      const sim = dice(t, w);
      if (sim >= 0.7) best = Math.max(best, sim * 0.95);
      // short-word typos that bigram similarity misses (toen -> token);
      // first char must match: bash!=hash are different words, not typos
      if (best < 0.8 && Math.abs(t.length - w.length) <= 1 && t[0] === w[0] && !isOtherWord(t, w) && damerau1(t, w)) best = 0.8;
    }
    return best;
  }

  function cardEntry(bc) {
    return {
      id: 'cmd/' + bc.id,
      question: bc.q,
      keywords: bc.keywords,
      answers: ['**' + bc.q + '**\n\n```bash\n' + bc.cmd + '\n```\n' + bc.note +
                '\n\n[Scheda completa dei comandi →](comandi/' + bc.group + '/#' + bc.id + ')'],
      suggest: bc.related || [],
      kind: 'command',
      group: bc.group,
      cardId: bc.id,
    };
  }

  const KW_CACHE = new Map();
  let IDF_MAP = null;
  let IDF_MAX = 0;
  let AVGDL = 6.0;

  function buildCorpusIdf(sources) {
    const df = new Map();
    let docs = 0, totalLen = 0;
    for (const item of sources) {
      const q = item && (item.question || item.q);
      if (!q) continue;
      const qtoks = [...new Set(norm(q).split(' ').filter(w => w.length > 1 && !STOPWORDS.has(w)))];
      if (!qtoks.length) continue;
      docs++;
      totalLen += qtoks.length;
      for (const w of qtoks) df.set(w, (df.get(w) || 0) + 1);
    }
    AVGDL = docs ? (totalLen / docs) : 6.0;
    IDF_MAP = new Map();
    IDF_MAX = 0;
    for (const [w, c] of df.entries()) {
      const idf = Math.log(1 + (docs - c + 0.5) / (c + 0.5));
      IDF_MAP.set(w, idf);
      if (idf > IDF_MAX) IDF_MAX = idf;
    }
  }

  function titleBm25(entry, inputTokens) {
    if (!IDF_MAP || !inputTokens || !inputTokens.length) return 0;
    const eid = entry && entry.id ? String(entry.id) : '';
    if (eid.indexOf('st-') === 0) return 0;
    const q = entry.question || entry.q || '';
    if (!q) return 0;
    const qtoks = [...new Set(norm(q).split(' ').filter(w => w.length > 1 && !STOPWORDS.has(w)))];
    if (!qtoks.length) return 0;
    const itSet = new Set(inputTokens);
    const matched = qtoks.filter(w => itSet.has(w));
    if (matched.length < 2) return 0;
    const normLen = 1 - 0.5 + 0.5 * (qtoks.length / AVGDL);
    let bonus = 0;
    for (let i = 0; i < matched.length; i++) {
      const wIdf = IDF_MAP.has(matched[i]) ? IDF_MAP.get(matched[i]) : 3.0;
      bonus += 0.24 * Math.min(1.3, wIdf / 5.0) / normLen;
    }
    return bonus;
  }

  function scoreEntry(entry, inputNorm, inputTokens, allowSpaceless) {
    if (entry.whole) return 0;
    let score = 0;
    const inputNoSp = (allowSpaceless && inputNorm) ? inputNorm.replace(/ /g, '') : '';
    const kws = entry.keywords || [];
    for (let i = 0; i < kws.length; i++) {
      let kw = KW_CACHE.get(kws[i]);
      if (kw === undefined) { kw = norm(kws[i]); KW_CACHE.set(kws[i], kw); }
      if (!kw) continue;
      if (kw.includes(' ')) {
        // Multi-word keyword: exact substring wins (phrases >= 5 chars), from the start
        // of a word: "24 ore" does not say "4 ore";
        // spaceless match runs only in Pass 2 fallback (fused words like "come tichiami").
        if (kw.length >= 5 && (' ' + inputNorm).includes(' ' + kw)) { score += 2; continue; }
        if (allowSpaceless) {
          const kwNoSp = kw.replace(/ /g, '');
          if (kwNoSp.length >= 6 && inputNoSp.includes(kwNoSp)) { score += 2; continue; }
        }
        const words = [...new Set(kw.split(' ').filter(w => w.length > 1 && !STOPWORDS.has(w)))];
        if (words.length < 2) continue;
        let total = 0, all = true;
        for (let j = 0; j < words.length; j++) {
          const b = wordBest(words[j], inputTokens);
          if (!b) { all = false; break; }
          total += b;
        }
        if (all) score += 2 * (total / words.length);
        continue;
      }
      score += wordBest(kw, inputTokens);
    }
    if (inputNorm && score < 1.5) score += titleBm25(entry, inputTokens);
    return score;
  }

  function create(initial) {
    let DB = (initial && initial.db) || null;
    let COMMANDS = (initial && initial.commands) || [];
    let GROUND = (initial && initial.ground) || [];
    let DIALOG = (initial && initial.dialog) || null;
    let GUARD = (initial && initial.guard) || null;
    let TOOLS = (initial && initial.tools) || null;
    let PORTS = (initial && initial.ports) || {};
    const VOCAB = new Set();
    let ctxEntry = null;
    let viaCtx = false;   // the last match() was decided by the conversation, not by the text alone
    const threadStack = [];
    const VOCABS = new Map();

    function buildVocab() {
      VOCAB.clear();
      const sources = (DB && DB.entries ? DB.entries : [])
        .concat(DB && DB.smalltalk ? DB.smalltalk : [])
        .concat(COMMANDS || []);
      for (const item of sources) {
        for (const kw of (item.keywords || [])) {
          for (const w of norm(kw).split(' ')) if (w.length >= 3 && !STOPWORDS.has(w)) VOCAB.add(w);
        }
        if (item.question) {
          for (const w of norm(item.question).split(' ')) if (w.length >= 3 && !STOPWORDS.has(w)) VOCAB.add(w);
        }
      }
    }

    let SEM_DIM = 32;
    let SEM_MAP = new Map();

    function decodeSem(sem) {
      SEM_MAP = new Map();
      if (!sem || !sem.keys || !sem.vecs) return;
      SEM_DIM = sem.d || 32;
      const bin = atob(sem.vecs);
      const bytes = new Uint8Array(bin.length);
      for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
      const int8 = new Int8Array(bytes.buffer);
      for (let i = 0; i < sem.keys.length; i++) {
        const off = i * SEM_DIM;
        SEM_MAP.set(sem.keys[i], int8.subarray(off, off + SEM_DIM));
      }
    }

    function embedTokens(toks) {
      if (!SEM_MAP.size) return { vec: null, hits: 0 };
      const s = new Float64Array(SEM_DIM);
      let hits = 0;
      const seen = new Set();
      for (const t of toks) {
        if (seen.has(t)) continue;
        seen.add(t);
        const v = SEM_MAP.get(t);
        if (v) {
          hits++;
          for (let i = 0; i < SEM_DIM; i++) s[i] += v[i];
        }
      }
      if (!hits) return { vec: null, hits: 0 };
      let n2 = 0;
      for (let i = 0; i < SEM_DIM; i++) n2 += s[i] * s[i];
      const n = Math.sqrt(n2) || 1.0;
      for (let i = 0; i < SEM_DIM; i++) s[i] /= n;
      return { vec: s, hits: hits };
    }

    function rankRRF(text, limit) {
      const cap = limit || 8;
      if (!DB) return [];
      const inputNorm = norm(text);
      const inputTokens = expandEnTokens(tokens(text));
      const qe = embedTokens(inputTokens);
      const allItems = [];
      for (const e of (DB.entries || [])) allItems.push(e);
      for (const c of COMMANDS) allItems.push(cardEntry(c));
      for (const g of GROUND) allItems.push(g);
      const lexList = [], semList = [];
      const lexById = new Map(), semById = new Map(), itemById = new Map();
      for (const it of allItems) {
        const did = it.id;
        itemById.set(did, it);
        const ls = scoreEntry(it, inputNorm, inputTokens);
        lexById.set(did, ls);
        if (ls > 0) lexList.push({ s: ls, id: did });
        let ss = 0;
        if (qe.vec && qe.hits >= 2) {
          const dtoks = tokens((it.question || it.q || '') + ' ' + (it.keywords || []).join(' '));
          const de = embedTokens(dtoks);
          if (de.vec) {
            let dot = 0;
            for (let i = 0; i < SEM_DIM; i++) dot += qe.vec[i] * de.vec[i];
            ss = dot;
          }
        }
        semById.set(did, ss);
        if (ss > 0.35) semList.push({ s: ss, id: did });
      }
      lexList.sort((a, b) => b.s - a.s);
      semList.sort((a, b) => b.s - a.s);
      const rLex = new Map(), rSem = new Map();
      lexList.forEach((x, i) => rLex.set(x.id, i + 1));
      semList.slice(0, 50).forEach((x, i) => rSem.set(x.id, i + 1));
      const ids = new Set([...rLex.keys(), ...rSem.keys()]);
      const fused = [];
      for (const did of ids) {
        const rl = rLex.get(did), rs = rSem.get(did);
        const rrf = (rl ? 1.0 / (60 + rl) : 0) + (rs ? 1.0 / (60 + rs) : 0);
        fused.push({
          rrf: rrf,
          lex: lexById.get(did),
          sem: semById.get(did),
          entry: itemById.get(did),
          qhits: qe.hits,
        });
      }
      fused.sort((a, b) => (b.rrf - a.rrf) || (b.sem - a.sem) || (b.lex - a.lex));
      return fused.slice(0, cap);
    }

    function setData(data) {
      if (!data) return;
      if ('db' in data) {
        if (data.db && data.db.schema && data.db.schema !== 'fabgpt-pack-v1') {
          throw new Error('Unsupported pack schema: ' + data.db.schema + ' (expected fabgpt-pack-v1)');
        }
        DB = data.db;
        if (DB && DB.lexicon) {
          LEX_EN_TO_IT = DB.lexicon.en_to_it || EN_TO_IT;
          LEX_SYNONYMS = DB.lexicon.synonyms || {};
          ORDINARY = new Set(DB.lexicon.common || []);
          VAGUE = new Set(DB.lexicon.vague || []);
        }
        if (DB && DB.sem) decodeSem(DB.sem);
      }
      if ('commands' in data) COMMANDS = data.commands || [];
      if ('ground' in data) GROUND = data.ground || [];
      if ('dialog' in data) DIALOG = data.dialog || null;
      if ('guard' in data) GUARD = data.guard || null;
      if ('tools' in data) { TOOLS = data.tools || null; WORDS = null; }
      if ('ports' in data) PORTS = data.ports || {};
      if ('db' in data || 'commands' in data || 'ground' in data) {
        WORDS = null;
        buildVocab();
        buildCorpusIdf((DB && DB.entries ? DB.entries : []).concat(COMMANDS || []).concat(GROUND || []));
      }
    }

    function tokens(s) {
      const raw = norm(s).split(' ').filter(t => t.length > 1 && !STOPWORDS.has(t));
      if (!VOCAB.size) return raw;
      const out = [];
      for (const t of raw) {
        out.push(t);
        if (t.length >= 6 && !VOCAB.has(t)) {
          for (let k = 2; k <= t.length - 3; k++) {
            const left = t.slice(0, k), right = t.slice(k);
            if (STOPWORDS.has(left) && VOCAB.has(right)) {
              if (!out.includes(right)) out.push(right);
              break;
            }
            if (k >= 3 && VOCAB.has(left) && VOCAB.has(right)) {
              if (!out.includes(left)) out.push(left);
              if (!out.includes(right)) out.push(right);
              break;
            }
          }
        }
      }
      return out;
    }

    function ctxTokens(entry) {
      const seen = [];
      for (const src of [entry.question].concat(entry.keywords || [])) {
        for (const t of tokens(src)) if (!seen.includes(t)) seen.push(t);
      }
      return seen.slice(0, CTX_CAP);
    }

    function setCtx(entry) {
      ctxEntry = entry;
      if (entry && (!threadStack.length || threadStack[threadStack.length - 1].id !== entry.id)) {
        threadStack.push(entry);
      }
    }

    function getCtx() { return ctxEntry; }

    function resetCtx() {
      ctxEntry = null;
      threadStack.length = 0;
    }

    function match(text) {
      viaCtx = false;
      if (!DB) return null;
      const inputNorm = norm(text);
      const inputTokens = expandEnTokens(tokens(text));
      if (GUARD && GUARD.keywords.some(p => (' ' + inputNorm + ' ').includes(' ' + p + ' '))) return GUARD;

      // "non va" or "perché?" alone asks for the rest; inside a longer question it says nothing.
      const bare = inputNorm && (DB.smalltalk || []).find(e => e.whole && e.keywords.some(k => norm(k) === inputNorm));
      if (bare) return bare;

      const pool = (DB.entries || []).concat(DB.smalltalk || []);
      let best = null, bestScore = 0;
      const near = [], cards = [];
      for (const entry of pool) {
        const s = scoreEntry(entry, inputNorm, inputTokens, false);
        if (s >= FIT_MIN && entry.slug) near.push({ e: entry, s: s });
        if (s > bestScore) { bestScore = s; best = entry; }
      }
      if (!best) {
        for (const entry of pool) {
          const s = scoreEntry(entry, inputNorm, inputTokens, true);
          if (s > bestScore) { bestScore = s; best = entry; }
        }
      }

      let bc = null, sc = 0;
      if (COMMANDS.length) {
        for (const card of COMMANDS) {
          const s = scoreEntry(card, inputNorm, inputTokens);
          if (s >= CMD_MIN) cards.push({ e: card, s: s });
          if (s > sc) { sc = s; bc = card; }
        }
      }

      if (ctxEntry && bestScore < CTX_CONFIDENT && sc < CMD_MIN && inputTokens.length <= CTX_MAX_TOKENS) {
        const extra = ctxTokens(ctxEntry).filter(t => !inputTokens.includes(t));
        if (extra.length) {
          const combined = inputTokens.concat(extra);
          let b2 = null, s2 = 0;
          for (const entry of (DB.entries || [])) {
            if (entry.id === ctxEntry.id) continue;
            const comb = scoreEntry(entry, inputNorm, combined);
            if (comb <= s2 || comb < CTX_MIN) continue;
            if (comb > scoreEntry(entry, '', extra)) { b2 = entry; s2 = comb; }
          }
          for (const card of COMMANDS) {
            if (ctxEntry.id === 'cmd/' + card.id) continue;
            const comb = scoreEntry(card, inputNorm, combined);
            if (comb <= s2 || comb < CTX_MIN) continue;
            if (comb > scoreEntry(card, '', extra)) { b2 = cardEntry(card); s2 = comb; }
          }
          if (b2 && s2 > bestScore) { viaCtx = true; return b2; }
        }
      }

      let bg = null, sg = 0;
      for (const g of GROUND) {
        const s = scoreEntry(g, inputNorm, inputTokens);
        if (s > sg) { sg = s; bg = g; }
      }

      const rawThr = DB.config && DB.config.matchThreshold;
      const threshold = (typeof rawThr === 'number' && Number.isFinite(rawThr)) ? rawThr : DEFAULT_MATCH_THRESHOLD;
      if (COMMANDS.length) {
        if (bc && sc > bestScore &&
            (sc >= CMD_MIN || (sc >= 1 && sc > sg && bestScore < threshold))) {
          return cardEntry(bc);
        }
      }

      const kb = (best && bestScore >= threshold) ? best : null;
      if (bg) {
        const deflector = kb && (kb.id === 'st-cultura-generale' || kb.id === 'st-matematica');
        if ((sg >= GROUND_MIN && (!kb || sg > bestScore || deflector)) ||
            (sg >= 1 && !kb)) return bg;
      }
      if (kb && kb.slug) return mostSpecific(kb, bestScore, near, cards, inputNorm, text);
      if (kb) return kb;
      if (SEM_MAP.size) {
        const rrfHits = rankRRF(text, 3);
        if (rrfHits.length) {
          const h0 = rrfHits[0];
          const sem1 = rrfHits.length > 1 ? rrfHits[1].sem : 0;
          if (h0.qhits >= 2 && ((h0.sem >= 0.72 && h0.sem - sem1 >= 0.04) || (h0.lex >= 0.4 && h0.sem >= 0.65))) {
            return h0.entry;
          }
        }
      }
      return null;
    }

    // The best score is often the most generic entry, because its keywords nest
    // ("docker", "compose", "docker compose"). Among the entries that match, the
    // one whose words explain most of the question wins; a command card has to
    // beat it strictly. A keyword equal to the whole question is a curator's
    // decision and settles it. Mirrored in qa.py (_most_specific).
    function mostSpecific(kb, kbScore, near, cards, inputNorm, text) {
      const toks = subject(text), exps = toks.map(t => expandEnTokens([t]));
      if (toks.length < 2) return kb;
      const fit = (e, s) => {
        const v = vocabOf(e);
        return Math.min(s, FIT_CAP) + FIT_COVERAGE * share(v.all, toks, exps) + FIT_TITLE * share(v.title, toks, exps);
      };
      const pinned = e => (e.keywords || []).some(k => norm(k) === inputNorm);
      if (pinned(kb)) return kb;
      for (const c of near) if (pinned(c.e)) return c.e;
      let out = kb, top = fit(kb, kbScore), card = null;
      for (const c of near) {
        if (c.e === kb) continue;
        const f = fit(c.e, c.s);
        if (f > top) { top = f; out = c.e; }
      }
      for (const c of cards) {
        const f = fit(c.e, c.s);
        if (f > top) { top = f; card = c.e; }
      }
      return card ? cardEntry(card) : out;
    }

    function detectAct(text) {
      if (!DIALOG) return null;
      const n = norm(text);
      const cands = [n];
      const sp = n.indexOf(' ');
      if (sp > 0 && DIALOG.fillers.includes(n.slice(0, sp))) cands.push(n.slice(sp + 1));
      for (const a of DIALOG.acts) {
        for (const c of cands) if (a.triggers.includes(c)) return a.id;
      }
      return null;
    }

    function suggest(raw, limit) {
      if (!DB || !DB.entries) return [];
      const cap = limit || 5;
      const inputNorm = norm(raw);
      const inputTokens = tokens(raw);
      if (!inputTokens.length && inputNorm.length < 3) return [];
      const scored = [];
      for (const entry of DB.entries) {
        let s = scoreEntry(entry, inputNorm, inputTokens);
        if (inputNorm.length >= 4 && norm(entry.question).includes(inputNorm)) s += 3;
        if (s >= 1) scored.push({ entry: entry, s: s });
      }
      scored.sort((a, b) => b.s - a.s);
      return scored.slice(0, cap).map(x => x.entry);
    }

    // The words of an entry: its title, and title plus keywords.
    function vocabOf(entry) {
      let v = VOCABS.get(entry.id);
      if (!v || v.entry !== entry) {
        const title = [...new Set(norm(entry.question || entry.q || '').split(' '))];
        const all = new Set(title);
        for (const kw of (entry.keywords || [])) for (const w of norm(kw).split(' ')) all.add(w);
        v = { entry: entry, title: title, all: [...all] };
        VOCABS.set(entry.id, v);
      }
      return v;
    }

    // Share of the question (idf-weighted, so "funziona" weighs little and an
    // unknown word weighs most) that a list of words accounts for.
    function share(words, toks, exps) {
      if (!toks.length) return 1;
      const set = new Set(words);
      const capped = toks.length > 32 ? toks.slice(0, 32) : toks;
      let hit = 0, all = 0;
      for (let i = 0; i < capped.length; i++) {
        const w = IDF_MAP && IDF_MAP.has(capped[i]) ? IDF_MAP.get(capped[i]) : (IDF_MAX || 1);
        all += w;
        const exp = exps[i];
        let matched = false;
        for (let j = 0; j < exp.length; j++) {
          if (set.has(exp[j])) { matched = true; break; }
        }
        if (!matched && capped.length <= 16) {
          for (let j = 0; j < exp.length; j++) {
            const x = exp[j];
            if (words.some(y => wordBest(y, [x]) >= 0.8)) { matched = true; break; }
          }
        }
        if (matched) hit += w;
      }
      return hit / all;
    }

    // The words of the question that carry its subject.
    function subject(text) {
      const toks = tokens(text), own = toks.filter(t => !FILLERS.has(t));
      return own.length ? own : toks;
    }

    function coverage(entry, text) {
      const toks = subject(text);
      return share(vocabOf(entry).all, toks, toks.map(t => expandEnTokens([t])));
    }

    // English is recognized by its function words: the corpus is Italian, so the
    // idf weights of English words say nothing about how rare they are.
    function isEnglish(text) {
      return norm(text).split(' ').some(w => EN_WORDS.has(w));
    }

    // What ties the question to the entry when some of its words stay unexplained:
    // 'word' a word of the entry, 'vague' only words that mean something else too
    // ("trappola per topi" is not about honeypots), 'typo' only a resemblance
    // ("sugo al pomodoro" is not about sudo). A question explained in full is 'word'.
    function grip(entry, text) {
      const words = vocabOf(entry).all, set = new Set(words);
      let missing = false, vague = false, typo = false;
      for (const t of subject(text)) {
        const exp = expandEnTokens([t]);
        if (exp.some(x => set.has(x) || words.some(w => sameStem(x, w)))) {
          if (!VAGUE.has(t)) return 'word';
          vague = true;
        } else if (exp.some(x => words.some(w => wordBest(w, [x]) >= 0.8))) typo = true;
        else missing = true;
      }
      return !missing ? 'word' : vague ? 'vague' : typo ? 'typo' : 'word';
    }

    // Whether an answer should be served, or only proposed. A refusal, the help
    // entry and a match decided by the conversation are always served.
    function isConfident(entry, text) {
      if (!entry || entry.kind === 'guard' || entry.id === 'st-emotivo' || viaCtx) return true;
      if (offTopic(entry, text) || lacksVerb(entry, text) || grip(entry, text) === 'typo') return false;
      const own = scoreEntry(entry, norm(text), expandEnTokens(tokens(text)));
      if (own >= 2 && String(entry.id).indexOf('st-') === 0 && (entry.keywords || []).some(k => k.indexOf(' ') > 0 && (' ' + norm(text) + ' ').includes(' ' + norm(k) + ' '))) return true;   // a whole phrase of small talk was said
      if (entry.kind === 'ground') return coverage(entry, text) >= GROUND_COVERAGE;
      if (own >= SURE_SCORE) return coverage(entry, text) >= (isEnglish(text) ? SERVE_COVERAGE_EN : SERVE_COVERAGE);
      return coverage(entry, text) >= SURE_COVERAGE;
    }

    // Entries to propose instead of an answer nobody can vouch for. An entry that
    // shares no subject word with the question is noise, however near its vector is.
    function candidates(entry, text, limit) {
      const toks = subject(text), exps = toks.map(t => expandEnTokens([t]));
      const out = [];
      const add = (e, always) => {
        if (!e || !e.slug || out.some(c => c.e === e) || (!always && offTopic(e, text))) return;
        out.push({ e: e, s: share(vocabOf(e).all, toks, exps), always: always });
      };
      add(entry);
      for (const s of (entry && entry.kind === 'command' && entry.suggest) || []) {
        add((DB.entries || []).find(e => e.slug === s), true);
      }
      // a comparison nobody wrote: the page of each side is the useful thing to show
      for (const side of sides(text) || []) add(pageOf(side), true);
      for (const h of rankRRF(text, 6)) add(h.entry);
      const top = out.reduce((m, c) => Math.max(m, c.s), 0);
      return out.filter(c => c.always || (c.s > 0 && c.s >= top * CAND_RATIO))
        .map(c => c.e).slice(0, limit || 3);
    }

    // "X o Y", "X vs Y", "X oppure Y": the last word before and the first word after.
    function sides(text) {
      const raw = String(text || '').toLowerCase().replace(/[^a-z0-9\u00c0-\u017f.+\s-]/g, ' ');
      const m = raw.match(/([a-z0-9][\w.+-]*)(?:\s+(?:server|linux))?\s+(?:o|oppure|vs|versus|or)\s+([a-z0-9][\w.+-]*)/);
      if (!m) return null;
      const a = norm(m[1]), b = norm(m[2]);
      if (a.length < 2 || b.length < 2 || STOPWORDS.has(a) || STOPWORDS.has(b) || a === b) return null;
      return [a, b];
    }

    // The entry about one thing: its name is a keyword and is in the title.
    function pageOf(name) {
      let hit = null, len = Infinity;
      for (const e of (DB.entries || [])) {
        if (!e.slug || !(e.keywords || []).some(k => norm(k) === name)) continue;
        const t = norm(e.question).split(' ');
        if (t.includes(name) && t.length < len) { hit = e; len = t.length; }
      }
      return hit;
    }

    // Reasons not to serve an entry whatever it scored: a comparison it knows no
    // side of, or a page about one of the author's projects for a question that
    // does not name that project (its words are everybody's: docker, install, port).
    function offTopic(entry, text) {
      if (norm(entry.question || entry.q) === norm(text)) return false;
      if (grip(entry, text) === 'vague') return true;
      const s = sides(text);
      if (s && s.some(pageOf) && entry.kind === 'command' && !(entry.keywords || []).some(k => s.every(x => norm(k).split(' ').includes(x)))) return true;
      if (s && entry.slug) {
        const words = vocabOf(entry).all;
        if (!s.some(x => words.includes(x))) return true;
      }
      if (String(entry.id).indexOf('repo-') === 0) {
        const own = projectOf(entry);
        const said = new Set(tokens(text).concat(norm(text).split(' ')));
        if (own.length && !own.some(w => said.has(w) || [...said].some(t => t.length >= 5 && damerau1(t, w)))) return true;
      }
      return false;
    }

    // The verbs of a how-to: infinitives ("spostare una vm") and first persons after
    // "come" ("come lo allargo"). "Il riavvio" and "cpu ferma" are not verbs to do.
    function verbs(text) {
      const w = norm(text).split(' ');
      return w.filter((t, i) => ACTIONS.some(a => t.indexOf(a) === 0) &&
        (/(?:are|ere|ire|ar(?:lo|la|li|le))$/.test(t) ||
         (/o$/.test(t) && (w[i - 1] === 'come' || (w[i - 2] === 'come' && /^(?:lo|la|li|le|si)$/.test(w[i - 1]))))));
    }

    // A question about doing something, and a page that only knows the thing.
    function lacksVerb(entry, text) {
      if (!entry.slug || norm(entry.question) === norm(text)) return false;
      const todo = verbs(text);
      if (!todo.length || coverage(entry, text) >= ACTION_COVERAGE) return false;
      const words = vocabOf(entry).all;
      return !todo.some(t => words.some(x => x.slice(0, 5) === t.slice(0, 5)));
    }

    // The words that name the project of a repo-* page: those of its id that its title also has.
    function projectOf(entry) {
      const title = new Set(norm(entry.question).split(' '));
      return norm(entry.id.slice(5)).split(' ').filter(w => w.length > 2 && title.has(w)).slice(0, 2);
    }

    // Second reading of a question that got no answer: words typed without the
    // space between them, and one-letter slips. The words come from the corpus and
    // from lexicon.json ("common"). Never consulted when the first reading is
    // answered, so it cannot change an answer, only add one.
    let WORDS = null, SLIPS = null;

    function deletes(w) {
      const out = [w];
      for (let i = 0; i < w.length; i++) out.push(w.slice(0, i) + w.slice(i + 1));
      return out;
    }

    function buildWords() {
      WORDS = new Map();   // word -> cost: the words people say cost less than the rest of the corpus
      for (const w of VOCAB) WORDS.set(w, 1.2);
      for (const e of (DB.entries || []).concat(COMMANDS)) {
        for (const w of norm(e.question || e.q).split(' ')) if (w.length >= 3) WORDS.set(w, 1.2);
      }
      for (const w of (TOOLS && TOOLS.SERVICE_NAMES) || []) if (/^[a-z0-9]{3,}$/.test(w)) WORDS.set(w, 1.1);
      for (const w of STOPWORDS) if (w.length > 1) WORDS.set(w, 1);
      for (const w of (DB.lexicon && DB.lexicon.common) || []) WORDS.set(w, 1);
      for (const w of 'a e o i'.split(' ')) WORDS.set(w, 1.3);
      SLIPS = new Map();
      for (const w of WORDS.keys()) {
        if (w.length < 4) continue;
        for (const d of deletes(w)) { const l = SLIPS.get(d); if (l) l.push(w); else SLIPS.set(d, [w]); }
      }
    }

    // The known word one slip away from t. Ties go to the cheaper word.
    function nearest(t) {
      let best = null, cost = Infinity;
      const seen = new Set();
      for (const d of deletes(t)) {
        for (const w of SLIPS.get(d) || []) {
          if (seen.has(w)) continue;
          seen.add(w);
          // Swapping two letters may move the first one; a different first letter is another word (gatti, fatti).
          if (!damerau1(t, w) || (w[0] !== t[0] && w.length === t.length && w[0] !== t[1])) continue;
          const c = WORDS.get(w) + (w[0] === t[0] ? 0 : 0.2) + (w.length === t.length ? 0 : 0.1);
          if (c < cost) { cost = c; best = w; }
        }
      }
      return best;
    }

    // The short words people run into the next one: "ilcertificato", "comesi". Not "do" or "to": dolore is not "do lora".
    const GLUE = new Set('a e o i il lo la le li gli un di da in su al si mi ti ci vi ho ha se ma ne'.split(' '));

    // Cheapest way to cut t into known words, with at most one slip in all.
    function cut(t) {
      const n = t.length;
      const at = Array.from({ length: n + 1 }, () => [null, null]);   // [no slip used, slip used]
      at[0][0] = { c: 0, w: [] };
      const put = (j, k, c, w) => { if (!at[j][k] || c < at[j][k].c) at[j][k] = { c: c, w: w }; };
      for (let i = 0; i < n; i++) {
        for (let k = 0; k < 2; k++) {
          const cur = at[i][k];
          if (!cur) continue;
          for (let j = i + 1; j <= Math.min(n, i + 18); j++) {
            const s = t.slice(i, j);
            // short words cost more: without this, noise is cut into articles
            const base = s.length === 1 ? (i === 0 && j < n ? 0.3 : 1.2) : s.length === 2 ? 0.4 : s.length === 3 ? 0.2 : 0;
            if (WORDS.has(s)) put(j, k, cur.c + WORDS.get(s) + base, cur.w.concat(s));
            else if (k === 0 && s.length >= 4) {
              const fix = nearest(s);
              if (fix) put(j, 1, cur.c + WORDS.get(fix) + (s.length < 6 ? 2.4 : 1.6), cur.w.concat(fix));
            }
          }
        }
      }
      const a = at[n][0], b = at[n][1];
      // Words typed together end on a word that means something: "mele" is not "me le", "restano" is not "resta no".
      const ends = x => x && (x.w.length < 2 || (x.w[x.w.length - 1].length > 2 && x.w.every((w, i) => w.length > 2 || i === x.w.length - 1 || GLUE.has(w)))) ? x : null;
      const a1 = ends(a), b1 = ends(b);
      const r = a1 && b1 ? (a1.c <= b1.c ? a1 : b1) : (a1 || b1);
      // at least three letters a word on average: "xqzaeio" is not a sentence
      return r && r.w.length && n / r.w.length >= (r.w.length === 2 ? 2 : 2.6) ? r.w : null;
    }

    function respell(text) {
      if (!DB) return null;
      const raw = norm(text);
      if (!raw || raw.length > 160) return null;
      if (!WORDS) buildWords();
      let changed = false;
      const out = [];
      for (const t of raw.split(' ')) {
        if (WORDS.has(t) || t.length < 3 || /\d/.test(t)) { out.push(t); continue; }
        let w = null;
        if (t.length === 3) {
          for (const s of ['cosa', 'come', 'dove', 'chi', 'che', 'per', 'non', 'con', 'puo']) if (damerau1(t, s)) { w = [s]; break; }
        } else {
          w = cut(t);
        }
        if (w && w.join(' ') !== t) { changed = true; out.push(...w); } else out.push(t);
      }
      return changed ? out.join(' ') : null;
    }

    function query(text, opts) {
      const r = queryOnce(text, opts);
      if (r.layer !== 'none' && r.layer !== 'unsure') return r;
      const again = respell(text);
      if (!again) return r;
      const r2 = queryOnce(again, opts);
      if (r2.layer === 'none' || r2.layer === 'unsure') return r;
      r2.readAs = again;
      return r2;
    }

    function queryOnce(text, opts) {
      if (TOOLS && typeof TOOLS.detect === 'function') {
        const fp = TOOLS.detect(text, Object.assign({ ports: PORTS }, opts || {}));
        if (fp) return { layer: 'tool', fastPath: fp, entry: null };
      }
      const entry = match(text);
      if (!entry) return { layer: 'none', fastPath: null, entry: null };
      const layer = entry.kind || (entry.slug ? 'kb' : 'smalltalk');
      if (!isConfident(entry, text)) return { layer: 'unsure', fastPath: null, entry: null, candidates: candidates(entry, text) };
      if (entry.slug || entry.kind === 'command' || entry.kind === 'ground') setCtx(entry);
      return { layer: layer, fastPath: null, entry: entry };
    }

    function resolve(question) {
      let q = question;
      let e = match(q);
      if (!e || !isConfident(e, q)) {
        const again = respell(q);
        const e2 = again && match(again);
        if (e2 && isConfident(e2, again)) { e = e2; q = again; }
      }
      if (!e) return { status: 'none', entry: null, question: q, candidates: [] };
      if (e.kind === 'guard') return { status: 'refused', entry: e, question: q, candidates: [] };
      if (!isConfident(e, q)) {
        const c = (e.slug || e.kind === 'command') ? candidates(e, q, 3) : [];
        return c.length
          ? { status: 'unsure', entry: e, question: q, candidates: c }
          : { status: 'none', entry: null, question: q, candidates: [] };
      }
      return { status: 'answered', entry: e, question: q, candidates: [] };
    }

    if (DB || COMMANDS.length) buildVocab();

    return {
      setData: setData,
      buildVocab: buildVocab,
      tokens: tokens,
      scoreEntry: scoreEntry,
      match: match,
      resolve: resolve,
      detectAct: detectAct,
      setCtx: setCtx,
      getCtx: getCtx,
      resetCtx: resetCtx,
      suggest: suggest,
      rankRRF: rankRRF,
      isConfident: isConfident,
      respell: respell,
      candidates: candidates,
      query: query,
      threadStack: threadStack,
    };
  }

  const ACT_SKIP = ['```', '- ', '|', '#', '*Te l', '1. ', '['];
  const ACT_CODE = /```[a-z0-9]*\n[\s\S]*?\n```/;
  const ACT_TITLE = /^\*\*[^*]+\*\*$/;

  function countOf(s, sub) { return s.split(sub).length - 1; }

  function firstSentence(md) {
    for (const para of md.replace(new RegExp(ACT_CODE.source, 'g'), '\n\n').split('\n\n')) {
      let p = para.trim();
      if (!p || ACT_SKIP.some(k => p.startsWith(k)) || ACT_TITLE.test(p)) continue;
      p = p.split(/\s+/).join(' ');
      let out = '';
      for (const s of p.split(/(?<=[.!?])\s+/)) {
        out = (out + ' ' + s).trim();
        if (countOf(out, '**') % 2 === 0 && countOf(out, '`') % 2 === 0 && out.length >= 40) break;
      }
      if (out.endsWith(':')) continue;
      return out;
    }
    return null;
  }

  function firstCode(entry, idx) {
    const ans = entry.answers;
    for (const a of [ans[idx % ans.length]].concat(ans)) {
      const m = a.match(ACT_CODE);
      if (m) return m[0];
    }
    return null;
  }

  // What a reply to three numbered choices picks: 1, 2 or 3, 0 for none of them, null when it is something else.
  const CHOICE_WORDS = { 1: 1, uno: 1, prima: 1, primo: 1, 2: 2, due: 2, seconda: 2, secondo: 2, 3: 3, tre: 3, terza: 3, terzo: 3,
    nessuna: 0, nessuno: 0, niente: 0, basta: 0, no: 0 };
  function pickChoice(text) {
    const w = norm(text).replace(/^(?:(?:vai con|scelgo|voglio|numero|opzione|scelta|la|il|l) )+/, '').replace(/ grazie$/, '');
    return Object.prototype.hasOwnProperty.call(CHOICE_WORDS, w) ? CHOICE_WORDS[w] : null;
  }

  // The code of an answer starts closed when its page says what a thing is, unless the page or the
  // person asks how to do something with it. Every other question shows its code at once.
  const WHAT_IS = /^(?:che )?(?:cos e|cosa e|cosa sono)\b/;
  const HOW_TO = new RegExp('\\bcome (?:si|(?!\\w+[ao]no\\b)\\w+(?:o|[aei]re|[aei]r(?:l[oaie]|ne)))\\b'
    + '|\\b(?:config|configur\\w*|install\\w*|setup|esemp\\w*|example\\w*|comand[oi]|commands?|codice|code|snippet|script|sintassi|syntax)\\b'
    + '|\\bhow (?:to|do|can|should)\\b');
  function codeStartsClosed(question, asked) {
    const q = norm(question || '');
    return WHAT_IS.test(q) && !HOW_TO.test(q) && !HOW_TO.test(norm(asked || ''));
  }

  return {
    VERSION: VERSION,
    CMD_MIN: CMD_MIN,
    GROUND_MIN: GROUND_MIN,
    CTX_CONFIDENT: CTX_CONFIDENT,
    CTX_MIN: CTX_MIN,
    CTX_CAP: CTX_CAP,
    CTX_MAX_TOKENS: CTX_MAX_TOKENS,
    STOPWORDS: STOPWORDS,
    EN_TO_IT: EN_TO_IT,
    norm: norm,
    expandEnTokens: expandEnTokens,
    dice: dice,
    damerau1: damerau1,
    wordBest: wordBest,
    cardEntry: cardEntry,
    scoreEntry: scoreEntry,
    firstSentence: firstSentence,
    firstCode: firstCode,
    codeStartsClosed: codeStartsClosed,
    pickChoice: pickChoice,
    create: create,
  };
});

/* @fabgpt-provenance-end | file:engine.js | fp:5d5ec331da0cc784 | https://chat.fabriziosalmi.com/ */
