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

  var BASELINE_PAYLOAD = {
    schema: SCHEMA_ID,
    generated_at: '2026-11-29T00:00:00Z',
    tables: {
      lts_versions: {
        'debian:11': { name: 'Debian 11 Bullseye', eol: '2026-08-31', status: 'eol', next: 'Debian 12 / 13' },
        'debian:12': { name: 'Debian 12 Bookworm', eol: '2028-06-30', status: 'lts', next: 'Debian 13 Trixie' },
        'debian:13': { name: 'Debian 13 Trixie', eol: '2030-06-30', status: 'supported', next: 'Corrente' },
        'ubuntu:20.04': { name: 'Ubuntu 20.04 LTS Focal', eol: '2025-05-31', status: 'eol', next: 'Ubuntu 24.04 LTS' },
        'ubuntu:22.04': { name: 'Ubuntu 22.04 LTS Jammy', eol: '2027-06-01', status: 'supported', next: 'Ubuntu 24.04 LTS' },
        'ubuntu:24.04': { name: 'Ubuntu 24.04 LTS Noble', eol: '2029-05-31', status: 'supported', next: 'Corrente' },
        'proxmox:7': { name: 'Proxmox VE 7.x', eol: '2024-07-31', status: 'eol', next: 'Proxmox VE 8.x' },
        'proxmox:8': { name: 'Proxmox VE 8.x', eol: '2026-08-31', status: 'eol', next: 'Proxmox VE 9.x' },
        'proxmox:9': { name: 'Proxmox VE 9.x', eol: '2028-08-31', status: 'supported', next: 'Corrente' },
        'postgres:13': { name: 'PostgreSQL 13', eol: '2025-11-13', status: 'eol', next: 'PostgreSQL 16 / 17' },
        'postgres:14': { name: 'PostgreSQL 14', eol: '2026-11-12', status: 'eol', next: 'PostgreSQL 16 / 17' },
        'postgres:15': { name: 'PostgreSQL 15', eol: '2027-11-11', status: 'supported', next: 'PostgreSQL 17' },
        'postgres:16': { name: 'PostgreSQL 16', eol: '2028-11-09', status: 'supported', next: 'PostgreSQL 17' },
        'postgres:17': { name: 'PostgreSQL 17', eol: '2029-11-08', status: 'supported', next: 'Corrente' },
        'openssl:1.1.1': { name: 'OpenSSL 1.1.1', eol: '2023-09-11', status: 'eol', next: 'OpenSSL 3.0 LTS / 3.5 LTS' },
        'openssl:3.0': { name: 'OpenSSL 3.0 LTS', eol: '2026-09-07', status: 'eol', next: 'OpenSSL 3.5 LTS' },
        'openssl:3.5': { name: 'OpenSSL 3.5 LTS', eol: '2030-04-08', status: 'supported', next: 'Corrente' },
        'nginx:1.24': { name: 'Nginx 1.24', eol: '2024-05-29', status: 'eol', next: 'Nginx 1.28 Stable' },
        'nginx:1.26': { name: 'Nginx 1.26', eol: '2025-04-23', status: 'eol', next: 'Nginx 1.28 Stable' },
        'nginx:1.28': { name: 'Nginx 1.28 Stable', eol: '2026-04-22', status: 'eol', next: 'Nginx 1.30 Stable' },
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
  var STATUS_LBL = {
    supported: 'Supportato',
    lts: 'LTS (supporto esteso)',
    security_only: 'Solo patch sicurezza (pianifica upgrade)',
    eol: 'EOL (fine supporto: aggiorna subito)'
  };

  FT.register({
    id: 'eol_lookup',
    category: 'infra',
    mode: 'airlock',
    requiresData: ['lts_versions'],
    priority: 73,
    detect: function (t) {
      var m = t.match(/^\s*(?:eol|lts|supporto|support)\s+([a-z]+)(?:\s+([0-9]+(?:\.[0-9]+)*))?\s*[?!.]*\s*$/i);
      if (!m) return null;
      var prod = ALIAS[m[1].toLowerCase()];
      if (!prod) return null;
      var tbl = getTable('lts_versions');
      if (!tbl) return null;
      var st = getStatus();
      var ver = m[2] || '';

      if (ver) {
        var key = prod + ':' + ver;
        var row = tbl[key];
        if (!row) {
          var avail = Object.keys(tbl).filter(function (k) { return k.indexOf(prod + ':') === 0; }).map(function (k) { return '`' + k.split(':')[1] + '`'; });
          return {
            kind: 'eol',
            answer: '**EOL/LTS `' + prod + ' ' + ver + '`**: versione non presente nello snapshot (cutoff `' + st.cutoffDate + '`). Versioni censite per `' + prod + '`: ' + avail.join(', ') + '.',
            suggest: ['proxmox-ve', 'backup-321'],
            label: 'EOL ' + prod + ' ' + ver + ' (n/d)'
          };
        }
        var md = '**' + row.name + '** (snapshot Airlock verificato):\n\n';
        md += '- **Stato**: **' + (STATUS_LBL[row.status] || row.status) + '**\n';
        md += '- **Data EOL**: `' + row.eol + '`\n';
        md += '- **Percorso consigliato**: ' + row.next + '\n';
        md += '- **Provenienza**: cutoff `' + st.cutoffDate + '` · SHA-256 `' + st.sha256.slice(0, 12) + '...` (modalita `' + st.mode.toUpperCase() + '`)';
        return {
          kind: 'eol',
          answer: md,
          suggest: prod === 'proxmox' ? ['cos-e-proxmox-ve', 'zfs-proxmox'] : ['aggiornamenti-sicurezza-linux'],
          label: row.name + ': ' + (row.status === 'eol' ? 'EOL' : 'EOL ' + row.eol)
        };
      }

      // Product overview (all tracked versions for that product)
      var entries = Object.keys(tbl).filter(function (k) { return k.indexOf(prod + ':') === 0; }).map(function (k) { return tbl[k]; });
      if (!entries.length) return null;
      var mdAll = '**Matrice LTS / EOL `' + prod + '`** (cutoff `' + st.cutoffDate + '` · SHA-256 verificato):\n\n';
      mdAll += entries.map(function (r) {
        return '- **' + r.name + '**: ' + (STATUS_LBL[r.status] || r.status) + ' (EOL `' + r.eol + '`, target: ' + r.next + ')';
      }).join('\n');
      return {
        kind: 'eol',
        answer: mdAll,
        suggest: prod === 'proxmox' ? ['cos-e-proxmox-ve', 'zfs-proxmox'] : ['aggiornamenti-sicurezza-linux'],
        label: 'LTS/EOL ' + prod + ' (' + entries.length + ' versioni)'
      };
    }
  });
})(typeof self !== 'undefined' ? self : this);
