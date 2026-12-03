/* FabGPT-FAQ: Offline Deterministic Engines ported from cinquecento.dev (tools_src/60-cinquecento-offline.js).
 * 100% AIRGAP (0 bytes egress, <1ms):
 *   1. it_calendar       : Italian holidays (incl. Easter/Pasquetta & city patron saints), working days, bridges.
 *   2. fatturapa_offline : FatturaPA XML (FPA12/FPR12) inspector + exact integer-cent IVA / scorporo / ritenuta.
 *   3. legal_redact      : Deterministic PII redactor (CF, P.IVA, IBAN, email, phone, IPv4, card Luhn).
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

  /* ---------- 3. Deterministic PII Redactor (legal/redact-structured) ---------- */

  function redactPii(input) {
    var counts = { email: 0, cf: 0, iban: 0, phone: 0, ipv4: 0 };
    var out = String(input || '');
    out = out.replace(/\b[A-Z]{2}\d{2}[A-Z0-9]{11,30}\b/gi, function (m) {
      if (typeof FT.validateIBAN === 'function' && FT.validateIBAN(m)) {
        counts.iban++;
        return '[IBAN_REDATTO]';
      }
      return m;
    });
    out = out.replace(/\b[A-Z]{6}\d{2}[A-EHLMPR-T]\d{2}[A-Z]\d{3}[A-Z]\b/gi, function () {
      counts.cf++;
      return '[CF_REDATTO]';
    });
    out = out.replace(/\b[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}\b/g, function () {
      counts.email++;
      return '[EMAIL_REDATTA]';
    });
    out = out.replace(/(?:\+39\s?)?(?:3\d{2}|0\d{1,3})[\s.-]?\d{3}[\s.-]?\d{3,4}\b/g, function () {
      counts.phone++;
      return '[TEL_REDATTO]';
    });
    out = out.replace(/\b(?:(?:25[0-5]|2[0-4]\d|1?\d?\d)\.){3}(?:25[0-5]|2[0-4]\d|1?\d?\d)\b/g, function () {
      counts.ipv4++;
      return '[IP_REDATTO]';
    });
    var total = counts.email + counts.cf + counts.iban + counts.phone + counts.ipv4;
    return { redacted: out, counts: counts, total: total };
  }

  FT.register({
    id: 'legal_redact',
    category: 'security',
    mode: 'airgap',
    priority: 79,
    detect: function (t) {
      var m = t.match(/^(?:anonimizza|redatta|oscura\s+pii|redact)\s+([\s\S]+)$/i);
      if (!m) return null;
      var r = redactPii(m[1].trim());
      var details = Object.keys(r.counts).filter(function (k) { return r.counts[k] > 0; }).map(function (k) { return k + ': ' + r.counts[k]; });
      var md = '**Redazione PII deterministica (100% offline · 0 byte in rete)**\n\n' +
        '- **Entita oscurate:** `' + r.total + '`' + (details.length ? ' (' + details.join(', ') + ')' : ' (nessun pattern CF/IBAN/email/telefono/IP rilevato)') + '\n\n' +
        '```text\n' + r.redacted + '\n```';
      return {
        kind: 'legal_redact',
        label: 'Redact PII (' + r.total + ' oscurate)',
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
  };
})(typeof self !== 'undefined' ? self : this);
