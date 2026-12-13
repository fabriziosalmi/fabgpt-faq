/* FabGPT-FAQ: everyday numbers (tools_src/66-everyday.js), offline.
 * Units, number bases, other ways to ask for VAT, leap years, averages, comparisons, primes, Roman numerals, and the
 * things people ask a chat to draw: a die, a coin, a number, a password.
 * Every pattern covers the whole message: a sentence that merely contains "10 km" is not a conversion.
 */
(function (root) {
  'use strict';
  var FT = (typeof module === 'object' && module.exports) ? module.exports : root.FabTools;
  if (!FT || typeof FT.register !== 'function') return;

  var NUM = '(-?\\d+(?:[.,]\\d+)*)';
  function num(s, en) {
    s = String(s);
    if (en) s = /^-?\d{1,3}(?:,\d{3})+(?:\.\d+)?$/.test(s) ? s.replace(/,/g, '') : s.replace(',', '.');
    else s = /^-?[1-9]\d{0,2}(?:\.\d{3})+(?:,\d+)?$/.test(s) ? s.replace(/\./g, '').replace(',', '.') : s.replace(',', '.');
    return /^-?\d+(?:\.\d+)?$/.test(s) ? Number(s) : NaN;
  }
  function fmt(v, en) {
    var a = Math.abs(v);
    if (a !== 0 && (a < 1e-6 || a >= 1e15)) return v.toExponential(6).replace(/\.?0+e/, 'e').replace('.', en ? '.' : ',');
    return v.toLocaleString(en ? 'en-GB' : 'it-IT', { maximumSignificantDigits: v % 1 ? 10 : 21, useGrouping: 'always' });
  }
  // Seven figures are plenty for a conversion: what is cut is marked with \u2248.
  function short(v, en) {
    var c = v % 1 ? Number(v.toPrecision(7)) : v;
    return { s: fmt(c, en), eq: Math.abs(c - v) > Math.abs(v) * 1e-11 ? ' \u2248 ' : ' = ' };
  }
  var ONE = { pollici: 'pollice', piedi: 'piede', iarde: 'iarda', miglia: 'miglio', 'miglia nautiche': 'miglio nautico', etti: 'etto', tonnellate: 'tonnellata', libbre: 'libbra', once: 'oncia', litri: 'litro', 'metri cubi': 'metro cubo', 'galloni USA': 'gallone USA', 'metri quadrati': 'metro quadrato', ettari: 'ettaro', nodi: 'nodo', millisecondi: 'millisecondo', secondi: 'secondo', minuti: 'minuto', ore: 'ora', giorni: 'giorno', settimane: 'settimana',
    inches: 'inch', feet: 'foot', yards: 'yard', miles: 'mile', 'nautical miles': 'nautical mile', hectograms: 'hectogram', tonnes: 'tonne', pounds: 'pound', ounces: 'ounce', litres: 'litre', 'US gallons': 'US gallon', hectares: 'hectare', knots: 'knot', milliseconds: 'millisecond', seconds: 'second', minutes: 'minute', hours: 'hour', days: 'day', weeks: 'week', bytes: 'byte', bits: 'bit' };
  function name(v, u, en) { var n = en ? u.en : u.it; return v === 1 && ONE[n] ? ONE[n] : n; }
  function hit(kind, label, answer, en) { return { kind: kind, label: label, answer: answer, lang: en ? 'en' : 'it', suggest: [] }; }

  /* ---------- units: [family, factor to the base unit, Italian name, English name] ---------- */
  var U = {}, K = 1024;
  function unit(fam, f, it, en, names) { names.split('|').forEach(function (n) { U[n] = { fam: fam, f: f, it: it, en: en }; }); }
  unit('len', 0.001, 'mm', 'mm', 'mm|millimetri|millimetro|millimeters|millimetres');
  unit('len', 0.01, 'cm', 'cm', 'cm|centimetri|centimetro|centimeters|centimetres');
  unit('len', 1, 'm', 'm', 'm|mt|metri|metro|meters|metres|meter|metre');
  unit('len', 1000, 'km', 'km', 'km|chilometri|chilometro|kilometers|kilometres');
  unit('len', 0.0254, 'pollici', 'inches', 'pollici|pollice|inches|inch');
  unit('len', 0.3048, 'piedi', 'feet', 'piedi|piede|feet|foot|ft');
  unit('len', 0.9144, 'iarde', 'yards', 'iarde|iarda|yards|yard|yd');
  unit('len', 1609.344, 'miglia', 'miles', 'miglia|miglio|miles|mile|mi');
  unit('len', 1852, 'miglia nautiche', 'nautical miles', 'miglia nautiche|miglio nautico|nautical miles|nm');
  unit('mass', 0.001, 'mg', 'mg', 'mg|milligrammi|milligrams');
  unit('mass', 1, 'g', 'g', 'g|gr|grammi|grammo|grams|gram');
  unit('mass', 100, 'etti', 'hectograms', 'etti|etto|hg');
  unit('mass', 1000, 'kg', 'kg', 'kg|chili|chilo|chilogrammi|chilogrammo|kilograms|kilogram|kilos');
  unit('mass', 1e6, 'tonnellate', 'tonnes', 'tonnellate|tonnellata|t|tonnes|tonne');
  unit('mass', 453.59237, 'libbre', 'pounds', 'libbre|libbra|lb|lbs|pounds|pound');
  unit('mass', 28.349523125, 'once', 'ounces', 'once|oncia|oz|ounces|ounce');
  unit('vol', 0.001, 'ml', 'ml', 'ml|millilitri|millilitro|milliliters');
  unit('vol', 0.01, 'cl', 'cl', 'cl|centilitri|centilitro');
  unit('vol', 1, 'litri', 'litres', 'l|lt|litri|litro|liters|litres|liter|litre');
  unit('vol', 1000, 'metri cubi', 'cubic metres', 'metri cubi|metro cubo|m3|mc|m\u00B3|cubic meters|cubic metres');
  unit('vol', 3.785411784, 'galloni USA', 'US gallons', 'galloni|gallone|gallons|gallon');
  unit('area', 1, 'metri quadrati', 'square metres', 'metri quadrati|metro quadrato|metri quadri|metro quadro|m2|mq|m\u00B2|square meters|square metres');
  unit('area', 1e4, 'ettari', 'hectares', 'ettari|ettaro|ha|hectares|hectare');
  unit('area', 1e6, 'km\u00B2', 'km\u00B2', 'km2|kmq|km\u00B2|chilometri quadrati|chilometro quadrato|square kilometers|square kilometres');
  unit('speed', 1 / 3.6, 'km/h', 'km/h', 'km/h|kmh|kph|chilometri orari|chilometri all\'ora');
  unit('speed', 1, 'm/s', 'm/s', 'm/s|metri al secondo|meters per second|metres per second');
  unit('speed', 0.44704, 'miglia orarie', 'mph', 'mph|miglia orarie|miglia all\'ora|miles per hour');
  unit('speed', 1852 / 3600, 'nodi', 'knots', 'nodi|nodo|knots|knot|kt');
  unit('time', 0.001, 'millisecondi', 'milliseconds', 'ms|millisecondi|millisecondo|milliseconds');
  unit('time', 1, 'secondi', 'seconds', 's|sec|secondi|secondo|seconds|second');
  unit('time', 60, 'minuti', 'minutes', 'min|minuti|minuto|minutes|minute');
  unit('time', 3600, 'ore', 'hours', 'h|ore|ora|hours|hour');
  unit('time', 86400, 'giorni', 'days', 'giorni|giorno|days|day');
  unit('time', 604800, 'settimane', 'weeks', 'settimane|settimana|weeks|week');
  unit('temp', 0, '\u00B0C', '\u00B0C', 'c|\u00B0c|celsius|gradi celsius|gradi centigradi|centigradi|gradi c|degrees celsius');
  unit('temp', 0, '\u00B0F', '\u00B0F', 'f|\u00B0f|fahrenheit|gradi fahrenheit|gradi f|farenheit|gradi farenheit|degrees fahrenheit');
  unit('temp', 0, 'K', 'K', 'kelvin|gradi kelvin|k');
  unit('data', 1 / 8, 'bit', 'bits', 'bit|bits');
  unit('data', 1, 'byte', 'bytes', 'b|byte|bytes');
  ['k', 'm', 'g', 't', 'p'].forEach(function (p, i) {
    var P = p.toUpperCase(), full = ['kilo', 'mega', 'giga', 'tera', 'peta'][i], f = Math.pow(1000, i + 1);
    unit('data', f, P + 'B', P + 'B', p + 'b|' + full + 'byte|' + full + 'bytes' + (i === 2 ? '|giga' : i === 1 ? '|mega' : i === 3 ? '|tera' : ''));
    unit('data', Math.pow(K, i + 1), P.replace('K', 'K') + 'iB', P + 'iB', p + 'ib');
    unit('data', f / 8, P + 'bit', P + 'bit', p + 'bit|' + full + 'bit');
    unit('rate', f / 8, P + 'bit/s', P + 'bit/s', p + 'bps|' + p + 'bit/s|' + p + 'b/s');
    unit('rate', f, P + 'B/s', P + 'B/s', p + 'byte/s');
  });
  var UNITS = Object.keys(U).sort(function (a, b) { return b.length - a.length; }).map(function (u) { return u.replace(/[.*+?^${}()|[\]\\\/]/g, '\\$&'); }).join('|');

  // "Mb" and "MB" differ by 8 only in their case, and a lower-case "mb" is read as megabytes.
  function unitOf(w) {
    var l = w.toLowerCase();
    if (/^[KMGT]?B\/s$/.test(w)) return U[l.replace('b/s', 'byte/s')] || null;
    if (/^[KMGT]b$/.test(w)) return U[l + 'it'];
    return Object.prototype.hasOwnProperty.call(U, l) ? U[l] : null;
  }
  function toK(v, u) { return u.it === 'K' ? v : u.it === '\u00B0C' ? v + 273.15 : (v - 32) * 5 / 9 + 273.15; }
  function fromK(v, u) { return u.it === 'K' ? v : u.it === '\u00B0C' ? v - 273.15 : (v - 273.15) * 9 / 5 + 32; }

  function convert(v, a, b, en) {
    if (!a || !b || a === b || a.fam !== b.fam || !isFinite(v)) return null;
    var r;
    if (a.fam === 'temp') {
      var k = toK(v, a);
      if (k < 0) return hit('convert', en ? 'Not a temperature' : 'Temperatura impossibile', en ? 'That is below **absolute zero** (-273.15 \u00B0C): no such temperature exists.' : '\u00C8 sotto lo **zero assoluto** (-273,15 \u00B0C): una temperatura cos\u00EC non esiste.', en);
      r = Math.round(fromK(k, b) * 100) / 100;
    } else {
      if (v < 0) return null;
      r = v * a.f / b.f;
      r = Number(r.toPrecision(14));
    }
    var sr = short(r, en), nb = name(r, b, en), md = fmt(v, en) + ' ' + name(v, a, en) + sr.eq + '**' + sr.s + ' ' + nb + '**';
    if (a.fam === 'time' && r % 1 && b.f >= 60) {
      var s = Math.round(v * a.f), parts = [];
      [[86400, en ? 'd' : 'g'], [3600, 'h'], [60, 'min'], [1, 's']].forEach(function (p) { if (p[0] > b.f) return; var n = Math.floor(s / p[0]); s -= n * p[0]; if (n) parts.push(n.toLocaleString(en ? 'en-GB' : 'it-IT') + ' ' + p[1]); });
      md += ' (' + parts.join(' ') + ')';
    }
    // Decimal and binary prefixes: a 1 TB disk shows up as 931 GB in Windows.
    var pa = /^([KMGTP])B$/.exec(a.it), pb = /^([KMGTP])B$/.exec(b.it);
    if ((pa || a.it === 'byte') && (pb || b.it === 'byte')) {
      var o = 'KMGTP', ea = pa ? o.indexOf(pa[1]) + 1 : 0, eb = pb ? o.indexOf(pb[1]) + 1 : 0;
      md += (en ? '\n\nWith decimal prefixes (1 GB = 1,000 MB), as on disks and networks. With binary ones (1 GiB = 1,024 MiB), as in RAM and in Windows: **' : '\n\nCon i prefissi decimali (1 GB = 1.000 MB), come su dischi e reti. Con quelli binari (1 GiB = 1.024 MiB), come nella RAM e in Windows: **') + short(Number((v * Math.pow(K, ea - eb)).toPrecision(14)), en).s + '**.';
    }
    return hit('convert', sr.s + ' ' + nb, md, en);
  }

  /* ---------- randomness: the browser's CSPRNG, without modulo bias ---------- */
  function rnd(n) {
    var c = (typeof crypto !== 'undefined' && crypto.getRandomValues) ? crypto : null;
    if (!c) return null;
    var lim = Math.floor(4294967296 / n) * n, a = new Uint32Array(1);
    do c.getRandomValues(a); while (a[0] >= lim);
    return a[0] % n;
  }
  function password(len) {
    var sets = ['abcdefghijkmnopqrstuvwxyz', 'ABCDEFGHJKLMNPQRSTUVWXYZ', '23456789', '!#%*+-.:=?@_'], all = sets.join('');
    for (;;) {
      var p = '';
      for (var i = 0; i < len; i++) p += all[rnd(all.length)];
      // Drawn again as a whole when a class is missing, so no position is privileged.
      if (sets.every(function (s) { return p.split('').some(function (c) { return s.indexOf(c) !== -1; }); })) return { p: p, bits: Math.floor(len * Math.log2(all.length)) };
    }
  }

  function leap(y) { return y % 4 === 0 && (y % 100 !== 0 || y % 400 === 0); }
  function factor(n) { var f = []; for (var d = 2; d * d <= n; d++) while (n % d === 0) { f.push(d); n /= d; } if (n > 1) f.push(n); return f; }
  function gcd(a, b) { while (b) { var t = a % b; a = b; b = t; } return a; }
  function roman(n) { var o = ''; [[1000, 'M'], [900, 'CM'], [500, 'D'], [400, 'CD'], [100, 'C'], [90, 'XC'], [50, 'L'], [40, 'XL'], [10, 'X'], [9, 'IX'], [5, 'V'], [4, 'IV'], [1, 'I']].forEach(function (p) { while (n >= p[0]) { o += p[1]; n -= p[0]; } }); return o; }
  function unroman(s) { var v = { I: 1, V: 5, X: 10, L: 50, C: 100, D: 500, M: 1000 }, t = 0; for (var i = 0; i < s.length; i++) t += v[s[i]] < (v[s[i + 1]] || 0) ? -v[s[i]] : v[s[i]]; return roman(t) === s ? t : null; }
  var MONTHS = ['gennaio', 'febbraio', 'marzo', 'aprile', 'maggio', 'giugno', 'luglio', 'agosto', 'settembre', 'ottobre', 'novembre', 'dicembre'];
  var BASES = { binario: 2, binary: 2, bin: 2, ottale: 8, octal: 8, oct: 8, decimale: 10, decimal: 10, dec: 10, esadecimale: 16, hexadecimal: 16, hex: 16 };
  var BASE_IT = { 2: 'binario', 8: 'ottale', 10: 'decimale', 16: 'esadecimale' }, BASE_EN = { 2: 'binary', 8: 'octal', 10: 'decimal', 16: 'hexadecimal' };
  var BW = Object.keys(BASES).join('|');

  function toBase(digits, from, to, en, shown) {
    var d = digits.toLowerCase(), ok = { 2: /^[01]+$/, 8: /^[0-7]+$/, 10: /^\d+$/, 16: /^[\da-f]+$/ }[from];
    if (!ok.test(d) || d.length > 64 || from === to) return null;
    var v = BigInt({ 2: '0b', 8: '0o', 10: '', 16: '0x' }[from] + d), out = v.toString(to);
    if (to === 16) out = out.toUpperCase();
    var N = en ? BASE_EN : BASE_IT;
    var others = [2, 8, 10, 16].filter(function (b) { return b !== from && b !== to; }).map(function (b) { return N[b] + ' `' + (b === 16 ? v.toString(16).toUpperCase() : v.toString(b)) + '`'; });
    return hit('base_convert', out, '`' + (shown || digits) + '` (' + N[from] + ') = **`' + out + '`** (' + N[to] + ')\n\n' + (en ? 'Also: ' : 'Anche: ') + others.join(', ') + '.', en);
  }
  function list(s, en) {
    var a = s.replace(/\s+(?:e|ed|o|and|or)\s+/g, ' ').replace(/[;\s]+/g, ' ').replace(/,\s+/g, ' ').trim().split(' ');
    if (a.length === 1 && /^\d+(?:,\d+){2,}$/.test(a[0])) a = a[0].split(',');
    a = a.map(function (x) { return num(x, en); });
    return a.length >= 2 && a.length <= 100 && a.every(isFinite) ? a : null;
  }

  var POLY = { triangolo: 3, triangle: 3, quadrato: 4, square: 4, rettangolo: 4, rectangle: 4, rombo: 4, trapezio: 4, quadrilatero: 4, pentagono: 5, pentagon: 5, esagono: 6, hexagon: 6, ettagono: 7, heptagon: 7, ottagono: 8, octagon: 8, ennagono: 9, decagono: 10, decagon: 10, dodecagono: 12, dodecagon: 12, icosagono: 20 };

  FT.register({
    id: 'everyday',
    category: 'calc',
    mode: 'airgap',
    priority: 94,
    detect: function (t, opts) {
      var raw = String(t || '').trim().replace(/\u2019/g, "'").replace(/[?!.\s=]+$/, '').replace(/\s+/g, ' ');
      if (!raw || raw.length > 160) return null;
      var en = (!!FT.detectLang && FT.detectLang(raw) === 'en') || /^(?:is|flip|toss|roll|pick|heads)\s|^(?:random number|coin flip)|\s(?:to|into)\s/i.test(raw);
      var s = raw.toLowerCase(), m, v, i;

      /* units */
      var lead = raw.replace(/^(?:(?:mi\s+)?converti(?:mi)?|convertire|convert|quanto\s+(?:fa|fanno|sono|\u00E8)|quanti\s+sono|a\s+quanto\s+corrispond(?:e|ono)|what\s+is|how\s+much\s+is)\s+/i, '');
      if ((m = lead.match(new RegExp('^' + NUM + '\\s*(' + UNITS + ')\\s+(?:in|a|to|into)\\s+(' + UNITS + ')$', 'i')))) return convert(num(m[1], en), unitOf(m[2]), unitOf(m[3]), en);
      if ((m = raw.match(new RegExp('^(?:quant[ie]\\s+|how\\s+many\\s+)(' + UNITS + ')\\s+(?:(?:ci\\s+)?sono\\s+(?:in\\s+)?|(?:ci\\s+sono\\s+|are\\s+(?:there\\s+)?)?in\\s+|are\\s+|fanno\\s+|ha\\s+|dura\\s+)(' + NUM.slice(1, -1) + "|un[oa']?|an?)\\s*(" + UNITS + ')$', 'i')))) return convert(/^[ua]/i.test(m[2]) ? 1 : num(m[2], en), unitOf(m[3]), unitOf(m[1]), en);

      /* number bases and Roman numerals */
      if ((m = s.match(new RegExp('^(?:converti\\s+|convert\\s+|quanto\\s+(?:fa|\u00E8)\\s+)?(0x[\\da-f]+|0b[01]+|0o[0-7]+|[\\da-f]+)(?:\\s+(?:in\\s+)?(' + BW + '))?\\s+(?:in|a|to)\\s+(?:base\\s+(2|8|10|16)|(' + BW + '))$')))) {
        var pre = { '0x': 16, '0b': 2, '0o': 8 }[m[1].slice(0, 2)], from = pre || (m[2] ? BASES[m[2]] : 10), to = m[3] ? +m[3] : BASES[m[4]];
        return toBase(pre ? m[1].slice(2) : m[1], from, to, en, m[1]);
      }
      if ((m = s.match(/^(?:converti\s+|scrivi\s+)?(\d{1,4})\s+in\s+(?:numeri\s+romani|numero\s+romano|romano|roman\s+numerals?)$/)) && +m[1] >= 1 && +m[1] <= 3999) return hit('roman', roman(+m[1]), m[1] + (en ? ' in Roman numerals is **' : ' in numeri romani \u00E8 **') + roman(+m[1]) + '**.', en);
      if ((m = raw.match(/^(?:(?:che\s+numero|quanto)\s+(?:\u00E8|e'|vale)\s+)?([MDCLXVI]{2,15})(?:\s+(?:in\s+(?:numeri(?:\s+arabi)?|cifre|decimale)|numero\s+romano|in\s+numbers))$/)) && (v = unroman(m[1]))) return hit('roman', String(v), m[1] + (en ? ' is **' : ' \u00E8 **') + v + '**.', en);

      /* VAT: the plain forms ("iva 100", "scorporo iva 122") belong to fatturapa_offline, in whole
       * cents; here the other ways of asking are rewritten into those. */
      var R = '(?:\\s+(?:al|del|at)\\s+' + NUM + '\\s*%)?', EUR = '\\s*(?:euro|eur|\u20AC)?', SU = '(?:\\s+(?:su|da|di|a|per))?\\s+(?:\u20AC\\s*)?', vat = null;
      if ((m = s.match(new RegExp('^(?:scorpor[aoi](?:re)?|togli(?:ere)?)\\s+(?:l\'\\s*)?iva' + R + SU + NUM + EUR + R + '$')))) vat = ['scorporo iva', m[2], m[1] || m[3]];
      else if ((m = s.match(new RegExp('^(?:quanto\\s+(?:fa|\u00E8)\\s+)?' + NUM + EUR + '\\s+senza\\s+iva' + R + '$')))) vat = ['scorporo iva', m[1], m[2]];
      else if ((m = s.match(new RegExp('^(?:calcola(?:re)?\\s+(?:l\'\\s*)?|quant\'\u00E8\\s+l\'\\s*|aggiungi\\s+(?:l\'\\s*)?)?iva' + R + SU + NUM + EUR + R + '$')))) vat = ['iva', m[2], m[1] || m[3]];
      else if ((m = s.match(new RegExp('^(?:quanto\\s+(?:fa|\u00E8)\\s+)?(?:\u20AC\\s*)?' + NUM + EUR + '\\s*(?:\\+|pi[u\u00F9])\\s*iva' + R + '$')))) vat = ['iva', m[1], m[2]];
      if (vat) {
        v = num(vat[1], false);
        var plain = vat[0] + ' ' + v + (vat[2] ? ' ' + num(vat[2], false) + '%' : '');
        return isFinite(v) && plain !== s ? FT.detect(plain, opts) : null;
      }

      /* calendar */
      if ((m = s.match(/^(?:(?:l'anno|il|l'|anno)\s*)?(\d{4})\s+(?:\u00E8|e'?|era|sar\u00E0|sara')?\s*(?:un\s+anno\s+)?bisestile$/) || s.match(/^(?:\u00E8|e'?)\s+bisestile\s+(?:il|l'anno)\s*(\d{4})$/) || s.match(/^(?:is|was)\s+(\d{4})\s+a\s+leap\s+year$/)) && +m[1] >= 1583) {
        v = +m[1];
        var why = v % 400 === 0 ? (en ? 'it divides by 400' : '\u00E8 divisibile per 400') : v % 100 === 0 ? (en ? 'it divides by 100 but not by 400' : '\u00E8 divisibile per 100 ma non per 400') : v % 4 === 0 ? (en ? 'it divides by 4 and not by 100' : '\u00E8 divisibile per 4 e non per 100') : (en ? 'it does not divide by 4' : 'non \u00E8 divisibile per 4');
        return hit('leap', leap(v) ? (en ? 'Yes' : 'S\u00EC') : 'No', (leap(v) ? (en ? '**Yes**, ' : '**S\u00EC**, il ') : (en ? '**No**, ' : '**No**, il ')) + v + (leap(v) ? (en ? ' is a leap year: ' : ' \u00E8 bisestile: ') : (en ? ' is not a leap year: ' : ' non \u00E8 bisestile: ')) + why + '. ' + (en ? 'February has ' : 'Febbraio ha ') + (leap(v) ? 29 : 28) + (en ? ' days.' : ' giorni.'), en);
      }
      if ((m = s.match(new RegExp('^quanti giorni (?:ha|ci sono (?:in|a)) (' + MONTHS.join('|') + ')(?:\\s+(?:del\\s+)?(\\d{4}))?$')))) {
        i = MONTHS.indexOf(m[1]);
        if (i === 1 && !m[2]) return hit('leap', '28 o 29', 'Febbraio ha **28 giorni**, **29** negli anni bisestili.', false);
        v = i === 1 ? (leap(+m[2]) ? 29 : 28) : [31, 0, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31][i];
        return hit('leap', String(v), m[1].charAt(0).toUpperCase() + m[1].slice(1) + (m[2] ? ' ' + m[2] : '') + ' ha **' + v + ' giorni**.', false);
      }

      /* lists, comparisons, primes */
      if ((m = s.match(/^(?:calcola\s+|qual\s+\u00E8\s+|quanto\s+(?:fa|\u00E8)\s+)?(?:la\s+|il\s+|l')?(media|mediana|somma|totale|average|mean|median|sum|mcm|minimo comune multiplo|mcd|massimo comun(?:e)? divisore|gcd|lcm)(?:\s+(?:di|tra|fra|of|aritmetica di))?\s+([\d.,;\seoandr]+)$/)) && (v = list(m[2], en))) {
        var w = m[1], r, sorted = v.slice().sort(function (a, b) { return a - b; }), n = v.length, sum = v.reduce(function (a, b) { return a + b; }, 0);
        if (/^(?:mcm|minimo|mcd|massimo|gcd|lcm)/.test(w)) {
          if (!v.every(function (x) { return x > 0 && x % 1 === 0 && x < 1e9; })) return null;
          r = v.reduce(/^(?:mcd|massimo|gcd)/.test(w) ? gcd : function (a, b) { return a / gcd(a, b) * b; });
          if (r > Number.MAX_SAFE_INTEGER) return null;
        } else r = /^medi?an/.test(w) ? (n % 2 ? sorted[(n - 1) / 2] : (sorted[n / 2 - 1] + sorted[n / 2]) / 2) : /^(?:media|average|mean)$/.test(w) ? sum / n : sum;
        r = Number(r.toPrecision(12));
        return hit('stats', fmt(r, en), (/^(?:mcm|mcd|gcd|lcm)$/.test(w) ? w.toUpperCase() : w.charAt(0).toUpperCase() + w.slice(1)) + (en ? ' of ' : ' di ') + v.map(function (x) { return fmt(x, en); }).join(en || v.every(function (x) { return x % 1 === 0; }) ? ', ' : '; ') + ' = **' + fmt(r, en) + '**', en);
      }
      var CMP = '(?:pi[u\u00F9]\\s+(grande|piccolo|alto|basso)|(maggiore|minore))';
      if ((m = s.match(new RegExp('^(?:\u00E8\\s+)?' + NUM + '\\s+(?:\u00E8\\s+|e\'\\s+|e\\s+)?' + CMP + '\\s+(?:di|del)\\s+' + NUM + '$'))) || (m = s.match(new RegExp('^()(?:()()(?:(?:qual\\s+\u00E8|quale\\s+\u00E8|cosa\\s+\u00E8|chi\\s+\u00E8)\\s+(?:il\\s+(?:numero\\s+)?)?)' + CMP + '\\s*,?\\s+(?:(?:tra|fra)\\s+)?' + NUM + '\\s+(?:o|e|oppure)\\s+' + NUM + ')$')))) {
        // Compared as decimals: a comma and a point both mark the fraction here (9,11 < 9,9).
        var two = m.length < 6, a = Number((two ? m[1] : m[6]).replace(',', '.')), b = Number((two ? m[4] : m[7]).replace(',', '.')), word = two ? (m[2] || m[3]) : (m[4] || m[5]);
        if (!isFinite(a) || !isFinite(b)) return null;
        var rel = a === b ? '=' : a > b ? '>' : '<', tail = '**' + fmt(a) + ' ' + rel + ' ' + fmt(b) + '**';
        if (a % 1 && b % 1 && a !== b) tail += '. Differenza: ' + fmt(Number(Math.abs(a - b).toPrecision(12))) + '. Vale per i numeri decimali: fra versioni di un programma 9.11 viene dopo 9.9.';
        if (!two) { var big = /grande|alto|maggiore/.test(word); return hit('compare', a === b ? 'uguali' : fmt(big ? Math.max(a, b) : Math.min(a, b)), (a === b ? 'Sono uguali: ' : 'Il pi\u00F9 ' + (big ? 'grande' : 'piccolo') + ' \u00E8 **' + fmt(big ? Math.max(a, b) : Math.min(a, b)) + '**: ') + tail, false); }
        var yes = /grande|alto|maggiore/.test(word) ? a > b : a < b;
        return hit('compare', yes ? 'S\u00EC' : 'No', (yes ? 'S\u00EC: ' : 'No: ') + tail, false);
      }
      if ((m = s.match(/^(?:il\s+|is\s+)?(\d{1,12})\s+(?:\u00E8\s+|e'?\s+)?(?:un\s+)?(?:numero\s+)?(?:primo|a\s+prime(?:\s+number)?|prime)$/) || s.match(/^(?:scomponi|fattorizza|scomposizione\s+(?:in\s+fattori\s+primi\s+)?di|fattori\s+primi\s+di|factor|prime\s+factors\s+of)\s+(\d{1,12})(?:\s+in\s+fattori\s+primi)?$/))) {
        v = +m[1];
        if (v < 2) return hit('prime', 'No', en ? '**No**: a prime is an integer greater than 1.' : '**No**: un numero primo \u00E8 un intero maggiore di 1.', en);
        var f = factor(v), pow = [];
        f.forEach(function (x) { var l = pow[pow.length - 1]; if (l && l[0] === x) l[1]++; else pow.push([x, 1]); });
        var dec = pow.map(function (x) { return x[0] + (x[1] > 1 ? '^' + x[1] : ''); }).join(' \u00D7 ');
        return f.length === 1 ? hit('prime', en ? 'Prime' : 'Primo', en ? '**Yes**, ' + v + ' is prime: only 1 and ' + v + ' divide it.' : '**S\u00EC**, ' + v + ' \u00E8 un numero primo: lo dividono solo 1 e ' + v + '.', en)
          : hit('prime', dec, (en ? v + ' is **not prime**: ' : v + ' **non \u00E8 primo**: ') + '`' + v + ' = ' + dec + '`.', en);
      }

      /* polygons */
      var PL = '(' + Object.keys(POLY).join('|') + ')';
      if ((m = s.match(new RegExp('^quant[ie]\\s+(lati|angoli|vertici|diagonali)\\s+ha\\s+(?:un\\s+|il\\s+|l\'\\s*)?' + PL + '$'))) || (m = s.match(new RegExp('^(?:(?:quanto\\s+(?:fa|è|vale)|qual\\s+è)\\s+)?(?:la\\s+)?(somma)\\s+degli\\s+angoli(?:\\s+intern[io])?\\s+(?:di\\s+un\\s+|del\\s+|dell\'\\s*|di\\s+)' + PL + '$'))) || (m = s.match(new RegExp('^how\\s+many\\s+(sides|angles|vertices|diagonals)\\s+does\\s+an?\\s+' + PL + '\\s+have$'))) || (m = s.match(new RegExp('^(?:what\\s+is\\s+the\\s+)?(sum)\\s+of\\s+(?:the\\s+)?(?:interior\\s+)?angles\\s+(?:of|in)\\s+an?\\s+' + PL + '$')))) {
        var sides = POLY[m[2]], diag = sides * (sides - 3) / 2, sum2 = (sides - 2) * 180, eng = /^(?:how|what|sum)/.test(s);
        var lab = /^som|^sum/.test(m[1]) ? sum2 + '°' : String(/^diag/.test(m[1]) ? diag : sides);
        return hit('polygon', lab, '**' + lab + '**.\n\n' + (eng ? '- sides, vertices and angles: ' + sides + '\n- sum of the interior angles: ' + sum2 + '°, that is (' + sides + ' − 2) × 180\n- diagonals: ' + diag : '- lati, vertici e angoli: ' + sides + '\n- somma degli angoli interni: ' + sum2 + '°, cioè (' + sides + ' − 2) × 180\n- diagonali: ' + diag), eng);
      }

      /* draws */
      var from2 = en ? '\n\nDrawn by your browser\'s cryptographic generator: ask again for another one.' : '\n\nEstratto dal generatore crittografico del tuo browser: ripeti la domanda per un altro.';
      if (/^(?:testa o croce|(?:lancia|tira|lanciami|tirami)\s+(?:una\s+|la\s+)?monet(?:a|ina)|(?:flip|toss)\s+a\s+coin|heads or tails|coin flip)$/.test(s)) {
        if ((v = rnd(2)) === null) return null;
        var side = en ? ['Heads', 'Tails'][v] : ['Testa', 'Croce'][v];
        return hit('random', en ? 'Coin' : 'Moneta', '**' + side + '**.' + from2.replace('un altro', "un'altra"), en);
      }
      if ((m = s.match(/^(?:(?:lancia|tira|lanciami|tirami)\s+(?:(un|il|i|\d{1,2})\s+)?dad[oi](?:\s+(?:a|da)\s+(\d{1,3})(?:\s+facce)?)?|roll\s+(?:(a|\d{1,2})\s+)?(?:die|dice)|()(?:lancia\s+(?:un\s+)?|tira\s+(?:un\s+)?|roll\s+(?:a\s+)?)?d(4|6|8|10|12|20|100))$/))) {
        var cnt = /^\d+$/.test(m[1] || m[3] || '') ? +(m[1] || m[3]) : 1, faces = +(m[2] || m[5] || 6), rolls = [];
        if (cnt < 1 || cnt > 20 || faces < 2) return null;
        for (i = 0; i < cnt; i++) { v = rnd(faces); if (v === null) return null; rolls.push(v + 1); }
        var tot = rolls.reduce(function (x, y) { return x + y; }, 0);
        return hit('random', en ? 'Die' : 'Dado', (cnt === 1 ? '**' + tot + '**' : rolls.join(' + ') + ' = **' + tot + '**') + (en ? ' (' + cnt + ' \u00D7 ' + faces + '-sided).' : ' (' + cnt + (cnt === 1 ? ' dado' : ' dadi') + ' a ' + faces + ' facce).') + from2, en);
      }
      if ((m = s.match(/^(?:(?:dammi|dimmi|genera|scegli|estrai|generami|pick|give\s+me|generate)\s+)?(?:un\s+|a\s+)?(?:numero\s+(?:casuale|a\s+caso|random)|random\s+number)(?:\s+(?:(?:tra|fra|between|from)\s+|da\s+)(\d{1,9})\s+(?:e|ed|a|and|to)\s+(\d{1,9}))?$/) || s.match(/^(?:(?:dammi|dimmi|scegli|estrai|pick)\s+)?(?:un\s+|a\s+)?(?:numero|number)\s+(?:tra|fra|da|between|from)\s+(\d{1,9})\s+(?:e|ed|a|and|to)\s+(\d{1,9})$/))) {
        var lo = m[1] === undefined ? 1 : +m[1], hi = m[2] === undefined ? 100 : +m[2];
        if (hi <= lo || (v = rnd(hi - lo + 1)) === null) return null;
        return hit('random', en ? 'Random number' : 'Numero casuale', '**' + (lo + v) + '**' + (en ? ' (from ' + lo + ' to ' + hi + ', both included).' : ' (da ' + lo + ' a ' + hi + ', estremi compresi).') + from2, en);
      }
      if ((m = s.match(/^(?:(?:genera(?:mi)?|crea(?:mi)?|dammi|inventa|generate|create|give\s+me)\s+)(?:una\s+|a\s+|la\s+)?(?:(?:nuova|new|random|strong|secure|robusta|sicura)\s+)*password(?:\s+(?:sicura|robusta|casuale|forte|random|complessa))*(?:\s+(?:di|da|of|with)\s+(\d{1,3})\s*(?:caratteri|characters|chars)?)?$/))) {
        var len = m[1] ? +m[1] : 20;
        if (rnd(2) === null) return null;
        if (len < 12 || len > 128) return hit('password', en ? '12 to 128 characters' : 'Da 12 a 128 caratteri', en ? 'I generate passwords of **12 to 128 characters**: shorter ones are too weak, longer ones are refused by many sites.' : 'Genero password da **12 a 128 caratteri**: pi\u00F9 corte sono troppo deboli, pi\u00F9 lunghe vengono rifiutate da molti siti.', en);
        var pw = password(len);
        return hit('password', en ? 'New password' : 'Nuova password', '```text\n' + pw.p + '\n```\n\n' + (en ? len + ' characters, about ' + pw.bits + ' bits of entropy, drawn by your browser\'s cryptographic generator. Nothing is sent. The answer stays in this tab until you close it or clear the chat: save the password in a password manager.' : len + ' caratteri, circa ' + pw.bits + ' bit di entropia, estratti dal generatore crittografico del tuo browser. Non viene inviato nulla. La risposta resta in questa scheda finch\u00E9 non la chiudi o non svuoti la chat: salva la password in un password manager.'), en);
      }
      return null;
    },
  });
})(typeof self !== 'undefined' ? self : this);
