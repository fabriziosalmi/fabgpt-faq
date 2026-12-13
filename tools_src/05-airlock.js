/* FabGPT-FAQ: Aerospace-Grade 3-Mode Airlock Contract & Verifier (tools_src/05-airlock.js).
 * Zero external dependencies: pure synchronous SHA-256, canonical JSON serializer,
 * fail-closed schema & integrity verification, and offline EOL/LTS lookup plugin.
 * Default operating mode is strictly 'airgap' (0 bytes egress).
 */
(function (root) {
  'use strict';
  var FT = (typeof module === 'object' && module.exports) ? module.exports : root.FabTools;
  if (!FT || typeof FT.register !== 'function') return;

  var SCHEMA_ID = 'fabgpt-airlock-v1';
  var STORAGE_KEY = 'fabgpt_airlock_v1';
  var ALLOWLIST_ENDPOINT = 'airlock/snapshot-v1.json';

  /* ---------- Pure synchronous SHA-256 (FIPS 180-4, zero deps) ---------- */

  var K = [
    0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5,
    0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
    0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
    0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
    0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
    0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
    0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
    0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2
  ];

  function utf8Bytes(str) {
    if (typeof TextEncoder !== 'undefined') return new TextEncoder().encode(str);
    if (typeof Buffer !== 'undefined') return new Uint8Array(Buffer.from(str, 'utf8'));
    var out = [];
    for (var i = 0; i < str.length; i++) {
      var c = str.charCodeAt(i);
      if (c < 0x80) out.push(c);
      else if (c < 0x800) out.push(0xc0 | (c >> 6), 0x80 | (c & 0x3f));
      else out.push(0xe0 | (c >> 12), 0x80 | ((c >> 6) & 0x3f), 0x80 | (c & 0x3f));
    }
    return new Uint8Array(out);
  }

  function sha256Hex(str) {
    var msg = utf8Bytes(String(str));
    var bitLen = msg.length * 8;
    var padLen = ((msg.length + 9 + 63) >> 6) << 6;
    var buf = new Uint8Array(padLen);
    buf.set(msg);
    buf[msg.length] = 0x80;
    var hi = Math.floor(bitLen / 0x100000000);
    var lo = bitLen >>> 0;
    buf[padLen - 8] = (hi >>> 24) & 255; buf[padLen - 7] = (hi >>> 16) & 255;
    buf[padLen - 6] = (hi >>> 8) & 255; buf[padLen - 5] = hi & 255;
    buf[padLen - 4] = (lo >>> 24) & 255; buf[padLen - 3] = (lo >>> 16) & 255;
    buf[padLen - 2] = (lo >>> 8) & 255; buf[padLen - 1] = lo & 255;

    var H = [0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a, 0x510e527f, 0x9b05688c, 0x1f83d9ab, 0x5be0cd19];
    var W = new Int32Array(64);
    for (var off = 0; off < padLen; off += 64) {
      for (var i = 0; i < 16; i++) {
        W[i] = (buf[off + i * 4] << 24) | (buf[off + i * 4 + 1] << 16) | (buf[off + i * 4 + 2] << 8) | buf[off + i * 4 + 3];
      }
      for (var j = 16; j < 64; j++) {
        var s0 = ((W[j - 15] >>> 7) | (W[j - 15] << 25)) ^ ((W[j - 15] >>> 18) | (W[j - 15] << 14)) ^ (W[j - 15] >>> 3);
        var s1 = ((W[j - 2] >>> 17) | (W[j - 2] << 15)) ^ ((W[j - 2] >>> 19) | (W[j - 2] << 13)) ^ (W[j - 2] >>> 10);
        W[j] = (W[j - 16] + s0 + W[j - 7] + s1) | 0;
      }
      var a = H[0], b = H[1], c = H[2], d = H[3], e = H[4], f = H[5], g = H[6], h = H[7];
      for (var t = 0; t < 64; t++) {
        var S1 = ((e >>> 6) | (e << 26)) ^ ((e >>> 11) | (e << 21)) ^ ((e >>> 25) | (e << 7));
        var ch = (e & f) ^ ((~e) & g);
        var temp1 = (h + S1 + ch + K[t] + W[t]) | 0;
        var S0 = ((a >>> 2) | (a << 30)) ^ ((a >>> 13) | (a << 19)) ^ ((a >>> 22) | (a << 10));
        var maj = (a & b) ^ (a & c) ^ (b & c);
        var temp2 = (S0 + maj) | 0;
        h = g; g = f; f = e; e = (d + temp1) | 0;
        d = c; c = b; b = a; a = (temp1 + temp2) | 0;
      }
      H[0] = (H[0] + a) | 0; H[1] = (H[1] + b) | 0; H[2] = (H[2] + c) | 0; H[3] = (H[3] + d) | 0;
      H[4] = (H[4] + e) | 0; H[5] = (H[5] + f) | 0; H[6] = (H[6] + g) | 0; H[7] = (H[7] + h) | 0;
    }
    var hex = '';
    for (var x = 0; x < 8; x++) hex += ('00000000' + (H[x] >>> 0).toString(16)).slice(-8);
    return hex;
  }

  /* ---------- Canonical JSON (matches Python sort_keys=True, separators=(",", ":")) ---------- */

  function canonicalJson(val) {
    if (val === null || typeof val !== 'object') return JSON.stringify(val);
    if (Array.isArray(val)) return '[' + val.map(canonicalJson).join(',') + ']';
    var keys = Object.keys(val).sort();
    return '{' + keys.map(function (k) { return JSON.stringify(k) + ':' + canonicalJson(val[k]); }).join(',') + '}';
  }

  /* ---------- Built-in Verified Baseline Snapshot (0 egress default) ---------- */

  // The same data as airlock/snapshot-v1.json (a unit test compares them). `status` is the phase
  // before the EOL date: whether support has ended is worked out from `eol` and today's date.
  // eol: a date, 'rolling' (no end per version) or 'n/d' (the project has not announced it).
  var BASELINE_PAYLOAD = {
    schema: SCHEMA_ID,
    generated_at: '2026-12-13T00:00:00Z',
    tables: {
      lts_versions: {
        'debian:11': { name: 'Debian 11 Bullseye', eol: '2026-08-31', status: 'lts', next: 'Debian 12, poi 13' },
        'debian:12': { name: 'Debian 12 Bookworm', eol: '2028-06-30', status: 'lts', next: 'Debian 13 Trixie' },
        'debian:13': { name: 'Debian 13 Trixie', eol: '2030-06-30', status: 'supported', next: 'Corrente' },
        'ubuntu:20.04': { name: 'Ubuntu 20.04 LTS Focal', eol: '2025-05-31', status: 'supported', next: 'Ubuntu 22.04, poi 24.04 LTS' },
        'ubuntu:22.04': { name: 'Ubuntu 22.04 LTS Jammy', eol: '2027-06-01', status: 'supported', next: 'Ubuntu 24.04 LTS' },
        'ubuntu:24.04': { name: 'Ubuntu 24.04 LTS Noble', eol: '2029-05-31', status: 'supported', next: 'Ubuntu 26.04 LTS' },
        'ubuntu:26.04': { name: 'Ubuntu 26.04 LTS', eol: '2031-05-29', status: 'supported', next: 'Corrente' },
        'proxmox:7': { name: 'Proxmox VE 7.x', eol: '2024-07-31', status: 'supported', next: 'Proxmox VE 8.x, poi 9.x' },
        'proxmox:8': { name: 'Proxmox VE 8.x', eol: '2026-08-31', status: 'supported', next: 'Proxmox VE 9.x' },
        'proxmox:9': { name: 'Proxmox VE 9.x', eol: 'n/d', status: 'supported', next: 'Corrente' },
        'postgres:13': { name: 'PostgreSQL 13', eol: '2025-11-13', status: 'supported', next: 'PostgreSQL 18' },
        'postgres:14': { name: 'PostgreSQL 14', eol: '2026-11-12', status: 'supported', next: 'PostgreSQL 18' },
        'postgres:15': { name: 'PostgreSQL 15', eol: '2027-11-11', status: 'supported', next: 'PostgreSQL 18' },
        'postgres:16': { name: 'PostgreSQL 16', eol: '2028-11-09', status: 'supported', next: 'PostgreSQL 18' },
        'postgres:17': { name: 'PostgreSQL 17', eol: '2029-11-08', status: 'supported', next: 'PostgreSQL 18' },
        'postgres:18': { name: 'PostgreSQL 18', eol: '2030-11-14', status: 'supported', next: 'Corrente' },
        'postgres:19': { name: 'PostgreSQL 19', eol: '2031-11-19', status: 'supported', next: 'Corrente' },
        'openssl:1.1.1': { name: 'OpenSSL 1.1.1', eol: '2023-09-11', status: 'supported', next: 'OpenSSL 3.5 LTS' },
        'openssl:3.0': { name: 'OpenSSL 3.0 LTS', eol: '2026-09-07', status: 'supported', next: 'OpenSSL 3.5 LTS' },
        'openssl:3.5': { name: 'OpenSSL 3.5 LTS', eol: '2030-04-08', status: 'supported', next: 'Corrente' },
        'openssl:3.6': { name: 'OpenSSL 3.6', eol: '2026-11-01', status: 'supported', next: 'OpenSSL 3.5 LTS / 4.x' },
        'openssl:4.0': { name: 'OpenSSL 4.0', eol: '2027-05-14', status: 'supported', next: 'OpenSSL 4.1' },
        'openssl:4.1': { name: 'OpenSSL 4.1', eol: '2027-11-23', status: 'supported', next: 'Corrente' },
        'nginx:1.24': { name: 'Nginx 1.24', eol: '2024-04-23', status: 'supported', next: 'Nginx 1.30 Stable' },
        'nginx:1.26': { name: 'Nginx 1.26', eol: '2025-04-23', status: 'supported', next: 'Nginx 1.30 Stable' },
        'nginx:1.28': { name: 'Nginx 1.28', eol: '2026-04-14', status: 'supported', next: 'Nginx 1.30 Stable' },
        'nginx:1.30': { name: 'Nginx 1.30 Stable', eol: 'n/d', status: 'supported', next: 'Corrente' },
        'caddy:2': { name: 'Caddy 2.x', eol: 'rolling', status: 'supported', next: 'Ultima minor 2.x' }
      },
      cab_milestones: {
        sc081v3_200d: '2026-03-15',
        sc081v3_100d: '2027-03-15',
        sc081v3_47d: '2029-03-15'
      }
    }
  };

  var activeState = {
    mode: 'airgap',
    source: 'builtin-baseline',
    verified: true,
    generated_at: BASELINE_PAYLOAD.generated_at,
    sha256: sha256Hex(canonicalJson(BASELINE_PAYLOAD)),
    tables: BASELINE_PAYLOAD.tables
  };

  /* ---------- Fail-Closed Bundle Verifier & Loader ---------- */

  function verifyBundle(bundle) {
    if (!bundle || typeof bundle !== 'object' || Array.isArray(bundle)) {
      return { ok: false, error: 'Bundle non valido: atteso oggetto JSON.' };
    }
    if (bundle.schema !== SCHEMA_ID) {
      return { ok: false, error: 'Schema non supportato: atteso ' + SCHEMA_ID + '.' };
    }
    if (typeof bundle.generated_at !== 'string' || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z$/.test(bundle.generated_at)) {
      return { ok: false, error: 'Campo generated_at non valido (atteso ISO-8601 UTC).' };
    }
    var tables = bundle.tables;
    if (!tables || typeof tables !== 'object' || Array.isArray(tables)) {
      return { ok: false, error: 'Campo tables mancante o malformato.' };
    }
    var reqTables = ['cab_milestones', 'lts_versions'];
    for (var ti = 0; ti < reqTables.length; ti++) {
      var tVal = tables[reqTables[ti]];
      if (!tVal || typeof tVal !== 'object' || Array.isArray(tVal)) {
        return { ok: false, error: 'Tabella obbligatoria mancante o malformata: ' + reqTables[ti] + '.' };
      }
    }
    if (typeof bundle.sha256 !== 'string' || !/^[0-9a-f]{64}$/.test(bundle.sha256)) {
      return { ok: false, error: 'Digest sha256 mancante o non valido (attesi 64 char hex).' };
    }
    // Pure data guard: reject executable/prototype-pollution keys
    var rawStr = canonicalJson({ schema: bundle.schema, generated_at: bundle.generated_at, tables: bundle.tables });
    if (/__proto__|constructor|prototype/.test(rawStr)) {
      return { ok: false, error: 'Chiavi riservate rilevate nel payload: rifiutato (fail-closed).' };
    }
    var computed = sha256Hex(rawStr);
    if (computed !== bundle.sha256) {
      return { ok: false, error: 'SHA-256 mismatch (atteso ' + bundle.sha256.slice(0, 12) + '..., calcolato ' + computed.slice(0, 12) + '...): rifiutato (fail-closed).' };
    }
    return { ok: true, sha256: computed, generated_at: bundle.generated_at, tables: Object.keys(bundle.tables) };
  }

  var lastHydrateError = null;

  function loadBundle(bundle, sourceLabel) {
    var v = verifyBundle(bundle);
    if (!v.ok) return v; // Fail-closed: activeState stays untouched
    if (activeState && activeState.generated_at && bundle.generated_at < activeState.generated_at) {
      return { ok: false, error: 'Snapshot precedente allo stato attivo (' + bundle.generated_at + ' < ' + activeState.generated_at + '): rollback rifiutato.' };
    }
    lastHydrateError = null;
    activeState = {
      mode: 'airgap', // Always returns immediately to sealed airgap after verification
      source: sourceLabel || 'airlock-snapshot',
      verified: true,
      generated_at: bundle.generated_at,
      sha256: v.sha256,
      tables: bundle.tables
    };
    try {
      if (typeof localStorage !== 'undefined') {
        localStorage.setItem(STORAGE_KEY, JSON.stringify(bundle));
      }
    } catch (_) {}
    return { ok: true, status: getStatus() };
  }

  function clearBundle() {
    lastHydrateError = null;
    try {
      if (typeof localStorage !== 'undefined') localStorage.removeItem(STORAGE_KEY);
    } catch (_) {}
    activeState = {
      mode: 'airgap',
      source: 'builtin-baseline',
      verified: true,
      generated_at: BASELINE_PAYLOAD.generated_at,
      sha256: sha256Hex(canonicalJson(BASELINE_PAYLOAD)),
      tables: BASELINE_PAYLOAD.tables
    };
    return getStatus();
  }

  function getStatus() {
    return {
      mode: activeState.mode,
      source: activeState.source,
      verified: activeState.verified,
      cutoffDate: activeState.generated_at.slice(0, 10),
      generated_at: activeState.generated_at,
      sha256: activeState.sha256,
      tables: Object.keys(activeState.tables),
      endpoint: ALLOWLIST_ENDPOINT,
      lastError: lastHydrateError
    };
  }

  function getTable(name) {
    return (activeState.tables && activeState.tables[name]) ? activeState.tables[name] : null;
  }

  // Hydrate previously verified airlock snapshot from localStorage (fail-closed, evict damaged entries)
  try {
    if (typeof localStorage !== 'undefined') {
      var saved = localStorage.getItem(STORAGE_KEY);
      if (saved) {
        var parsed = JSON.parse(saved);
        var loaded = loadBundle(parsed, 'airlock-cached');
        if (!loaded || !loaded.ok) {
          lastHydrateError = (loaded && loaded.error) || 'Snapshot cached rifiutato';
          localStorage.removeItem(STORAGE_KEY);
        }
      }
    }
  } catch (err) {
    lastHydrateError = 'Snapshot cached danneggiato: ' + String(err && err.message ? err.message : err);
    try { if (typeof localStorage !== 'undefined') localStorage.removeItem(STORAGE_KEY); } catch (_) {}
  }

  FT.airlock = {
    schema: SCHEMA_ID,
    getMode: function () { return activeState.mode; },
    getStatus: getStatus,
    verifyBundle: verifyBundle,
    loadBundle: loadBundle,
    clearBundle: clearBundle,
    getTable: getTable,
    sha256Hex: sha256Hex,
    canonicalJson: canonicalJson
  };

  /* ---------- Plugin 1: /airlock status inspector ---------- */

  FT.register({
    id: 'airlock_status',
    category: 'security',
    mode: 'airgap',
    priority: 95,
    detect: function (t) {
      if (!/^\s*(?:\/airlock|stato\s+airlock|airlock\s+status)\s*[?!.]*\s*$/i.test(t)) return null;
      var st = getStatus();
      var md = '**Stato Airlock & Isolamento** (3-Mode Contract):\n\n';
      md += '- **Modalita attiva**: `' + st.mode.toUpperCase() + '` (egress 0 byte)\n';
      md += '- **Snapshot verificato**: `' + st.source + '` (cutoff `' + st.cutoffDate + '`)\n';
      md += '- **Integrita SHA-256**: `' + st.sha256.slice(0, 16) + '...' + st.sha256.slice(-8) + '` (**VERIFICATO**, fail-closed)\n';
      md += '- **Tabelle caricate**: ' + st.tables.map(function (k) { return '`' + k + '`'; }).join(', ') + '\n';
      md += '- **Endpoint 1-shot allowlist (WAF/datacenter)**: `' + st.endpoint + '` (singolo `GET` statico, poi ritorno immediato in `AIRGAP`)';
      return {
        kind: 'airlock',
        answer: md,
        suggest: ['air-gap', 'agssh'],
        label: 'Airlock: ' + st.mode.toUpperCase() + ' · cutoff ' + st.cutoffDate
      };
    }
  });

  /* ---------- Plugin 2: EOL / LTS Version Lookup (Airlock-backed) ---------- */

  var ALIAS = {
    pve: 'proxmox', proxmox: 'proxmox', debian: 'debian', ubuntu: 'ubuntu',
    postgresql: 'postgres', postgres: 'postgres', pg: 'postgres',
    openssl: 'openssl', nginx: 'nginx', caddy: 'caddy'
  };
  var LBL = {
    it: { supported: 'Supportato', lts: 'LTS (supporto esteso)', security_only: 'Solo patch sicurezza (pianifica upgrade)', eol: 'EOL (fine supporto: aggiorna subito)' },
    en: { supported: 'Supported', lts: 'LTS (extended support)', security_only: 'Security patches only (plan the upgrade)', eol: 'EOL (support ended: upgrade now)' }
  };
  var STALE_DAYS = 45, MAX_ITEMS = 20, DAY_MS = 86400000;

  function isoDay(ms) { return new Date(ms).toISOString().slice(0, 10); }

  // The end of support is a fact about today's date, not a word somebody has to update in the table.
  function lifeStatus(row, today) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(row.eol)) return row.status;
    if (row.eol < today) return 'eol';
    return row.status === 'eol' ? 'supported' : row.status;
  }

  // "12.5" is tracked as 12, "1.28.3" as 1.28: drop the last part until a row matches.
  function findVersion(tbl, prod, ver) {
    for (var v = ver; v; v = v.indexOf('.') === -1 ? '' : v.slice(0, v.lastIndexOf('.'))) {
      if (Object.prototype.hasOwnProperty.call(tbl, prod + ':' + v)) return tbl[prod + ':' + v];
    }
    return null;
  }

  // "debian 12, postgres 14 e nginx 1.28" -> items, or null when a part is not "product [version]".
  function parseItems(rest) {
    var parts = rest.split(/\s*[,;+&\n]\s*|\s+(?:e|ed|and)\s+/i).filter(Boolean);
    if (parts.length === 1) parts = rest.replace(/(\d[a-z]?)\s+(?=[a-z])/gi, '$1,').split(',');
    var out = [];
    for (var i = 0; i < parts.length; i++) {
      var m = parts[i].trim().match(/^([a-z][a-z-]*?)(?:\s+ve)?(?:\s*v?(\d+(?:\.\d+)*)[a-z]?)?$/i);
      if (!m) return null;
      out.push({ name: m[1].toLowerCase(), prod: ALIAS[m[1].toLowerCase()] || null, ver: m[2] || '' });
    }
    return out;
  }

  function staleNote(st, nowMs, en) {
    var age = Math.floor((nowMs - Date.parse(st.generated_at)) / DAY_MS);
    if (!(age > STALE_DAYS)) return '';
    return '\n\n' + (en
      ? '**Old data:** these dates were read ' + age + ' days ago. Newer versions may be missing: check the vendor page before you decide.'
      : '**Dati vecchi:** queste date sono state lette ' + age + ' giorni fa. Possono mancare versioni più recenti: controlla la pagina del produttore prima di decidere.');
  }

  function nextLabel(next, en) {
    return en ? next.replace('Corrente', 'Current').replace('Ultima minor', 'Latest minor').replace(', poi ', ', then ') : next;
  }

  function eolLabel(eol, en) {
    if (eol === 'n/d') return en ? 'not announced' : 'non annunciata';
    return '`' + eol + '`';
  }

  function eolAnswer(items, st, tbl, nowMs, en) {
    var today = isoDay(nowMs), L = en ? LBL.en : LBL.it;
    var src = '`' + st.cutoffDate + '` · SHA-256 `' + st.sha256.slice(0, 12) + '...`';
    var rowsOf = function (prod) { return Object.keys(tbl).filter(function (k) { return k.indexOf(prod + ':') === 0; }); };
    var line = function (r) {
      var s = lifeStatus(r, today), txt = '- **' + r.name + '**: ';
      if (s === 'eol') txt += (en ? '**out of support** since `' : '**fuori supporto** dal `') + r.eol + '`';
      else if (/^\d/.test(r.eol)) txt += L[s].toLowerCase().replace(/^lts/, 'LTS') + (en ? ' until `' : ' fino al `') + r.eol + '` (' + Math.round((Date.parse(r.eol) - Date.parse(today)) / DAY_MS) + (en ? ' days left)' : ' giorni rimasti)');
      else txt += L[s].toLowerCase() + (r.eol === 'n/d' ? (en ? ', end date not announced' : ', data di fine non annunciata') : (en ? ', no end date per version' : ', nessuna scadenza per versione'));
      return txt + (r.next === 'Corrente' ? '' : (en ? ', move to ' : ', passa a ') + nextLabel(r.next, en));
    };
    var suggest = items.some(function (i) { return i.prod === 'proxmox'; }) ? ['cos-e-proxmox-ve', 'zfs-proxmox'] : ['aggiornamenti-sicurezza-linux'];
    var hit = function (answer, label, sug) { return { kind: 'eol', lang: en ? 'en' : 'it', answer: answer + staleNote(st, nowMs, en), suggest: sug || suggest, label: label }; };

    if (items.length === 1) {
      var it = items[0], prod = it.prod;
      if (!it.ver) {
        var all = rowsOf(prod).map(function (k) { return tbl[k]; });
        if (!all.length) return null;
        return hit((en ? '**LTS / EOL matrix `' : '**Matrice LTS / EOL `') + prod + '`** (' + (en ? 'data of ' : 'dati del ') + src + '):\n\n' + all.map(line).join('\n'),
          'LTS/EOL ' + prod + ' (' + all.length + (en ? ' versions)' : ' versioni)'));
      }
      var row = findVersion(tbl, prod, it.ver);
      if (!row) {
        return hit('**EOL/LTS `' + prod + ' ' + it.ver + '`**: ' + (en ? 'version not in the snapshot (data of ' : 'versione non presente nello snapshot (dati del ') + '`' + st.cutoffDate + '`). ' +
          (en ? 'Versions tracked for `' : 'Versioni censite per `') + prod + '`: ' + rowsOf(prod).map(function (k) { return '`' + k.split(':')[1] + '`'; }).join(', ') + '.',
        'EOL ' + prod + ' ' + it.ver + (en ? ' (n/a)' : ' (n/d)'), ['proxmox-ve', 'backup-321']);
      }
      var s1 = lifeStatus(row, today);
      return hit('**' + row.name + '** (' + (en ? 'verified Airlock snapshot' : 'snapshot Airlock verificato') + '):\n\n' +
        '- **' + (en ? 'Status' : 'Stato') + '**: **' + L[s1] + '**\n' +
        '- **' + (en ? 'EOL date' : 'Data EOL') + '**: ' + eolLabel(row.eol, en) + '\n' +
        '- **' + (en ? 'Suggested path' : 'Percorso consigliato') + '**: ' + nextLabel(row.next, en) + '\n' +
        '- **' + (en ? 'Data of' : 'Dati del') + '**: ' + src,
      row.name + ': ' + (s1 === 'eol' ? 'EOL' : 'EOL ' + (row.eol === 'n/d' ? (en ? 'not announced' : 'non annunciata') : row.eol)));
    }

    var known = [], missing = [];
    items.forEach(function (i) {
      if (!i.prod) { missing.push(i); return; }
      if (!i.ver) { rowsOf(i.prod).forEach(function (k) { known.push(tbl[k]); }); return; }
      var r = findVersion(tbl, i.prod, i.ver);
      if (r) known.push(r); else missing.push(i);
    });
    if (!known.length) return null;
    known = known.filter(function (r, n) { return known.indexOf(r) === n; });
    var dead = known.filter(function (r) { return lifeStatus(r, today) === 'eol'; }).length;
    var head = en ? (dead ? dead + ' of ' + known.length : 'None of ' + known.length) + ' out of support'
      : (dead ? dead + ' su ' + known.length : 'Nessuna su ' + known.length) + ' fuori supporto';
    var md = '**' + head + '** (' + (en ? 'data of ' : 'dati del ') + src + '):\n\n' + known.map(line).join('\n');
    if (missing.length) {
      md += '\n\n' + (en ? '**Not in the snapshot:** ' : '**Non presenti nello snapshot:** ') + missing.map(function (i) { return '`' + (i.name + ' ' + i.ver).trim() + '`'; }).join(', ') + '. ' +
        (en ? 'For the live dates, ask `eol live <product>` (asks consent, sends only the product name).' : 'Per le date live chiedi `eol live <prodotto>` (chiede il consenso, invia solo il nome del prodotto).');
    }
    return hit(md, 'EOL: ' + head);
  }

  FT.register({
    id: 'eol_lookup',
    category: 'infra',
    mode: 'airlock',
    requiresData: ['lts_versions'],
    priority: 73,
    detect: function (t, opts) {
      if (t.length > 600) return null;
      var m = t.match(/^\s*(eol|lts|supporto|support)\s+(?:(?:di|per|of|for)\s+)?([\s\S]+?)\s*[?!.]*\s*$/i);
      var items = m && parseItems(m[2]);
      if (!items || items.length > MAX_ITEMS || !items.some(function (i) { return i.prod; })) return null;
      // Beside a known product, an unknown word counts as a product only if it has a version.
      if (items.some(function (i) { return !i.prod && !i.ver; })) return null;
      var tbl = getTable('lts_versions');
      if (!tbl) return null;
      var en = !!opts && opts.lang === 'en';
      return eolAnswer(items, getStatus(), tbl, opts && typeof opts.now === 'number' ? opts.now : Date.now(), en);
    }
  });
})(typeof self !== 'undefined' ? self : this);
