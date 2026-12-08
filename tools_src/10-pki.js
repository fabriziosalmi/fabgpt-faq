/* FabGPT-FAQ – PKI & TLS Air-Gapped Plugin Module (tools_src/10-pki.js).
 * Zero external dependencies: pure PEM envelope validation, ASN.1 DER X.509
 * decoder, SC-081v3 47-day renewal math, and RFC 6125 hostname/SAN matching.
 */
(function (root) {
  'use strict';
  var FT = (typeof module === 'object' && module.exports) ? module.exports : root.FabTools;
  if (!FT || typeof FT.register !== 'function') return;

  var D5 = '-'.repeat(5);
  var RE_BEG = new RegExp(D5 + 'BEGIN ([A-Z0-9 ]+)' + D5, 'g');
  var RE_END = new RegExp(D5 + 'END ([A-Z0-9 ]+)' + D5, 'g');

  function b64ToBytes(b64) {
    if (typeof Buffer !== 'undefined') return new Uint8Array(Buffer.from(b64, 'base64'));
    var bin = atob(b64), out = new Uint8Array(bin.length);
    for (var i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
    return out;
  }

  function decodeUtf8(bytes) {
    if (typeof TextDecoder !== 'undefined') return new TextDecoder('utf-8', { fatal: false }).decode(bytes);
    var s = '';
    for (var i = 0; i < bytes.length; i++) s += String.fromCharCode(bytes[i]);
    return s;
  }

  function validatePem(raw) {
    var trimmed = String(raw).trim();
    if (!trimmed) return null;
    var begins = Array.from(trimmed.matchAll(RE_BEG));
    var ends = Array.from(trimmed.matchAll(RE_END));
    if (!begins.length) return null;
    if (begins.length !== ends.length) {
      return { ok: false, error: 'Busta PEM sbilanciata: ' + begins.length + ' BEGIN contro ' + ends.length + ' END.' };
    }
    var blocks = [], cursor = 0;
    for (var i = 0; i < begins.length; i++) {
      var label = begins[i][1], bIdx = begins[i].index;
      if (bIdx < cursor) return { ok: false, error: 'Blocco sovrapposto per ' + label };
      var endMarker = D5 + 'END ' + label + D5;
      var eIdx = trimmed.indexOf(endMarker, bIdx);
      if (eIdx === -1) return { ok: false, error: 'Manca ' + endMarker };
      var lines = trimmed.slice(bIdx + begins[i][0].length, eIdx).split(/\r?\n/).map(function (l) { return l.trim(); }).filter(Boolean);
      if (!lines.length) return { ok: false, error: 'Corpo PEM vuoto per ' + label };
      var b64 = lines.join('');
      if (!/^[A-Za-z0-9+/]*={0,2}$/.test(b64) || b64.length % 4 !== 0) {
        return { ok: false, error: 'Base64 non valido in ' + label };
      }
      blocks.push({ label: label, der: b64ToBytes(b64), lines: lines.length });
      cursor = eIdx + endMarker.length;
    }
    return { ok: true, blocks: blocks };
  }

  function readDer(bytes, pos) {
    var tag = bytes[pos++];
    var len = bytes[pos++];
    if (len & 0x80) {
      var n = len & 0x7f; len = 0;
      for (var i = 0; i < n; i++) len = (len << 8) | bytes[pos++];
    }
    return { tag: tag, start: pos, end: pos + len, len: len };
  }

  function readChildren(bytes, node) {
    var list = [], p = node.start;
    while (p < node.end) { var c = readDer(bytes, p); list.push(c); p = c.end; }
    return list;
  }

  function parseTime(bytes, node) {
    var s = decodeUtf8(bytes.subarray(node.start, node.end));
    var m = node.tag === 0x17
      ? s.match(/^(\d{2})(\d{2})(\d{2})(\d{2})(\d{2})(\d{2})Z$/)
      : s.match(/^(\d{4})(\d{2})(\d{2})(\d{2})(\d{2})(\d{2})Z$/);
    if (!m) return null;
    var y = node.tag === 0x17 ? (+m[1] >= 50 ? 1900 + +m[1] : 2000 + +m[1]) : +m[1];
    return new Date(Date.UTC(y, +m[2] - 1, +m[3], +m[4], +m[5], +m[6]));
  }

  function parseDn(bytes, seq) {
    var out = [], sets = readChildren(bytes, seq);
    for (var i = 0; i < sets.length; i++) {
      var pairs = readChildren(bytes, sets[i]);
      for (var j = 0; j < pairs.length; j++) {
        var kv = readChildren(bytes, pairs[j]);
        if (kv.length >= 2) {
          var oid = Array.from(bytes.subarray(kv[0].start, kv[0].end)).join('.');
          var val = decodeUtf8(bytes.subarray(kv[1].start, kv[1].end));
          var k = oid === '85.4.3' ? 'CN' : oid === '85.4.10' ? 'O' : oid === '85.4.6' ? 'C' : '';
          if (k) out.push(k + '=' + val);
        }
      }
    }
    return out.join(', ') || '(n/d)';
  }

  // OIDs as the decimal bytes of their DER encoding, the form parseDn already uses.
  var KEY_ALGS = {
    '42.134.72.134.247.13.1.1.1': 'RSA',          // 1.2.840.113549.1.1.1
    '42.134.72.206.61.2.1': 'EC',                 // 1.2.840.10045.2.1 id-ecPublicKey
    '43.101.112': 'Ed25519',                      // 1.3.101.112
    '43.101.113': 'Ed448',                        // 1.3.101.113
    '96.134.72.1.101.3.4.3.17': 'ML-DSA-44',      // 2.16.840.1.101.3.4.3.17
    '96.134.72.1.101.3.4.3.18': 'ML-DSA-65',
    '96.134.72.1.101.3.4.3.19': 'ML-DSA-87',
  };
  var EC_CURVES = {
    '42.134.72.206.61.3.1.7': 'P-256',            // 1.2.840.10045.3.1.7 prime256v1 / secp256r1
    '43.129.4.0.34': 'P-384',                     // 1.3.132.0.34
    '43.129.4.0.35': 'P-521',                     // 1.3.132.0.35
  };

  function oidOf(der, node) { return Array.from(der.subarray(node.start, node.end)).join('.'); }

  function hexOf(bytes) {
    var s = '';
    for (var i = 0; i < bytes.length; i++) s += (bytes[i] < 16 ? '0' : '') + bytes[i].toString(16);
    return s;
  }

  // First value of one DN attribute (85.4.3 CN, 85.4.11 OU, 85.4.10 O), or ''.
  function dnFirst(der, seq, oid) {
    var sets = readChildren(der, seq);
    for (var i = 0; i < sets.length; i++) {
      var pairs = readChildren(der, sets[i]);
      for (var j = 0; j < pairs.length; j++) {
        var kv = readChildren(der, pairs[j]);
        if (kv.length >= 2 && oidOf(der, kv[0]) === oid) return decodeUtf8(der.subarray(kv[1].start, kv[1].end));
      }
    }
    return '';
  }

  // A CA's usual name: its CN, or its OU when the CN only repeats the O ("GlobalSign"), or its O.
  function displayName(der, seq) {
    var cn = dnFirst(der, seq, '85.4.3'), ou = dnFirst(der, seq, '85.4.11'), o = dnFirst(der, seq, '85.4.10');
    if (cn && ou && cn === o) return ou;
    return cn || ou || o || '(n/d)';
  }

  function parseSpki(der, node) {
    var kids = readChildren(der, node);
    var alg = readChildren(der, kids[0]);
    var key = { type: KEY_ALGS[oidOf(der, alg[0])] || 'other', curve: '', bits: 0 };
    var bitStr = kids[1];
    key.spkStart = bitStr.start + 1;  // after the unused-bits byte
    key.spkEnd = bitStr.end;
    if (key.type === 'EC' && alg[1] && alg[1].tag === 0x06) key.curve = EC_CURVES[oidOf(der, alg[1])] || 'other';
    if (key.type === 'RSA') {
      var mod = readChildren(der, readDer(der, key.spkStart))[0];
      var s = mod.start;
      while (s < mod.end && der[s] === 0) s++;
      var bits = (mod.end - s) * 8;
      if (s < mod.end) for (var m = 0x80; m && !(der[s] & m); m >>= 1) bits--;
      key.bits = bits;
    }
    return key;
  }

  function keyLabel(k) {
    if (!k) return 'n/d';
    if (k.type === 'EC') return 'ECDSA ' + (k.curve || 'n/d');
    if (k.type === 'RSA') return 'RSA ' + k.bits;
    return k.type;
  }

  function parseX509(der) {
    var root = readDer(der, 0), top = readChildren(der, root);
    var tbs = readChildren(der, top[0]);
    var idx = (tbs[0].tag === 0xa0) ? 1 : 0;
    var issuer = parseDn(der, tbs[idx + 2]);
    var valKids = readChildren(der, tbs[idx + 3]);
    var notBefore = parseTime(der, valKids[0]);
    var notAfter = parseTime(der, valKids[1]);
    var subject = parseDn(der, tbs[idx + 4]);
    var issuerNode = tbs[idx + 2], subjectNode = tbs[idx + 4];
    var key = null;
    try { key = parseSpki(der, tbs[idx + 5]); } catch (e) { key = null; }
    var isCA = null, ski = '', aki = '';
    var sans = [];
    for (var i = idx + 6; i < tbs.length; i++) {
      if (tbs[i].tag === 0xa3) {
        var exts = readChildren(der, readChildren(der, tbs[i])[0]);
        for (var j = 0; j < exts.length; j++) {
          var ek = readChildren(der, exts[j]);
          var oid = Array.from(der.subarray(ek[0].start, ek[0].end)).join('.');
          var extVal = ek[ek.length - 1];
          if (oid === '85.29.19') {          // basicConstraints: cA is a BOOLEAN, DEFAULT FALSE
            var bc = readChildren(der, readDer(der, extVal.start));
            isCA = !!(bc.length && bc[0].tag === 0x01 && der[bc[0].start] !== 0);
          } else if (oid === '85.29.14') {   // subjectKeyIdentifier
            var kid = readDer(der, extVal.start);
            ski = hexOf(der.subarray(kid.start, kid.end));
          } else if (oid === '85.29.35') {   // authorityKeyIdentifier: [0] keyIdentifier
            var ak = readChildren(der, readDer(der, extVal.start));
            for (var a = 0; a < ak.length; a++) if (ak[a].tag === 0x80) aki = hexOf(der.subarray(ak[a].start, ak[a].end));
          }
          if (oid === '85.29.17') {
            var oct = ek[ek.length - 1];
            var gn = readChildren(der, readDer(der, oct.start));
            for (var g = 0; g < gn.length; g++) {
              if (gn[g].tag === 0x82) sans.push('DNS:' + decodeUtf8(der.subarray(gn[g].start, gn[g].end)));
              else if (gn[g].tag === 0x86) sans.push('URI:' + decodeUtf8(der.subarray(gn[g].start, gn[g].end)));
              else if (gn[g].tag === 0x81) sans.push('email:' + decodeUtf8(der.subarray(gn[g].start, gn[g].end)));
              else if (gn[g].tag === 0x87 && gn[g].len === 4) sans.push('IP:' + Array.from(der.subarray(gn[g].start, gn[g].end)).join('.'));
              else if (gn[g].tag === 0x87 && gn[g].len === 16) {
                var b = der.subarray(gn[g].start, gn[g].end);
                var hx = [];
                for (var hi = 0; hi < 16; hi += 2) hx.push(((b[hi] << 8) | b[hi + 1]).toString(16));
                sans.push('IP:' + hx.join(':'));
              }
            }
          }
        }
      }
    }
    return {
      subject: subject, issuer: issuer, notBefore: notBefore, notAfter: notAfter, sans: sans,
      name: displayName(der, subjectNode), issuerName: displayName(der, issuerNode),
      subjectHex: hexOf(der.subarray(subjectNode.start, subjectNode.end)),
      issuerHex: hexOf(der.subarray(issuerNode.start, issuerNode.end)),
      key: key, isCA: isCA, ski: ski, aki: aki,
    };
  }

  var SC081_CAPS = [
    { from: Date.UTC(2029, 2, 15), maxDays: 47 },
    { from: Date.UTC(2027, 2, 15), maxDays: 100 },
    { from: Date.UTC(2026, 2, 15), maxDays: 200 },
  ];

  function maxCapOn(ts) {
    for (var i = 0; i < SC081_CAPS.length; i++) if (ts >= SC081_CAPS[i].from) return SC081_CAPS[i].maxDays;
    return 398;
  }

  function planRenewal47(isoDate, leadDays) {
    var notAfter = new Date(isoDate + 'T00:00:00Z');
    if (isNaN(notAfter.getTime())) return null;
    var now = Date.now();
    var lead = leadDays || 15;
    var daysLeft = Math.ceil((notAfter.getTime() - now) / 86400000);
    var renewBy = new Date(notAfter.getTime() - lead * 86400000);
    var capNow = maxCapOn(now);
    var capAtExp = maxCapOn(notAfter.getTime());
    return {
      notAfter: isoDate, daysLeft: daysLeft, expired: daysLeft <= 0,
      renewBy: renewBy.toISOString().slice(0, 10), lead: lead,
      capNow: capNow, capAtExp: capAtExp,
    };
  }

  function isIpLiteral(h) {
    return /^[\d.]+$/.test(h) || (h.indexOf(':') !== -1 && /^[0-9a-fA-F:]+$/.test(h));
  }

  function expandIpv6Words(ip) {
    if (ip.indexOf(':::') !== -1) return null;
    var halves = ip.split('::');
    if (halves.length > 2) return null;
    var left = halves[0] ? halves[0].split(':') : [];
    var right = halves.length === 2 && halves[1] ? halves[1].split(':') : [];
    var missing = 8 - (left.length + right.length);
    if (halves.length === 1 && missing !== 0) return null;
    if (halves.length === 2 && missing < 1) return null;
    var words = left.concat(Array(missing > 0 ? missing : 0).fill('0'), right);
    if (words.length !== 8 || words.some(function (w) { return !/^[0-9a-fA-F]{1,4}$/.test(w); })) return null;
    return words.map(function (w) { return parseInt(w, 16); });
  }

  function matchHostnameRfc6125(pattern, hostname) {
    var pat = String(pattern).trim().toLowerCase().replace(/\.$/, '');
    var host = String(hostname).trim().toLowerCase().replace(/\.$/, '');
    if (!pat || !host) return null;
    if (!/^[\x00-\x7f]*$/.test(host)) {
      return { ok: false, pat: pat, host: host, reason: 'hostname non-ASCII: convertire in Punycode prima del match' };
    }
    if (isIpLiteral(host)) {
      var ipMatch = pat === host;
      if (!ipMatch && host.indexOf(':') !== -1 && pat.indexOf(':') !== -1) {
        var pw = expandIpv6Words(pat), hw = expandIpv6Words(host);
        if (pw && hw) ipMatch = pw.every(function (v, idx) { return v === hw[idx]; });
      }
      return ipMatch
        ? { ok: true, pat: pat, host: host, reason: 'match IP SAN esatto' }
        : { ok: false, pat: pat, host: host, reason: 'gli IP richiedono un iPAddress SAN esatto (RFC 6125)' };
    }
    if (pat === host) return { ok: true, pat: pat, host: host, reason: 'match esatto' };
    if (pat.indexOf('*.') !== 0) return { ok: false, pat: pat, host: host, reason: 'nessun wildcard sulla label sinistra' };
    if ((pat.match(/\*/g) || []).length !== 1) return { ok: false, pat: pat, host: host, reason: 'wildcard multipli non ammessi' };
    var rest = pat.slice(2), pLab = rest.split('.'), hLab = host.split('.');
    if (pLab.length < 2) return { ok: false, pat: pat, host: host, reason: 'wildcard su TLD rifiutato' };
    if (hLab.length !== pLab.length + 1) return { ok: false, pat: pat, host: host, reason: 'profondità diversa: il wildcard copre una sola label' };
    if (hLab.some(function (l) { return !l.length; })) return { ok: false, pat: pat, host: host, reason: 'label vuota non valida in un hostname' };
    if (hLab.slice(1).join('.') !== rest) return { ok: false, pat: pat, host: host, reason: 'suffisso di dominio diverso' };
    return { ok: true, pat: pat, host: host, reason: 'wildcard single-label valido' };
  }

  // ---- Chrome's P-256 CA rule ---------------------------------------------
  // Chrome Root Program, 3 December 2026: from 15 March 2027, 00:00 UTC, Chrome 164
  // and later block a server certificate whose chain to a root in the Chrome Root
  // Store has a CA certificate (root, intermediate or cross-certificate) with an
  // ECDSA P-256 key. The leaf's own key does not count; a private root is not
  // affected. The path is followed by key identifier (AKI -> SKI) and stops at the
  // first certificate whose key is a Chrome root, as a cross-signed root's
  // signer is not on the path Chrome builds. FT.CHROME_ROOTS (10-pki-roots.js,
  // generated by gen_chrome_roots.mjs) holds the store and measured intermediates.
  var P256_CUTOFF = Date.UTC(2027, 2, 15);
  var KEYID_HEX = 16;  // a key identifier is compared on its first 8 bytes

  function keyId(h) { return h ? String(h).slice(0, KEYID_HEX).toLowerCase() : ''; }

  function isP256(label) { return label === 'ECDSA P-256'; }

  function storeIndex() {
    var d = FT.CHROME_ROOTS;
    if (!d || !d.roots) return null;
    if (!d.rootById) {
      d.rootById = {};
      d.caById = {};
      d.roots.forEach(function (r) { d.rootById[r[0]] = { key: r[1], name: r[2] }; });
      (d.cas || []).forEach(function (c) { d.caById[c[0]] = { key: c[1], name: c[2], akis: c[3] || [], from: c[4] }; });
    }
    return d;
  }

  function chromeP256(text) {
    var res = validatePem(text);
    if (!res || !res.ok) return null;
    var certs = [];
    res.blocks.forEach(function (b, i) {
      if (b.label !== 'CERTIFICATE') return;
      try { var c = parseX509(b.der); c.n = i + 1; certs.push(c); } catch (e) { /* not a certificate we can read */ }
    });
    if (!certs.length) return null;
    var st = storeIndex();

    function issuerOf(c) {
      var i, o;
      if (c.aki) for (i = 0; i < certs.length; i++) { o = certs[i]; if (o !== c && o.ski && keyId(o.ski) === keyId(c.aki)) return o; }
      for (i = 0; i < certs.length; i++) { o = certs[i]; if (o !== c && o.subjectHex === c.issuerHex) return o; }
      return null;
    }
    function selfSigned(c) { return c.subjectHex === c.issuerHex; }

    // The path starts at the first pasted certificate that issued none of the others.
    var start = certs[0];
    for (var s = 0; s < certs.length; s++) {
      var issuedOne = certs.some(function (o) { return o !== certs[s] && !selfSigned(o) && issuerOf(o) === certs[s]; });
      if (!issuedOne) { start = certs[s]; break; }
    }

    var path = [], seen = [], anchor = null, cur = start;
    while (cur && seen.indexOf(cur) === -1) {
      seen.push(cur);
      var root = st && cur.ski ? st.rootById[keyId(cur.ski)] : null;
      var label = keyLabel(cur.key);
      path.push({
        name: cur.name, key: label, src: 'pasted', n: cur.n,
        leaf: cur === start && cur.isCA !== true,
        ca: cur !== start || cur.isCA === true || !!root,
        store: !!root,
      });
      if (root) { anchor = { name: root.name, key: root.key, src: 'pasted' }; break; }
      if (selfSigned(cur)) break;
      cur = issuerOf(cur);
    }
    var last = seen[seen.length - 1];
    var endsSelfSigned = !anchor && selfSigned(last);
    // Above the pasted certificates: a known CA certificate or a Chrome root, by key
    // identifier. A key certified by several issuers is followed through each, and a
    // branch that reaches a Chrome root wins.
    function walk(k, trail) {
      if (!k || trail.length > 6 || trail.indexOf(k) !== -1) return { nodes: [], anchor: null };
      var r = st.rootById[k];
      if (r) return { nodes: [{ name: r.name, key: r.key, src: 'store', ca: true, store: true }], anchor: { name: r.name, key: r.key, src: 'store' } };
      var ca = st.caById[k];
      if (!ca) return { nodes: [], anchor: null };
      var best = null;
      for (var i = 0; i < ca.akis.length; i++) {
        var sub = walk(keyId(ca.akis[i]), trail.concat([k]));
        if (sub.anchor) { best = sub; break; }
        if (!best) best = sub;
      }
      var node = { name: ca.name, key: ca.key, src: 'table', from: ca.from, ca: true, store: false };
      return { nodes: [node].concat(best ? best.nodes : []), anchor: best ? best.anchor : null };
    }
    if (!anchor && !endsSelfSigned && st) {
      var up = walk(keyId(last.aki), []);
      path = path.concat(up.nodes);
      anchor = up.anchor;
    }

    var caught = path.filter(function (p) { return p.ca && isP256(p.key); });
    var verdict = anchor ? (caught.length ? 'caught' : 'clear') : (endsSelfSigned ? 'private' : 'unknown');
    var now = Date.now();
    return {
      verdict: verdict,
      path: path,
      caught: caught.map(function (p) { return p.name; }),
      anchor: anchor,
      leafP256: !!(path[0] && path[0].leaf && isP256(path[0].key)),
      usedTable: path.some(function (p) { return p.src === 'table'; }),
      certs: certs.length,
      unlinked: certs.length - seen.length,
      inForce: now >= P256_CUTOFF,
      daysLeft: Math.ceil((P256_CUTOFF - now) / 86400000),
      store: st ? st.meta : null,
    };
  }

  var P256_TXT = {
    it: {
      head: 'Regola Chrome P-256 (15 marzo 2027)',
      verdict: 'Esito', caught: 'COLPITA', clear: 'NON COLPITA', private: 'NON COLPITA (CA privata)', unknown: 'NON GIUDICABILE',
      caughtWhy: 'dal 15 marzo 2027, 00:00 UTC, Chrome 164 e successivi mostrano un avviso a pagina intera al posto del sito',
      inForce: 'regola già in vigore', days: function (n) { return 'mancano ' + n + ' giorni'; },
      clearWhy: function (a) { return 'nessuna CA della chain, fino alla root Chrome `' + a + '`, ha una chiave P-256'; },
      privateWhy: 'la chain finisce su una root che non è nel Chrome Root Store: la regola vale solo per le chain verso quelle root',
      unknownWhy: 'non trovo la root della chain. Incolla anche le CA intermedie, come le manda il server: `openssl s_client -connect host:443 -showcerts </dev/null`',
      p256cas: 'CA con chiave P-256', p256seen: 'CA con chiave P-256 viste',
      pathL: 'Percorso', leaf: 'leaf', chromeRoot: 'root Chrome', notSent: 'non inviata dal server',
      table: 'letta da una chain servita il', chromeKnown: 'intermedia nota a Chrome',
      leafNote: 'La chiave P-256 del certificato finale (leaf) non conta: conta solo quella delle CA.',
      fix: 'Cosa fare prima del 15 marzo 2027: un certificato nuovo da una CA le cui CA (intermedie e root) non hanno chiavi P-256, per Google idealmente conforme a CNSA 1.0. Rinnovare con la stessa CA riporta la stessa chain.',
      unlinked: function (n) { return n + ' certificato/i incollati non fanno parte di questa chain.'; },
      limit: function (m) { return 'Limiti: confronto per identificativo di chiave (SKI/AKI), non per firma, con il Chrome Root Store del ' + m.date + ' (' + m.count + ' root, ' + m.p256 + ' con chiave P-256). Una root che il server non invia è cercata in quella lista.'; },
      tool: 'Apri la verifica P-256 completa →',
      empty: 'Incolla una chain per sapere se Chrome la bloccherà dal 15 marzo 2027.',
      noCert: 'Nessun certificato leggibile: incolla blocchi BEGIN CERTIFICATE ... END CERTIFICATE.',
      colCert: 'Certificato', colKey: 'Chiave', colRole: 'Ruolo',
      roleLeaf: 'certificato del sito', roleCa: 'CA', p256Mark: 'chiave P-256',
      copy: 'Copia risultato', share: 'Condividi link',
    },
    en: {
      head: "Chrome's P-256 CA rule (15 March 2027)",
      verdict: 'Result', caught: 'AFFECTED', clear: 'NOT AFFECTED', private: 'NOT AFFECTED (private CA)', unknown: 'CANNOT TELL',
      caughtWhy: 'from 15 March 2027, 00:00 UTC, Chrome 164 and later show a full-page warning instead of the site',
      inForce: 'rule already in force', days: function (n) { return n + ' days left'; },
      clearWhy: function (a) { return 'no CA in the chain, up to the Chrome root `' + a + '`, has a P-256 key'; },
      privateWhy: 'the chain ends at a root that is not in the Chrome Root Store: the rule applies only to chains to those roots',
      unknownWhy: 'the chain\'s root was not found. Paste the intermediate CAs too, as the server sends them: `openssl s_client -connect host:443 -showcerts </dev/null`',
      p256cas: 'CAs with a P-256 key', p256seen: 'CAs with a P-256 key seen',
      pathL: 'Path', leaf: 'leaf', chromeRoot: 'Chrome root', notSent: 'not sent by the server',
      table: 'read from a chain served on', chromeKnown: 'intermediate Chrome knows',
      leafNote: 'The P-256 key of the end-entity (leaf) certificate does not count: only the CAs\' keys do.',
      fix: 'What to do before 15 March 2027: a new certificate from a CA whose CA certificates (intermediates and root) have no P-256 key, ideally CNSA 1.0 compliant according to Google. Renewing with the same CA gets the same chain.',
      unlinked: function (n) { return n + ' pasted certificate(s) are not part of this chain.'; },
      limit: function (m) { return 'Limits: matched by key identifier (SKI/AKI), not by signature, against the Chrome Root Store of ' + m.date + ' (' + m.count + ' roots, ' + m.p256 + ' with a P-256 key). A root the server does not send is looked up in that list.'; },
      tool: 'Open the full P-256 check →',
      empty: 'Paste a chain to see whether Chrome blocks it from 15 March 2027.',
      noCert: 'No readable certificate: paste BEGIN CERTIFICATE ... END CERTIFICATE blocks.',
      colCert: 'Certificate', colKey: 'Key', colRole: 'Role',
      roleLeaf: 'site certificate', roleCa: 'CA', p256Mark: 'P-256 key',
      copy: 'Copy result', share: 'Share link',
    },
  };

  // Why the verdict is what it is, one sentence; the chat and the tool page share it.
  function chromeP256Why(r, lang) {
    var L = P256_TXT[lang === 'en' ? 'en' : 'it'];
    var when = r.inForce ? L.inForce : L.days(r.daysLeft);
    return r.verdict === 'caught' ? L.caughtWhy + ' (' + when + ')'
      : r.verdict === 'clear' ? L.clearWhy(r.anchor.name)
      : r.verdict === 'private' ? L.privateWhy : L.unknownWhy;
  }

  function chromeP256Md(r, lang) {
    if (!r) return '';
    var L = P256_TXT[lang === 'en' ? 'en' : 'it'];
    var md = '**' + L.head + '**\n\n';
    md += '- **' + L.verdict + ':** **' + L[r.verdict] + '**: ' + chromeP256Why(r, lang) + '.\n';
    if (r.caught.length) {
      md += '- **' + (r.verdict === 'caught' ? L.p256cas : L.p256seen) + ':** ' + r.caught.map(function (n) { return '`' + n + '`'; }).join(', ') + '\n';
    }
    md += '- **' + L.pathL + ':** ' + r.path.map(function (p) {
      var tags = [p.key];
      if (p.leaf) tags.push(L.leaf);
      if (p.store) tags.push(L.chromeRoot);
      if (p.src === 'store') tags.push(L.notSent);
      if (p.src === 'table') tags.push(p.from === 'c' ? L.chromeKnown : L.table + ' ' + (r.store && r.store.casDate));
      return '`' + p.name + '` (' + tags.join(', ') + ')';
    }).join(' → ') + '\n';
    if (r.leafP256) md += '- ' + L.leafNote + '\n';
    if (r.verdict === 'caught') md += '- ' + L.fix + '\n';
    if (r.unlinked > 0) md += '- ' + L.unlinked(r.unlinked) + '\n';
    if (r.store) md += '\n' + L.limit(r.store) + '\n';
    return md;
  }

  // Plugin 1: PEM Validator + X.509 ASN.1 Decoder (priority 96)
  FT.register({
    id: 'pem',
    category: 'pki',
    mode: 'airgap',
    priority: 96,
    detect: function (t, opts) {
      if (t.indexOf(D5 + 'BEGIN ') === -1) return null;
      var lang = opts && opts.lang === 'en' ? 'en' : 'it';
      var res = validatePem(t);
      if (!res) return null;
      if (!res.ok) {
        return {
          kind: 'pem',
          label: 'PEM non valido',
          answer: '**PEM Validator (offline):** busta non valida.\n\n- **Errore:** ' + res.error + '\n\n[Apri il Decoder PEM completo →](tools/decoder-certificato-pem/)',
          suggest: ['cos-e-certmate-gestione-certificati-tls', 'errore-err-cert-authority-invalid'],
        };
      }
      var md = '**PEM Validator & X.509 Decoder (offline · zero upload)**\n\n';
      md += '- **Blocchi rilevati:** `' + res.blocks.length + '` (' + res.blocks.map(function (b) { return '`' + b.label + '`'; }).join(', ') + ')\n';
      var p256 = chromeP256(t);
      if (p256) md += '\n' + chromeP256Md(p256, lang) + '\n[' + P256_TXT[lang].tool + '](tools/verifica-ca-p256-chrome/)\n';
      var hasPriv = false;
      for (var i = 0; i < res.blocks.length; i++) {
        var b = res.blocks[i];
        if (b.label.indexOf('PRIVATE KEY') !== -1) hasPriv = true;
        if (b.label === 'CERTIFICATE') {
          try {
            var c = parseX509(b.der);
            var days = c.notAfter ? Math.ceil((c.notAfter.getTime() - Date.now()) / 86400000) : null;
            var st = days === null ? 'n/d' : (days <= 0 ? 'SCADUTO (' + days + 'g)' : days <= 15 ? 'URGENTE (' + days + 'g)' : 'Valido (' + days + ' giorni)');
            md += '\n**Certificato #' + (i + 1) + ':**\n';
            md += '- **Subject:** `' + c.subject + '`\n';
            md += '- **Issuer:** `' + c.issuer + '`\n';
            md += '- **Validità:** `' + (c.notBefore ? c.notBefore.toISOString().slice(0, 10) : 'n/d') + '` -> `' + (c.notAfter ? c.notAfter.toISOString().slice(0, 10) : 'n/d') + '` (**' + st + '**)\n';
            md += '- **SAN (' + c.sans.length + '):** ' + (c.sans.length ? c.sans.map(function (s) { return '`' + s + '`'; }).join(', ') : 'nessuno') + '\n';
            md += '- **Chiave:** `' + keyLabel(c.key) + '`' + (c.isCA === true ? ' (CA)' : '') + '\n';
          } catch (e) {
            md += '\n- Blocco #' + (i + 1) + ' (`' + b.label + '`): `' + b.der.length + '` byte DER validi.\n';
          }
        } else {
          md += '- Blocco #' + (i + 1) + ' (`' + b.label + '`): `' + b.der.length + '` byte DER validi.\n';
        }
      }
      if (hasPriv) md += '\n⚠️ **Nota privacy:** contiene una chiave privata; l\'analisi è avvenuta **100% in locale nel browser** senza alcun invio in rete.\n';
      md += '\n[Apri Decoder PEM completo →](tools/decoder-certificato-pem/)';
      return {
        kind: 'pem',
        label: 'PEM Decoder (' + res.blocks.length + ' ' + (res.blocks.length === 1 ? 'blocco' : 'blocchi') + ')',
        answer: md,
        suggest: ['cos-e-certmate-gestione-certificati-tls', 'certmate-certificati-47-giorni-e-ari', 'certificato-wildcard-e-san'],
      };
    },
  });

  // Plugin 2: SC-081v3 / 47-Day Renewal Calculator (priority 72)
  FT.register({
    id: 'renewal',
    category: 'pki',
    mode: 'airgap',
    priority: 72,
    detect: function (t) {
      var m = t.match(/^(?:scadenza|rinnovo|renewal|expires?|expiry|47-?day|sc-?081)\s+(\d{4}-\d{2}-\d{2})(?:\s+(\d{1,2})g?)?\s*[?!.]*$/i);
      if (!m) return null;
      var p = planRenewal47(m[1], m[2] ? parseInt(m[2], 10) : 15);
      if (!p) return null;
      var md = '**Calcolatore Rinnovo TLS & SC-081v3 (offline)**\n\n';
      md += '- **Scadenza (`notAfter`):** `' + p.notAfter + '` (**' + (p.expired ? 'SCADUTO (' + p.daysLeft + 'g)' : p.daysLeft + ' giorni rimanenti') + '**)\n';
      md += '- **Rinnova entro (anticipo ' + p.lead + 'g):** `' + p.renewBy + '`\n';
      md += '- **Cap CA/B Forum SC-081v3:** `' + p.capNow + 'g` oggi · `' + p.capAtExp + 'g` alla scadenza (`200g -> 100g -> 47g`)\n\n';
      md += '[Apri calcolatore 47 giorni interattivo →](tools/calcolatore-rinnovo-47-giorni/)';
      return {
        kind: 'renewal',
        label: 'Rinnovo TLS (' + (p.expired ? 'SCADUTO' : p.daysLeft + 'g') + ')',
        answer: md,
        suggest: ['certmate-certificati-47-giorni-e-ari', 'cos-e-certmate-gestione-certificati-tls', 'certificato-tls-scaduto-cosa-fare'],
      };
    },
  });

  // Plugin 3: RFC 6125 Hostname / SAN Wildcard Matcher (priority 71)
  FT.register({
    id: 'san_match',
    category: 'pki',
    mode: 'airgap',
    priority: 71,
    detect: function (t) {
      var m = t.match(/^(\*\.[a-z0-9.-]+|[a-z0-9.-]+\.[a-z]{2,})\s+(?:match|copre|vs|covers)\s+([a-z0-9.-]+)\s*[?!.]*$/i);
      if (!m) return null;
      var r = matchHostnameRfc6125(m[1], m[2]);
      if (!r) return null;
      var md = '**Validatore Hostname / SAN (offline · RFC 6125)**\n\n';
      md += '- **Pattern SAN:** `' + r.pat + '` · **Hostname:** `' + r.host + '`\n';
      md += '- **Esito:** **' + (r.ok ? 'COPERTO' : 'NON COPERTO') + '** (' + r.reason + ')\n\n';
      md += '[Apri validatore multi-SAN →](tools/validatore-hostname-san/)';
      return {
        kind: 'san_match',
        label: 'RFC 6125: ' + (r.ok ? 'COPERTO' : 'NON COPERTO'),
        answer: md,
        suggest: ['certificato-wildcard-e-san', 'errore-err-cert-authority-invalid', 'cos-e-certmate-gestione-certificati-tls'],
      };
    },
  });

  FT.validatePem = validatePem;
  FT.parseX509 = parseX509;
  FT.keyLabel = keyLabel;
  FT.chromeP256 = chromeP256;
  FT.chromeP256Md = chromeP256Md;
  FT.chromeP256Why = chromeP256Why;
  FT.P256_TXT = P256_TXT;
  FT.planRenewal47 = planRenewal47;
  FT.matchHostnameRfc6125 = matchHostnameRfc6125;
})(typeof self !== 'undefined' ? self : this);
