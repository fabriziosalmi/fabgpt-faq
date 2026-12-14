/* FabGPT-FAQ: days and dates (tools_src/65-dates.js), offline.
 * "che giorno è domani", "che giorno sarà tra 10 giorni", "che giorno era il 12/10/1984",
 * "quanti giorni mancano a Natale", "25/12/2026". Gregorian calendar, the visitor's clock.
 */
(function (root) {
  'use strict';
  var FT = (typeof module === 'object' && module.exports) ? module.exports : root.FabTools;
  if (!FT || typeof FT.register !== 'function') return;

  var MONTHS = { gennaio: 0, febbraio: 1, marzo: 2, aprile: 3, maggio: 4, giugno: 5, luglio: 6, agosto: 7, settembre: 8, ottobre: 9, novembre: 10, dicembre: 11,
    january: 0, february: 1, march: 2, april: 3, may: 4, june: 5, july: 6, august: 7, september: 8, october: 9, november: 10, december: 11 };
  var M = Object.keys(MONTHS).join('|');

  // Noon, so that a daylight-saving change never moves the day.
  function at(y, m, d) {
    var x = new Date(2000, 0, 1, 12);
    x.setFullYear(y, m, d);
    return x.getFullYear() === y && x.getMonth() === m && x.getDate() === d ? x : null;
  }
  function today() { var n = new Date(); return at(n.getFullYear(), n.getMonth(), n.getDate()); }
  function diff(a, b) { return Math.round((Date.UTC(a.getFullYear(), a.getMonth(), a.getDate()) - Date.UTC(b.getFullYear(), b.getMonth(), b.getDate())) / 864e5); }
  function shift(d, n, unit) {
    var y = d.getFullYear(), m = d.getMonth(), g = d.getDate();
    if (unit === 'day') { var x = new Date(d.getTime()); x.setDate(g + n); return x; }
    var tm = unit === 'year' ? m + n * 12 : m + n;
    var last = new Date(y, tm + 1, 0, 12).getDate();   // 31 January + 1 month is the last day of February
    return new Date(y, tm, Math.min(g, last), 12);
  }
  function easter(y) {
    var a = y % 19, b = Math.floor(y / 100), c = y % 100, d = Math.floor(b / 4), e = b % 4, f = Math.floor((b + 8) / 25);
    var g = Math.floor((b - f + 1) / 3), h = (19 * a + b - d - g + 15) % 30, i = Math.floor(c / 4), k = c % 4;
    var l = (32 + 2 * e + 2 * i - h - k) % 7, m = Math.floor((a + 11 * h + 22 * l) / 451), n = h + l - 7 * m + 114;
    return at(y, Math.floor(n / 31) - 1, n % 31 + 1);
  }
  var FEASTS = [
    [/^(?:natale|christmas)$/, function (y) { return at(y, 11, 25); }],
    [/^(?:capodanno|new year'?s(?: day)?|new year)$/, function (y) { return at(y, 0, 1); }],
    [/^(?:l'?epifania|epifania|befana)$/, function (y) { return at(y, 0, 6); }],
    [/^(?:pasqua|easter)$/, easter],
    [/^pasquetta$/, function (y) { return shift(easter(y), 1, 'day'); }],
    [/^ferragosto$/, function (y) { return at(y, 7, 15); }],
    [/^(?:san valentino|valentine'?s day)$/, function (y) { return at(y, 1, 14); }],
    [/^(?:halloween)$/, function (y) { return at(y, 9, 31); }],
    [/^(?:san silvestro|fine anno|la fine dell'anno|fine dell'anno)$/, function (y) { return at(y, 11, 31); }],
  ];

  /* -> { d: Date, yearGiven } | null. next: a date without a year is the next one to come. */
  function readDate(raw, next) {
    var s = raw.trim().replace(/^(?:il\s+giorno\s+|il\s+|l'(?=\d)|the\s+)/, '').replace(/(\d)(?:º|°|st|nd|rd|th)\b/, '$1').replace(/^primo\s/, '1 ');
    var now = today(), Y = now.getFullYear(), m, f = null, y = null;
    if ((m = s.match(/^(\d{4})[-\/.](\d{1,2})[-\/.](\d{1,2})$/))) return wrap(at(+m[1], m[2] - 1, +m[3]), true);
    if ((m = s.match(/^(\d{1,2})[-\/.](\d{1,2})[-\/.](\d{4})$/))) return wrap(at(+m[3], m[2] - 1, +m[1]), true);
    if ((m = s.match(new RegExp('^(\\d{1,2})\\s+(?:di\\s+|of\\s+)?(' + M + ')(?:\\s+(?:del\\s+)?(\\d{4}))?$')))) { y = m[3]; f = mk(MONTHS[m[2]], +m[1]); }
    else if ((m = s.match(new RegExp('^(' + M + ')\\s+(\\d{1,2})(?:,?\\s+(\\d{4}))?$')))) { y = m[3]; f = mk(MONTHS[m[1]], +m[2]); }
    else if ((m = s.match(/^(\d{1,2})\/(\d{1,2})$/))) f = mk(m[2] - 1, +m[1]);
    else {
      m = s.match(/^(.*?)(?:\s+(?:del\s+)?(\d{4}))?$/); y = m[2];
      for (var i = 0; i < FEASTS.length && !f; i++) if (FEASTS[i][0].test(m[1])) f = FEASTS[i][1];
    }
    if (!f) return null;
    if (y) return wrap(f(+y), true);
    var d = f(Y);
    // 29 February has no date in most years: look for the next one.
    for (var k = 1; k <= 8 && (!d || (next && diff(d, now) < 0)); k++) d = f(Y + k);
    return wrap(d, false);
  }
  function mk(m, d) { return function (y) { return at(y, m, d); }; }
  function wrap(d, given) { return d && d.getFullYear() >= 1583 ? { d: d, yearGiven: given } : null; }

  function full(d, en) { return d.toLocaleDateString(en ? 'en-GB' : 'it-IT', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' }); }
  function away(n, en) {
    var a = Math.abs(n).toLocaleString(en ? 'en-GB' : 'it-IT');
    if (n === 0) return en ? 'It is today.' : 'È oggi.';
    if (en) return (n > 0 ? 'In ' + a : a) + (Math.abs(n) === 1 ? ' day' : ' days') + (n > 0 ? '.' : ' ago.');
    return (n > 0 ? 'Tra ' + a : a) + (Math.abs(n) === 1 ? ' giorno' : ' giorni') + (n > 0 ? '.' : ' fa.');
  }
  function reply(d, en, lead) {
    var n = diff(d, today());
    return { kind: 'date_calc', lang: en ? 'en' : 'it', label: full(d, en), suggest: [],
      answer: (lead || (n === 0 ? (en ? 'It is' : 'È') : n > 0 ? (en ? 'It will be' : 'Sarà') : (en ? 'It was' : 'Era'))) + ' **' + full(d, en) + '**. ' + away(n, en) +
        (en ? '\n\nComputed locally from your device clock.' : "\n\nCalcolato in locale, dall'orologio del tuo dispositivo.") };
  }
  function countdown(r, en) {
    var n = diff(r.d, today()), a = Math.abs(n).toLocaleString(en ? 'en-GB' : 'it-IT'), one = Math.abs(n) === 1;
    var head = n === 0 ? (en ? '**It is today**' : '**È oggi**')
      : en ? '**' + a + (one ? ' day' : ' days') + '**' + (n > 0 ? ' to go' : ' ago')
        : (n > 0 ? (one ? 'Manca' : 'Mancano') + ' **' + a : (one ? 'È passato' : 'Sono passati') + ' **' + a) + (one ? ' giorno**' : ' giorni**');
    return { kind: 'date_calc', lang: en ? 'en' : 'it', label: full(r.d, en), suggest: [],
      answer: head + ': ' + full(r.d, en) + '.' + (en ? '\n\nComputed locally from your device clock.' : "\n\nCalcolato in locale, dall'orologio del tuo dispositivo.") };
  }

  var NAMED = { 'domani': 1, 'dopodomani': 2, 'ieri': -1, "l'altro ieri": -2, 'altro ieri': -2, "l'altroieri": -2, 'tomorrow': 1, 'the day after tomorrow': 2, 'yesterday': -1, 'the day before yesterday': -2 };
  var UNIT = { giorn: ['day', 1], settiman: ['day', 7], mes: ['month', 1], ann: ['year', 1], day: ['day', 1], week: ['day', 7], month: ['month', 1], year: ['year', 1] };
  function unitOf(w) { for (var k in UNIT) if (w.indexOf(k) === 0) return UNIT[k]; return null; }
  function count(w) { return /^(?:un[oa']?|one|an?)$/.test(w) ? 1 : +w; }

  FT.register({
    id: 'dates',
    category: 'context',
    mode: 'airgap',
    priority: 95,
    detect: function (t) {
      var s = String(t || '').trim().toLowerCase().replace(/’/g, "'").replace(/\be'(?=\s)/g, 'è').replace(/\bsara'/g, 'sarà').replace(/[?!.\s]+$/, '').replace(/\s+/g, ' ');
      if (!s || s.length > 80) return null;
      var m, r;
      // a whole date on its own: "25/12/2026", "2026-12-13"
      if (/^\d{1,4}[-\/.]\d{1,2}[-\/.]\d{1,4}$/.test(s)) { r = readDate(s); return r ? reply(r.d, false) : null; }
      var UN = '(giorn[oi]|settiman[ae]|mes[ei]|ann[oi]|days?|weeks?|months?|years?)';
      var Q = "^(?:(?:in\\s+)?che (?:giorno|data)(?: della settimana)? (?:è|e|era|sarà|sara|cade|cadeva|cadrà|cadra|avremo)|(?:what|which) (?:day|date)(?: of the week)? (?:is|was|will be|will it be)(?: it)?)\\s+";
      if ((m = s.match(new RegExp(Q + '(.+)$')))) {
        var en = /^wh/.test(s), x = m[1].replace(/^(?:stat[oa]\s+)/, '');
        if (Object.prototype.hasOwnProperty.call(NAMED, x)) return reply(shift(today(), NAMED[x], 'day'), en);
        var k = x.match(new RegExp("^(?:tra|fra|in) (\\d{1,5}|un[oa']?|one|an?) ?" + UN + '$')), b = x.match(new RegExp("^(\\d{1,5}|un[oa']?|one|an?) ?" + UN + ' (?:fa|ago)$'));
        if (k || b) { var u = unitOf((k || b)[2]); return reply(shift(today(), count((k || b)[1]) * u[1] * (k ? 1 : -1), u[0]), en); }
        // "che giorno è natale" means the next one, "che giorno era natale" the last one.
        var past = new RegExp('^(?:(?:in\\s+)?che (?:giorno|data)(?: della settimana)? (?:era|cadeva)|(?:what|which) (?:day|date)(?: of the week)? was)').test(s);
        r = readDate(x, !past);
        if (r && past && !r.yearGiven && diff(r.d, today()) > 0) r = readDate(x + ' ' + (r.d.getFullYear() - 1)) || r;
        return r ? reply(r.d, en) : null;
      }
      if ((m = s.match(/^(?:quanti giorni (?:mancano|manca)|quanto manca|quanto tempo manca|tra quanti giorni è|tra quanto è)\s+(?:a(?:l|lla|ll'|i|gli)?\s*)?(.+)$/)) || (m = s.match(/^(?:how many )?days (?:until|till|to)\s+(.+)$/))) {
        r = readDate(m[1].replace(/^l'(?=\d)/, ''), true);
        return r ? countdown(r, /^(?:how|days)/.test(s)) : null;
      }
      if ((m = s.match(/^(?:quanti giorni sono passati)\s+d(?:al|all'|alla|a)\s*(.+)$/)) || (m = s.match(/^(?:how many )?days since\s+(.+)$/))) {
        r = readDate(m[1]);
        if (r && !r.yearGiven && diff(r.d, today()) > 0) r.d = shift(r.d, -1, 'year');
        return r ? countdown(r, /^(?:how|days)/.test(s)) : null;
      }
      if ((m = s.match(/^(?:(?:quando|in che giorno|che giorno) (?:si )?(cambia|torna|inizia|comincia|finisce|termina|scatta|parte|entra|passa a(?:ll')?|mette|è|e|c'è)|(?:data(?: del)? )?cambio)\s*(?:dell'\s*)?(?:il cambio (?:del)?)?(?:l')?ora(?:rio)?(?: (legale|solare))?(?: (?:nel )?(\d{4}))?$/))) {
        var end = /^(?:finisce|termina)$/.test(m[1] || ''), kind = m[2] ? (end ? (m[2] === 'legale' ? 'solare' : 'legale') : m[2]) : '', y = m[3] ? +m[3] : today().getFullYear();
        if ((m[3] && (y < 1996 || y > 2100)) || (!m[2] && m[1] && m[1] !== 'cambia')) return null;
        var lastSunday = function (a, mo) { var d = at(a, mo, 31); return shift(d, -d.getDay(), 'day'); }, list = [];
        for (var a = y; a <= y + (m[3] ? 0 : 1); a++) list.push({ d: lastSunday(a, 2), k: 'legale' }, { d: lastSunday(a, 9), k: 'solare' });
        list = list.filter(function (x) { return (!kind || x.k === kind) && (m[3] || diff(x.d, today()) >= 0); });
        if (!m[3]) list = list.slice(0, kind ? 1 : 2);
        return { kind: 'date_calc', lang: 'it', label: full(list[0].d, false), suggest: [], answer: list.map(function (x) {
          return (x.k === 'legale' ? 'L\'ora **legale** comincia' : 'L\'ora **solare** torna') + ' **' + full(x.d, false) + '**: ' + (x.k === 'legale' ? 'alle 2 le lancette vanno avanti alle 3, e si dorme un\'ora in meno.' : 'alle 3 le lancette tornano alle 2, e si dorme un\'ora in più.');
        }).join('\n\n') + '\n\nLa regola europea in vigore è l\'ultima domenica di marzo e l\'ultima di ottobre.' };
      }
      if ((m = s.match(/^(?:quando (?:è|e|cade)|in che data cade|when is)\s+(.+)$/))) {
        r = FEASTS.some(function (f) { return f[0].test(m[1].replace(/\s+(?:del\s+)?\d{4}$/, '')); }) ? readDate(m[1], true) : null;
        return r ? reply(r.d, /^when/.test(s)) : null;
      }
      return null;
    },
  });

  // 68-astro.js adds the seasons to the feasts.
  FT.dates = { readDate: readDate, easter: easter, shift: shift, diff: diff, feast: function (re, f) { FEASTS.push([re, f]); } };
})(typeof self !== 'undefined' ? self : this);
