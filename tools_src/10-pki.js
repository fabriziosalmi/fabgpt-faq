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

  function parseX509(der) {
    var root = readDer(der, 0), top = readChildren(der, root);
    var tbs = readChildren(der, top[0]);
    var idx = (tbs[0].tag === 0xa0) ? 1 : 0;
    var issuer = parseDn(der, tbs[idx + 2]);
    var valKids = readChildren(der, tbs[idx + 3]);
    var notBefore = parseTime(der, valKids[0]);
    var notAfter = parseTime(der, valKids[1]);
    var subject = parseDn(der, tbs[idx + 4]);
    var sans = [];
    for (var i = idx + 6; i < tbs.length; i++) {
      if (tbs[i].tag === 0xa3) {
        var exts = readChildren(der, readChildren(der, tbs[i])[0]);
        for (var j = 0; j < exts.length; j++) {
          var ek = readChildren(der, exts[j]);
          var oid = Array.from(der.subarray(ek[0].start, ek[0].end)).join('.');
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
    return { subject: subject, issuer: issuer, notBefore: notBefore, notAfter: notAfter, sans: sans };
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

  // Plugin 1: PEM Validator + X.509 ASN.1 Decoder (priority 96)
  FT.register({
    id: 'pem',
    category: 'pki',
    mode: 'airgap',
    priority: 96,
    detect: function (t) {
      if (t.indexOf(D5 + 'BEGIN ') === -1) return null;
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
  FT.planRenewal47 = planRenewal47;
  FT.matchHostnameRfc6125 = matchHostnameRfc6125;
})(typeof self !== 'undefined' ? self : this);
