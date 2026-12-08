/* FabGPT-FAQ – deterministic micro-tools (subnet, cron, chmod, JWT, epoch, ports).
 * Pure functions, no DOM, no network: shared by the chat fast-path (app.js),
 * the /tools/ pages and the node test harness (tools_test.mjs).
 * Every answer is computed, never generated: this code cannot hallucinate.
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.FabTools = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  /* ---------- subnet / CIDR ---------- */

  function parseIp(s) {
    if (typeof s !== 'string') return null;
    const raw = s.trim().split('.');
    if (raw.length !== 4 || raw.some(x => !/^\d{1,3}$/.test(x))) return null;
    const p = raw.map(Number);
    if (p.some(n => !Number.isInteger(n) || n < 0 || n > 255)) return null;
    return ((p[0] << 24) | (p[1] << 16) | (p[2] << 8) | p[3]) >>> 0;
  }

  function fmtIp(n) {
    return [(n >>> 24) & 255, (n >>> 16) & 255, (n >>> 8) & 255, n & 255].join('.');
  }

  function isRfc1918Addr(addr) {
    const o1 = addr >>> 24, o2 = (addr >>> 16) & 255;
    return o1 === 10 || (o1 === 172 && o2 >= 16 && o2 <= 31) || (o1 === 192 && o2 === 168);
  }

  function subnetSpaceLabel(net, bcast) {
    if (isRfc1918Addr(net) && isRfc1918Addr(bcast) && (net >>> 24) === (bcast >>> 24)) {
      return 'privato (RFC 1918)';
    }
    if ((net >>> 24) === 127 && (bcast >>> 24) === 127) return 'loopback (RFC 1122)';
    if ((net >>> 16) === ((169 << 8) | 254) && (bcast >>> 16) === ((169 << 8) | 254)) return 'link-local (RFC 3927)';
    if ((net >>> 24) === 100 && ((net >>> 16) & 0xc0) === 64 && (bcast >>> 24) === 100 && ((bcast >>> 16) & 0xc0) === 64) return 'CGNAT (RFC 6598)';
    return 'pubblico';
  }

  function subnetInfo(ipStr, prefix) {
    const ip = parseIp(ipStr);
    if (ip === null || !Number.isInteger(prefix) || prefix < 0 || prefix > 32) return null;
    const mask = prefix === 0 ? 0 : (0xffffffff << (32 - prefix)) >>> 0;
    const network = (ip & mask) >>> 0;
    const broadcast = (network | (~mask >>> 0)) >>> 0;
    const total = Math.pow(2, 32 - prefix);
    let hosts, firstHost, lastHost;
    if (prefix >= 31) {
      hosts = prefix === 31 ? 2 : 1;           // RFC 3021 point-to-point / host route
      firstHost = network; lastHost = broadcast;
    } else {
      hosts = total - 2;
      firstHost = network + 1; lastHost = broadcast - 1;
    }
    const space = subnetSpaceLabel(network, broadcast);
    const priv = space === 'privato (RFC 1918)';
    return {
      input: ipStr + '/' + prefix, prefix: prefix,
      network: fmtIp(network), broadcast: fmtIp(broadcast),
      mask: fmtIp(mask), wildcard: fmtIp(~mask >>> 0),
      totalAddresses: total, usableHosts: hosts,
      firstHost: fmtIp(firstHost), lastHost: fmtIp(lastHost),
      isPrivate: priv, space: space,
    };
  }

  function subnetMd(i) {
    let md = '**' + i.input + '**: calcolo deterministico:\n\n';
    md += '- **Rete**: `' + i.network + '` · **Broadcast**: `' + i.broadcast + '`\n';
    md += '- **Maschera**: `' + i.mask + '` (wildcard `' + i.wildcard + '`)\n';
    md += '- **Host usabili**: **' + i.usableHosts.toLocaleString('it-IT') + '**';
    if (i.prefix < 31) md += ' (da `' + i.firstHost + '` a `' + i.lastHost + '`)';
    else if (i.prefix === 31) md += ' (punto-punto RFC 3021: `' + i.firstHost + '` e `' + i.lastHost + '`)';
    else md += ' (host route: il solo `' + i.network + '`)';
    md += '\n- Spazio **' + (i.space || (i.isPrivate ? 'privato (RFC 1918)' : 'pubblico')) + '**, ' +
      i.totalAddresses.toLocaleString('it-IT') + ' indirizzi totali';
    return md;
  }

  /* ---------- cron ---------- */

  var CRON_SHORTCUTS = {
    '@reboot': "all'avvio del sistema", '@yearly': 'una volta all\'anno (1 gennaio, 00:00)',
    '@annually': 'una volta all\'anno (1 gennaio, 00:00)', '@monthly': 'il primo del mese alle 00:00',
    '@weekly': 'ogni domenica alle 00:00', '@daily': 'ogni giorno alle 00:00',
    '@midnight': 'ogni giorno alle 00:00', '@hourly': 'a ogni ora esatta',
  };
  var DOW = ['domenica', 'lunedì', 'martedì', 'mercoledì', 'giovedì', 'venerdì', 'sabato', 'domenica'];
  var MONTHS = ['', 'gennaio', 'febbraio', 'marzo', 'aprile', 'maggio', 'giugno',
    'luglio', 'agosto', 'settembre', 'ottobre', 'novembre', 'dicembre'];

  var PLURAL = { minuto: 'minuti', ora: 'ore', giorno: 'giorni', mese: 'mesi' };

  var CRON_MACRO_EXPR = {
    '@yearly': '0 0 1 1 *', '@annually': '0 0 1 1 *', '@monthly': '0 0 1 * *',
    '@weekly': '0 0 * * 0', '@daily': '0 0 * * *', '@midnight': '0 0 * * *', '@hourly': '0 * * * *'
  };
  var CRON_MONTH_MAP = { jan:1,feb:2,mar:3,apr:4,may:5,jun:6,jul:7,aug:8,sep:9,oct:10,nov:11,dec:12 };
  var CRON_DOW_MAP = { sun:0,mon:1,tue:2,wed:3,thu:4,fri:5,sat:6 };

  function normCronField(v, nameMap) {
    if (!nameMap) return v;
    return String(v).replace(/[a-zA-Z]{3}/g, function (tok) {
      var k = tok.toLowerCase();
      return Object.prototype.hasOwnProperty.call(nameMap, k) ? String(nameMap[k]) : tok;
    });
  }

  function fieldDesc(v, unit, names) {
    if (v === '*') return 'ogni ' + unit;
    var m = v.match(/^\*\/(\d+)$/);
    if (m) return 'ogni ' + m[1] + ' ' + (+m[1] === 1 ? unit : (PLURAL[unit] || unit));
    return v.split(',').map(function (part) {
      var r = part.match(/^(\d+)-(\d+)(?:\/(\d+))?$/);
      var nm = function (n) { return names ? (names[+n] || n) : n; };
      if (r) return 'da ' + nm(r[1]) + ' a ' + nm(r[2]) + (r[3] ? ' ogni ' + r[3] : '');
      return String(nm(part));
    }).join(', ');
  }

  function validCronField(v, min, max, nameMap) {
    var nv = normCronField(v, nameMap);
    return nv.split(',').every(function (part) {
      var m = part.match(/^(\*|\d+|\d+-\d+)(?:\/(\d+))?$/);
      if (!m) return false;
      if (m[2] !== undefined && parseInt(m[2], 10) < 1) return false;
      var nums = m[1] === '*' ? [] : m[1].split('-').map(Number);
      if (nums.length === 2 && nums[0] > nums[1]) return false;
      return nums.every(function (n) { return n >= min && n <= max; });
    });
  }

  function parseCronSet(v, min, max, isDow, nameMap) {
    var nv = normCronField(v, nameMap);
    var set = {};
    var parts = nv.split(',');
    for (var i = 0; i < parts.length; i++) {
      var p = parts[i].split('/');
      var step = p[1] ? parseInt(p[1], 10) : 1;
      if (!step || step < 1) return null;
      var lo = min, hi = max;
      if (p[0] !== '*') {
        var r = p[0].split('-');
        lo = parseInt(r[0], 10);
        hi = r.length === 2 ? parseInt(r[1], 10) : (p[1] ? max : lo);
      }
      if (lo > hi) return null;
      for (var n = lo; n <= hi; n += step) {
        set[isDow && n === 7 ? 0 : n] = true;
      }
    }
    return set;
  }

  function nextCronRuns(expr, count, fromDate) {
    count = count || 5;
    var raw = String(expr || '').trim().replace(/\s+/g, ' ');
    var low = raw.toLowerCase();
    if (CRON_MACRO_EXPR[low]) raw = CRON_MACRO_EXPR[low];
    var f = raw.split(' ');
    if (f.length !== 5) return [];
    var limits = [[0, 59, null], [0, 23, null], [1, 31, null], [1, 12, CRON_MONTH_MAP], [0, 7, CRON_DOW_MAP]];
    for (var i = 0; i < 5; i++) if (!validCronField(f[i], limits[i][0], limits[i][1], limits[i][2])) return [];
    var mins = parseCronSet(f[0], 0, 59, false, null);
    var hrs = parseCronSet(f[1], 0, 23, false, null);
    var doms = parseCronSet(f[2], 1, 31, false, null);
    var mons = parseCronSet(f[3], 1, 12, false, CRON_MONTH_MAP);
    var dows = parseCronSet(f[4], 0, 7, true, CRON_DOW_MAP);
    if (!mins || !hrs || !doms || !mons || !dows) return [];
    var domWild = f[2] === '*', dowWild = f[4] === '*';
    var base = fromDate ? new Date(fromDate.getTime()) : new Date();
    base.setSeconds(0, 0);
    base.setMinutes(base.getMinutes() + 1);
    var pad = function (n) { return n < 10 ? '0' + n : '' + n; };
    var out = [];
    // Cap scan at 4 years (covers leap-year Feb 29 schedules safely in <2ms)
    var limitTime = base.getTime() + 4 * 366 * 86400000;
    var d = new Date(base.getTime());
    var guard = 0;
    while (out.length < count && d.getTime() <= limitTime && guard++ < 600000) {
      if (!mons[d.getMonth() + 1]) {
        d.setMonth(d.getMonth() + 1, 1);
        d.setHours(0, 0, 0, 0);
        continue;
      }
      var domOk = !!doms[d.getDate()];
      var dowOk = !!dows[d.getDay()];
      var dayOk = (domWild && dowWild) ? true : (domWild ? dowOk : (dowWild ? domOk : (domOk || dowOk)));
      if (!dayOk) {
        d.setDate(d.getDate() + 1);
        d.setHours(0, 0, 0, 0);
        continue;
      }
      if (!hrs[d.getHours()]) {
        d.setHours(d.getHours() + 1, 0, 0, 0);
        continue;
      }
      if (!mins[d.getMinutes()]) {
        d.setMinutes(d.getMinutes() + 1, 0, 0);
        continue;
      }
      out.push(
        d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate()) +
        ' ' + pad(d.getHours()) + ':' + pad(d.getMinutes())
      );
      d.setMinutes(d.getMinutes() + 1, 0, 0);
    }
    return out;
  }

  function explainCron(expr) {
    expr = expr.trim().replace(/\s+/g, ' ');
    var low = expr.toLowerCase();
    if (CRON_SHORTCUTS[low]) {
      var res = '`' + low + '` esegue ' + CRON_SHORTCUTS[low] + '.';
      var mRuns = nextCronRuns(low, 5);
      if (mRuns.length) {
        res += '\n\n**Prossime ' + mRuns.length + ' esecuzioni (ora locale)**: ' + mRuns.map(function (r) { return '`' + r + '`'; }).join(' · ');
      }
      return res;
    }
    var f = expr.split(' ');
    if (f.length !== 5) return null;
    var limits = [[0, 59, null], [0, 23, null], [1, 31, null], [1, 12, CRON_MONTH_MAP], [0, 7, CRON_DOW_MAP]];
    for (var i = 0; i < 5; i++) if (!validCronField(f[i], limits[i][0], limits[i][1], limits[i][2])) return null;
    var fNorm = [f[0], f[1], f[2], normCronField(f[3], CRON_MONTH_MAP), normCronField(f[4], CRON_DOW_MAP)];
    var md = '`' + expr + '`: lettura campo per campo:\n\n';
    md += '- **Minuto**: ' + fieldDesc(fNorm[0], 'minuto') + '\n';
    md += '- **Ora**: ' + fieldDesc(fNorm[1], 'ora') + '\n';
    md += '- **Giorno del mese**: ' + fieldDesc(fNorm[2], 'giorno') + '\n';
    md += '- **Mese**: ' + fieldDesc(fNorm[3], 'mese', MONTHS) + '\n';
    md += '- **Giorno della settimana**: ' + fieldDesc(fNorm[4], 'giorno', DOW);
    // the classic surprise: dom + dow together are OR, not AND
    if (f[2] !== '*' && f[4] !== '*') {
      md += '\n\n⚠️ Giorno del mese **e** giorno della settimana insieme sono in **OR**, non in AND: il job gira se *almeno uno* dei due combacia.';
    }
    if (f[0].indexOf('*') === 0 && f[0] !== '*' ) {
      // */n minutes: fine as is
    } else if (f[0] === '*' && f[1] !== '*') {
      md += '\n\n⚠️ Minuto `*` con ora fissa = il job gira **60 volte** in quell\'ora. Se intendevi "una volta", il minuto va fissato (es. `0`).';
    }
    var runs = nextCronRuns(expr, 5);
    if (runs.length) {
      md += '\n\n**Prossime ' + runs.length + ' esecuzioni (ora locale)**: ' + runs.map(function (r) { return '`' + r + '`'; }).join(' · ');
    }
    return md;
  }

  /* ---------- chmod / permessi ---------- */

  function octalToRwx(digit, specialBit, specialChar) {
    var n = +digit;
    var x = (n & 1) ? (specialBit ? specialChar : 'x') : (specialBit ? specialChar.toUpperCase() : '-');
    return (n & 4 ? 'r' : '-') + (n & 2 ? 'w' : '-') + x;
  }

  function rwxToOctal(t) {
    return (t[0] === 'r' ? 4 : 0) + (t[1] === 'w' ? 2 : 0) + (t[2] === 'x' || t[2] === 's' || t[2] === 't' ? 1 : 0);
  }

  function explainChmod(input) {
    var oct = null, special = '';
    var trimmed = String(input).trim();
    var m = trimmed.match(/^([0-7])?([0-7]{3})$/);
    if (m) { oct = m[2]; if (m[1]) special = m[1]; }
    else {
      var r = trimmed.match(/^([r-][w-][xsS-])([r-][w-][xsS-])([r-][w-][xtT-])$/);
      if (r) {
        oct = '' + rwxToOctal(trimmed.slice(0, 3)) + rwxToOctal(trimmed.slice(3, 6)) + rwxToOctal(trimmed.slice(6, 9));
        var spNum = (trimmed[2] === 's' || trimmed[2] === 'S' ? 4 : 0) +
          (trimmed[5] === 's' || trimmed[5] === 'S' ? 2 : 0) +
          (trimmed[8] === 't' || trimmed[8] === 'T' ? 1 : 0);
        if (spNum > 0) special = String(spNum);
      }
    }
    if (!oct) return null;
    var sVal = special ? +special : 0;
    var rwxStr = octalToRwx(oct[0], sVal & 4, 's') + octalToRwx(oct[1], sVal & 2, 's') + octalToRwx(oct[2], sVal & 1, 't');
    var who = ['Proprietario', 'Gruppo', 'Altri'];
    var md = '**chmod ' + (sVal > 0 ? special : '') + oct + '** = `' + rwxStr + '`\n\n';
    for (var i = 0; i < 3; i++) {
      var n = +oct[i], parts = [];
      if (n & 4) parts.push('lettura');
      if (n & 2) parts.push('scrittura');
      if (n & 1) parts.push('esecuzione');
      md += '- **' + who[i] + '** (`' + oct[i] + '`): ' + (parts.length ? parts.join(' + ') : 'nessun permesso') + '\n';
    }
    if (sVal > 0) {
      var sp = [];
      if (sVal & 4) sp.push('**setuid** (esegue con l\'identità del proprietario)');
      if (sVal & 2) sp.push('**setgid** (esegue col gruppo / eredita il gruppo nelle directory)');
      if (sVal & 1) sp.push('**sticky bit** (in una directory, cancella solo chi possiede il file)');
      md += '- **Bit speciali** (`' + special + '`): ' + sp.join(', ') + '\n';
    }
    if (oct === '777') md += '\n⚠️ `777` non è mai la soluzione: chiunque può scrivere ed eseguire. Il problema vero è quasi sempre utente o gruppo sbagliato.';
    if (oct === '600') md += '\nÈ il permesso giusto per chiavi private e secrets: solo il proprietario legge e scrive.';
    return md;
  }

  /* ---------- JWT (decode only, no verification) ---------- */

  function b64urlDecode(s) {
    s = s.replace(/-/g, '+').replace(/_/g, '/');
    while (s.length % 4) s += '=';
    try {
      if (typeof atob === 'function') {
        return decodeURIComponent(Array.prototype.map.call(atob(s), function (c) {
          return '%' + ('00' + c.charCodeAt(0).toString(16)).slice(-2);
        }).join(''));
      }
      return Buffer.from(s, 'base64').toString('utf8');
    } catch (e) { return null; }
  }

  function fmtJwtTime(v) {
    if (typeof v !== 'number' || !Number.isFinite(v)) return null;
    var d = new Date(v * 1000);
    if (isNaN(d.getTime())) return null;
    var iso = d.toISOString();
    return iso.slice(0, iso.indexOf('.')).replace('T', ' ') + ' UTC';
  }

  function decodeJwt(tok) {
    var parts = tok.trim().split('.');
    if (parts.length === 5) {
      var jweH = b64urlDecode(parts[0]);
      if (!jweH) return null;
      var jweHeader;
      try { jweHeader = JSON.parse(jweH); } catch (e) { return null; }
      return '**JWE rilevato (5 parti, RFC 7516)**: il payload è **cifrato** (non decodificabile senza la chiave privata).\n\n**Header**:\n```json\n' + JSON.stringify(jweHeader, null, 2) + '\n```';
    }
    if (parts.length !== 3) return null;
    var h = b64urlDecode(parts[0]), p = b64urlDecode(parts[1]);
    if (!h || !p) return null;
    var header, payload;
    try { header = JSON.parse(h); payload = JSON.parse(p); } catch (e) { return null; }
    var md = '**JWT decodificato** (solo lettura; la firma NON è verificata qui):\n\n';
    md += '**Header**:\n```json\n' + JSON.stringify(header, null, 2) + '\n```\n';
    md += '**Payload**:\n```json\n' + JSON.stringify(payload, null, 2) + '\n```\n';
    if (payload && payload.exp !== undefined && payload.exp !== null) {
      var expStr = fmtJwtTime(payload.exp);
      md += '\n- **Scadenza (`exp`)**: ' + (expStr || 'valore non valido (`' + String(payload.exp) + '`)');
    }
    if (payload && payload.nbf !== undefined && payload.nbf !== null) {
      var nbfStr = fmtJwtTime(payload.nbf);
      md += '\n- **Valido da (`nbf`)**: ' + (nbfStr || 'valore non valido');
    }
    if (payload && payload.iat !== undefined && payload.iat !== null) {
      var iatStr = fmtJwtTime(payload.iat);
      md += '\n- **Emesso (`iat`)**: ' + (iatStr || 'valore non valido');
    }
    if (header && String(header.alg).toLowerCase() === 'none') {
      md += '\n\n⚠️ `alg: none`: un token senza firma: qualunque backend che lo accetti è vulnerabile.';
    }
    md += '\n\nUn JWT è **codificato, non cifrato**: chiunque lo intercetti legge tutto il payload. Mai metterci segreti.';
    return md;
  }

  /* ---------- unix epoch ---------- */

  function explainEpoch(numStr) {
    var n = Number(numStr);
    if (!Number.isFinite(n)) return null;
    var ms = String(Math.trunc(Math.abs(n))).length >= 13;
    var d = new Date(ms ? n : n * 1000);
    if (isNaN(d.getTime())) return null;
    var isoFull = d.toISOString();
    var iso = isoFull.slice(0, isoFull.indexOf('.')).replace('T', ' ');
    return '**' + numStr + '** è un timestamp Unix' + (ms ? ' in millisecondi' : '') + ':\n\n' +
      '- **UTC**: `' + iso + '`\n' +
      '- Conversione al volo da terminale: `date -d @' + (ms ? Math.floor(n / 1000) : n) + '` (Linux) · `date -r ' + (ms ? Math.floor(n / 1000) : n) + '` (macOS)';
  }

  /* ---------- safe arithmetic (recursive descent + BigInt exact, no eval) ---------- */

  function evalArithBigInt(expr) {
    if (typeof BigInt !== 'function') return null;
    var s = expr.replace(/\*\*/g, '^').replace(/[×]/g, '*').replace(/[÷]/g, '/').replace(/\s+/g, '');
    if (!s || s.length > 120 || !/^[\d+\-*/()%^]+$/.test(s)) return null;
    var i = 0;
    function parseExpr() {
      var v = parseTerm();
      while (v !== null && i < s.length && (s[i] === '+' || s[i] === '-')) {
        var op = s[i++]; var r = parseTerm();
        if (r === null) return null;
        v = op === '+' ? v + r : v - r;
      }
      return v;
    }
    function parseTerm() {
      var v = parseFactor();
      while (v !== null && i < s.length && (s[i] === '*' || s[i] === '/' || s[i] === '%')) {
        var op = s[i++]; var r = parseFactor();
        if (r === null) return null;
        if (op === '*') v = v * r;
        else if (op === '%') { if (r === 0n) return null; v = v % r; }
        else { if (r === 0n || v % r !== 0n) return null; v = v / r; }
      }
      return v;
    }
    function parseFactor() {
      var v = parseUnary();
      if (v !== null && i < s.length && s[i] === '^') {
        i++; var r = parseFactor();
        if (r === null || r < 0n || r > 512n) return null;
        v = v ** r;
      }
      return v;
    }
    function parseUnary() {
      if (s[i] === '-') { i++; var u = parseUnary(); return u === null ? null : -u; }
      if (s[i] === '+') { i++; return parseUnary(); }
      return parseAtom();
    }
    function parseAtom() {
      if (s[i] === '(') {
        i++; var v = parseExpr();
        if (v === null || s[i] !== ')') return null;
        i++; return v;
      }
      var m = s.slice(i).match(/^\d+/);
      if (!m) return null;
      i += m[0].length;
      return BigInt(m[0]);
    }
    var out = parseExpr();
    if (out === null || i !== s.length) return null;
    return out;
  }

  function evalArith(expr) {
    var s = expr.replace(/,/g, '.').replace(/\*\*/g, '^').replace(/[×]/g, '*').replace(/[÷]/g, '/').replace(/\s+/g, '');
    if (!s || s.length > 120 || !/^[a-zA-Z0-9+\-*/().%^]+$/.test(s)) return null;
    var i = 0;
    function parseExpr() {
      var v = parseTerm();
      while (v !== null && i < s.length && (s[i] === '+' || s[i] === '-')) {
        var op = s[i++]; var r = parseTerm();
        if (r === null) return null;
        v = op === '+' ? v + r : v - r;
      }
      return v;
    }
    function parseTerm() {
      var v = parseFactor();
      while (v !== null && i < s.length && (s[i] === '*' || s[i] === '/' || s[i] === '%')) {
        var op = s[i++]; var r = parseFactor();
        if (r === null) return null;
        if (op === '*') v = v * r;
        else if (op === '%') v = v % r;
        else { if (r === 0) return Infinity; v = v / r; }
      }
      return v;
    }
    function parseFactor() {
      var v = parseUnary();
      if (v !== null && i < s.length && s[i] === '^') {
        i++; var r = parseFactor();
        if (r === null) return null;
        v = Math.pow(v, r);
      }
      return v;
    }
    function parseUnary() {
      if (s[i] === '-') { i++; var u = parseUnary(); return u === null ? null : -u; }
      if (s[i] === '+') { i++; return parseUnary(); }
      return parseAtom();
    }
    function parseAtom() {
      if (s[i] === '(') {
        i++; var v = parseExpr();
        if (v === null || s[i] !== ')') return null;
        i++; return v;
      }
      var fn = s.slice(i).match(/^(sqrt|log2|log10|abs)\(/i);
      if (fn) {
        i += fn[0].length;
        var arg = parseExpr();
        if (arg === null || s[i] !== ')') return null;
        i++;
        var name = fn[1].toLowerCase();
        if (name === 'sqrt') return arg < 0 ? null : Math.sqrt(arg);
        if (name === 'log2') return arg <= 0 ? null : Math.log2(arg);
        if (name === 'log10') return arg <= 0 ? null : Math.log10(arg);
        return Math.abs(arg);
      }
      var c = s.slice(i).match(/^(pi|e)(?![a-zA-Z0-9_])/i);
      if (c) {
        i += c[1].length;
        return c[1].toLowerCase() === 'pi' ? Math.PI : Math.E;
      }
      var m = s.slice(i).match(/^\d+(?:\.\d+)?/);
      if (!m) return null;
      i += m[0].length;
      return parseFloat(m[0]);
    }
    var out = parseExpr();
    if (out === null || i !== s.length || !isFinite(out)) return null;
    return out;
  }

  function formatArithResult(result, exactBig) {
    if (exactBig !== null && exactBig !== undefined) {
      var absB = exactBig < 0n ? -exactBig : exactBig;
      if (absB > 9007199254740991n) return exactBig.toString();
      return Number(exactBig).toLocaleString('it-IT');
    }
    return Math.abs(result) >= 1e15 ? result.toExponential(6)
      : (Math.round(result * 1e9) / 1e9).toLocaleString('it-IT', { maximumFractionDigits: 9 });
  }

  function arithMd(expr, result, exactBig, lang) {
    var shown = formatArithResult(result, exactBig);
    var note = lang === 'en'
      ? 'Exact local computation' + (exactBig !== null && exactBig !== undefined && (exactBig > 9007199254740991n || exactBig < -9007199254740991n) ? ' (arbitrary-precision BigInt)' : '') + '. Zero LLM.'
      : 'Calcolo esatto, eseguito in locale' + (exactBig !== null && exactBig !== undefined && (exactBig > 9007199254740991n || exactBig < -9007199254740991n) ? ' (BigInt precisione arbitraria)' : '') + '. Niente modello, niente allucinazioni.';
    return '`' + expr.trim() + '` = **' + shown + '**\n\n' + note;
  }

  /* ---------- well-known port lookup (dataset injected) ---------- */

  function portMd(p) {
    var md = '**Porta ' + p.port + '/' + p.proto + ': ' + p.service + '**\n\n' + p.desc;
    if (p.risk) md += '\n\n**Nota di sicurezza**: ' + p.risk;
    md += '\n\nVerifica se è in ascolto: `ss -' + (p.proto === 'udp' ? 'u' : 't') + 'lnp | grep :' + p.port + '`';
    return md;
  }

  /* ---------- Italian IDs & IBAN (offline deterministic validators) ---------- */

  var CF_ODD = {
    '0': 1, '1': 0, '2': 5, '3': 7, '4': 9, '5': 13, '6': 15, '7': 17, '8': 19, '9': 21,
    A: 1, B: 0, C: 5, D: 7, E: 9, F: 13, G: 15, H: 17, I: 19, J: 21,
    K: 2, L: 4, M: 18, N: 20, O: 11, P: 3, Q: 6, R: 8, S: 12, T: 14,
    U: 16, V: 10, W: 22, X: 25, Y: 24, Z: 23,
  };
  var CF_MONTHS = { A: 'gennaio', B: 'febbraio', C: 'marzo', D: 'aprile', E: 'maggio', H: 'giugno', L: 'luglio', M: 'agosto', P: 'settembre', R: 'ottobre', S: 'novembre', T: 'dicembre' };
  var CF_OMOCODIA = { L: '0', M: '1', N: '2', P: '3', Q: '4', R: '5', S: '6', T: '7', U: '8', V: '9' };

  function validateCF(raw) {
    var cf = String(raw || '').toUpperCase().replace(/\s+/g, '');
    if (!/^[A-Z]{6}[0-9LMNPQRSTUV]{2}[ABCDEHLMPRST][0-9LMNPQRSTUV]{2}[A-Z][0-9LMNPQRSTUV]{3}[A-Z]$/.test(cf)) return null;
    var sum = 0;
    for (var i = 0; i < 15; i++) {
      var ch = cf[i];
      if ((i + 1) % 2 === 1) sum += CF_ODD[ch];
      else sum += (ch >= '0' && ch <= '9') ? (ch.charCodeAt(0) - 48) : (ch.charCodeAt(0) - 65);
    }
    var expected = String.fromCharCode(65 + (sum % 26));
    var valid = expected === cf[15];
    var dec = function (s) { return s.split('').map(function (c) { return CF_OMOCODIA[c] || c; }).join(''); };
    var yy = dec(cf.slice(6, 8));
    var month = CF_MONTHS[cf[8]] || '?';
    var ddNum = parseInt(dec(cf.slice(9, 11)), 10);
    var sex = ddNum > 40 ? 'F' : 'M';
    var day = ddNum > 40 ? ddNum - 40 : ddNum;
    var belfiore = cf[11] + dec(cf.slice(12, 15));
    return { cf: cf, valid: valid, expected: expected, day: day, month: month, year: yy, sex: sex, belfiore: belfiore };
  }

  function cfMd(r) {
    var md = '**Codice Fiscale `' + r.cf + '`**: ' + (r.valid ? '**valido** (carattere di controllo `' + r.expected + '` corretto)' : '**NON valido** (atteso carattere finale `' + r.expected + '`, trovato `' + r.cf[15] + '`)') + '\n\n';
    md += '- **Data di nascita**: ' + r.day + ' ' + r.month + ' `' + r.year + '` · **Sesso**: `' + r.sex + '`\n';
    md += '- **Codice catastale (Belfiore)**: `' + r.belfiore + '`' + (r.belfiore[0] === 'Z' ? ' (Stato estero)' : ' (Comune italiano)') + '\n\n';
    md += '*Verifica matematica eseguita 100% in locale nel tuo browser: nessun dato viene inviato in rete.*';
    return md;
  }

  function validatePIVA(raw) {
    var s = String(raw || '').toUpperCase().replace(/^IT/, '').replace(/\s+/g, '');
    if (!/^\d{11}$/.test(s) || /^0{11}$/.test(s)) return null;
    var x = 0, y = 0;
    for (var i = 0; i < 10; i++) {
      var d = s.charCodeAt(i) - 48;
      if (i % 2 === 0) x += d;
      else { var t = d * 2; y += t > 9 ? t - 9 : t; }
    }
    var expected = (10 - ((x + y) % 10)) % 10;
    var actual = s.charCodeAt(10) - 48;
    return { piva: s, valid: expected === actual, expected: expected, office: s.slice(7, 10) };
  }

  function pivaMd(r) {
    var md = '**Partita IVA `IT' + r.piva + '`**: ' + (r.valid ? '**formalmente valida** (cifra di controllo `' + r.expected + '` corretta)' : '**NON valida** (cifra di controllo attesa `' + r.expected + '`, trovata `' + r.piva[10] + '`)') + '\n\n';
    md += '- **Codice ufficio provinciale (cifre 8-10)**: `' + r.office + '`\n';
    md += '- Nota: la validazione controlla il checksum Luhn ufficiale, non lo stato attivo su VIES/Agenzia delle Entrate.\n\n';
    md += '*Calcolo eseguito 100% in locale nel browser.*';
    return md;
  }

  function validateIBAN(raw) {
    var iban = String(raw || '').toUpperCase().replace(/\s+/g, '');
    if (!/^[A-Z]{2}\d{2}[A-Z0-9]{11,30}$/.test(iban)) return null;
    if (iban.slice(0, 2) === 'IT' && iban.length !== 27) return { iban: iban, country: 'IT', valid: false, reason: 'Un IBAN italiano deve avere esattamente 27 caratteri (trovati ' + iban.length + ').' };
    var rearr = iban.slice(4) + iban.slice(0, 4);
    var rem = 0;
    for (var i = 0; i < rearr.length; i++) {
      var code = rearr.charCodeAt(i);
      var digits = (code >= 65 && code <= 90) ? String(code - 55) : rearr[i];
      for (var j = 0; j < digits.length; j++) rem = (rem * 10 + (digits.charCodeAt(j) - 48)) % 97;
    }
    var res = { iban: iban, country: iban.slice(0, 2), valid: rem === 1 };
    if (res.country === 'IT' && iban.length === 27) {
      res.cin = iban[4]; res.abi = iban.slice(5, 10); res.cab = iban.slice(10, 15); res.cc = iban.slice(15);
    }
    return res;
  }

  function ibanMd(r) {
    var md = '**IBAN `' + r.iban.replace(/(.{4})/g, '$1 ').trim() + '`**: ' + (r.valid ? '**valido** (ISO 7064 Mod-97 = 1)' : '**NON valido**' + (r.reason ? ' (' + r.reason + ')' : ' (checksum Mod-97 errato)')) + '\n\n';
    if (r.abi) md += '- **Paese**: `IT` · **CIN**: `' + r.cin + '` · **ABI**: `' + r.abi + '` · **CAB**: `' + r.cab + '` · **Conto**: `' + r.cc + '`\n';
    else md += '- **Paese**: `' + r.country + '` · **Lunghezza**: ' + r.iban.length + ' caratteri\n';
    md += '\n*Verifica Mod-97 eseguita 100% offline nel tuo browser: nessun dato bancario lascia il dispositivo.*';
    return md;
  }

  /* ---------- Offline Secret Quick-Scanner ---------- */

  var SECRET_PATTERNS = [
    { name: 'AWS Access Key ID', re: /\b(AKIA|ASIA)[0-9A-Z]{16}\b/ },
    { name: 'GitHub Personal Access Token', re: /\b(ghp_[A-Za-z0-9]{36}|github_pat_[A-Za-z0-9_]{22,})\b/ },
    { name: 'Chiave privata PEM (RSA/EC/OpenSSH)', re: /-----BEGIN (?:RSA |EC |DSA |OPENSSH )?PRIVATE KEY-----/ },
    { name: 'Slack Bot/User Token', re: /\bxox[baprs]-[0-9A-Za-z-]{10,}\b/ },
    { name: 'API Key prefisso sk- (OpenAI/Stripe/Anthropic)', re: /\bsk-(?:proj-|live-|ant-)?[A-Za-z0-9_-]{20,}\b/ },
  ];

  function scanSecrets(text) {
    var t = String(text || '');
    var hits = [];
    for (var i = 0; i < SECRET_PATTERNS.length; i++) {
      var m = t.match(SECRET_PATTERNS[i].re);
      if (m) {
        var raw = m[0];
        var masked = raw.length > 10 ? raw.slice(0, 6) + '…' + raw.slice(-4) : '***';
        hits.push({ name: SECRET_PATTERNS[i].name, masked: masked });
      }
    }
    return hits.length ? hits : null;
  }

  function secretMd(hits) {
    var md = '**Attenzione: possibile segreto esposto rilevato (analisi 100% locale)**\n\n';
    for (var i = 0; i < hits.length; i++) {
      md += '- **' + hits[i].name + '**: `' + hits[i].masked + '`\n';
    }
    md += '\n**Cosa fare subito**: se questa chiave è reale o è finita in un commit/log, **revocala e ruotala immediatamente** dal provider; non incollare mai credenziali reali in servizi online.\n\n*Nessun byte è stato inviato in rete: controllo eseguito offline nel tuo browser.*';
    return md;
  }

  /* ---------- CSPRNG UUID v4 & Base64 ---------- */

  function genUuid() {
    if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') return crypto.randomUUID();
    var b = new Uint8Array(16);
    if (typeof crypto !== 'undefined' && typeof crypto.getRandomValues === 'function') crypto.getRandomValues(b);
    else for (var i = 0; i < 16; i++) b[i] = Math.floor(Math.random() * 256);
    b[6] = (b[6] & 0x0f) | 0x40;
    b[8] = (b[8] & 0x3f) | 0x80;
    var h = Array.from(b, function (x) { return x.toString(16).padStart(2, '0'); }).join('');
    return h.slice(0, 8) + '-' + h.slice(8, 12) + '-' + h.slice(12, 16) + '-' + h.slice(16, 20) + '-' + h.slice(20);
  }

  function b64Transform(decode, text) {
    try {
      if (decode) {
        var norm = text.trim().replace(/-/g, '+').replace(/_/g, '/');
        while (norm.length % 4) norm += '=';
        if (typeof Buffer !== 'undefined') return Buffer.from(norm, 'base64').toString('utf8');
        var bin = atob(norm);
        var bytes = Uint8Array.from(bin, function (c) { return c.charCodeAt(0); });
        return new TextDecoder('utf-8', { fatal: false }).decode(bytes);
      } else {
        if (typeof Buffer !== 'undefined') return Buffer.from(text, 'utf8').toString('base64');
        var arr = new TextEncoder().encode(text);
        var s = '';
        for (var i = 0; i < arr.length; i++) s += String.fromCharCode(arr[i]);
        return btoa(s);
      }
    } catch (_) { return null; }
  }

  /* ---------- Paste-to-Diagnose: SPF, DMARC, CSP, LLM VRAM ---------- */

  function analyzeSpf(raw) {
    var s = String(raw).replace(/"\s*"/g, '');
    var m = s.match(/v=spf1\b[^\n\r"]*/i);
    if (!m) return null;
    var rec = m[0].trim();
    var parts = rec.split(/\s+/).slice(1);
    var lookups = 0, includes = [], ip4 = 0, ip6 = 0, issues = [], allQual = null, hasPtr = false;
    var seen = Object.create(null);
    for (var i = 0; i < parts.length; i++) {
      var tok = parts[i];
      var low = tok.toLowerCase();
      if (seen[low]) issues.push('Meccanismo duplicato: `' + tok + '`');
      seen[low] = true;
      var q = '+';
      var body = low;
      if (/^[+\-~?]/.test(body)) { q = body[0]; body = body.slice(1); }
      if (body === 'all') { allQual = q; continue; }
      if (body.indexOf('include:') === 0) { lookups++; includes.push(tok.slice(tok.indexOf(':') + 1)); }
      else if (body.indexOf('redirect=') === 0) { lookups++; }
      else if (body === 'a' || body.indexOf('a:') === 0 || body.indexOf('a/') === 0) { lookups++; }
      else if (body === 'mx' || body.indexOf('mx:') === 0 || body.indexOf('mx/') === 0) { lookups++; }
      else if (body.indexOf('exists:') === 0) { lookups++; }
      else if (body === 'ptr' || body.indexOf('ptr:') === 0) { lookups++; hasPtr = true; }
      else if (body.indexOf('ip4:') === 0) { ip4++; }
      else if (body.indexOf('ip6:') === 0) { ip6++; }
    }
    if (lookups > 10) issues.push('**CRITICO (RFC 7208):** `' + lookups + '/10` DNS lookup diretti: SPF fallisce con `PermError`!');
    else if (lookups >= 8) issues.push('**Attenzione:** `' + lookups + '/10` DNS lookup diretti (margine stretto: gli `include` annidati contano nel limite di 10).');
    if (allQual === '+') issues.push('**CRITICO:** `+all` autorizza **qualsiasi IP su Internet** a inviare email per il dominio.');
    else if (allQual === '?') issues.push('**Debole:** `?all` (neutral) non protegge dallo spoofing; passa a `~all` o `-all`.');
    else if (allQual === null) issues.push('**Mancante:** nessun meccanismo finale `~all` o `-all` (default implicito `?all`).');
    if (hasPtr) issues.push('**Deprecato:** `ptr` è deprecato da RFC 7208 (lento e inaffidabile).');
    var verdict = (lookups > 10 || allQual === '+') ? 'CRITICO' : (issues.length ? 'ATTENZIONE' : 'OK');
    return { record: rec, lookups: lookups, includes: includes, ip4: ip4, ip6: ip6, allQual: allQual, issues: issues, verdict: verdict };
  }

  function spfMd(r) {
    var allLabel = r.allQual === '-' ? '`-all` (hardfail)' : r.allQual === '~' ? '`~all` (softfail)' : r.allQual === '+' ? '`+all` (APERTO A TUTTI)' : r.allQual === '?' ? '`?all` (neutral)' : 'assente';
    var md = '**SPF Record Inspector (offline · RFC 7208)** · Esito: **' + r.verdict + '**\n\n';
    md += '- **DNS lookup diretti:** `' + r.lookups + '/10`' + (r.includes.length ? ' (`include`: ' + r.includes.map(function (x) { return '`' + x + '`'; }).join(', ') + ')' : '') + '\n';
    md += '- **Meccanismo finale:** ' + allLabel + ' · **IP espliciti:** `ip4`=' + r.ip4 + ', `ip6`=' + r.ip6 + '\n';
    if (r.issues.length) md += '\n**Rilievi:**\n' + r.issues.map(function (x) { return '- ' + x; }).join('\n');
    else md += '\nSintassi pulita e dentro il limite RFC 7208 (verifica comunque gli `include` annidati con `dig TXT`).';
    return md;
  }

  function analyzeDmarc(raw) {
    var m = String(raw).match(/v=DMARC1\b[^\n\r"]*/i);
    if (!m) return null;
    var rec = m[0].trim();
    var tags = Object.create(null);
    var segs = rec.split(';');
    for (var i = 0; i < segs.length; i++) {
      var seg = segs[i].trim();
      if (!seg) continue;
      var eq = seg.indexOf('=');
      if (eq > 0) tags[seg.slice(0, eq).trim().toLowerCase()] = seg.slice(eq + 1).trim();
    }
    var p = (tags.p || '').toLowerCase();
    var validP = p === 'none' || p === 'quarantine' || p === 'reject';
    var sp = (tags.sp || (validP ? p : '') || '').toLowerCase();
    var pct = tags.pct !== undefined ? parseInt(tags.pct, 10) : 100;
    var issues = [];
    if (!p) issues.push('**CRITICO:** tag obbligatorio `p=` mancante (`none`, `quarantine` o `reject`).');
    else if (!validP) issues.push('**CRITICO:** valore `p=' + p + '` non valido (RFC 7489 ammette solo `none`, `quarantine`, `reject`).');
    else if (p === 'none') issues.push('**Solo monitoraggio (`p=none`):** nessuna protezione attiva contro spoofing; dopo 2-4 settimane di report passa a `quarantine` e poi `reject`.');
    if (!tags.rua) issues.push('**Cieco ai report:** tag `rua=mailto:...` assente (non ricevi report aggregati XML).');
    if (!isNaN(pct) && pct < 100) issues.push('**Enforcement parziale:** `pct=' + pct + '` applica la policy solo al ' + pct + '% dei messaggi.');
    var verdict = (!p || !validP) ? 'CRITICO' : (p === 'reject' && !issues.length ? 'FORTE' : (p === 'quarantine' && !issues.length ? 'BUONO' : 'ATTENZIONE'));
    return { record: rec, p: p || 'mancante', sp: sp || 'mancante', pct: isNaN(pct) ? 100 : pct, rua: tags.rua || null, adkim: tags.adkim || 'r', aspf: tags.aspf || 'r', issues: issues, verdict: verdict };
  }

  function dmarcMd(r) {
    var md = '**DMARC Record Inspector (offline · RFC 7489)** · Esito: **' + r.verdict + '**\n\n';
    md += '- **Policy:** `p=' + r.p + '` · **Sottodomini:** `sp=' + r.sp + '` · **Copertura:** `' + r.pct + '%`\n';
    md += '- **Allineamento:** `adkim=' + r.adkim + '` · `aspf=' + r.aspf + '` · **Report (`rua`):** ' + (r.rua ? '`' + r.rua + '`' : 'assente') + '\n';
    if (r.issues.length) md += '\n**Rilievi:**\n' + r.issues.map(function (x) { return '- ' + x; }).join('\n');
    else md += '\nPolicy in enforcement pieno con report aggregati attivi.';
    return md;
  }

  function analyzeCsp(raw) {
    var s = String(raw).trim();
    var clean = s.replace(/^content-security-policy(?:-report-only)?\s*:\s*/i, '').trim();
    if (!/(?:^|;\s*)(?:default-src|script-src|script-src-elem|style-src|img-src|frame-ancestors|object-src|base-uri|form-action)\b/i.test(clean)) return null;
    var dirs = Object.create(null);
    var parts = clean.split(';');
    var count = 0;
    var dupes = [];
    for (var i = 0; i < parts.length; i++) {
      var seg = parts[i].trim();
      if (!seg) continue;
      var toks = seg.split(/\s+/);
      var name = toks[0].toLowerCase();
      if (Object.prototype.hasOwnProperty.call(dirs, name)) {
        dupes.push(name);
        continue;
      }
      dirs[name] = toks.slice(1);
      count++;
    }
    if (count < 1) return null;
    var score = 100;
    var issues = [];
    if (dupes.length) {
      issues.push('Direttiva duplicata ignorata (CSP3 considera solo la prima occorrenza): `' + dupes.join('`, `') + '`.');
    }
    var scriptSrc = dirs['script-src'] || dirs['default-src'] || [];
    var scriptElem = dirs['script-src-elem'] || scriptSrc;
    var scriptAttr = dirs['script-src-attr'] || [];
    var scriptStr = scriptSrc.join(' ').toLowerCase();
    var scriptElemStr = scriptElem.join(' ').toLowerCase();
    var scriptAttrStr = scriptAttr.join(' ').toLowerCase();
    var allStr = clean.toLowerCase();
    var hasNonceOrDyn = function (str) {
      return str.indexOf("'strict-dynamic'") !== -1 || /'nonce-|'sha(256|384|512)-/.test(str);
    };
    if (!dirs['default-src']) { score -= 15; issues.push('Manca `default-src` (es. `default-src \'none\'` o `\'self\'`).'); }
    if (scriptStr.indexOf("'unsafe-inline'") !== -1 && !hasNonceOrDyn(scriptStr)) {
      score -= 35; issues.push('**CRITICO:** `\'unsafe-inline\'` su `script-src` / `default-src` annulla la difesa XSS (usa nonce o hash).');
    } else if (dirs['script-src-elem'] && scriptElemStr.indexOf("'unsafe-inline'") !== -1 && !hasNonceOrDyn(scriptElemStr)) {
      score -= 35; issues.push('**CRITICO:** `\'unsafe-inline\'` su `script-src-elem` consente script inline.');
    } else if (dirs['script-src-attr'] && scriptAttrStr.indexOf("'unsafe-inline'") !== -1 && !hasNonceOrDyn(scriptAttrStr)) {
      score -= 25; issues.push('**Alto:** `\'unsafe-inline\'` su `script-src-attr` consente event handler inline (`onclick=...`).');
    }
    if (allStr.indexOf("'unsafe-eval'") !== -1) { score -= 25; issues.push('**Alto:** `\'unsafe-eval\'` permette esecuzione di stringhe come codice JS.'); }
    if (/(?:^|\s)\*(?:\s|$)/.test(scriptStr) || (dirs['script-src-elem'] && /(?:^|\s)\*(?:\s|$)/.test(scriptElemStr))) { score -= 30; issues.push('**CRITICO:** wildcard `*` in `script-src` / `script-src-elem` / `default-src` consente script da qualsiasi origine.'); }
    if (/(?:^|\s)https?:(?:\s|$)/.test(scriptStr) || (dirs['script-src-elem'] && /(?:^|\s)https?:(?:\s|$)/.test(scriptElemStr))) { score -= 20; issues.push('**Alto:** scheme source generico (`https:`/`http:`) in `script-src` consente script da qualsiasi dominio.'); }
    if (/\bhttp:\/\//i.test(allStr) || /(?:^|\s)http:(?:\s|$)/i.test(allStr)) { score -= 15; issues.push('Schema `http:` in chiaro ammesso nella policy.'); }
    if (/(?:^|\s)data:(?:\s|$)/.test(scriptStr) || (dirs['script-src-elem'] && /(?:^|\s)data:(?:\s|$)/.test(scriptElemStr))) { score -= 20; issues.push('`data:` in `script-src` / `script-src-elem` consente payload XSS inline.'); }
    if (!dirs['object-src'] || dirs['object-src'].join(' ').toLowerCase() !== "'none'") {
      if (!(dirs['default-src'] && dirs['default-src'].join(' ').toLowerCase() === "'none'")) {
        score -= 10; issues.push('Aggiungi `object-src \'none\'` per bloccare plugin/Flash/embed.');
      }
    }
    if (!dirs['base-uri']) { score -= 10; issues.push('Aggiungi `base-uri \'none\'` (o `\'self\'`) contro attacchi `<base>` injection.'); }
    else if (/(?:^|\s)\*(?:\s|$)/.test(dirs['base-uri'].join(' '))) { score -= 10; issues.push('`base-uri *` permette `<base>` injection da qualsiasi origine.'); }
    if (!dirs['frame-ancestors']) { score -= 10; issues.push('Aggiungi `frame-ancestors \'none\'` (o `\'self\'`) contro clickjacking.'); }
    else if (/(?:^|\s)\*(?:\s|$)/.test(dirs['frame-ancestors'].join(' '))) { score -= 10; issues.push('`frame-ancestors *` non protegge dal clickjacking.'); }
    if (!dirs['form-action']) { score -= 10; issues.push('Aggiungi `form-action \'self\'` (o `\'none\'`): `form-action` non eredita da `default-src` (CSP3).'); }
    if (score < 0) score = 0;
    var grade = score >= 95 ? 'A+' : score >= 85 ? 'A' : score >= 70 ? 'B' : score >= 55 ? 'C' : score >= 35 ? 'D' : 'F';
    return { count: count, score: score, grade: grade, issues: issues, dirs: Object.keys(dirs) };
  }

  function cspMd(r) {
    var md = '**CSP Security Grader (offline · AGSSH / OWASP)** · Voto: **' + r.grade + '** (`' + r.score + '/100`)\n\n';
    md += '- **Direttive rilevate (' + r.count + '):** ' + r.dirs.map(function (d) { return '`' + d + '`'; }).join(', ') + '\n';
    if (r.issues.length) md += '\n**Rilievi da correggere:**\n' + r.issues.map(function (x) { return '- ' + x; }).join('\n');
    else md += '\nPolicy rigorosa e allineata agli standard AGSSH-STD-001 / Strict CSP.';
    return md;
  }

  function calcLlmVram(raw) {
    var s = String(raw).trim();
    var pm = s.match(/\b(\d+(?:[.,]\d+)?)\s*b\b/i);
    var qm = s.match(/\b(q[2-8](?:_k(?:_[sml])?|_0)?|fp16|bf16|fp32|int4|int8|4\s*-?\s*bit|6\s*-?\s*bit|8\s*-?\s*bit|16\s*-?\s*bit)\b/i);
    if (!pm || !qm) return null;
    var params = parseFloat(pm[1].replace(',', '.'));
    if (!(params >= 0.5 && params <= 1000)) return null;
    var qRaw = qm[1].toLowerCase().replace(/[\s-]+/g, '');
    var bpwMap = {
      q2: 2.6, q2_k: 2.6, q2_k_s: 2.5, q2_k_l: 2.8,
      q3: 3.4, q3_k: 3.4, q3_k_s: 3.4, q3_k_m: 3.5, q3_k_l: 3.9,
      q4: 4.5, q4_0: 4.5, q4_k: 4.8, q4_k_m: 4.8, q4_k_s: 4.6, q4_k_l: 5.0, int4: 4.5, '4bit': 4.5,
      q5: 5.5, q5_0: 5.5, q5_k: 5.7, q5_k_m: 5.7, q5_k_s: 5.5, q5_k_l: 5.9,
      q6: 6.6, q6_k: 6.6, '6bit': 6.6,
      q7: 7.5,
      q8: 8.5, q8_0: 8.5, int8: 8.5, '8bit': 8.5,
      fp16: 16.0, bf16: 16.0, '16bit': 16.0, fp32: 32.0,
    };
    var bpw = bpwMap[qRaw] || (qRaw.indexOf('q2') === 0 ? 2.6 : qRaw.indexOf('q3') === 0 ? 3.5 : qRaw.indexOf('q4') === 0 ? 4.8 : qRaw.indexOf('q5') === 0 ? 5.7 : qRaw.indexOf('q6') === 0 ? 6.6 : qRaw.indexOf('q7') === 0 ? 7.5 : qRaw.indexOf('q8') === 0 ? 8.5 : 4.8);
    var cm = s.match(/\b(2|4|8|16|32|64|128)k\b/i);
    var ctxK = cm ? parseInt(cm[1], 10) : 8;
    var weightsGb = (params * bpw) / 8;
    // Practical KV cache + runtime overhead estimate (GQA-8 sublinear scaling for >7B models)
    var kvGb = 0.85 * Math.sqrt(params / 7) * (ctxK / 8);
    var runtimeGb = 0.8 + params * 0.015;
    var totalGb = weightsGb + kvGb + runtimeGb;
    return {
      params: params, quant: qm[1].toUpperCase(), bpw: bpw, ctxK: ctxK,
      weightsGb: weightsGb, kvGb: kvGb, totalGb: totalGb,
    };
  }

  function llmVramMd(r) {
    var tiers = [
      { name: '16 GB (Mac M4 16GB / RTX 4060 Ti)', cap: 12.5 },
      { name: '24 GB (RTX 3090 / 4090)', cap: 22.5 },
      { name: '32 GB (Mac M4 Pro / RTX 5090)', cap: 28.0 },
      { name: '64 GB (Mac Studio / 2x32GB)', cap: 56.0 },
      { name: '128 GB (Mac Studio Ultra)', cap: 112.0 },
    ];
    var md = '**Calcolo VRAM LLM (offline): `' + r.params + 'B` · `' + r.quant + '` · contesto `' + r.ctxK + 'k`**\n\n';
    md += '- **Pesi modello:** `~' + r.weightsGb.toFixed(1) + ' GB` (`' + r.bpw + ' bpw`)\n';
    md += '- **KV cache + overhead (`' + r.ctxK + 'k`):** `~' + (r.totalGb - r.weightsGb).toFixed(1) + ' GB`\n';
    md += '- **Memoria totale stimata:** **`~' + r.totalGb.toFixed(1) + ' GB`**\n\n';
    md += '**Compatibilità hardware (con margine OS):**\n';
    for (var i = 0; i < tiers.length; i++) {
      var st = r.totalGb <= tiers[i].cap * 0.88 ? 'OK' : (r.totalGb <= tiers[i].cap ? 'Stretto' : 'No');
      md += '- ' + tiers[i].name + ': **' + st + '**\n';
    }
    return md;
  }

  /* ---------- modular 3-mode plugin registry (airgap / airlock / connected) ---------- */

  var PLUGINS = [];
  var VALID_MODES = { airgap: 1, airlock: 1, connected: 1 };

  function register(plugin) {
    if (!plugin || !plugin.id || typeof plugin.detect !== 'function') return;
    var mode = VALID_MODES[plugin.mode] ? plugin.mode : 'airgap';
    PLUGINS = PLUGINS.filter(function (p) { return p.id !== plugin.id; });
    PLUGINS.push({
      id: plugin.id,
      category: plugin.category || 'general',
      mode: mode,
      requiresData: Array.isArray(plugin.requiresData) ? plugin.requiresData.slice() : [],
      priority: typeof plugin.priority === 'number' ? plugin.priority : 50,
      detect: plugin.detect,
    });
    PLUGINS.sort(function (a, b) { return b.priority - a.priority; });
  }

  function listPlugins() {
    return PLUGINS.map(function (p) {
      return {
        id: p.id,
        category: p.category,
        mode: p.mode,
        requiresData: p.requiresData.slice(),
        priority: p.priority,
      };
    });
  }

  function runPlugins(t, opts, minPrio, maxPrio) {
    for (var i = 0; i < PLUGINS.length; i++) {
      var p = PLUGINS[i];
      // Fail-closed: 'connected' plugins NEVER execute unless explicitly opted in.
      // 'airlock' plugins run 100% offline against the locally verified snapshot.
      if (p.mode === 'connected' && !opts.allowConnected) continue;
      if (p.priority < minPrio || p.priority > maxPrio) continue;
      var hit = p.detect(t, opts);
      if (hit) {
        if (!hit.mode) hit.mode = p.mode;
        return hit;
      }
    }
    return null;
  }

  /* ---------- fast-path detector (IT + EN bilingual) ---------- */

  function detectLang(text) {
    var s = String(text || '').toLowerCase();
    if (/\b(che|cosa|quando|dove|chi|come|sono|oggi|porta|genera|nuovo|calcola|scadenza|ciao|aiuto|quanto|quali|perch[eé]|copre|supporto)\b/.test(s)) return 'it';
    if (/\b(what|what's|whats|when|where|who|how|time|today|date|year|port|generate|new|calculate|compute|expires|expiry|hello|hi|hey|help|support|tools|current)\b/.test(s)) return 'en';
    return 'it';
  }

  function datetimeMd(lang) {
    var now = new Date();
    var epoch = Math.floor(now.getTime() / 1000);
    if (lang === 'en') {
      var dayEn = now.toLocaleDateString('en-US', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' });
      var timeEn = now.toLocaleTimeString('en-US', { hour: '2-digit', minute: '2-digit' });
      return 'It is **' + timeEn + '** on **' + dayEn + '** (your device timezone).\n\n' +
        'Current Unix timestamp: `' + epoch + '`\n\n' +
        'Read directly from your browser clock: deterministic, never guessed.';
    }
    var giorno = now.toLocaleDateString('it-IT', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' });
    var ora = now.toLocaleTimeString('it-IT', { hour: '2-digit', minute: '2-digit' });
    return 'Sono le **' + ora + '** di **' + giorno + '** (fuso del tuo dispositivo).\n\n' +
      'Timestamp Unix corrente: `' + epoch + '`\n\n' +
      "L'orologio è quello del tuo browser: non lo sto indovinando, lo sto leggendo: è la differenza tra me e un LLM.";
  }

  var EN_REPLACE = [
    ['calcolo deterministico:', 'deterministic calculation:'],
    ['Calcolatore Rinnovo TLS & SC-081v3 (offline)', 'TLS & SC-081v3 Renewal Calculator (offline)'],
    ['Validatore Hostname / SAN (offline · RFC 6125)', 'Hostname / SAN Wildcard Validator (offline · RFC 6125)'],
    ['Calcolatore ZFS (offline)', 'ZFS Capacity Calculator (offline)'],
    ['Tempo di trasferimento (offline)', 'Transfer Time Calculator (offline)'],
    ['Ispettore HTTP Security Headers (offline)', 'HTTP Security Headers Inspector (offline)'],
    ['Linter Docker Compose (offline)', 'Docker Compose Security Linter (offline)'],
    ['Linter Systemd Unit (offline)', 'Systemd Unit Security Linter (offline)'],
    ['Validatore & Compressore IPv6 (RFC 5952 · offline)', 'IPv6 Validator & Compressor (RFC 5952 · offline)'],
    ['Validatore JSON (offline)', 'JSON Validator & Formatter (offline)'],
    ['Codice di stato', 'Status Code'],
    ['**Rete**:', '**Network**:'],
    ['**Maschera**:', '**Netmask**:'],
    ['**Host usabili**:', '**Usable hosts**:'],
    ['Spazio **privato (RFC 1918)**', 'Space: **private (RFC 1918)**'],
    ['Spazio **pubblico**', 'Space: **public**'],
    ['indirizzi totali', 'total addresses'],
    ['**Scadenza:**', '**Expiry:**'],
    ['**Finestra di rinnovo:**', '**Renewal window:**'],
    ['**COPERTO**', '**MATCHED**'],
    ['**NON COPERTO**', '**NOT MATCHED**'],
    ['**Capacita raw:**', '**Raw capacity:**'],
    ['**Capacita usabile:**', '**Usable capacity:**'],
    ['**Soglia 80% CoW:**', '**80% CoW ceiling:**'],
    ['**Errore:**', '**Error:**'],
    ['**Avviso:**', '**Warning:**'],
    ['**Valore:**', '**Value:**'],
    ['**Stato:**', '**Status:**'],
    ['**Significato:**', '**Meaning:**'],
    ['**Azione consigliata:**', '**Recommended action:**'],
    ['Sintassi conforme a RFC 8659.', 'Syntax compliant with RFC 8659.'],
    ['Nessuna corrispondenza trovata nel testo fornito.', 'No matches found in the provided text.'],
    ['JSON valido', 'Valid JSON'],
    ['JSON non valido', 'Invalid JSON'],
    ['Decodifica JWT', 'JWT Decode'],
    ['Data e ora', 'Date & time'],
    ['**Blocchi rilevati:**', '**Blocks found:**'],
    ['**Chiave:**', '**Key:**'],
    ['Apri Decoder PEM completo', 'Open the full PEM decoder']
  ];

  function localizeHitEn(hit) {
    if (!hit) return hit;
    var ans = String(hit.answer || '');
    var lbl = String(hit.label || '');
    for (var i = 0; i < EN_REPLACE.length; i++) {
      var a = EN_REPLACE[i][0], b = EN_REPLACE[i][1];
      if (ans.indexOf(a) !== -1) ans = ans.split(a).join(b);
      if (lbl.indexOf(a) !== -1) lbl = lbl.split(a).join(b);
    }
    return Object.assign({}, hit, { answer: ans, label: lbl, lang: 'en' });
  }

  function detectRaw(text, opts) {
    opts = opts || {};
    var t = String(text).trim();

    // High-priority registered plugins (e.g. PEM/X.509 >= 80) before generic secret scanner
    var hiHit = runPlugins(t, opts, 80, 1000);
    if (hiHit) return hiHit;

    // Offline Secret Quick-Scanner (so accidentally pasted keys get an immediate local warning)
    var sec = scanSecrets(t);
    if (sec) {
      return { kind: 'secret', answer: secretMd(sec), suggest: ['supply-chain-npm-pip-lockfile-hash-pinning', 'jwt-sicurezza-alg-none-jwks-rotazione-revoca'], label: 'Secret Scanner (' + sec[0].name + ')' };
    }

    // Paste-to-Diagnose: SPF, DMARC, CSP, LLM VRAM (deterministic, 0ms offline)
    if (/\bv=spf1\b/i.test(t)) {
      var spf = analyzeSpf(t);
      if (spf) return { kind: 'spf', answer: spfMd(spf), suggest: ['spf-dkim-dmarc', 'spf-limite-10-dns-lookup-flattening', 'perche-email-in-spam'], label: 'SPF Inspector (' + spf.lookups + '/10 · ' + spf.verdict + ')' };
    }
    if (/\bv=DMARC1\b/i.test(t)) {
      var dm = analyzeDmarc(t);
      if (dm) return { kind: 'dmarc', answer: dmarcMd(dm), suggest: ['dmarc-senza-rompere-la-posta', 'spf-dkim-dmarc', 'perche-email-in-spam'], label: 'DMARC Inspector (p=' + dm.p + ')' };
    }
    if (/^content-security-policy(?:-report-only)?\s*:/i.test(t) || (/\b(?:default-src|script-src)\b/i.test(t) && t.indexOf(';') !== -1)) {
      var csp = analyzeCsp(t);
      if (csp) return { kind: 'csp', answer: cspMd(csp), suggest: ['csp-content-security-policy-nonce-strict-dynamic', 'agssh-verifica-deterministica-air-gap-siti-statici'], label: 'CSP Grader (' + csp.grade + ' · ' + csp.score + '/100)' };
    }
    if (/\b\d+(?:[.,]\d+)?\s*b\b/i.test(t) && /\b(?:q[2-8](?:_k(?:_[sml])?|_0)?|fp16|bf16|fp32|int4|int8|(?:4|6|8|16)\s*-?\s*bit)\b/i.test(t) && t.length <= 90) {
      var vram = calcLlmVram(t);
      if (vram) return { kind: 'vram', answer: llmVramMd(vram), suggest: ['quanta-ram-vram-serve-per-un-llm', 'gguf-vs-mlx-vs-awq-quantizzazione-llm'], label: 'VRAM LLM ' + vram.params + 'B ' + vram.quant + ' (~' + vram.totalGb.toFixed(1) + ' GB)' };
    }

    // JWT (most specific signature first, supporting whitespace after '{' -> ey[A-Za-z0-9_-])
    var jwt = t.match(/\bey[A-Za-z0-9_-]{3,}\.[A-Za-z0-9_-]{4,}\.[A-Za-z0-9_-]*(?:\.[A-Za-z0-9_-]*\.[A-Za-z0-9_-]*)?/);
    if (jwt) {
      var jm = decodeJwt(jwt[0]);
      if (jm) return { kind: 'jwt', answer: jm, suggest: opts.jwtSuggest || [], label: 'Decodifica JWT' };
    }

    // IBAN (bare or prefixed with "iban")
    var ibm = t.match(/^(?:iban\s*:?\s*)?([A-Z]{2}\d{2}(?:\s?[A-Z0-9]){11,30})$/i);
    if (ibm) {
      var ib = validateIBAN(ibm[1]);
      if (ib) return { kind: 'iban', answer: ibanMd(ib), suggest: ['gdpr-diritti-interessato-art-15-17-20'], label: 'IBAN ' + ib.country + (ib.valid ? ' valido' : ' non valido') };
    }

    // Codice Fiscale italiano (bare or prefixed with "cf" / "codice fiscale")
    var cfm = t.match(/^(?:(?:cf|codice\s+fiscale)\s*:?\s*)?([A-Z]{6}[0-9LMNPQRSTUV]{2}[ABCDEHLMPRST][0-9LMNPQRSTUV]{2}[A-Z][0-9LMNPQRSTUV]{3}[A-Z])$/i);
    if (cfm) {
      var cf = validateCF(cfm[1]);
      if (cf) return { kind: 'cf', answer: cfMd(cf), suggest: ['gdpr-diritti-interessato-art-15-17-20'], label: 'Codice Fiscale ' + (cf.valid ? 'valido' : 'non valido') };
    }

    // Partita IVA italiana (prefixed with piva / partita iva / IT + 11 digits)
    var pim = t.match(/^(?:(?:p\.?\s*iva|partita\s+iva)\s*:?\s*(?:IT)?|IT)(\d{11})$/i);
    if (pim) {
      var pi = validatePIVA(pim[1]);
      if (pi) return { kind: 'piva', answer: pivaMd(pi), suggest: ['firma-digitale-pades-cades-xades-italia'], label: 'Partita IVA ' + (pi.valid ? 'valida' : 'non valida') };
    }

    // CIDR
    var c = t.match(/\b(\d{1,3}(?:\.\d{1,3}){3})\/(\d{1,2})\b/);
    if (c) {
      var info = subnetInfo(c[1], +c[2]);
      if (info) return { kind: 'subnet', answer: subnetMd(info), suggest: opts.subnetSuggest || [], label: 'Calcolo subnet ' + info.input };
    }

    // chmod (needs the keyword or an rwx triple, bare digits are too ambiguous)
    var ch = t.match(/\bchmod\s+([0-7]{3,4})\b/i) || t.match(/(?:^|\s)((?:[r-][w-][xsS-]){2}[r-][w-][xtT-])(?:\s|$)/);
    if (ch) {
      var cm = explainChmod(ch[1]);
      if (cm) return { kind: 'chmod', answer: cm, suggest: opts.chmodSuggest || [], label: 'Permessi ' + ch[1] };
    }

    // cron: 5 fields, and either cron-ish syntax or the word "cron"
    var cronWord = /\bcron/i.test(t);
    var mCron = t.match(/(?:^|\s)((?:[\d*\/,-]+\s+){4}[\d*\/,-]+)(?:\s|$)/);
    if (mCron && (cronWord || /[*\/]/.test(mCron[1]))) {
      var ce = explainCron(mCron[1]);
      if (ce) return { kind: 'cron', answer: ce, suggest: opts.cronSuggest || [], label: 'Cron ' + mCron[1].trim() };
    }
    var sc = t.match(/@(?:reboot|yearly|annually|monthly|weekly|daily|midnight|hourly)\b/);
    if (sc) {
      var se = explainCron(sc[0]);
      if (se) return { kind: 'cron', answer: se, suggest: opts.cronSuggest || [], label: 'Cron ' + sc[0] };
    }

    // well-known port: "porta N" / "port N" (<=3 words before) OR a bare known port
    var pm = t.match(/^\s*(?:\S+\s+){0,3}(?:porta|port)\s+(\d{1,5})\s*[?!.]*\s*$/i) || t.match(/^\s*(\d{1,5})\s*[?!.]*\s*$/);
    if (pm && opts.ports) {
      var pdata = opts.ports[pm[1]];
      if (pdata) return { kind: 'port', answer: portMd(pdata), suggest: pdata.suggest || [], label: (detectLang(t) === 'en' ? 'Port ' : 'Porta ') + pm[1] };
    }

    // unix epoch: 10 digits in plausible range, or 13 digits; alone or with keyword
    var em = t.match(/\b(1[4-9]\d{8}|2[0-2]\d{8})(\d{3})?\b/);
    if (em && (/\b(timestamp|epoch|unix)\b/i.test(t) || t === em[0])) {
      var ee = explainEpoch(em[0]);
      if (ee) return { kind: 'epoch', answer: ee, suggest: opts.epochSuggest || [], label: 'Timestamp ' + em[0] };
    }

    // CSPRNG UUID v4 generator (IT + EN)
    if (/^(?:genera\s+|nuovo\s+|generate\s+|new\s+)?uuid(?:\s*v4)?\s*[?!.]*$/i.test(t)) {
      var u = genUuid();
      var isEnUuid = detectLang(t) === 'en';
      return {
        kind: 'uuid',
        answer: isEnUuid
          ? '**UUID v4 (local CSPRNG)**:\n\n```\n' + u + '\n```\n\nGenerated locally via `crypto.randomUUID()` (122 bits of cryptographic entropy).'
          : '**UUID v4 (CSPRNG locale)**:\n\n```\n' + u + '\n```\n\nGenerato localmente con `crypto.randomUUID()` (122 bit di entropia crittografica).',
        suggest: ['csprng-vs-prng-numeri-casuali'],
        label: 'UUID v4'
      };
    }

    // Base64 encode / decode ("base64 <text>" or "base64 -d <b64>")
    var b64m = t.match(/^base64\s+(-d|--decode|decode)\s+(.+)$/i) || t.match(/^base64\s+(?:encode\s+)?(.+)$/i);
    if (b64m && t.length <= 512) {
      var isDec = b64m.length === 3 && /^(-d|--decode|decode)$/i.test(b64m[1]);
      var payload = isDec ? b64m[2] : b64m[1];
      var outB64 = b64Transform(isDec, payload);
      if (outB64 !== null) {
        return { kind: 'base64', answer: '**Base64 ' + (isDec ? 'decode' : 'encode') + '** (locale):\n\n```\n' + outB64 + '\n```\n\n*Ricorda: Base64 è un encoding, non una cifratura.*', suggest: ['mito-base64-encoding-non-cifratura'], label: 'Base64 ' + (isDec ? 'decode' : 'encode') };
      }
    }

    // date/time (IT + EN): computed from the visitor's own clock
    var isDtIt = /^che\s+(?:giorno|ora|ore)\s*[?!.]*$/i.test(t) || /\b(che\s+or[ae]\s+(sono|e|è)|dimmi\s+l'?ora|che\s+giorno\s+(e|è)(\s+oggi)?|data\s+di\s+oggi|oggi\s+che\s+giorno|in\s+che\s+anno\s+siamo|quanti\s+ne\s+abbiamo\s+oggi)\b/i.test(t);
    var isDtEn = /\b(what\s+time\s+is\s+it|what'?s\s+the\s+time|current\s+time|time\s+now|what\s+day\s+is\s+it(\s+today)?|what\s+date\s+is\s+it|what'?s\s+today'?s\s+date|today'?s\s+date|what\s+year\s+is\s+it)\b/i.test(t);
    if (isDtIt || isDtEn) {
      var dtLang = isDtEn && !isDtIt ? 'en' : 'it';
      return { kind: 'datetime', answer: datetimeMd(dtLang), suggest: opts.datetimeSuggest || [], label: dtLang === 'en' ? 'Date & time' : 'Data e ora' };
    }

    // Standard registered plugins (priority < 80, e.g. SC-081v3 renewal, RFC 6125 SAN match)
    var stdHit = runPlugins(t, opts, 0, 79);
    if (stdHit) return stdHit;

    // plain arithmetic + BigInt exact + percentages (IT + EN: "1+1?", "fai 2*(3+4)", "calc 2**10", "22% di 1500")
    var pct = t.match(/^(?:(?:quanto\s+fa|calcola|fai|calc|what\s+is|calculate)\s+)?(\d+(?:[.,]\d+)?)\s*%\s*(?:di|of)\s+(\d+(?:[.,]\d+)?)\s*[?!.]*$/i);
    if (pct) {
      var pVal = parseFloat(pct[1].replace(',', '.'));
      var baseVal = parseFloat(pct[2].replace(',', '.'));
      var resPct = (pVal / 100) * baseVal;
      var exprPct = pct[1] + '% di ' + pct[2];
      var shownPct = formatArithResult(resPct, null);
      return { kind: 'arith', answer: arithMd(exprPct, resPct, null, detectLang(t)), suggest: opts.arithSuggest || [], label: '= ' + shownPct };
    }
    var at = t.replace(/^(quanto\s+fa|quant'?\s*e'?|calcola(?:mi)?|sai\s+fare|sai\s+calcolare|dimmi\s+quanto\s+fa|fai|fa|calc|risolvi|solve|what\s+is|what'?s|calculate|compute|eval|=)\s*/i, '').replace(/[?=\s]+$/, '');
    if (/^[a-zA-Z0-9\s+\-*/().,%^×÷]+$/.test(at) && /\d/.test(at) && (/(?!^)[+*/%^×÷]|(?!^)-|\b(?:sqrt|log2|log10|abs)\(/i.test(at))) {
      var bigV = evalArithBigInt(at);
      var av = bigV !== null ? Number(bigV) : evalArith(at);
      if (bigV !== null || av !== null) {
        var shownVal = formatArithResult(av, bigV);
        return { kind: 'arith', answer: arithMd(at, av, bigV, detectLang(t)), suggest: opts.arithSuggest || [], label: '= ' + shownVal };
      }
    }

    return null;
  }

  function detect(text, opts) {
    opts = opts || {};
    var hit = detectRaw(text, opts);
    if (hit && opts.lang === 'en' && hit.lang !== 'en') return localizeHitEn(hit);
    return hit;
  }

  return {
    parseIp: parseIp, fmtIp: fmtIp, subnetInfo: subnetInfo, subnetMd: subnetMd,
    explainCron: explainCron, nextCronRuns: nextCronRuns, explainChmod: explainChmod, decodeJwt: decodeJwt,
    explainEpoch: explainEpoch, portMd: portMd, evalArith: evalArith, detect: detect,
    datetimeMd: datetimeMd, detectLang: detectLang, validateCF: validateCF, validatePIVA: validatePIVA,
    validateIBAN: validateIBAN, scanSecrets: scanSecrets, genUuid: genUuid, b64Transform: b64Transform,
    analyzeSpf: analyzeSpf, analyzeDmarc: analyzeDmarc, analyzeCsp: analyzeCsp, calcLlmVram: calcLlmVram,
    register: register, listPlugins: listPlugins,
  };
});
