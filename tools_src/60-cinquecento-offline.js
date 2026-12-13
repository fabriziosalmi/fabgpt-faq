/* FabGPT-FAQ: Offline Deterministic Engines ported from cinquecento.dev (tools_src/60-cinquecento-offline.js).
 * 100% AIRGAP (0 bytes egress, <1ms):
 *   1. it_calendar       : Italian holidays (incl. Easter/Pasquetta & city patron saints), working days, bridges.
 *   2. fatturapa_offline : FatturaPA XML (FPA12/FPR12) inspector + exact integer-cent IVA / scorporo / ritenuta.
 *   3. legal_redact      : Deterministic redactor (secrets, CF, P.IVA, IBAN, card, email, phone, IP, MAC, internal hosts). Not names.
 *   4. world_time        : Offline IANA timezone clock & delta via Intl.DateTimeFormat.
 */
(function (root) {
  'use strict';
  var FT = (typeof module === 'object' && module.exports) ? module.exports : root.FabTools;
  if (!FT || typeof FT.register !== 'function') return;

  /* ---------- 1. Italian Calendar & Working Days ---------- */

  function easterSunday(year) {
    // Meeus/Jones/Butcher Gregorian algorithm
    var a = year % 19;
    var b = Math.floor(year / 100);
    var c = year % 100;
    var d = Math.floor(b / 4);
    var e = b % 4;
    var f = Math.floor((b + 8) / 25);
    var g = Math.floor((b - f + 1) / 3);
    var h = (19 * a + b - d - g + 15) % 30;
    var i = Math.floor(c / 4);
    var k = c % 4;
    var l = (32 + 2 * e + 2 * i - h - k) % 7;
    var m = Math.floor((a + 11 * h + 22 * l) / 451);
    var month = Math.floor((h + l - 7 * m + 114) / 31); // 3=Mar, 4=Apr
    var day = ((h + l - 7 * m + 114) % 31) + 1;
    return new Date(Date.UTC(year, month - 1, day));
  }

  function isoDate(d) {
    return d.getUTCFullYear() + '-' + String(d.getUTCMonth() + 1).padStart(2, '0') + '-' + String(d.getUTCDate()).padStart(2, '0');
  }

  var PATRONS = {
    genova: { m: 6, d: 24, name: 'San Giovanni Battista (Genova)' },
    milano: { m: 12, d: 7, name: 'Sant\'Ambrogio (Milano)' },
    roma: { m: 6, d: 29, name: 'Santi Pietro e Paolo (Roma)' },
    torino: { m: 6, d: 24, name: 'San Giovanni Battista (Torino)' },
    firenze: { m: 6, d: 24, name: 'San Giovanni Battista (Firenze)' },
    napoli: { m: 9, d: 19, name: 'San Gennaro (Napoli)' },
    bologna: { m: 10, d: 4, name: 'San Petronio (Bologna)' },
    venezia: { m: 4, d: 25, name: 'San Marco (Venezia)' },
    palermo: { m: 7, d: 15, name: 'Santa Rosalia (Palermo)' },
  };

  function italianHolidays(year, city) {
    var easter = easterSunday(year);
    var pasquetta = new Date(easter.getTime() + 86400000);
    var list = [
      { date: year + '-01-01', name: 'Capodanno' },
      { date: year + '-01-06', name: 'Epifania' },
      { date: isoDate(easter), name: 'Pasqua' },
      { date: isoDate(pasquetta), name: 'Lunedì dell\'Angelo (Pasquetta)' },
      { date: year + '-04-25', name: 'Festa della Liberazione' },
      { date: year + '-05-01', name: 'Festa dei Lavoratori' },
      { date: year + '-06-02', name: 'Festa della Repubblica' },
      { date: year + '-08-15', name: 'Ferragosto (Assunzione)' },
      { date: year + '-11-01', name: 'Ognissanti' },
      { date: year + '-12-08', name: 'Immacolata Concezione' },
      { date: year + '-12-25', name: 'Natale' },
      { date: year + '-12-26', name: 'Santo Stefano' },
    ];
    if (city && PATRONS[city.toLowerCase()]) {
      var p = PATRONS[city.toLowerCase()];
      var pIso = year + '-' + String(p.m).padStart(2, '0') + '-' + String(p.d).padStart(2, '0');
      if (!list.some(function (x) { return x.date === pIso; })) {
        list.push({ date: pIso, name: p.name });
      }
    }
    list.sort(function (a, b) { return a.date.localeCompare(b.date); });
    return list;
  }

  function countWorkingDays(startIso, endIso, city) {
    var s = new Date(startIso + 'T00:00:00Z');
    var e = new Date(endIso + 'T00:00:00Z');
    if (isNaN(s.getTime()) || isNaN(e.getTime()) || e < s) return null;
    if ((e - s) / 86400000 > 3660) return null; // cap 10 years
    var holSet = Object.create(null);
    for (var y = s.getUTCFullYear(); y <= e.getUTCFullYear(); y++) {
      var hs = italianHolidays(y, city);
      for (var i = 0; i < hs.length; i++) holSet[hs[i].date] = hs[i].name;
    }
    var total = 0, work = 0, weekends = 0, holidaysHit = [];
    for (var t = s.getTime(); t <= e.getTime(); t += 86400000) {
      total++;
      var d = new Date(t);
      var dow = d.getUTCDay();
      var iso = isoDate(d);
      if (dow === 0 || dow === 6) weekends++;
      else if (holSet[iso]) holidaysHit.push(iso + ' (' + holSet[iso] + ')');
      else work++;
    }
    return { start: startIso, end: endIso, total: total, work: work, weekends: weekends, holidaysHit: holidaysHit };
  }

  var DOW_IT = ['Dom', 'Lun', 'Mar', 'Mer', 'Gio', 'Ven', 'Sab'];

  FT.register({
    id: 'it_calendar',
    category: 'italy',
    mode: 'airgap',
    priority: 74,
    detect: function (t) {
      // Working days between two ISO dates
      var mWork = t.match(/^(?:giorni\s+lavorativi|working\s+days)\s+(\d{4}-\d{2}-\d{2})\s+(?:a|al|to|-)\s+(\d{4}-\d{2}-\d{2})(?:\s+([a-z]+))?\s*[?!.]*$/i);
      if (mWork) {
        var r = countWorkingDays(mWork[1], mWork[2], mWork[3]);
        if (!r) return null;
        var mdW = '**Giorni lavorativi IT (`' + r.start + '` -> `' + r.end + '`)** (offline):\n\n' +
          '- **Giorni lavorativi:** **' + r.work + '** su ' + r.total + ' totali\n' +
          '- **Sabati/Domeniche:** ' + r.weekends + '\n' +
          '- **Festivita infrasettimanali (' + r.holidaysHit.length + '):** ' + (r.holidaysHit.length ? r.holidaysHit.join(', ') : 'nessuna');
        return {
          kind: 'it_calendar',
          label: r.work + ' giorni lavorativi',
          answer: mdW,
          card: {
            type: 'kv_card',
            kicker: 'CALENDARIO IT · AIRGAP',
            badge: r.work + ' lavorativi',
            icon: 'calendar',
            title: r.start + ' -> ' + r.end,
            subtitle: mWork[3] ? ('Incluso patrono ' + mWork[3]) : 'Festivita nazionali italiane',
            rows: [
              { k: 'Giorni lavorativi', v: String(r.work) + ' su ' + r.total, accent: true },
              { k: 'Weekend', v: String(r.weekends) + ' giorni' },
              { k: 'Festivi feriali', v: r.holidaysHit.length ? r.holidaysHit.slice(0, 3).join(', ') : 'Nessuno' },
            ],
          },
          suggest: [],
        };
      }
      // Holidays of a year (optional city patron)
      var mHol = t.match(/^(?:festivi|festivit[aà]|feste\s+italiane|ponti|pasqua)\s*(\d{4})?(?:\s+([a-z]+))?\s*[?!.]*$/i);
      if (mHol) {
        var yr = mHol[1] ? Number(mHol[1]) : new Date().getFullYear();
        if (yr < 1950 || yr > 2100) return null;
        var city = mHol[2] || '';
        if (city && city.length === 2 && city.toLowerCase() !== 'it') return null; // delegate non-IT ISO-2 to holidays_world
        var hs = italianHolidays(yr, city);
        var bridges = hs.filter(function (h) {
          var dow = new Date(h.date + 'T00:00:00Z').getUTCDay();
          return dow === 2 || dow === 4; // Martedi o Giovedi -> ponte
        });
        var mdH = '**Festivita Italia ' + yr + (city && PATRONS[city.toLowerCase()] ? ' (+ ' + city + ')' : '') + '** (offline):\n\n' +
          hs.map(function (h) {
            var dow = DOW_IT[new Date(h.date + 'T00:00:00Z').getUTCDay()];
            return '- `' + h.date + '` (' + dow + '): **' + h.name + '**';
          }).join('\n') +
          (bridges.length ? '\n\n**Ponti possibili (Mar/Gio):** ' + bridges.map(function (b) { return b.name + ' (`' + b.date + '`)'; }).join(', ') : '');
        return {
          kind: 'it_calendar',
          label: 'Festivita IT ' + yr + ' (' + hs.length + ')',
          answer: mdH,
          card: {
            type: 'kv_card',
            kicker: 'CALENDARIO IT · AIRGAP',
            badge: hs.length + ' festività',
            icon: 'calendar',
            title: 'Festività Italia ' + yr,
            subtitle: bridges.length ? ('Ponti Mar/Gio: ' + bridges.map(function (b) { return b.name; }).join(', ')) : 'Nessun ponte Mar/Gio',
            rows: hs.slice(0, 6).map(function (h) {
              var dow = DOW_IT[new Date(h.date + 'T00:00:00Z').getUTCDay()];
              return { k: h.date + ' (' + dow + ')', v: h.name };
            }),
          },
          suggest: [],
        };
      }
      return null;
    },
  });

  /* ---------- 2. FatturaPA XML Inspector + IVA / Ritenuta (integer cents) ---------- */

  var TD_MAP = {
    TD01: 'Fattura', TD02: 'Acconto / Anticipo su fattura', TD04: 'Nota di credito',
    TD05: 'Nota di debito', TD06: 'Parcella', TD16: 'Integrazione reverse charge interno',
    TD17: 'Integrazione servizi estero', TD18: 'Integrazione acquisto beni UE',
    TD24: 'Fattura differita', TD25: 'Fattura differita triangolazione',
  };

  function xmlTag(xml, tag) {
    var m = xml.match(new RegExp('<(?:[a-zA-Z0-9_]+:)?' + tag + '[^>]*>([^<]+)</(?:[a-zA-Z0-9_]+:)?' + tag + '>', 'i'));
    return m ? m[1].trim() : '';
  }

  function xmlSection(xml, tag) {
    var m = xml.match(new RegExp('<(?:[a-zA-Z0-9_]+:)?' + tag + '[^>]*>([\\s\\S]*?)</(?:[a-zA-Z0-9_]+:)?' + tag + '>', 'i'));
    return m ? m[1] : '';
  }

  function parseFatturaPA(xml) {
    if (!/<(?:[a-zA-Z0-9_]+:)?FatturaElettronica\b/i.test(xml)) return null;
    var header = xmlSection(xml, 'FatturaElettronicaHeader');
    var body = xmlSection(xml, 'FatturaElettronicaBody');
    var ced = xmlSection(header, 'CedentePrestatore');
    var ces = xmlSection(header, 'CessionarioCommittente');
    var gen = xmlSection(body, 'DatiGeneraliDocumento');
    var fmt = xmlTag(header, 'FormatoTrasmissione') || 'n/d';
    var td = xmlTag(gen, 'TipoDocumento') || 'n/d';
    var num = xmlTag(gen, 'Numero') || 'n/d';
    var data = xmlTag(gen, 'Data') || 'n/d';
    var divisa = xmlTag(gen, 'Divisa') || 'EUR';
    var tot = xmlTag(gen, 'ImportoTotaleDocumento') || '';
    var cedName = xmlTag(ced, 'Denominazione') || ((xmlTag(ced, 'Nome') + ' ' + xmlTag(ced, 'Cognome')).trim()) || 'n/d';
    var cedPiva = xmlTag(ced, 'IdCodice') || 'n/d';
    var cesName = xmlTag(ces, 'Denominazione') || ((xmlTag(ces, 'Nome') + ' ' + xmlTag(ces, 'Cognome')).trim()) || 'n/d';
    var cesId = xmlTag(ces, 'IdCodice') || xmlTag(ces, 'CodiceFiscale') || 'n/d';
    var aliq = xmlTag(body, 'AliquotaIVA') || 'n/d';
    var natura = xmlTag(body, 'Natura') || '';
    var bollo = xmlTag(gen, 'ImportoBollo') || '';
    var issues = [];
    if (!header) issues.push('FatturaElettronicaHeader mancante');
    if (!body) issues.push('FatturaElettronicaBody mancante');
    if (fmt !== 'FPA12' && fmt !== 'FPR12') issues.push('FormatoTrasmissione non standard (' + fmt + ')');
    if (!/^\d{4}-\d{2}-\d{2}$/.test(data)) issues.push('Data documento non ISO YYYY-MM-DD');
    return {
      formato: fmt, tipo: td, tipoDesc: TD_MAP[td] || td, numero: num, data: data,
      divisa: divisa, totale: tot, cedente: cedName, cedPiva: cedPiva,
      cessionario: cesName, cesId: cesId, aliquota: aliq, natura: natura, bollo: bollo,
      issues: issues,
    };
  }

  FT.register({
    id: 'fatturapa_offline',
    category: 'italy',
    mode: 'airgap',
    priority: 82,
    detect: function (t) {
      // 1. FatturaPA XML paste
      if (/<(?:[a-zA-Z0-9_]+:)?FatturaElettronica\b/i.test(t)) {
        var f = parseFatturaPA(t);
        if (!f) return null;
        var md = '**Ispettore FatturaPA XML (100% offline · zero upload)**\n\n' +
          '- **Formato:** `' + f.formato + '` · **Tipo:** `' + f.tipo + '` (' + f.tipoDesc + ')\n' +
          '- **Documento:** n. `' + f.numero + '` del `' + f.data + '`\n' +
          '- **Cedente:** ' + f.cedente + ' (P.IVA `' + f.cedPiva + '`)\n' +
          '- **Cessionario:** ' + f.cessionario + ' (`' + f.cesId + '`)\n' +
          '- **Totale:** `' + (f.totale || 'n/d') + ' ' + f.divisa + '` · **IVA:** `' + f.aliquota + '%`' + (f.natura ? ' (Natura `' + f.natura + '`)' : '') + (f.bollo ? ' · Bollo `' + f.bollo + '`' : '') + '\n' +
          '- **Esito controlli:** ' + (f.issues.length ? f.issues.join('; ') : 'Struttura base valida');
        return {
          kind: 'fatturapa',
          label: 'FatturaPA ' + f.tipo + ' n.' + f.numero,
          answer: md,
          card: {
            type: 'kv_card',
            kicker: 'FATTURAPA XML · AIRGAP OFFLINE',
            badge: f.issues.length ? (f.issues.length + ' avvisi') : 'Valida',
            icon: 'shieldOk',
            title: f.tipoDesc + ' n. ' + f.numero,
            subtitle: f.data + ' · ' + f.formato + ' · 0 byte inviati in rete',
            rows: [
              { k: 'Cedente', v: f.cedente + ' (' + f.cedPiva + ')' },
              { k: 'Cessionario', v: f.cessionario + ' (' + f.cesId + ')' },
              { k: 'Totale', v: (f.totale || 'n/d') + ' ' + f.divisa, accent: true },
              { k: 'IVA / Natura', v: f.aliquota + '%' + (f.natura ? ' · ' + f.natura : '') },
            ],
          },
          suggest: [],
        };
      }
      // 2. Scorporo IVA / Calcolo IVA / Ritenuta d'acconto
      var mIva = t.match(/^(scorporo(?:\s+iva)?|iva|ritenuta(?:\s+d'acconto)?)\s+([0-9]+(?:[.,][0-9]+)?)(?:\s+(?:al\s+)?([0-9]+(?:[.,][0-9]+)?)%?)?\s*[?!.]*$/i);
      if (mIva) {
        var op = mIva[1].toLowerCase();
        var rawAmt = parseFloat(mIva[2].replace(',', '.'));
        if (!Number.isFinite(rawAmt) || rawAmt <= 0 || rawAmt > 1e12) return null;
        var cents = Math.round(rawAmt * 100);
        var rate = mIva[3] ? parseFloat(mIva[3].replace(',', '.')) : (op.indexOf('ritenuta') === 0 ? 20 : 22);
        if (!Number.isFinite(rate) || rate < 0 || rate > 100) return null;
        var fmtEur = function (c) { return (c / 100).toFixed(2) + ' EUR'; };
        if (op.indexOf('scorporo') === 0) {
          var impCents = Math.round(cents / (1 + rate / 100));
          var ivaCents = cents - impCents;
          return {
            kind: 'iva_calc',
            label: 'Scorporo IVA ' + rate + '%',
            answer: '**Scorporo IVA ' + rate + '% (offline, centesimi interi):**\n\n- **Lordo:** `' + fmtEur(cents) + '`\n- **Imponibile:** `' + fmtEur(impCents) + '`\n- **IVA (' + rate + '%):** `' + fmtEur(ivaCents) + '`',
            card: {
              type: 'kv_card', kicker: 'SCORPORO IVA · AIRGAP', badge: 'IVA ' + rate + '%', icon: 'exchange',
              title: fmtEur(cents) + ' -> Imponibile ' + fmtEur(impCents),
              subtitle: 'Calcolo deterministico in centesimi interi',
              rows: [
                { k: 'Totale lordo', v: fmtEur(cents) },
                { k: 'Imponibile netto', v: fmtEur(impCents), accent: true },
                { k: 'IVA (' + rate + '%)', v: fmtEur(ivaCents) },
              ],
            },
            suggest: [],
          };
        }
        if (op.indexOf('ritenuta') === 0) {
          var ritCents = Math.round(cents * rate / 100);
          var netCents = cents - ritCents;
          return {
            kind: 'iva_calc',
            label: 'Ritenuta ' + rate + '%',
            answer: '**Ritenuta d\'acconto ' + rate + '% (offline):**\n\n- **Compenso lordo:** `' + fmtEur(cents) + '`\n- **Ritenuta (' + rate + '%):** `' + fmtEur(ritCents) + '`\n- **Netto a pagare:** `' + fmtEur(netCents) + '`',
            card: {
              type: 'kv_card', kicker: 'RITENUTA D\'ACCONTO · AIRGAP', badge: rate + '%', icon: 'exchange',
              title: 'Netto a pagare ' + fmtEur(netCents),
              subtitle: 'Compenso ' + fmtEur(cents) + ' · ritenuta ' + rate + '%',
              rows: [
                { k: 'Compenso lordo', v: fmtEur(cents) },
                { k: 'Ritenuta (' + rate + '%)', v: fmtEur(ritCents) },
                { k: 'Netto a pagare', v: fmtEur(netCents), accent: true },
              ],
            },
            suggest: [],
          };
        }
        var addIva = Math.round(cents * rate / 100);
        var totCents = cents + addIva;
        return {
          kind: 'iva_calc',
          label: 'IVA ' + rate + '% su ' + fmtEur(cents),
          answer: '**Calcolo IVA ' + rate + '% (offline):**\n\n- **Imponibile:** `' + fmtEur(cents) + '`\n- **IVA (' + rate + '%):** `' + fmtEur(addIva) + '`\n- **Totale lordo:** `' + fmtEur(totCents) + '`',
          card: {
            type: 'kv_card', kicker: 'CALCOLO IVA · AIRGAP', badge: '+' + rate + '%', icon: 'exchange',
            title: 'Totale lordo ' + fmtEur(totCents),
            subtitle: 'Imponibile ' + fmtEur(cents) + ' + IVA ' + rate + '%',
            rows: [
              { k: 'Imponibile', v: fmtEur(cents) },
              { k: 'IVA (' + rate + '%)', v: fmtEur(addIva) },
              { k: 'Totale lordo', v: fmtEur(totCents), accent: true },
            ],
          },
          suggest: [],
        };
      }
      return null;
    },
  });

  /* ---------- 3. Deterministic redactor: personal data, secrets, internal addresses ---------- */

  // Formats with a fixed prefix, on top of the secret scanner's list (00-core.js).
  var TOKEN_RES = [
    /\bgh[pousr]_[A-Za-z0-9]{36,}/g,
    /\bglpat-[\w-]{20,}/g,
    /\bAIza[\w-]{35}/g,
    /\bhf_[A-Za-z0-9]{30,}/g,
    /\bnpm_[A-Za-z0-9]{36}/g,
    /\b[sr]k_(?:live|test)_[A-Za-z0-9]{16,}/g,
    /\bhooks\.slack\.com\/(?:services|workflows)\/[\w\/-]+/g,
    /\bdiscord(?:app)?\.com\/api\/webhooks\/[\w\/-]+/g,
    /\b\d{8,10}:[\w-]{35}(?![\w-])/g, // Telegram bot
    /\beyJ[\w-]{8,}\.[\w-]{8,}\.[\w-]*/g,
  ];
  var SECRET_KEY = '(?:password|passwd|passphrase|passcode|pwd|psw|pass(?![a-z])|parola d\'ordine|signature|\\bsig(?![a-z])|secret(?!s)|token(?!s|iz)|credential|' +
    '(?:api|access|private|client|auth|encryption|master|account)[_-]?key)';
  var SECRET_VALUE = '([a-z]{4}(?: [a-z]{4}){3}(?![\\w ])|"(?:[^"\\\\\\n]|\\\\.){0,2000}"|\'(?:[^\'\\\\\\n]|\\\\.){0,2000}\'|\\S+)';
  // password=x, "api_key": "x", DB_PASSWORD: x
  var ASSIGN_RE = new RegExp('(' + SECRET_KEY + '[\\w.-]{0,40}\\\\?["\']?[ \\t]*(?:=>|:=|={1,3}|:)[ \\t]*)' + SECRET_VALUE, 'gi');
  // --password x (not --password-stdin, --password-file)
  var FLAG_RE = new RegExp('(-{2}[\\w-]{0,30}?' + SECRET_KEY + '(?!-stdin|-file)[\\w-]{0,20}[ \\t]+)(?!-)' + SECRET_VALUE, 'gi');
  // <password>x</password>
  var XML_RE = new RegExp('(<[\\w:.-]{0,40}?' + SECRET_KEY + '[\\w.-]{0,40}>)([^<]{1,2000})(?=</)', 'gi');
  // "the password is Tr0ub4dor": only when the word does not read like prose
  var PROSE_RE = new RegExp('(' + SECRET_KEY + '[ \\t]+(?:\u00E8|\u00E9|e\'|is)[ \\t]+)(\\S+)', 'gi');
  // "password hunter2": a value with no sign at all has to mix letters and digits
  var BARE_RE = new RegExp('(' + SECRET_KEY + '[ \\t]+)(?=[^\\s:=]{0,60}\\d)(?=[^\\s:=]{0,60}[a-z])([^\\s:=]{5,})(?![:=])', 'gi');
  // "password for root: x"
  var FOR_RE = new RegExp('(' + SECRET_KEY + '[ \\t]+(?:for|of|di|per|del|della)[ \\t]+[^\\s:=]{1,60}[ \\t]*[:=][ \\t]*)' + SECRET_VALUE, 'gi');
  // YAML: the value alone on the next line
  var NEXT_LINE_RE = new RegExp('(' + SECRET_KEY + '[\\w.-]{0,40}["\']?:[ \\t]*(?:[|>][+-]?)?[ \\t]*\\r?\\n[ \\t]+)([^\\s:]+)(?=[ \\t]*(?:\\r?\\n|$))', 'gi');
  var PLACEHOLDER_RE = /^["']?\[[A-Z0-9_]+_REDATT[AOEI]\]/;
  var NOT_A_SECRET_RE = /^["']?(?:null|none|nil|true|false|undefined|\*{3,}|\$\{[\w:.-]+\})?["']?[,;)}\]]*$/i;

  function luhnOk(digits) {
    var sum = 0;
    for (var i = 0; i < digits.length; i++) {
      var d = digits.charCodeAt(digits.length - 1 - i) - 48;
      if (i % 2 === 1) { d *= 2; if (d > 9) d -= 9; }
      sum += d;
    }
    return sum % 10 === 0;
  }

  // An Italian IBAN is masked on its shape: a mistyped one still names the account.
  function looksIban(s) {
    if (/^IT\d{2}[A-Z]\d{10}[A-Z0-9]{12}$/i.test(s)) return true;
    var r = FT.validateIBAN(s);
    return !!(r && r.valid);
  }

  function redactPii(input) {
    var counts = { secret: 0, email: 0, cf: 0, piva: 0, iban: 0, card: 0, phone: 0, ipv4: 0, ipv6: 0, mac: 0, host: 0 };
    var out = String(input || '');
    function hit(kind, tag) { counts[kind]++; return tag; }
    function maskValue(m, lead, value) {
      if (PLACEHOLDER_RE.test(value) || NOT_A_SECRET_RE.test(value)) return m;
      var q = value.charAt(0);
      if ((q === '"' || q === "'") && value.length > 1 && value.charAt(value.length - 1) === q) return lead + q + hit('secret', '[SEGRETO_REDATTO]') + q;
      return lead + hit('secret', '[SEGRETO_REDATTO]') + value.match(/[,;)}\]]*$/)[0];
    }

    // Secrets first: the later patterns would cut them into pieces.
    out = out.replace(/-----BEGIN ([A-Z0-9 ]{0,30}PRIVATE KEY(?: BLOCK)?)-----[\s\S]*?(?:-----END \1-----|$)/g, function () {
      return hit('secret', '[CHIAVE_PRIVATA_REDATTA]');
    });
    out = out.replace(/\b([a-z][a-z0-9+.-]{1,30}:\/\/)([^\s"'<>@:\/]{0,128}:[^\s"'<>]{1,512}@|[^\s"'<>\/@]{1,512}@)/gi, function (m, scheme, cred) {
      if (/^[^:]+:\d{1,5}\//.test(cred)) return m; // host:port/path, the @ belongs to the path
      return scheme + hit('secret', '[CREDENZIALI_REDATTE]') + '@';
    });
    (FT.secretPatterns || []).map(function (p) { return new RegExp(p.re.source, 'g'); }).concat(TOKEN_RES).forEach(function (re) {
      out = out.replace(re, function () { return hit('secret', '[SEGRETO_REDATTO]'); });
    });
    out = out.replace(/(\b(?:proxy-)?authorization\\?["']?[ \t]*[:=][ \t]*\\?["']?(?:(?:bearer|basic|token|apikey)[ \t]+)?)([^\s"',]+)/gi, maskValue);
    out = out.replace(/(\bbearer[ \t]+)([\w.~+\/-]{16,}=*)/gi, maskValue);
    out = out.replace(/(\b(?:set-)?cookie\\?["']?[ \t]*:[ \t]*["']?)([^\n"']+)/gi, maskValue);
    out = out.replace(NEXT_LINE_RE, maskValue).replace(FOR_RE, maskValue).replace(ASSIGN_RE, maskValue).replace(FLAG_RE, maskValue).replace(XML_RE, maskValue);
    out = out.replace(PROSE_RE, function (m, lead, value) {
      return /[^A-Za-z\u00C0-\u00FF]/.test(value.replace(/[.,;:!?)"']+$/, '')) ? maskValue(m, lead, value) : m;
    });
    out = out.replace(BARE_RE, maskValue);
    out = out.replace(/(\b(?:pin|otp|cvv|cvc)[ \t]*[:=]?[ \t]*)(\d{3,8})(?!\w)/gi, maskValue);
    out = out.replace(/((?:^|\s)(?:-u|--user)[ \t=]*)(["']?[^\s:"']+:[^\s"']+["']?)/g, function (m, lead, value) {
      return /^\d+:\d+$/.test(value) ? m : maskValue(m, lead, value); // docker run -u 1000:1000
    });
    out = out.replace(/(\bsshpass[ \t]+-p[ \t]*)(\S+)/g, maskValue);
    out = out.replace(/(\bmysql\w{0,10}\b[^\n]{0,200}?[ \t]-p)([^\s-]\S*)/g, maskValue);

    out = out.replace(/\bIT ?\d{2} ?[A-Z] ?(?:\d ?){10}(?:[A-Z0-9] ?){11}[A-Z0-9]\b/gi, function () { return hit('iban', '[IBAN_REDATTO]'); });
    out = out.replace(/\b[A-Z]{2}\d{2}[A-Z0-9]{11,30}\b/gi, function (m) { return looksIban(m) ? hit('iban', '[IBAN_REDATTO]') : m; });
    out = out.replace(/\b[A-Z]{2}\d{2}(?:[ -][A-Z0-9]{4}){2,7}(?:[ -][A-Z0-9]{1,3})?\b/gi, function (m) {
      // The groups may run into the next words: drop them from the end until the checksum holds.
      var parts = m.split(/[ -]/);
      for (var n = parts.length; n >= 4; n--) {
        if (looksIban(parts.slice(0, n).join(''))) return hit('iban', '[IBAN_REDATTO]') + m.slice(parts.slice(0, n).join(' ').length);
      }
      return m;
    });
    // Digits may be replaced by letters (omocodia).
    out = out.replace(/\b[A-Z]{6}[\dLMNP-V]{2}[A-EHLMPR-T][\dLMNP-V]{2}[A-Z][\dLMNP-V]{3}[A-Z]\b/gi, function (m) {
      return /\d/.test(m) ? hit('cf', '[CF_REDATTO]') : m;
    });
    out = out.replace(/\b[A-Za-z0-9._%+-]{1,64}@[A-Za-z0-9.-]{1,190}\.[A-Za-z]{2,24}\b/g, function () { return hit('email', '[EMAIL_REDATTA]'); });
    out = out.replace(/(^|[^\w.-])([2-6]\d(?:[ -]?\d){12,17})(?![\w-])/g, function (m, pre, num) {
      return luhnOk(num.replace(/[ -]/g, '')) ? pre + hit('card', '[CARTA_REDATTA]') : m;
    });
    out = out.replace(/(^|[^\w.])((?:IT)?\d{11})(?!\w)/gi, function (m, pre, num) {
      var r = FT.validatePIVA(num);
      return r && r.valid ? pre + hit('piva', '[PIVA_REDATTA]') : m;
    });
    out = out.replace(/(^|[^\w:-])(?:[0-9a-f]{2}[:-]){5}[0-9a-f]{2}(?![\w:-])/gi, function (m, pre) { return pre + hit('mac', '[MAC_REDATTO]'); });
    out = out.replace(/(^|[^\w.])[0-9a-f]{4}\.[0-9a-f]{4}\.[0-9a-f]{4}(?![\w.])/gi, function (m, pre) { return pre + hit('mac', '[MAC_REDATTO]'); });
    out = out.replace(/(^|[^\w:.])([0-9a-f:][0-9a-f:.]{1,44})(%[\w.-]{1,16})?(?![\w:])/gi, function (m, pre, addr, zone) {
      var tail = (addr.match(/(?:\.+|[^:]:)$/) || [''])[0].replace(/^[^.:]/, '');
      var a = tail ? addr.slice(0, -tail.length) : addr;
      if ((a.match(/:/g) || []).length < 2 || a === '::' || !FT.parseIpv6(a)) return m;
      return pre + hit('ipv6', '[IP_REDATTO]') + (tail && !zone ? tail : '');
    });
    out = out.replace(/\b(?:(?:25[0-5]|2[0-4]\d|1?\d?\d)\.){3}(?:25[0-5]|2[0-4]\d|1?\d?\d)\b/g, function () { return hit('ipv4', '[IP_REDATTO]'); });
    out = out.replace(/(^|[^\w.+-])(?:(?:\+|00(?=39))\d(?:[ .\/-]?\(?\d\)?){7,14}|3\d{2}[ .\/-]?\d{3}[ .-]?\d{3,4}|3\d{2}[ .\/-]?\d{2}[ .-]?\d{2}[ .-]?\d{2,3}|0\d{1,3}[ .\/-]?\d{3,4}[ .-]?\d{3,4})(?!\w)/g, function (m, pre) {
      return pre + hit('phone', '[TEL_REDATTO]');
    });
    out = out.replace(/(^|[^\w.-])(?:[a-z0-9_][a-z0-9_-]{0,62}\.){1,6}(?:internal|local|lan|corp|intranet|localdomain|home\.arpa)(?![\w-]|\.\w)/gi, function (m, pre) {
      return pre + hit('host', '[HOST_REDATTO]');
    });

    var total = Object.keys(counts).reduce(function (n, k) { return n + counts[k]; }, 0);
    return { redacted: out, counts: counts, total: total };
  }

  // The leading verb: only a message that opens with it asks to redact.
  var REDACT_RE = /^(anonimizza|redatta|oscura\s+(?:pii|dati)|redact)(?:\s*:\s*|\s+)([\s\S]+)$/i;

  // The question as the page may keep it (bubble, session, copies, exports): masked when it asked to
  // redact or holds a known token, so that sharing the answer does not hand over the original.
  function questionToKeep(text) {
    var t = String(text || '');
    return REDACT_RE.test(t.trim()) || FT.scanSecrets(t) ? redactPii(t).redacted : t;
  }

  var REDACT_NAMES = {
    it: { secret: 'segreti', email: 'email', cf: 'codici fiscali', piva: 'partite IVA', iban: 'IBAN', card: 'carte', phone: 'telefoni', ipv4: 'IPv4', ipv6: 'IPv6', mac: 'MAC', host: 'host interni' },
    en: { secret: 'secrets', email: 'emails', cf: 'tax codes', piva: 'VAT numbers', iban: 'IBANs', card: 'cards', phone: 'phones', ipv4: 'IPv4', ipv6: 'IPv6', mac: 'MACs', host: 'internal hosts' },
  };

  FT.register({
    id: 'legal_redact',
    category: 'security',
    mode: 'airgap',
    // Above the PEM decoder, the AI guard and the secret scanner: whoever asks to redact wants the
    // clean text back, whatever it holds. Only a message that opens with the verb gets here.
    priority: 99,
    detect: function (t, opts) {
      var m = t.match(REDACT_RE);
      if (!m) return null;
      var r = redactPii(m[2].trim());
      // "anonimizza un file csv ...": a request about the topic, the knowledge base answers it.
      if (!r.total && !/\n/.test(m[2]) && /^(?:una?|un'|i|il|lo|la|gli|le|dati|dei|file|csv|a|an|the)\b/i.test(m[2])) return null;
      var en = /^redact$/i.test(m[1]) || !!(opts && opts.lang === 'en');
      var names = en ? REDACT_NAMES.en : REDACT_NAMES.it;
      var details = Object.keys(r.counts).filter(function (k) { return r.counts[k] > 0; }).map(function (k) { return names[k] + ': ' + r.counts[k]; });
      var md = (en ? '**Redacted text (offline, 0 bytes sent)**' : '**Testo ripulito (offline, 0 byte in rete)**') + '\n\n' +
        '```text\n' + r.redacted.replace(/```/g, '~~~') + '\n```\n\n' +
        '- **' + (en ? 'Masked' : 'Oscurati') + ':** `' + r.total + '`' + (details.length ? ' (' + details.join(', ') + ')' : '') + '\n';
      if (r.counts.secret) {
        md += en
          ? '- **Secrets found:** if they are real and already left your machine, revoke and rotate them.\n'
          : '- **Segreti trovati:** se sono reali e sono gi\u00E0 usciti dal tuo computer, revocali e ruotali.\n';
      }
      md += en
        ? '- **Not recognized:** people\'s and user names, postal addresses, public hosts, secrets with no label or known format. Read it again before you share it.'
        : '- **Non riconosco:** nomi di persona e utente, indirizzi postali, host pubblici, segreti senza etichetta o formato noto. Rileggi prima di condividere.';
      return {
        kind: 'legal_redact',
        label: en ? 'Redact (' + r.total + ' masked)' : 'Anonimizza (' + r.total + ' oscurati)',
        answer: md,
        suggest: [],
      };
    },
  });

  /* ---------- 4. Offline World Time & Timezones (Intl IANA tzdb) ---------- */

  var CITY_TZ = {
    roma: 'Europe/Rome', milano: 'Europe/Rome', genova: 'Europe/Rome', torino: 'Europe/Rome', napoli: 'Europe/Rome',
    londra: 'Europe/London', london: 'Europe/London', parigi: 'Europe/Paris', paris: 'Europe/Paris',
    berlino: 'Europe/Berlin', berlin: 'Europe/Berlin', madrid: 'Europe/Madrid', zurigo: 'Europe/Zurich', zurich: 'Europe/Zurich',
    amsterdam: 'Europe/Amsterdam', dublino: 'Europe/Dublin', lisbona: 'Europe/Lisbon', atene: 'Europe/Athens',
    'new york': 'America/New_York', nyc: 'America/New_York', 'san francisco': 'America/Los_Angeles', 'los angeles': 'America/Los_Angeles',
    chicago: 'America/Chicago', toronto: 'America/Toronto', miami: 'America/New_York', 'san paolo': 'America/Sao_Paulo',
    tokyo: 'Asia/Tokyo', seul: 'Asia/Seoul', seoul: 'Asia/Seoul', singapore: 'Asia/Singapore',
    'hong kong': 'Asia/Hong_Kong', dubai: 'Asia/Dubai', mumbai: 'Asia/Kolkata', bangkok: 'Asia/Bangkok',
    sydney: 'Australia/Sydney', melbourne: 'Australia/Melbourne', auckland: 'Pacific/Auckland', utc: 'UTC', gmt: 'UTC',
  };

  FT.register({
    id: 'world_time',
    category: 'context',
    mode: 'airgap',
    priority: 96,
    detect: function (t) {
      var m = t.match(/^(?:che\s+ore\s+sono\s+(?:a|ad|in)\s+|ora\s+(?:a|ad|in)\s+|fuso\s+(?:orario\s+)?(?:di\s+)?|time\s+in\s+)([a-zA-ZÀ-ÿ ]{2,28})[?!.]*$/i);
      if (!m) return null;
      var key = m[1].trim().toLowerCase();
      var tz = CITY_TZ[key];
      if (!tz) return null;
      var now = new Date();
      var timeStr, dateStr, tzShort;
      try {
        timeStr = now.toLocaleTimeString('it-IT', { timeZone: tz, hour: '2-digit', minute: '2-digit', second: '2-digit' });
        dateStr = now.toLocaleDateString('it-IT', { timeZone: tz, weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' });
        tzShort = now.toLocaleTimeString('en-US', { timeZone: tz, timeZoneName: 'short' }).split(' ').pop();
      } catch (_) { return null; }
      var cityTitle = key.replace(/\b\w/g, function (c) { return c.toUpperCase(); });
      var md = '**Ora a ' + cityTitle + ' (`' + tz + '`)** (100% offline via IANA tzdb):\n\n' +
        '- **Ora locale:** **' + timeStr + '** (' + tzShort + ')\n' +
        '- **Data:** ' + dateStr;
      return {
        kind: 'world_time',
        label: cityTitle + ': ' + timeStr.slice(0, 5),
        answer: md,
        card: {
          type: 'kv_card',
          kicker: 'ORARIO MONDIALE · AIRGAP OFFLINE',
          badge: tzShort,
          icon: 'clock',
          title: cityTitle + ' · ' + timeStr.slice(0, 5),
          subtitle: dateStr + ' (' + tz + ')',
          rows: [
            { k: 'Ora esatta', v: timeStr, accent: true },
            { k: 'Fuso IANA', v: tz },
            { k: 'Sorgente', v: 'Database IANA locale (0 byte rete)' },
          ],
        },
        suggest: [],
      };
    },
  });

  FT.cinquecento = {
    italianHolidays: italianHolidays,
    countWorkingDays: countWorkingDays,
    parseFatturaPA: parseFatturaPA,
    redactPii: redactPii,
    questionToKeep: questionToKeep,
    isMasked: function (t) { return /\[[A-Z_]+_REDATT[AOEI]\]/.test(String(t || '')); },
  };
})(typeof self !== 'undefined' ? self : this);
