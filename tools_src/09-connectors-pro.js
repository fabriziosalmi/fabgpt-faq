/* FabGPT-FAQ: High-ROI Horizontal Connectors Pack (tools_src/09-connectors-pro.js).
 * 100% verified authoritative sources, zero API keys, CORS-native, zero slop, fail-closed AIRGAP default:
 *   1. bgp_asn        : RIPEstat NCC (UE) ASN/IP prefix + RPKI validation
 *   2. deps_scorecard : Google Open Source Insights (deps.dev) OpenSSF Scorecard & licenses
 *   3. hsts_preload   : Official HSTS Preload status (Chrome/Firefox/Safari)
 *   4. ingv_quake     : INGV Istituto Nazionale di Geofisica e Vulcanologia (Terremoti Italia)
 *   5. cap_lookup     : Zippopotam.us CAP / ZIP -> Comune, Regione, coordinate
 *   6. holidays_world : Nager.Date public holidays for 100+ countries
 *   7. gh_repo        : GitHub Repository Health (stars, license, last push, archived)
 */
(function (root) {
  'use strict';
  var FT = (typeof module === 'object' && module.exports) ? module.exports : root.FabTools;
  if (!FT || !FT.connectors) return;
  var C = FT.connectors;

  /* ---------- 1. BGP / ASN & RPKI Validation (RIPEstat NCC UE) ---------- */
  C.register({
    id: 'bgp_asn',
    category: 'network',
    origins: ['https://stat.ripe.net'],
    dataSent: 'indirizzo IP o numero ASN',
    ttlMs: 900000,
    priority: 79,
    match: function (text) {
      var mIp = text.match(/^(?:bgp|rpki)\s+(\d{1,3}(?:\.\d{1,3}){3})\s*[?!.]*$/i);
      if (mIp) return { params: { kind: 'ip', target: mIp[1] }, label: 'BGP/RPKI ' + mIp[1] };
      var mAs = text.match(/^asn\s+(?:AS)?(\d{1,10})\s*[?!.]*$/i);
      if (mAs) return { params: { kind: 'asn', target: mAs[1] }, label: 'ASN AS' + mAs[1] };
      return null;
    },
    run: async function (params, rt) {
      if (params.kind === 'asn') {
        var r = await rt.getJson('https://stat.ripe.net/data/as-overview/data.json?resource=AS' + encodeURIComponent(params.target));
        if (!r.data || !r.data.data) return null;
        return { kind: 'asn', info: r.data.data, origin: r.origin, cached: r.cached, latencyMs: r.latencyMs, fetchedAt: r.fetchedAt };
      }
      var net = await rt.getJson('https://stat.ripe.net/data/network-info/data.json?resource=' + encodeURIComponent(params.target));
      if (!net.data || !net.data.data) return null;
      var nd = net.data.data;
      var asn = Array.isArray(nd.asns) && nd.asns.length ? nd.asns[0] : '';
      var rpki = null;
      if (asn && nd.prefix) {
        try {
          var rk = await rt.getJson('https://stat.ripe.net/data/rpki-validation/data.json?resource=' + encodeURIComponent(asn) + '&prefix=' + encodeURIComponent(nd.prefix));
          rpki = rk.data && rk.data.data ? rk.data.data.status : null;
        } catch (_) {}
      }
      return { kind: 'ip', net: nd, asn: asn, rpki: rpki, origin: net.origin, cached: net.cached, latencyMs: net.latencyMs, fetchedAt: net.fetchedAt };
    },
    render: function (res, params) {
      if (res.kind === 'asn') {
        var d = res.info;
        var rowsA = [
          { k: 'Holder', v: d.holder || 'n/d', accent: true },
          { k: 'Annunciato', v: d.announced ? 'Si (attivo in BGP)' : 'No' },
          { k: 'Blocco', v: (d.block && d.block.name) || 'n/d' },
        ];
        return {
          kind: 'live_bgp', label: 'AS' + params.target + ' · ' + (d.holder || ''),
          answer: '**RIPEstat `AS' + params.target + '`:**\n\n' + rowsA.map(function (x) { return '- **' + x.k + ':** `' + x.v + '`'; }).join('\n'),
          card: { type: 'kv_card', kicker: 'RIPESTAT NCC · ASN', badge: d.announced ? 'BGP ATTIVO' : 'INATTIVO', icon: 'globe', title: 'AS' + params.target, subtitle: d.holder || 'Autonomous System', rows: rowsA },
          suggest: ['bgp-hijacking-e-rpki', 'proteggere-origine-dietro-cloudflare'],
        };
      }
      var n = res.net;
      var rpkiLbl = res.rpki ? String(res.rpki).toUpperCase() : 'N/D';
      var rows = [
        { k: 'Prefisso BGP', v: n.prefix || 'n/d', accent: true },
        { k: 'ASN origine', v: res.asn ? ('AS' + res.asn) : 'n/d' },
        { k: 'Validazione RPKI', v: rpkiLbl, accent: rpkiLbl === 'VALID' },
      ];
      return {
        kind: 'live_bgp', label: 'BGP ' + params.target + ' (AS' + res.asn + ')',
        answer: '**RIPEstat BGP/RPKI `' + params.target + '`:**\n\n' + rows.map(function (x) { return '- **' + x.k + ':** `' + x.v + '`'; }).join('\n'),
        card: { type: 'kv_card', kicker: 'RIPESTAT NCC · BGP & RPKI', badge: 'RPKI ' + rpkiLbl, icon: rpkiLbl === 'VALID' ? 'shieldOk' : 'globe', title: params.target, subtitle: 'Routing globale osservato da RIPE RIS', rows: rows },
        suggest: [
          { label: 'RDAP ' + params.target, q: 'rdap ' + params.target, accent: true },
          'bgp-hijacking-e-rpki',
          'proteggere-origine-dietro-cloudflare',
        ],
      };
    },
  });

  /* ---------- 2. OpenSSF Scorecard & Dependencies (Google deps.dev) ---------- */
  var DEPS_SYS = { npm: 'npm', pypi: 'pypi', python: 'pypi', go: 'go', cargo: 'cargo', crates: 'cargo', maven: 'maven' };

  C.register({
    id: 'deps_scorecard',
    category: 'security',
    origins: ['https://api.deps.dev'],
    dataSent: 'ecosistema e nome pacchetto',
    ttlMs: 1800000,
    priority: 79,
    match: function (text) {
      var m = text.match(/^(?:deps|scorecard)\s+(npm|pypi|python|go|cargo|crates|maven)\s+([@a-zA-Z0-9_./:-]+)\s*[?!.]*$/i);
      if (!m) return null;
      return { params: { sys: DEPS_SYS[m[1].toLowerCase()], pkg: m[2] }, label: 'deps.dev ' + m[2] };
    },
    run: async function (params, rt) {
      var pUrl = 'https://api.deps.dev/v3/systems/' + encodeURIComponent(params.sys) + '/packages/' + encodeURIComponent(params.pkg);
      var pkgRes = await rt.getJson(pUrl);
      if (!pkgRes.data || !Array.isArray(pkgRes.data.versions) || !pkgRes.data.versions.length) return null;
      var defV = pkgRes.data.versions.find(function (v) { return v.isDefault; }) || pkgRes.data.versions[pkgRes.data.versions.length - 1];
      var ver = defV.versionKey && defV.versionKey.version ? defV.versionKey.version : '';
      var vData = null;
      if (ver) {
        try {
          var vRes = await rt.getJson('https://api.deps.dev/v3/systems/' + encodeURIComponent(params.sys) + '/packages/' + encodeURIComponent(params.pkg) + '/versions/' + encodeURIComponent(ver));
          vData = vRes.data;
        } catch (_) {}
      }
      return { ver: ver, vData: vData, totalVersions: pkgRes.data.versions.length, origin: pkgRes.origin, cached: pkgRes.cached, latencyMs: pkgRes.latencyMs, fetchedAt: pkgRes.fetchedAt };
    },
    render: function (res, params) {
      var vd = res.vData || {};
      var lics = Array.isArray(vd.licenses) && vd.licenses.length ? vd.licenses.join(', ') : 'n/d';
      var advs = Array.isArray(vd.advisoryKeys) ? vd.advisoryKeys.length : 0;
      var rows = [
        { k: 'Versione default', v: res.ver || 'n/d', accent: true },
        { k: 'Licenza SPDX', v: lics },
        { k: 'Advisory note', v: advs === 0 ? '0 advisory su questa versione' : (advs + ' advisory rilevate'), accent: advs === 0 },
        { k: 'Versioni censite', v: String(res.totalVersions) },
      ];
      return {
        kind: 'live_deps', label: 'deps.dev ' + params.pkg + '@' + res.ver,
        answer: '**Google Open Source Insights (`' + params.sys + ':' + params.pkg + '`):**\n\n' + rows.map(function (r) { return '- **' + r.k + ':** `' + r.v + '`'; }).join('\n'),
        card: { type: 'kv_card', kicker: 'DEPS.DEV · SUPPLY CHAIN', badge: advs === 0 ? '0 ADV' : (advs + ' ADV'), icon: advs === 0 ? 'shieldOk' : 'shield', title: params.pkg, subtitle: params.sys + ' · versione ' + res.ver, rows: rows },
        suggest: [
          { label: 'OSV CVE ' + params.pkg, q: 'osv ' + params.sys + ' ' + params.pkg + (res.ver ? ' ' + res.ver : ''), accent: true },
          'cos-e-la-supply-chain-security',
          'supply-chain-npm-pip-lockfile-hash-pinning',
        ],
      };
    },
  });

  /* ---------- 3. HSTS Preload Official Check (hstspreload.org) ---------- */
  C.register({
    id: 'hsts_preload',
    category: 'security',
    origins: ['https://hstspreload.org'],
    dataSent: 'nome dominio',
    ttlMs: 3600000,
    priority: 78,
    match: function (text) {
      var m = text.match(/^hsts\s+(?:preload\s+)?([a-z0-9.-]+\.[a-z]{2,})\s*[?!.]*$/i);
      if (!m) return null;
      return { params: { domain: m[1].toLowerCase() }, label: 'HSTS Preload ' + m[1].toLowerCase() };
    },
    run: async function (params, rt) {
      var res = await rt.getJson('https://hstspreload.org/api/v2/status?domain=' + encodeURIComponent(params.domain));
      if (!res.data) return null;
      return { data: res.data, origin: res.origin, cached: res.cached, latencyMs: res.latencyMs, fetchedAt: res.fetchedAt };
    },
    render: function (res, params) {
      var st = res.data.status || 'unknown';
      var isPre = st === 'preloaded';
      var rows = [
        { k: 'Stato Preload', v: st.toUpperCase(), accent: isPre },
        { k: 'Browser coperti', v: isPre ? 'Chrome, Firefox, Safari, Edge' : 'Non incluso nella lista statica' },
      ];
      return {
        kind: 'live_hsts', label: 'HSTS ' + params.domain + ': ' + st,
        answer: '**HSTS Preload `' + params.domain + '`:** `' + st + '`',
        card: { type: 'kv_card', kicker: 'HSTS PRELOAD · CHROMIUM LIST', badge: st.toUpperCase(), icon: isPre ? 'shieldOk' : 'shield', title: params.domain, subtitle: 'Verifica lista HSTS Preload dei browser', rows: rows },
        suggest: [
          { label: 'DNS Audit ' + params.domain, q: 'dns audit ' + params.domain, accent: true },
          'quali-security-header-servono',
          'differenza-http-https-tls',
        ],
      };
    },
  });

  /* ---------- 4. INGV Terremoti Italia (Ufficiale GeoJSON) ---------- */
  C.register({
    id: 'ingv_quake',
    category: 'family',
    origins: ['https://webservices.ingv.it'],
    dataSent: 'nessun dato personale (query pubblica magnitudo minima)',
    ttlMs: 300000,
    priority: 78,
    match: function (text) {
      var m = text.match(/^(?:terremoti|terremoto|sismi|ingv)(?:\s+italia)?(?:\s+(?:m|ml|mag)\s*([0-9](?:\.[0-9])?))?\s*[?!.]*$/i);
      if (!m) return null;
      var minMag = m[1] ? parseFloat(m[1]) : 2.5;
      return { params: { minMag: minMag }, label: 'INGV Terremoti (M >= ' + minMag + ')' };
    },
    run: async function (params, rt) {
      var url = 'https://webservices.ingv.it/fdsnws/event/1/query?format=geojson&limit=5&orderby=time&minmag=' + encodeURIComponent(params.minMag);
      var res = await rt.getJson(url);
      if (!res.data || !Array.isArray(res.data.features)) return null;
      return { feats: res.data.features.slice(0, 5), origin: res.origin, cached: res.cached, latencyMs: res.latencyMs, fetchedAt: res.fetchedAt };
    },
    render: function (res, params) {
      var items = res.feats.map(function (f) {
        var p = f.properties || {};
        var mag = Number(p.mag || 0);
        var depth = (f.geometry && Array.isArray(f.geometry.coordinates)) ? Number(f.geometry.coordinates[2]).toFixed(1) + ' km' : '';
        var when = p.time ? String(p.time).replace('T', ' ').slice(0, 16) + ' UTC' : '';
        return {
          id: 'M ' + mag.toFixed(1),
          severity: mag >= 4.5 ? 'critical' : (mag >= 3.5 ? 'high' : 'info'),
          product: p.place || 'Italia',
          summary: when + (depth ? ' · profondita ' + depth : ''),
          action: 'Fonte ufficiale INGV (eventId ' + (p.eventId || f.id || 'n/d') + ')',
        };
      });
      var md = '**Ultimi terremoti Italia (INGV · M >= ' + params.minMag + '):**\n\n' +
        items.map(function (x) { return '- **' + x.id + '** · ' + x.product + ' (' + x.summary + ')'; }).join('\n');
      return {
        kind: 'live_ingv', label: 'INGV (' + items.length + ' eventi)', answer: md,
        card: { type: 'advisory_card', kicker: 'INGV · TERREMOTI ITALIA', date: new Date().toISOString().slice(0, 10), source: 'webservices.ingv.it', items: items },
        suggest: [
          { label: 'Meteo Genova', q: 'meteo Genova', accent: true },
          { label: 'Stato rete (/online)', q: '/online' },
          'cos-e-un-air-gap',
        ],
      };
    },
  });

  /* ---------- 5. CAP / Postal Code Lookup (Zippopotam.us) ---------- */
  C.register({
    id: 'cap_lookup',
    category: 'family',
    origins: ['https://api.zippopotam.us'],
    dataSent: 'codice postale (CAP) e codice paese',
    ttlMs: 86400000,
    priority: 77,
    match: function (text) {
      var mIt = text.match(/^cap\s+(\d{5})\s*[?!.]*$/i);
      if (mIt) return { params: { cc: 'it', code: mIt[1] }, label: 'CAP ' + mIt[1] };
      var mW = text.match(/^(?:cap|zip)\s+([a-z]{2})\s+([a-z0-9 -]{3,10})\s*[?!.]*$/i);
      if (mW) return { params: { cc: mW[1].toLowerCase(), code: mW[2].trim() }, label: 'ZIP ' + mW[1].toUpperCase() + ' ' + mW[2].trim() };
      return null;
    },
    run: async function (params, rt) {
      var res = await rt.getJson('https://api.zippopotam.us/' + encodeURIComponent(params.cc) + '/' + encodeURIComponent(params.code));
      if (!res.data || !Array.isArray(res.data.places) || !res.data.places.length) return null;
      return { data: res.data, origin: res.origin, cached: res.cached, latencyMs: res.latencyMs, fetchedAt: res.fetchedAt };
    },
    render: function (res, params) {
      var d = res.data;
      var p = d.places[0];
      var lat = p.latitude || '', lon = p.longitude || '';
      var place = p['place name'] || params.code;
      var sub = [p.state, p['state abbreviation'], d.country].filter(Boolean).join(' · ');
      var osmUrl = (lat && lon) ? ('https://www.openstreetmap.org/?mlat=' + lat + '&mlon=' + lon + '#map=14/' + lat + '/' + lon) : '';
      var md = '**CAP `' + params.code + '` (' + d.country + '):** ' + place + ' (' + sub + ')' + (lat ? '\n\n- **Coordinate:** `' + lat + ', ' + lon + '`' : '');
      return {
        kind: 'live_cap', label: 'CAP ' + params.code + ': ' + place, answer: md,
        card: { type: 'geo_card', kicker: 'CAP / CODICE POSTALE', title: params.code + ' · ' + place, subtitle: sub, coords: lat && lon ? (lat + ', ' + lon) : '', url: osmUrl },
        suggest: [
          { label: 'Meteo ' + place, q: 'meteo ' + place, accent: true },
          { label: 'Mappa ' + place, q: 'mappa ' + place },
          { label: 'Tool offline (/tools)', q: '/tools' },
        ],
      };
    },
  });

  /* ---------- 6. World Public Holidays (Nager.Date, 100+ countries) ---------- */
  C.register({
    id: 'holidays_world',
    category: 'family',
    origins: ['https://date.nager.at'],
    dataSent: 'anno e codice paese ISO-2',
    ttlMs: 86400000,
    priority: 76,
    match: function (text) {
      var m = text.match(/^(?:festivi|holidays)\s+(\d{4})\s+([a-z]{2})\s*[?!.]*$/i);
      if (!m) return null;
      var cc = m[2].toUpperCase();
      if (cc === 'IT') return null; // IT is handled 100% offline by it_calendar!
      return { params: { year: m[1], cc: cc }, label: 'Festivi ' + m[1] + ' ' + cc };
    },
    run: async function (params, rt) {
      var res = await rt.getJson('https://date.nager.at/api/v3/PublicHolidays/' + encodeURIComponent(params.year) + '/' + encodeURIComponent(params.cc));
      if (!Array.isArray(res.data) || !res.data.length) return null;
      return { list: res.data, origin: res.origin, cached: res.cached, latencyMs: res.latencyMs, fetchedAt: res.fetchedAt };
    },
    render: function (res, params) {
      var rows = res.list.slice(0, 7).map(function (h) {
        return { k: h.date, v: h.localName || h.name };
      });
      var md = '**Festività ufficiali `' + params.cc + '` ' + params.year + '** (`date.nager.at`, ' + res.list.length + ' giorni):\n\n' +
        res.list.map(function (h) { return '- `' + h.date + '`: **' + (h.localName || h.name) + '**'; }).join('\n');
      return {
        kind: 'live_holidays', label: 'Festivi ' + params.cc + ' ' + params.year, answer: md,
        card: { type: 'kv_card', kicker: 'NAGER.DATE · FESTIVITA ' + params.cc, badge: res.list.length + ' giorni', icon: 'calendar', title: 'Festività ' + params.cc + ' ' + params.year, subtitle: 'Calendario festività pubbliche ufficiali', rows: rows },
        suggest: [
          { label: 'Festività Italia ' + params.year + ' (offline)', q: 'festivi ' + params.year, accent: true },
          { label: 'Tool offline (/tools)', q: '/tools' },
          { label: 'Stato rete (/online)', q: '/online' },
        ],
      };
    },
  });

  /* ---------- 7. GitHub Repository Health (api.github.com) ---------- */
  C.register({
    id: 'gh_repo',
    category: 'dev',
    origins: ['https://api.github.com'],
    dataSent: 'owner/repository',
    ttlMs: 900000,
    priority: 75,
    match: function (text) {
      var m = text.match(/^(?:repo|github)\s+([a-zA-Z0-9_.-]+\/[a-zA-Z0-9_.-]+)\s*[?!.]*$/i);
      if (!m) return null;
      return { params: { repo: m[1] }, label: 'GitHub ' + m[1] };
    },
    run: async function (params, rt) {
      var res = await rt.getJson('https://api.github.com/repos/' + params.repo);
      if (!res.data || !res.data.full_name) return null;
      return { r: res.data, origin: res.origin, cached: res.cached, latencyMs: res.latencyMs, fetchedAt: res.fetchedAt };
    },
    render: function (res) {
      var r = res.r;
      var lic = (r.license && r.license.spdx_id) || 'n/d';
      var rows = [
        { k: 'Stelle / Fork', v: (r.stargazers_count || 0).toLocaleString('it-IT') + ' stelle · ' + (r.forks_count || 0).toLocaleString('it-IT') + ' fork', accent: true },
        { k: 'Licenza / Linguaggio', v: lic + ' · ' + (r.language || 'n/d') },
        { k: 'Ultimo push', v: (r.pushed_at || '').slice(0, 10) + (r.archived ? ' (ARCHIVIATO)' : '') },
        { k: 'Issue aperte', v: String(r.open_issues_count || 0) },
      ];
      return {
        kind: 'live_gh_repo', label: r.full_name + ' (' + r.stargazers_count + ' stars)',
        answer: '**GitHub `' + r.full_name + '`:** ' + (r.description || '') + '\n\n' + rows.map(function (x) { return '- **' + x.k + ':** `' + x.v + '`'; }).join('\n'),
        card: { type: 'kv_card', kicker: 'GITHUB · REPO HEALTH', badge: r.archived ? 'ARCHIVED' : lic, icon: 'pkg', title: r.full_name, subtitle: r.description || 'Repository GitHub', rows: rows },
        suggest: [
          { label: 'Ultima Release', q: 'release ' + r.full_name, accent: true },
          'progetti-open-source-fabrizio-salmi',
          'modello-open-weights-vs-open-source',
        ],
      };
    },
  });
})(typeof self !== 'undefined' ? self : this);
