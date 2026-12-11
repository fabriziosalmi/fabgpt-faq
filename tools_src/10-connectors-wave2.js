/* FabGPT-FAQ: Wave 2 Verified Browser-Pure Connectors (tools_src/10-connectors-wave2.js).
 * Every endpoint verified live with HTTP 200 + valid CORS ACAO for https://chat.fabriziosalmi.com:
 *   A1. dpc_allerta  : Protezione Civile Italia (pcm-dpc GitHub GeoJSON)
 *   A3. ecb_rates    : ECB Data Portal (Euribor 3M monthly, €STR, DFR)
 *   A4. marine_flood : Open-Meteo Marine (waves/sea) & Flood (GloFAS river discharge)
 *   B1. cisa_kev     : CISA Known Exploited Vulnerabilities (cisagov/kev-data mirror)
 *   B2. shodan_idb   : Shodan InternetDB (public IP exposure, private RFC 1918 blocked locally)
 *   B3. peeringdb    : PeeringDB (ASN peering policy, IRR AS-SET, traffic)
 *   C1. gleif_lei    : GLEIF LEI ISO 17442 legal entity lookup
 *   C2. doi_paper    : Crossref + OpenAlex DOI lookup (incl. Open Access & is_retracted check)
 */
(function (root) {
  'use strict';
  var FT = (typeof module === 'object' && module.exports) ? module.exports : root.FabTools;
  if (!FT || !FT.connectors) return;
  var C = FT.connectors;

  /* ---------- A1. Protezione Civile Italia (Allerta Meteo / Idrogeologica) ---------- */
  var RISK_RANK = { 'ordinaria': 1, 'gialla': 1, 'moderata': 2, 'arancione': 2, 'elevata': 3, 'rossa': 3 };
  function riskScore(txt) {
    var s = String(txt || '').toLowerCase();
    for (var k in RISK_RANK) { if (s.indexOf(k) !== -1) return RISK_RANK[k]; }
    return 0;
  }

  C.register({
    id: 'dpc_allerta',
    category: 'family',
    origins: ['https://api.github.com', 'https://raw.githubusercontent.com'],
    dataSent: 'nessun parametro utente (download bollettino pubblico DPC)',
    ttlMs: 1800000,
    priority: 81,
    match: function (text) {
      var m = text.match(/^(?:allerta(?:\s+meteo)?|criticita|protezione\s+civile)\s+(?:(?:a|ad|in|per|su)\s+)?([A-Za-zÀ-ÿ' -]{2,40})[?!.]*$/i);
      if (!m || FT.connectors.notPlace(m[1])) return null;
      return { params: { place: m[1].trim() }, label: 'Allerta DPC: ' + m[1].trim() };
    },
    run: async function (params, rt) {
      var commits = await rt.getJson('https://api.github.com/repos/pcm-dpc/DPC-Bollettini-Criticita-Idrogeologica-Idraulica/commits?path=files/geojson&per_page=1', { cacheTtlMs: 1800000 });
      if (!Array.isArray(commits.data) || !commits.data.length) return null;
      var sha = commits.data[0].sha;
      var det = await rt.getJson('https://api.github.com/repos/pcm-dpc/DPC-Bollettini-Criticita-Idrogeologica-Idraulica/commits/' + encodeURIComponent(sha), { cacheTtlMs: 1800000 });
      var files = (det.data && Array.isArray(det.data.files)) ? det.data.files : [];
      var todayFile = files.find(function (f) { return /_today\.json$/i.test(f.filename || ''); });
      if (!todayFile) return null;
      var geoUrl = 'https://raw.githubusercontent.com/pcm-dpc/DPC-Bollettini-Criticita-Idrogeologica-Idraulica/master/' + todayFile.filename;
      var geo = await rt.getJson(geoUrl, { cacheTtlMs: 1800000, timeoutMs: 8000 });
      if (!geo.data || !Array.isArray(geo.data.features)) return null;
      var needle = params.place.toLowerCase();
      var matches = geo.data.features.filter(function (f) {
        var p = f.properties || {};
        var zone = String(p['Nome zona'] || '').toLowerCase();
        var coms = Array.isArray(p.Comuni) ? p.Comuni.join(' ').toLowerCase() : String(p.Comuni || '').toLowerCase();
        return zone.indexOf(needle) !== -1 || coms.indexOf(needle) !== -1;
      }).slice(0, 4);
      return {
        matches: matches,
        bulletin: todayFile.filename.split('/').pop().replace(/_today\.json$/i, ''),
        origin: geo.origin,
        origins: [commits.origin, geo.origin],
        cached: geo.cached,
        latencyMs: commits.latencyMs + det.latencyMs + geo.latencyMs,
        fetchedAt: geo.fetchedAt,
      };
    },
    render: function (res, params) {
      if (!res.matches.length) {
        return {
          kind: 'live_dpc', label: 'Allerta DPC: ' + params.place + ' (n/d)',
          answer: '**Protezione Civile (`' + res.bulletin + '`):** nessuna zona di allerta trovata per `' + params.place + '`. Prova col nome esatto del comune o capoluogo.',
          suggest: [{ label: 'Meteo ' + params.place, q: 'meteo ' + params.place, accent: true }, { label: 'Terremoti Italia', q: 'terremoti italia' }],
        };
      }
      var items = res.matches.map(function (f) {
        var p = f.properties || {};
        var idro = p['Per rischio idrogeologico'] || 'Nessuna';
        var idra = p['Per rischio idraulico'] || 'Nessuna';
        var temp = p['Per rischio temporali'] || 'Nessuna';
        var worst = Math.max(riskScore(idro), riskScore(idra), riskScore(temp));
        var sev = worst >= 3 ? 'critical' : (worst === 2 ? 'high' : (worst === 1 ? 'medium' : 'info'));
        return {
          id: worst >= 3 ? 'ROSSA' : (worst === 2 ? 'ARANCIONE' : (worst === 1 ? 'GIALLA' : 'VERDE')),
          severity: sev,
          product: p['Nome zona'] || params.place,
          summary: 'Idrogeol: ' + idro + ' · Idraulico: ' + idra + ' · Temporali: ' + temp,
          action: 'Bollettino ufficiale DPC ' + res.bulletin + ' (CC-BY-4.0)',
        };
      });
      var md = '**Allerta Protezione Civile (`' + params.place + '` · `' + res.bulletin + '`):**\n\n' +
        items.map(function (x) { return '- **' + x.id + '** · ' + x.product + ': ' + x.summary; }).join('\n');
      return {
        kind: 'live_dpc', label: 'Allerta DPC ' + params.place + ': ' + items[0].id, answer: md,
        card: { type: 'advisory_card', kicker: 'PROTEZIONE CIVILE · BOLLETTINO OGGI', date: res.bulletin.slice(0, 8), source: 'pcm-dpc', items: items },
        suggest: [
          { label: 'Meteo ' + params.place, q: 'meteo ' + params.place, accent: true },
          { label: 'Fiumi ' + params.place, q: 'fiume ' + params.place },
          { label: 'Terremoti Italia', q: 'terremoti italia' },
        ],
      };
    },
  });

  /* ---------- A3. ECB Interest Rates (€STR & Euribor 3M monthly) ---------- */
  C.register({
    id: 'ecb_rates',
    category: 'family',
    origins: ['https://data-api.ecb.europa.eu'],
    dataSent: 'serie statistica BCE pubblica',
    ttlMs: 3600000,
    priority: 79,
    match: function (text) {
      if (/^(?:euribor(?:\s+3m|\s+3\s+mesi)?|mutuo\s+bce)\s*[?!.]*$/i.test(text)) {
        return { params: { series: 'euribor3m' }, label: 'Euribor 3M (BCE)' };
      }
      if (/^(?:€?str|estr|tasso\s+bce|tassi\s+bce)\s*[?!.]*$/i.test(text)) {
        return { params: { series: 'estr' }, label: 'Tasso €STR (BCE)' };
      }
      return null;
    },
    run: async function (params, rt) {
      var url = params.series === 'euribor3m'
        ? 'https://data-api.ecb.europa.eu/service/data/FM/M.U2.EUR.RT.MM.EURIBOR3MD_.HSTA?lastNObservations=13&format=jsondata'
        : 'https://data-api.ecb.europa.eu/service/data/EST/B.EU000A2X2A25.WT?lastNObservations=10&format=jsondata';
      var res = await rt.getJson(url);
      var ds = res.data && res.data.dataSets && res.data.dataSets[0];
      var sMap = ds && ds.series;
      if (!sMap) return null;
      var sKey = Object.keys(sMap)[0];
      var obs = sKey && sMap[sKey] ? sMap[sKey].observations : null;
      var periods = res.data.structure && res.data.structure.dimensions && res.data.structure.dimensions.observation && res.data.structure.dimensions.observation[0]
        ? res.data.structure.dimensions.observation[0].values : [];
      if (!obs || !periods.length) return null;
      var idxs = Object.keys(obs).map(Number).sort(function (a, b) { return a - b; });
      var pts = idxs.map(function (i) { return { period: periods[i] ? periods[i].id : String(i), val: obs[i][0] }; });
      return { pts: pts, origin: res.origin, cached: res.cached, latencyMs: res.latencyMs, fetchedAt: res.fetchedAt };
    },
    render: function (res, params) {
      var pts = res.pts;
      var last = pts[pts.length - 1];
      var prev = pts.length > 1 ? pts[pts.length - 2] : null;
      var delta = prev ? (last.val - prev.val) : 0;
      var deltaStr = (delta >= 0 ? '+' : '') + delta.toFixed(3) + ' pp';
      var isEur = params.series === 'euribor3m';
      var title = isEur ? 'Euribor 3 Mesi (media mensile BCE)' : '€STR (Euro Short-Term Rate)';
      var rows = [
        { k: 'Valore recente (' + last.period + ')', v: last.val.toFixed(3) + '%', accent: true },
        { k: 'Variazione su periodo prec.', v: prev ? (deltaStr + ' (da ' + prev.val.toFixed(3) + '%)') : 'n/d' },
        { k: 'Nota fonte', v: isEur ? 'Media mensile BCE (non fixing giornaliero EMMI)' : 'Tasso overnight ufficiale BCE' },
      ];
      var md = '**' + title + '** (`data-api.ecb.europa.eu`):\n\n' + rows.map(function (r) { return '- **' + r.k + ':** `' + r.v + '`'; }).join('\n');
      return {
        kind: 'live_ecb', label: (isEur ? 'Euribor 3M: ' : '€STR: ') + last.val.toFixed(2) + '%', answer: md,
        card: { type: 'kv_card', kicker: 'BANCA CENTRALE EUROPEA · SDMX', badge: last.val.toFixed(2) + '%', icon: 'exchange', title: title, subtitle: 'Periodo ' + last.period + ' · variazione ' + deltaStr, rows: rows },
        suggest: [
          { label: isEur ? 'Tasso €STR BCE' : 'Euribor 3 mesi BCE', q: isEur ? 'estr' : 'euribor 3 mesi', accent: true },
          { label: 'Cambio 100 EUR in USD', q: 'cambio 100 EUR in USD' },
          { label: 'Tool offline (/tools)', q: '/tools' },
        ],
      };
    },
  });

  /* ---------- A4. Open-Meteo Marine (Waves) & Flood (GloFAS River Discharge) ---------- */
  C.register({
    id: 'marine_flood',
    category: 'family',
    origins: ['https://geocoding-api.open-meteo.com', 'https://marine-api.open-meteo.com', 'https://flood-api.open-meteo.com'],
    dataSent: 'nome localita, oppure coordinate arrotondate a 2 decimali se premi La mia posizione',
    ttlMs: 1800000,
    priority: 79,
    match: function (text) {
      var mc = text.match(/^(mare|onde|fiume|piena|portata)\s+(\S+\s*,\s*\S+)$/i);
      var cp = mc && FT.connectors.coordParams(mc[2]);
      if (cp) {
        cp.kind = /^(?:mare|onde)$/i.test(mc[1]) ? 'marine' : 'flood';
        return { params: cp, label: (cp.kind === 'marine' ? 'Mare: ' : 'Fiumi GloFAS: ') + cp.city };
      }
      var mM = text.match(/^(?:mare|onde)\s+(?:(?:a|ad|in|su|di)\s+)?([A-Za-zÀ-ÿ' -]{2,40})[?!.]*$/i);
      if (mM && !FT.connectors.notPlace(mM[1])) return { params: { kind: 'marine', city: mM[1].trim() }, label: 'Mare: ' + mM[1].trim() };
      var mF = text.match(/^(?:fiume|piena|portata)\s+(?:(?:a|ad|in|su|di)\s+)?([A-Za-zÀ-ÿ' -]{2,40})[?!.]*$/i);
      if (mF && !FT.connectors.notPlace(mF[1])) return { params: { kind: 'flood', city: mF[1].trim() }, label: 'Fiumi GloFAS: ' + mF[1].trim() };
      return null;
    },
    run: async function (params, rt) {
      var where = await FT.connectors.locate(params, rt, 'it');
      if (!where) return null;
      var loc = where.loc, geo = where.geo;
      var geoOrigins = geo ? [geo.origin] : [], geoMs = geo ? geo.latencyMs : 0;
      if (params.kind === 'marine') {
        var mRes = await rt.getJson('https://marine-api.open-meteo.com/v1/marine?latitude=' + loc.latitude + '&longitude=' + loc.longitude + '&current=wave_height,wave_direction,wave_period,sea_surface_temperature&timezone=auto');
        if (!mRes.data || !mRes.data.current) return null;
        return { kind: 'marine', loc: loc, cur: mRes.data.current, origin: mRes.origin, origins: geoOrigins.concat(mRes.origin), cached: mRes.cached, latencyMs: geoMs + mRes.latencyMs, fetchedAt: mRes.fetchedAt };
      }
      var fRes = await rt.getJson('https://flood-api.open-meteo.com/v1/flood?latitude=' + loc.latitude + '&longitude=' + loc.longitude + '&daily=river_discharge,river_discharge_median,river_discharge_p75,river_discharge_max&forecast_days=5');
      if (!fRes.data || !fRes.data.daily || !Array.isArray(fRes.data.daily.river_discharge)) return null;
      return { kind: 'flood', loc: loc, daily: fRes.data.daily, origin: fRes.origin, origins: geoOrigins.concat(fRes.origin), cached: fRes.cached, latencyMs: geoMs + fRes.latencyMs, fetchedAt: fRes.fetchedAt };
    },
    render: function (res) {
      var place = res.loc.name + (res.loc.country ? ', ' + res.loc.country : '');
      if (res.kind === 'marine') {
        var c = res.cur;
        var rowsM = [
          { k: 'Altezza onda', v: (c.wave_height != null ? c.wave_height + ' m' : 'n/d'), accent: true },
          { k: 'Periodo / Direzione', v: (c.wave_period != null ? c.wave_period + ' s' : 'n/d') + ' · ' + (c.wave_direction != null ? c.wave_direction + '°' : '-') },
          { k: 'Temperatura mare', v: c.sea_surface_temperature != null ? (c.sea_surface_temperature + ' °C') : 'n/d' },
        ];
        return {
          kind: 'live_marine', label: 'Mare ' + res.loc.name + ': ' + (c.wave_height != null ? c.wave_height + 'm' : 'n/d'),
          answer: '**Condizioni mare `' + place + '`** (Open-Meteo Marine):\n\n' + rowsM.map(function (r) { return '- **' + r.k + ':** `' + r.v + '`'; }).join('\n'),
          card: { type: 'kv_card', kicker: 'OPEN-METEO MARINE · ONDE', badge: (c.wave_height != null ? c.wave_height + ' m' : 'N/D'), icon: 'drop', title: place, subtitle: 'Modello marino ECMWF / MeteoFrance', rows: rowsM },
          suggest: [{ label: 'Meteo ' + res.loc.name, q: 'meteo ' + res.loc.q, accent: true }].concat(res.loc.q === res.loc.name ? [{ label: 'Allerta DPC ' + res.loc.name, q: 'allerta ' + res.loc.name }] : []),
        };
      }
      var d = res.daily;
      var q0 = d.river_discharge[0], med = d.river_discharge_median[0], p75 = d.river_discharge_p75[0], qmax = d.river_discharge_max[0];
      var above = (q0 != null && p75 != null && q0 > p75);
      var rowsF = [
        { k: 'Portata oggi', v: (q0 != null ? q0.toFixed(1) + ' m3/s' : 'n/d'), accent: true },
        { k: 'Mediana / 75° perc.', v: (med != null ? med.toFixed(1) : '-') + ' / ' + (p75 != null ? p75.toFixed(1) : '-') + ' m3/s' },
        { k: 'Picco ensemble', v: qmax != null ? (qmax.toFixed(1) + ' m3/s') : 'n/d' },
        { k: 'Nota modello', v: 'GloFAS ~5 km: non sostituisce idrometri regionali' },
      ];
      return {
        kind: 'live_flood', label: 'GloFAS ' + res.loc.name + ': ' + (above ? '>p75' : 'normale'),
        answer: '**Portata fluviale GloFAS `' + place + '`:**\n\n' + rowsF.map(function (r) { return '- **' + r.k + ':** `' + r.v + '`'; }).join('\n'),
        card: { type: 'kv_card', kicker: 'COPERNICUS GLOFAS · FIUMI', badge: above ? 'SOPRA P75' : 'NELLA NORMA', icon: 'drop', accentColor: above ? 'var(--sem-gate)' : 'var(--accent)', title: place, subtitle: 'Stima portata idrologica (' + (d.time[0] || '') + ')', rows: rowsF },
        suggest: (res.loc.q === res.loc.name ? [{ label: 'Allerta DPC ' + res.loc.name, q: 'allerta ' + res.loc.name, accent: true }] : []).concat({ label: 'Meteo ' + res.loc.name, q: 'meteo ' + res.loc.q }),
      };
    },
  });

  /* ---------- B1. CISA KEV (Known Exploited Vulnerabilities) ---------- */
  C.register({
    id: 'cisa_kev',
    category: 'security',
    origins: ['https://raw.githubusercontent.com'],
    dataSent: 'nessun parametro utente (catalogo pubblico CISA KEV)',
    ttlMs: 3600000,
    priority: 82,
    match: function (text) {
      var m = text.match(/^kev(?:\s+(CVE-\d{4}-\d{4,7}|recenti|ultimi|[a-zA-Z0-9._-]{2,32}))?\s*[?!.]*$/i);
      if (!m) return null;
      return { params: { query: (m[1] || 'recenti').trim() }, label: 'CISA KEV: ' + (m[1] || 'recenti') };
    },
    run: async function (params, rt) {
      var res = await rt.getJson('https://raw.githubusercontent.com/cisagov/kev-data/develop/known_exploited_vulnerabilities.json', { cacheTtlMs: 3600000, timeoutMs: 9000 });
      if (!res.data || !Array.isArray(res.data.vulnerabilities)) return null;
      var q = params.query;
      var vs = res.data.vulnerabilities;
      var isCve = /^CVE-\d{4}-\d{4,7}$/i.test(q);
      var hits;
      if (isCve) {
        hits = vs.filter(function (v) { return String(v.cveID).toUpperCase() === q.toUpperCase(); });
      } else if (/^(?:recenti|ultimi)$/i.test(q)) {
        hits = vs.slice().sort(function (a, b) { return String(b.dateAdded || '').localeCompare(String(a.dateAdded || '')); }).slice(0, 5);
      } else {
        var low = q.toLowerCase();
        hits = vs.filter(function (v) {
          return String(v.vendorProject || '').toLowerCase().indexOf(low) !== -1 ||
            String(v.product || '').toLowerCase().indexOf(low) !== -1;
        }).slice(0, 5);
      }
      return { isCve: isCve, hits: hits, total: res.data.count || vs.length, released: (res.data.dateReleased || '').slice(0, 10), origin: res.origin, cached: res.cached, latencyMs: res.latencyMs, fetchedAt: res.fetchedAt };
    },
    render: function (res, params) {
      if (res.isCve && !res.hits.length) {
        var cveUp = params.query.toUpperCase();
        return {
          kind: 'live_kev', label: cveUp + ': NON in CISA KEV',
          answer: '**CISA KEV (`' + res.released + '`, ' + res.total + ' voci):** `' + cveUp + '` **NON risulta** nel catalogo delle vulnerabilità attivamente sfruttate.',
          card: { type: 'kv_card', kicker: 'CISA KEV · EXPLOIT CHECK', badge: 'NON IN KEV', icon: 'shieldOk', title: cveUp, subtitle: 'Verificato su ' + res.total + ' CVE note sfruttate (' + res.released + ')', rows: [{ k: 'Sfruttata attivamente (CISA)', v: 'NO (non presente in KEV)', accent: true }] },
          suggest: [{ label: 'EPSS ' + cveUp, q: 'epss ' + cveUp, accent: true }, 'cos-e-una-cve-e-il-cvss'],
        };
      }
      var items = res.hits.map(function (v) {
        return {
          id: v.cveID,
          severity: v.knownRansomwareCampaignUse === 'Known' ? 'critical' : 'high',
          product: (v.vendorProject || '') + ' ' + (v.product || ''),
          summary: (v.vulnerabilityName || '') + ' (scadenza: ' + (v.dueDate || 'n/d') + (v.knownRansomwareCampaignUse === 'Known' ? ' · RANSOMWARE' : '') + ')',
          action: v.requiredAction || 'Applica patch del vendor',
        };
      });
      var md = '**CISA KEV (`' + params.query + '` · ' + res.hits.length + ' risultati):**\n\n' +
        items.map(function (x) { return '- **' + x.id + '** (' + x.product + '): ' + x.summary; }).join('\n');
      var chips = items.length ? [{ label: 'EPSS ' + items[0].id, q: 'epss ' + items[0].id, accent: true }] : [];
      chips.push('cos-e-una-cve-e-il-cvss', 'gestione-delle-vulnerabilita-piattaforme');
      return {
        kind: 'live_kev', label: 'CISA KEV: ' + res.hits.length + ' trovate', answer: md,
        card: { type: 'advisory_card', kicker: 'CISA KEV · SFRUTTATE ATTIVAMENTE', date: res.released, source: 'cisagov/kev-data', items: items },
        suggest: chips,
      };
    },
  });

  /* ---------- B2. Shodan InternetDB (Public IP Exposure, RFC 1918 blocked locally) ---------- */
  C.register({
    id: 'shodan_idb',
    category: 'security',
    origins: ['https://internetdb.shodan.io'],
    dataSent: 'indirizzo IP pubblico IPv4',
    ttlMs: 900000,
    priority: 80,
    match: function (text) {
      var m = text.match(/^(?:shodan|porte\s+esposte|esposizione)\s+(\d{1,3}(?:\.\d{1,3}){3})\s*[?!.]*$/i);
      if (!m) return null;
      return { params: { ip: m[1] }, label: 'Shodan InternetDB ' + m[1] };
    },
    run: async function (params, rt) {
      // Fail-closed: NEVER send RFC 1918 / loopback / private IPs to Shodan
      if (typeof FT.subnetInfo === 'function') {
        var s = FT.subnetInfo(params.ip, 32);
        if (!s || s.isPrivate || /^127\.|^169\.254\.|^0\./.test(params.ip)) {
          return { privateBlocked: true, origin: 'local-guard', cached: true, latencyMs: 0, fetchedAt: new Date().toISOString() };
        }
      }
      var res = await rt.getJson('https://internetdb.shodan.io/' + encodeURIComponent(params.ip));
      return { privateBlocked: false, data: res.data, origin: res.origin, cached: res.cached, latencyMs: res.latencyMs, fetchedAt: res.fetchedAt };
    },
    render: function (res, params) {
      if (res.privateBlocked) {
        return {
          kind: 'live_shodan', label: 'IP privato bloccato (0 byte)',
          answer: '**Guardia locale (0 byte inviati):** `' + params.ip + '` è un indirizzo privato/riservato (RFC 1918/loopback) e non viene mai inviato a Shodan.',
          suggest: ['proteggere-origine-dietro-cloudflare'],
        };
      }
      var d = res.data || {};
      var ports = Array.isArray(d.ports) ? d.ports : [];
      var vulns = Array.isArray(d.vulns) ? d.vulns : [];
      var risky = ports.filter(function (p) { return [22, 23, 445, 3389, 2375, 6379].indexOf(p) !== -1; });
      var rows = [
        { k: 'Porte esposte (' + ports.length + ')', v: ports.length ? ports.join(', ') : 'Nessuna', accent: risky.length > 0 },
        { k: 'Hostname', v: Array.isArray(d.hostnames) && d.hostnames.length ? d.hostnames.slice(0, 3).join(', ') : 'n/d' },
        { k: 'CVE associate', v: vulns.length ? (vulns.length + ' (' + vulns.slice(0, 3).join(', ') + ')') : '0 rilevate' },
        { k: 'Tag / CPE', v: (Array.isArray(d.tags) && d.tags.length ? d.tags.join(', ') : 'nessuno') },
      ];
      var md = '**Shodan InternetDB `' + params.ip + '`:**\n\n' + rows.map(function (r) { return '- **' + r.k + ':** `' + r.v + '`'; }).join('\n');
      var chips = [{ label: 'BGP & RPKI ' + params.ip, q: 'bgp ' + params.ip, accent: true }];
      if (vulns.length) chips.push({ label: 'KEV ' + vulns[0], q: 'kev ' + vulns[0] });
      chips.push('proteggere-origine-dietro-cloudflare', 'cos-e-un-waf-web-application-firewall');
      return {
        kind: 'live_shodan', label: 'Shodan ' + params.ip + ' (' + ports.length + ' porte)', answer: md,
        card: { type: 'kv_card', kicker: 'SHODAN INTERNETDB · ESPOSIZIONE', badge: ports.length + ' porte', icon: risky.length ? 'shield' : 'shieldOk', accentColor: risky.length ? 'var(--sem-sec)' : 'var(--accent)', title: params.ip, subtitle: 'Superficie pubblica vista da Internet (cache settimanale)', rows: rows },
        suggest: chips,
      };
    },
  });

  /* ---------- B3. PeeringDB (ASN Policy & Interconnection) ---------- */
  C.register({
    id: 'peeringdb',
    category: 'network',
    origins: ['https://www.peeringdb.com'],
    dataSent: 'numero ASN',
    ttlMs: 3600000,
    priority: 79,
    match: function (text) {
      var m = text.match(/^(?:peering|peeringdb)\s+(?:AS)?(\d{1,10})\s*[?!.]*$/i);
      if (!m) return null;
      return { params: { asn: m[1] }, label: 'PeeringDB AS' + m[1] };
    },
    run: async function (params, rt) {
      var res = await rt.getJson('https://www.peeringdb.com/api/net?asn=' + encodeURIComponent(params.asn));
      if (!res.data || !Array.isArray(res.data.data) || !res.data.data.length) return null;
      return { net: res.data.data[0], origin: res.origin, cached: res.cached, latencyMs: res.latencyMs, fetchedAt: res.fetchedAt };
    },
    render: function (res, params) {
      var n = res.net;
      var rows = [
        { k: 'Policy Peering', v: n.policy_general || 'n/d', accent: true },
        { k: 'IRR AS-SET', v: n.irr_as_set || 'n/d' },
        { k: 'Prefissi max (v4 / v6)', v: (n.info_prefixes4 || 0) + ' / ' + (n.info_prefixes6 || 0) },
        { k: 'Traffico / Tipo', v: (n.info_traffic || 'n/d') + ' · ' + (n.info_type || 'n/d') },
      ];
      return {
        kind: 'live_peeringdb', label: 'PeeringDB AS' + params.asn + ' (' + (n.policy_general || '') + ')',
        answer: '**PeeringDB `AS' + params.asn + '` (' + (n.name || '') + '):**\n\n' + rows.map(function (r) { return '- **' + r.k + ':** `' + r.v + '`'; }).join('\n'),
        card: { type: 'kv_card', kicker: 'PEERINGDB · INTERCONNESSIONE', badge: n.policy_general || 'ASN', icon: 'globe', title: 'AS' + params.asn + ' · ' + (n.name || ''), subtitle: n.website || 'Registro globale peering IXP', rows: rows },
        suggest: [{ label: 'RIPEstat AS' + params.asn, q: 'asn ' + params.asn, accent: true }, 'bgp-hijacking-e-rpki'],
      };
    },
  });

  /* ---------- C1. GLEIF LEI (ISO 17442 Legal Entity Lookup) ---------- */
  C.register({
    id: 'gleif_lei',
    category: 'admin',
    origins: ['https://api.gleif.org'],
    dataSent: 'codice LEI o ragione sociale',
    ttlMs: 3600000,
    priority: 77,
    match: function (text) {
      var m = text.match(/^lei\s+([A-Za-z0-9À-ÿ&.,' -]{2,60})[?!.]*$/i);
      if (!m) return null;
      var q = m[1].trim();
      return { params: { query: q, isCode: /^[A-Z0-9]{20}$/i.test(q) }, label: 'GLEIF LEI: ' + q };
    },
    run: async function (params, rt) {
      var url = params.isCode
        ? 'https://api.gleif.org/api/v1/lei-records/' + encodeURIComponent(params.query.toUpperCase())
        : 'https://api.gleif.org/api/v1/lei-records?filter[entity.legalName]=' + encodeURIComponent(params.query) + '&page[size]=1';
      var res = await rt.getJson(url);
      var rec = params.isCode ? (res.data && res.data.data) : (res.data && Array.isArray(res.data.data) ? res.data.data[0] : null);
      if (!rec || !rec.attributes) return null;
      return { attr: rec.attributes, origin: res.origin, cached: res.cached, latencyMs: res.latencyMs, fetchedAt: res.fetchedAt };
    },
    render: function (res) {
      var a = res.attr, e = a.entity || {}, r = a.registration || {}, addr = e.legalAddress || {};
      var st = r.status || 'n/d';
      var rows = [
        { k: 'Codice LEI', v: a.lei || 'n/d', accent: true },
        { k: 'Stato / Giurisdizione', v: (e.status || 'n/d') + ' · ' + (e.jurisdiction || 'n/d') },
        { k: 'Sede legale', v: [addr.city, addr.country].filter(Boolean).join(', ') || 'n/d' },
        { k: 'Prossimo rinnovo', v: (r.nextRenewalDate || '').slice(0, 10) || 'n/d' },
      ];
      var name = (e.legalName && e.legalName.name) || a.lei;
      return {
        kind: 'live_lei', label: 'LEI ' + name + ' (' + st + ')',
        answer: '**GLEIF LEI `' + name + '`:**\n\n' + rows.map(function (x) { return '- **' + x.k + ':** `' + x.v + '`'; }).join('\n'),
        card: { type: 'kv_card', kicker: 'GLEIF · ISO 17442 LEI', badge: st, icon: st === 'ISSUED' ? 'shieldOk' : 'shield', accentColor: st === 'ISSUED' ? 'var(--accent)' : 'var(--sem-sec)', title: name, subtitle: 'Anagrafica legale verificata GLEIF', rows: rows },
        suggest: [{ label: 'Tool offline (/tools)', q: '/tools' }, { label: 'Stato rete (/online)', q: '/online' }],
      };
    },
  });

  /* ---------- C2. Scientific DOI (Crossref + OpenAlex + Retraction Check) ---------- */
  C.register({
    id: 'doi_paper',
    category: 'reference',
    origins: ['https://api.crossref.org', 'https://api.openalex.org'],
    dataSent: 'identificativo DOI',
    ttlMs: 86400000,
    priority: 80,
    match: function (text) {
      var m = text.match(/^(?:doi\s+)?(10\.\d{4,9}\/[^\s]+)\s*[?!.]*$/i);
      if (!m) return null;
      return { params: { doi: m[1].replace(/[.,;)]+$/, '') }, label: 'DOI ' + m[1] };
    },
    run: async function (params, rt) {
      var cr = await rt.getJson('https://api.crossref.org/works/' + encodeURIComponent(params.doi));
      if (!cr.data || !cr.data.message) return null;
      var oa = null;
      try {
        var oRes = await rt.getJson('https://api.openalex.org/works/doi:' + encodeURIComponent(params.doi));
        oa = oRes.data;
      } catch (_) {}
      return { msg: cr.data.message, oa: oa, origin: cr.origin, origins: oa ? [cr.origin, 'https://api.openalex.org'] : [cr.origin], cached: cr.cached, latencyMs: cr.latencyMs, fetchedAt: cr.fetchedAt };
    },
    render: function (res, params) {
      var m = res.msg, oa = res.oa || {};
      var title = (Array.isArray(m.title) && m.title[0]) || params.doi;
      var authors = Array.isArray(m.author) ? m.author.slice(0, 3).map(function (a) { return [a.given, a.family].filter(Boolean).join(' '); }).join(', ') : '';
      var yr = m.published && m.published['date-parts'] && m.published['date-parts'][0] ? m.published['date-parts'][0][0] : '';
      var retracted = !!oa.is_retracted;
      var oaUrl = (oa.open_access && oa.open_access.oa_url) || ('https://doi.org/' + params.doi);
      var cites = oa.cited_by_count != null ? oa.cited_by_count : m['is-referenced-by-count'];
      var desc = (retracted ? 'ATTENZIONE: ARTICOLO RITRATTATO · ' : '') + (authors ? authors + ' · ' : '') + (yr || '') + (cites != null ? (' · ' + cites + ' citazioni') : '');
      var md = '**' + title + '**' + (retracted ? ' (**RITRATTATO**)' : '') + '\n\n- **DOI:** `' + params.doi + '`\n- **Autori:** ' + (authors || 'n/d') + '\n- **Link:** [' + oaUrl + '](' + oaUrl + ')';
      return {
        kind: 'live_doi', label: 'DOI ' + params.doi + (retracted ? ' [RITRATTATO]' : ''), answer: md,
        card: {
          type: 'reference_card',
          kicker: retracted ? 'DOI · ARTICOLO RITRATTATO' : 'CROSSREF + OPENALEX · DOI',
          host: 'doi.org',
          title: title,
          description: desc,
          extract: (m['container-title'] && m['container-title'][0] ? 'Pubblicato su ' + m['container-title'][0] + '. ' : '') +
            (oa.open_access && oa.open_access.is_oa ? 'Open Access disponibile.' : 'Verifica accesso sul sito editore.'),
          url: oaUrl,
        },
        suggest: [{ label: 'Tool offline (/tools)', q: '/tools' }, { label: 'Stato rete (/online)', q: '/online' }],
      };
    },
  });
})(typeof self !== 'undefined' ? self : this);
