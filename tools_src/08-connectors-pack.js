/* FabGPT-FAQ: Curated Daily (Family + Work) Browser-Pure CORS Connectors (tools_src/08-connectors-pack.js).
 * Zero API keys, zero crypto, zero slop: only verified structured JSON endpoints.
 * Every connector is fail-closed (AIRGAP default), declares exact HTTPS origins, and emits an SVG card + Markdown.
 */
(function (root) {
  'use strict';
  var FT = (typeof module === 'object' && module.exports) ? module.exports : root.FabTools;
  if (!FT || !FT.connectors) return;
  var C = FT.connectors;

  /* ---------- A1. Air Quality & Pollen (Open-Meteo Air Quality, EU) ---------- */
  function eaqiLevel(v, en) {
    if (v <= 20) return en ? 'Good' : 'Buona';
    if (v <= 40) return en ? 'Fair' : 'Discreta';
    if (v <= 60) return en ? 'Moderate' : 'Moderata';
    if (v <= 80) return en ? 'Poor' : 'Scarsa';
    return en ? 'Very poor' : 'Pessima';
  }

  C.register({
    id: 'air_quality',
    category: 'family',
    origins: ['https://geocoding-api.open-meteo.com', 'https://air-quality-api.open-meteo.com'],
    dataSent: 'nome citta, oppure coordinate arrotondate a 2 decimali se premi La mia posizione',
    ttlMs: 900000,
    priority: 79,
    match: function (text) {
      var mc = text.match(/^(?:aria|pollini|aqi)\s+(\S+\s*,\s*\S+)$/i);
      var cp = mc && FT.connectors.coordParams(mc[1]);
      if (cp) return { params: cp, label: 'Qualita aria: ' + cp.city };
      var m = text.match(/^(?:aria|qualit[aà]\s+aria|pollini|aqi)\s+(?:(?:a|ad|in|di|per)\s+)?([A-Za-zÀ-ÿ0-9' -]{2,48})[?!.]*$/i);
      if (!m || FT.connectors.notPlace(m[1])) return null;
      return { params: { city: m[1].trim() }, label: 'Qualita aria: ' + m[1].trim() };
    },
    run: async function (params, rt, lang) {
      var where = await FT.connectors.locate(params, rt, lang);
      if (!where) return null;
      var loc = where.loc, geo = where.geo;
      var aUrl = 'https://air-quality-api.open-meteo.com/v1/air-quality?latitude=' + encodeURIComponent(loc.latitude) +
        '&longitude=' + encodeURIComponent(loc.longitude) +
        '&current=european_aqi,pm2_5,pm10,nitrogen_dioxide,grass_pollen,birch_pollen,olive_pollen&timezone=auto';
      var aq = await rt.getJson(aUrl);
      if (!aq.data || !aq.data.current) return null;
      return { loc: loc, cur: aq.data.current, origin: aq.origin, origins: geo ? [geo.origin, aq.origin] : [aq.origin], cached: aq.cached, latencyMs: (geo ? geo.latencyMs : 0) + aq.latencyMs, fetchedAt: aq.fetchedAt };
    },
    render: function (res, params, lang) {
      var c = res.cur, loc = res.loc, en = lang === 'en';
      var place = loc.name + (loc.country ? ', ' + loc.country : '');
      var lvl = eaqiLevel(c.european_aqi, en);
      var pollen = [
        { name: en ? 'Grass' : 'Graminacee', val: c.grass_pollen != null ? c.grass_pollen : 0 },
        { name: en ? 'Birch' : 'Betulla', val: c.birch_pollen != null ? c.birch_pollen : 0 },
        { name: en ? 'Olive' : 'Olivo', val: c.olive_pollen != null ? c.olive_pollen : 0 },
      ];
      var md = '**Qualita aria e pollini a ' + place + '** (Open-Meteo):\n\n' +
        '- **EAQI:** `' + c.european_aqi + '` (' + lvl + ')\n' +
        '- **PM2.5:** `' + c.pm2_5 + ' ug/m3` · **PM10:** `' + c.pm10 + ' ug/m3` · **NO2:** `' + c.nitrogen_dioxide + ' ug/m3`\n' +
        '- **Pollini:** ' + pollen.map(function (p) { return p.name + ' `' + p.val + '`'; }).join(' · ');
      return {
        kind: 'live_aqi',
        label: 'Aria ' + loc.name + ': EAQI ' + c.european_aqi,
        answer: md,
        card: {
          type: 'aqi_card', kicker: en ? 'AIR QUALITY · OPEN-METEO' : 'QUALITA ARIA · OPEN-METEO',
          place: place, aqi: c.european_aqi, level: lvl, updatedAt: (c.time || '').slice(11, 16),
          pm25: c.pm2_5, pm10: c.pm10, no2: c.nitrogen_dioxide, pollen: pollen,
        },
        suggest: [
          { label: 'Meteo ' + loc.name, q: 'meteo ' + loc.q, accent: true },
          { label: 'Tool offline (/tools)', q: '/tools' },
          { label: 'Stato rete (/online)', q: '/online' },
        ],
      };
    },
  });

  /* ---------- A2. Maps Geocoding (Photon OpenStreetMap) ---------- */
  C.register({
    id: 'osm_geo',
    category: 'family',
    origins: ['https://photon.komoot.io'],
    dataSent: 'nome luogo o indirizzo',
    ttlMs: 3600000,
    priority: 74,
    match: function (text) {
      var m = text.match(/^(?:mappa|coordinate|dove\s+si\s+trova|geo)\s+(.{2,80})[?!.]*$/i);
      if (!m) return null;
      return { params: { query: m[1].trim() }, label: 'Mappa: ' + m[1].trim() };
    },
    run: async function (params, rt, lang) {
      var url = 'https://photon.komoot.io/api/?q=' + encodeURIComponent(params.query) + '&limit=1&lang=' + (lang === 'en' ? 'en' : 'it');
      var res = await rt.getJson(url);
      if (!res.data || !Array.isArray(res.data.features) || !res.data.features.length) return null;
      return { feat: res.data.features[0], origin: res.origin, cached: res.cached, latencyMs: res.latencyMs, fetchedAt: res.fetchedAt };
    },
    render: function (res) {
      var p = res.feat.properties || {};
      var coords = (res.feat.geometry && res.feat.geometry.coordinates) || [0, 0];
      var lon = Number(coords[0]).toFixed(5), lat = Number(coords[1]).toFixed(5);
      var title = p.name || p.city || p.street || 'Luogo';
      var sub = [p.postcode, p.city || p.county, p.state, p.country].filter(Boolean).join(' · ');
      var osmUrl = 'https://www.openstreetmap.org/?mlat=' + lat + '&mlon=' + lon + '#map=15/' + lat + '/' + lon;
      var md = '**' + title + '** (' + (sub || 'OpenStreetMap') + ')\n\n- **Coordinate:** `' + lat + ', ' + lon + '`\n- **Mappa:** [' + osmUrl + '](' + osmUrl + ')';
      return {
        kind: 'live_geo',
        label: 'OSM: ' + title,
        answer: md,
        card: { type: 'geo_card', kicker: 'MAPPA · OPENSTREETMAP', title: title, subtitle: sub, coords: lat + ', ' + lon, url: osmUrl },
        suggest: [
          { label: 'Meteo ' + title, q: 'meteo ' + title, accent: true },
          { label: 'Percorso Genova -> Milano', q: 'distanza Genova -> Milano' },
          { label: 'Stato rete (/online)', q: '/online' },
        ],
      };
    },
  });

  /* ---------- A3. Route Distance & ETA (Photon + OSRM) ---------- */
  C.register({
    id: 'osm_route',
    category: 'family',
    origins: ['https://photon.komoot.io', 'https://router.project-osrm.org'],
    dataSent: 'citta di partenza e arrivo',
    ttlMs: 1800000,
    priority: 75,
    match: function (text) {
      var m = text.match(/^(?:distanza|percorso|route)\s+(.{2,40}?)\s*(?:->|\ba\b|\bto\b)\s*(.{2,40})[?!.]*$/i);
      if (!m) return null;
      return { params: { from: m[1].trim(), to: m[2].trim() }, label: 'Percorso ' + m[1].trim() + ' -> ' + m[2].trim() };
    },
    run: async function (params, rt) {
      var g1 = await rt.getJson('https://photon.komoot.io/api/?q=' + encodeURIComponent(params.from) + '&limit=1');
      var g2 = await rt.getJson('https://photon.komoot.io/api/?q=' + encodeURIComponent(params.to) + '&limit=1');
      if (!g1.data || !g1.data.features || !g1.data.features.length || !g2.data || !g2.data.features || !g2.data.features.length) return null;
      var c1 = g1.data.features[0].geometry.coordinates, c2 = g2.data.features[0].geometry.coordinates;
      var rUrl = 'https://router.project-osrm.org/route/v1/driving/' + c1[0] + ',' + c1[1] + ';' + c2[0] + ',' + c2[1] + '?overview=false';
      var r = await rt.getJson(rUrl);
      if (!r.data || !Array.isArray(r.data.routes) || !r.data.routes.length) return null;
      return {
        fromName: g1.data.features[0].properties.name || params.from,
        toName: g2.data.features[0].properties.name || params.to,
        route: r.data.routes[0],
        origin: r.origin, origins: [g1.origin, r.origin], cached: r.cached, latencyMs: g1.latencyMs + g2.latencyMs + r.latencyMs, fetchedAt: r.fetchedAt,
      };
    },
    render: function (res) {
      var km = (res.route.distance / 1000).toFixed(1);
      var mins = Math.round(res.route.duration / 60);
      var dur = mins >= 60 ? (Math.floor(mins / 60) + ' h ' + (mins % 60) + ' min') : (mins + ' min');
      var md = '**Percorso auto: ' + res.fromName + ' -> ' + res.toName + '** (OSRM / OSM):\n\n- **Distanza:** `' + km + ' km`\n- **Tempo stimato:** `' + dur + '`';
      return {
        kind: 'live_route',
        label: km + ' km · ' + dur,
        answer: md,
        card: { type: 'geo_card', kicker: 'PERCORSO AUTO · OSRM', title: res.fromName + ' -> ' + res.toName, subtitle: 'Stima stradale OpenStreetMap (senza traffico live)', distanceKm: km, durationMin: dur },
        suggest: [
          { label: 'Meteo ' + res.toName, q: 'meteo ' + res.toName, accent: true },
          { label: 'Mappa ' + res.toName, q: 'mappa ' + res.toName },
          { label: 'Stato rete (/online)', q: '/online' },
        ],
      };
    },
  });

  /* ---------- A4. OpenFoodFacts EAN Product Inspector ---------- */
  C.register({
    id: 'food_ean',
    category: 'family',
    origins: ['https://world.openfoodfacts.org'],
    dataSent: 'codice a barre EAN',
    ttlMs: 3600000,
    priority: 77,
    match: function (text) {
      var m = text.match(/^(?:ean|prodotto|barcode)\s+(\d{8,14})\s*[?!.]*$/i);
      if (!m) return null;
      return { params: { ean: m[1] }, label: 'EAN ' + m[1] };
    },
    run: async function (params, rt) {
      var url = 'https://world.openfoodfacts.org/api/v2/product/' + encodeURIComponent(params.ean) + '.json?fields=product_name,brands,nutriscore_grade,nova_group,allergens_tags,quantity';
      var res = await rt.getJson(url);
      if (!res.data || res.data.status !== 1 || !res.data.product) return null;
      return { prod: res.data.product, origin: res.origin, cached: res.cached, latencyMs: res.latencyMs, fetchedAt: res.fetchedAt };
    },
    render: function (res, params) {
      var p = res.prod;
      var ns = (p.nutriscore_grade || 'n/d').toUpperCase();
      var nova = p.nova_group ? ('NOVA ' + p.nova_group) : 'n/d';
      var allg = Array.isArray(p.allergens_tags) && p.allergens_tags.length
        ? p.allergens_tags.map(function (a) { return a.replace(/^[a-z]{2}:/, ''); }).slice(0, 5).join(', ')
        : 'nessuno dichiarato';
      var title = p.product_name || ('Prodotto ' + params.ean);
      var md = '**' + title + '** (' + (p.brands || 'OpenFoodFacts') + '):\n\n' +
        '- **EAN:** `' + params.ean + '` · **Formato:** `' + (p.quantity || 'n/d') + '`\n' +
        '- **Nutri-Score:** `' + ns + '` · **Gruppo:** `' + nova + '`\n' +
        '- **Allergeni:** ' + allg;
      return {
        kind: 'live_ean',
        label: title + ' (Nutri-Score ' + ns + ')',
        answer: md,
        card: {
          type: 'kv_card', kicker: 'OPENFOODFACTS · EAN', badge: 'Nutri-Score ' + ns, icon: 'pkg',
          title: title, subtitle: (p.brands || '') + (p.quantity ? ' · ' + p.quantity : ''),
          rows: [
            { k: 'Codice EAN', v: params.ean },
            { k: 'Nutri-Score / NOVA', v: ns + ' · ' + nova, accent: true },
            { k: 'Allergeni', v: allg },
          ],
        },
        suggest: [
          { label: 'Stato rete (/online)', q: '/online' },
          { label: 'Tool offline (/tools)', q: '/tools' },
          'cos-e-un-air-gap',
        ],
      };
    },
  });

  /* ---------- B1. OSV.dev Vulnerability Lookup (POST JSON) ---------- */
  var OSV_ECO = { npm: 'npm', pypi: 'PyPI', python: 'PyPI', go: 'Go', crates: 'crates.io', cargo: 'crates.io', rust: 'crates.io', debian: 'Debian' };

  C.register({
    id: 'osv_cve',
    category: 'security',
    origins: ['https://api.osv.dev'],
    dataSent: 'ecosistema, nome pacchetto e versione',
    ttlMs: 600000,
    priority: 81,
    match: function (text) {
      var m = text.match(/^osv\s+(npm|pypi|python|go|crates|cargo|rust|debian)\s+([@a-zA-Z0-9_./-]+)(?:\s+([0-9][0-9a-zA-Z._+-]*))?\s*[?!.]*$/i);
      if (!m) return null;
      return { params: { eco: OSV_ECO[m[1].toLowerCase()], pkg: m[2], version: m[3] || '' }, label: 'OSV ' + m[2] + (m[3] ? '@' + m[3] : '') };
    },
    run: async function (params, rt) {
      var body = { package: { name: params.pkg, ecosystem: params.eco } };
      if (params.version) body.version = params.version;
      var res = await rt.postJson('https://api.osv.dev/v1/query', body);
      return { vulns: (res.data && Array.isArray(res.data.vulns)) ? res.data.vulns : [], origin: res.origin, cached: res.cached, latencyMs: res.latencyMs, fetchedAt: res.fetchedAt };
    },
    render: function (res, params) {
      var vs = res.vulns;
      if (!vs.length) {
        var cleanMd = '**OSV.dev:** nessuna vulnerabilita nota per `' + params.eco + ':' + params.pkg + (params.version ? '@' + params.version : '') + '`.';
        return {
          kind: 'live_osv', label: 'OSV: 0 vulnerabilita', answer: cleanMd,
          card: {
            type: 'kv_card', kicker: 'OSV.DEV · VULNERABILITY CHECK', badge: '0 CVE', icon: 'shieldOk',
            title: params.pkg + (params.version ? ' ' + params.version : ''), subtitle: 'Ecosistema ' + params.eco,
            rows: [{ k: 'Esito', v: 'Nessuna vulnerabilita nota in OSV.dev', accent: true }],
          },
          suggest: [
            { label: 'Deps & Licenze (' + params.pkg + ')', q: 'deps ' + params.eco.toLowerCase().replace('.io', '') + ' ' + params.pkg },
            'cos-e-la-supply-chain-security',
            'supply-chain-npm-pip-lockfile-hash-pinning',
          ],
        };
      }
      var items = vs.slice(0, 5).map(function (v) {
        return {
          id: v.id,
          severity: 'high',
          product: params.pkg + (params.version ? '@' + params.version : ''),
          summary: v.summary || v.details || 'Advisory OSV',
          action: 'Aggiorna a una versione non vulnerabile (vedi OSV.dev/' + v.id + ')',
        };
      });
      var md = '**OSV.dev (`' + params.eco + ':' + params.pkg + (params.version ? '@' + params.version : '') + '`):** `' + vs.length + '` vulnerabilita trovate:\n\n' +
        items.map(function (x) { return '- **' + x.id + '**: ' + x.summary; }).join('\n');
      var dynChips = [];
      for (var vi = 0; vi < vs.length && dynChips.length < 2; vi++) {
        var cveId = /^CVE-\d{4}-\d{4,7}$/i.test(vs[vi].id)
          ? vs[vi].id.toUpperCase()
          : (Array.isArray(vs[vi].aliases) ? (vs[vi].aliases.find(function (a) { return /^CVE-\d{4}-\d{4,7}$/i.test(a); }) || '').toUpperCase() : '');
        if (cveId) dynChips.push({ label: 'EPSS ' + cveId, q: 'epss ' + cveId, accent: dynChips.length === 0 });
      }
      dynChips.push('supply-chain-npm-pip-lockfile-hash-pinning');
      return {
        kind: 'live_osv',
        label: 'OSV: ' + vs.length + ' vulnerabilita',
        answer: md,
        card: { type: 'advisory_card', kicker: 'OSV.DEV · ' + vs.length + ' VULNERABILITÀ', date: new Date().toISOString().slice(0, 10), source: params.eco, items: items },
        suggest: dynChips,
      };
    },
  });

  /* ---------- B2. EPSS Exploit Probability (FIRST.org) ---------- */
  C.register({
    id: 'epss_score',
    category: 'security',
    origins: ['https://api.first.org'],
    dataSent: 'identificativo CVE',
    ttlMs: 3600000,
    priority: 81,
    match: function (text) {
      var m = text.match(/^epss\s+(CVE-\d{4}-\d{4,7})\s*[?!.]*$/i);
      if (!m) return null;
      return { params: { cve: m[1].toUpperCase() }, label: 'EPSS ' + m[1].toUpperCase() };
    },
    run: async function (params, rt) {
      var res = await rt.getJson('https://api.first.org/data/v1/epss?cve=' + encodeURIComponent(params.cve));
      if (!res.data || !Array.isArray(res.data.data) || !res.data.data.length) return null;
      return { row: res.data.data[0], origin: res.origin, cached: res.cached, latencyMs: res.latencyMs, fetchedAt: res.fetchedAt };
    },
    render: function (res, params) {
      var r = res.row;
      var prob = (parseFloat(r.epss) * 100).toFixed(2) + '%';
      var pct = (parseFloat(r.percentile) * 100).toFixed(1) + ' percentile';
      var md = '**EPSS `' + params.cve + '`** (FIRST.org · `' + r.date + '`):\n\n- **Probabilita exploit (30gg):** **' + prob + '**\n- **Ranking:** ' + pct;
      return {
        kind: 'live_epss', label: params.cve + ': EPSS ' + prob, answer: md,
        card: {
          type: 'kv_card', kicker: 'EPSS · FIRST.ORG', badge: prob, icon: 'shield',
          accentColor: parseFloat(r.epss) >= 0.2 ? 'var(--sem-sec)' : 'var(--accent)',
          title: params.cve, subtitle: 'Probabilita di sfruttamento attivo nei prossimi 30 giorni',
          rows: [
            { k: 'Probabilita EPSS', v: prob, accent: true },
            { k: 'Percentile globale', v: pct },
            { k: 'Data modello', v: r.date || 'n/d' },
          ],
        },
        suggest: ['cos-e-una-cve-e-il-cvss', 'gestione-delle-vulnerabilita-piattaforme'],
      };
    },
  });

  /* ---------- B3. RDAP Modern WHOIS (rdap.org) ---------- */
  var RDAP_TLD_BASE = {
    com: 'https://rdap.verisign.com/com/v1/domain/',
    net: 'https://rdap.verisign.com/net/v1/domain/',
    org: 'https://rdap.publicinterestregistry.org/rdap/domain/',
    io: 'https://rdap.identitydigital.services/rdap/domain/',
    info: 'https://rdap.identitydigital.services/rdap/domain/',
    pro: 'https://rdap.identitydigital.services/rdap/domain/',
    sh: 'https://rdap.identitydigital.services/rdap/domain/',
    dev: 'https://pubapi.registry.google/rdap/domain/',
    app: 'https://pubapi.registry.google/rdap/domain/',
    page: 'https://pubapi.registry.google/rdap/domain/',
    new: 'https://pubapi.registry.google/rdap/domain/',
  };

  C.register({
    id: 'rdap_lookup',
    category: 'network',
    origins: [
      'https://rdap.verisign.com',
      'https://rdap.publicinterestregistry.org',
      'https://rdap.identitydigital.services',
      'https://pubapi.registry.google',
      'https://rdap.db.ripe.net',
      'https://rdap.arin.net',
      'https://rdap.apnic.net',
    ],
    dataSent: 'dominio o indirizzo IP',
    ttlMs: 1800000,
    priority: 77,
    match: function (text) {
      var m = text.match(/^(?:rdap|whois)\s+([a-z0-9.-]{3,120})\s*[?!.]*$/i);
      if (!m || m[1].indexOf('.') === -1) return null;
      var target = m[1].toLowerCase().replace(/\.$/, '');
      var isIp = /^\d{1,3}(?:\.\d{1,3}){3}$/.test(target);
      return { params: { target: target, isIp: isIp }, label: 'RDAP ' + target };
    },
    run: async function (params, rt) {
      if (params.isIp) {
        var ipRes = await rt.getJson('https://rdap.db.ripe.net/ip/' + encodeURIComponent(params.target));
        return { unsupported: false, rdap: ipRes.data, origin: ipRes.origin, cached: ipRes.cached, latencyMs: ipRes.latencyMs, fetchedAt: ipRes.fetchedAt };
      }
      var tld = params.target.split('.').pop();
      var base = RDAP_TLD_BASE[tld];
      if (!base) {
        return { unsupported: true, tld: tld, origin: 'local-registry-map', cached: true, latencyMs: 0, fetchedAt: new Date().toISOString() };
      }
      var res = await rt.getJson(base + encodeURIComponent(params.target));
      return { unsupported: false, rdap: res.data, origin: res.origin, cached: res.cached, latencyMs: res.latencyMs, fetchedAt: res.fetchedAt };
    },
    render: function (res, params) {
      if (res.unsupported) {
        var mdU = '**RDAP `.' + res.tld + '` non disponibile via browser CORS:** il registro autoritativo per `.' + res.tld + '` non espone un endpoint RDAP pubblico compatibile con CSP/CORS senza proxy.\n\n' +
          '- **TLD supportati direttamente (HTTP 200, 0 redirect):** `.com`, `.net`, `.org`, `.io`, `.info`, `.pro`, `.sh`, `.dev`, `.app`, `.page`, `.new` e tutti gli IPv4.\n' +
          '- **Alternativa immediata:** usa `dns audit ' + params.target + '` o `crt ' + params.target + '`.';
        return {
          kind: 'live_rdap', label: 'RDAP .' + res.tld + ' non CORS', answer: mdU,
          card: {
            type: 'kv_card', kicker: 'RDAP · RFC 9083', badge: '.' + res.tld.toUpperCase(), icon: 'globe',
            title: params.target, subtitle: 'Registro TLD senza endpoint RDAP CORS pubblico',
            rows: [
              { k: 'Stato RDAP browser', v: 'Non esposto dal registro .' + res.tld, accent: true },
              { k: 'TLD diretti', v: '.com .net .org .io .dev .app + IPv4' },
            ],
          },
          suggest: [
            { label: 'DNS Audit ' + params.target, q: 'dns audit ' + params.target, accent: true },
            { label: 'CT Log crt.sh', q: 'crt ' + params.target },
            'tipi-di-record-dns',
          ],
        };
      }
      var d = res.rdap || {};
      var evs = Array.isArray(d.events) ? d.events : [];
      var findEv = function (act) { var e = evs.find(function (x) { return x.eventAction === act; }); return e && e.eventDate ? e.eventDate.slice(0, 10) : 'n/d'; };
      var nss = Array.isArray(d.nameservers) ? d.nameservers.map(function (n) { return n.ldhName; }).filter(Boolean).slice(0, 3).join(', ') : '';
      var st = Array.isArray(d.status) ? d.status.slice(0, 3).join(', ') : 'n/d';
      var rows = params.isIp
        ? [
            { k: 'Nome / Handle', v: (d.name || d.handle || 'n/d') },
            { k: 'Range', v: (d.startAddress || '') + ' - ' + (d.endAddress || '') },
            { k: 'Paese', v: d.country || 'n/d' },
          ]
        : [
            { k: 'Scadenza', v: findEv('expiration'), accent: true },
            { k: 'Registrazione', v: findEv('registration') },
            { k: 'Stato', v: st },
            { k: 'Nameserver', v: nss || 'n/d' },
          ];
      var md = '**RDAP `' + params.target + '`** (RFC 9083):\n\n' + rows.map(function (r) { return '- **' + r.k + ':** `' + r.v + '`'; }).join('\n');
      return {
        kind: 'live_rdap', label: 'RDAP ' + params.target, answer: md,
        card: { type: 'kv_card', kicker: 'RDAP · RFC 9083', badge: params.isIp ? 'IP' : 'DOMAIN', icon: 'globe', title: params.target, subtitle: d.handle || 'Registro autoritativo', rows: rows },
        suggest: params.isIp
          ? [{ label: 'BGP & RPKI ' + params.target, q: 'bgp ' + params.target, accent: true }, 'bgp-hijacking-e-rpki', 'proteggere-origine-dietro-cloudflare']
          : [{ label: 'DNS Audit ' + params.target, q: 'dns audit ' + params.target, accent: true }, { label: 'CT Log crt.sh', q: 'crt ' + params.target }, 'tipi-di-record-dns', 'cos-e-dnssec'],
      };
    },
  });

  /* ---------- B4. Certificate Transparency (crt.sh) ---------- */
  C.register({
    id: 'crt_sh',
    category: 'security',
    origins: ['https://crt.sh'],
    dataSent: 'nome dominio',
    ttlMs: 1800000,
    priority: 76,
    match: function (text) {
      var m = text.match(/^(?:crt|crt\.sh|certificati)\s+([a-z0-9.-]+\.[a-z]{2,})\s*[?!.]*$/i);
      if (!m) return null;
      return { params: { domain: m[1].toLowerCase() }, label: 'CT log ' + m[1].toLowerCase() };
    },
    run: async function (params, rt) {
      var res = await rt.getJson('https://crt.sh/?q=' + encodeURIComponent(params.domain) + '&output=json', { timeoutMs: 8000 });
      if (!Array.isArray(res.data) || !res.data.length) return null;
      return { certs: res.data.slice(0, 5), total: res.data.length, origin: res.origin, cached: res.cached, latencyMs: res.latencyMs, fetchedAt: res.fetchedAt };
    },
    render: function (res, params) {
      var rows = res.certs.map(function (c) {
        var ca = (c.issuer_name || '').match(/O=([^,]+)/);
        return { k: (c.not_before || '').slice(0, 10) + ' -> ' + (c.not_after || '').slice(0, 10), v: (c.common_name || params.domain) + (ca ? ' · ' + ca[1] : '') };
      });
      var md = '**Certificate Transparency `' + params.domain + '`** (`crt.sh`, `' + res.total + '` voci):\n\n' + rows.map(function (r) { return '- `' + r.k + '`: ' + r.v; }).join('\n');
      return {
        kind: 'live_crt', label: 'crt.sh ' + params.domain + ' (' + res.total + ')', answer: md,
        card: { type: 'kv_card', kicker: 'CERTIFICATE TRANSPARENCY · CRT.SH', badge: res.total + ' cert', icon: 'shieldOk', title: params.domain, subtitle: 'Ultimi certificati registrati nei CT log', rows: rows },
        suggest: [
          { label: 'HSTS Preload ' + params.domain, q: 'hsts ' + params.domain, accent: true },
          'cos-e-certmate-gestione-certificati-tls',
          'come-funziona-lets-encrypt-acme',
        ],
      };
    },
  });

  /* ---------- B5. Package & Release Tracker (GitHub / npm / PyPI / Homebrew / crates.io) ---------- */
  C.register({
    id: 'pkg_latest',
    category: 'dev',
    origins: ['https://api.github.com', 'https://registry.npmjs.org', 'https://pypi.org', 'https://formulae.brew.sh', 'https://crates.io', 'https://proxy.golang.org'],
    dataSent: 'nome pacchetto o repository',
    ttlMs: 1800000,
    priority: 76,
    match: function (text) {
      var mGh = text.match(/^(?:release|github\s+release)\s+([a-zA-Z0-9_.-]+\/[a-zA-Z0-9_.-]+)\s*[?!.]*$/i);
      if (mGh) return { params: { kind: 'gh', target: mGh[1] }, label: 'Release ' + mGh[1] };
      var mNpm = text.match(/^npm\s+([@a-zA-Z0-9_./-]+)\s*[?!.]*$/i);
      if (mNpm) return { params: { kind: 'npm', target: mNpm[1] }, label: 'npm ' + mNpm[1] };
      var mPy = text.match(/^pypi\s+([a-zA-Z0-9_.-]+)\s*[?!.]*$/i);
      if (mPy) return { params: { kind: 'pypi', target: mPy[1] }, label: 'PyPI ' + mPy[1] };
      var mBrew = text.match(/^brew\s+([a-zA-Z0-9_@.-]+)\s*[?!.]*$/i);
      if (mBrew) return { params: { kind: 'brew', target: mBrew[1].toLowerCase() }, label: 'Homebrew ' + mBrew[1].toLowerCase() };
      var mCr = text.match(/^(?:crate|crates|cargo)\s+([a-zA-Z0-9_-]+)\s*[?!.]*$/i);
      if (mCr) return { params: { kind: 'crates', target: mCr[1].toLowerCase() }, label: 'crates.io ' + mCr[1].toLowerCase() };
      var mGo = text.match(/^go\s+([a-zA-Z0-9._-]+(?:\/[a-zA-Z0-9._-]+)+)\s*[?!.]*$/i);
      if (mGo) return { params: { kind: 'go', target: mGo[1] }, label: 'Go module ' + mGo[1] };
      return null;
    },
    run: async function (params, rt) {
      var url;
      if (params.kind === 'gh') {
        url = 'https://api.github.com/repos/' + params.target + '/releases/latest';
      } else if (params.kind === 'npm') {
        url = 'https://registry.npmjs.org/' + encodeURIComponent(params.target) + '/latest';
      } else if (params.kind === 'brew') {
        url = 'https://formulae.brew.sh/api/formula/' + encodeURIComponent(params.target) + '.json';
      } else if (params.kind === 'crates') {
        url = 'https://crates.io/api/v1/crates/' + encodeURIComponent(params.target);
      } else if (params.kind === 'go') {
        var encGo = params.target.replace(/[A-Z]/g, function (c) { return '!' + c.toLowerCase(); });
        url = 'https://proxy.golang.org/' + encGo + '/@latest';
      } else {
        url = 'https://pypi.org/pypi/' + encodeURIComponent(params.target) + '/json';
      }
      var res = await rt.getJson(url);
      return { data: res.data, origin: res.origin, cached: res.cached, latencyMs: res.latencyMs, fetchedAt: res.fetchedAt };
    },
    render: function (res, params) {
      var d = res.data || {};
      var ver, sub, rows;
      if (params.kind === 'gh') {
        ver = d.tag_name || 'n/d';
        sub = d.name || 'GitHub Latest Release';
        rows = [
          { k: 'Versione', v: ver, accent: true },
          { k: 'Pubblicata', v: (d.published_at || '').slice(0, 10) || 'n/d' },
          { k: 'URL', v: d.html_url || 'n/d' },
        ];
      } else if (params.kind === 'npm') {
        ver = d.version || 'n/d';
        sub = d.description || 'npm package';
        rows = [
          { k: 'Ultima versione', v: ver, accent: true },
          { k: 'Licenza', v: typeof d.license === 'string' ? d.license : 'n/d' },
          { k: 'Dipendenze', v: String(d.dependencies ? Object.keys(d.dependencies).length : 0) },
        ];
      } else if (params.kind === 'brew') {
        ver = (d.versions && d.versions.stable) || 'n/d';
        sub = d.desc || 'Homebrew formula';
        rows = [
          { k: 'Versione stabile', v: ver, accent: true },
          { k: 'Licenza', v: d.license || 'n/d' },
          { k: 'Dipendenze', v: Array.isArray(d.dependencies) ? String(d.dependencies.length) : '0' },
        ];
      } else if (params.kind === 'crates') {
        var cr = d.crate || {};
        ver = cr.max_stable_version || cr.max_version || 'n/d';
        sub = cr.description || 'Rust crate';
        rows = [
          { k: 'Versione stabile', v: ver, accent: true },
          { k: 'Download totali', v: cr.downloads != null ? cr.downloads.toLocaleString('it-IT') : 'n/d' },
          { k: 'Repository', v: cr.repository || 'n/d' },
        ];
      } else if (params.kind === 'go') {
        ver = d.Version || 'n/d';
        sub = 'Go Module Proxy (proxy.golang.org)';
        rows = [
          { k: 'Ultima versione', v: ver, accent: true },
          { k: 'Pubblicata', v: (d.Time || '').slice(0, 10) || 'n/d' },
          { k: 'Origin VCS', v: (d.Origin && d.Origin.URL) ? d.Origin.URL : 'https://pkg.go.dev/' + params.target },
        ];
      } else {
        var inf = d.info || {};
        ver = inf.version || 'n/d';
        sub = inf.summary || 'PyPI package';
        rows = [
          { k: 'Ultima versione', v: ver, accent: true },
          { k: 'Python richiesto', v: inf.requires_python || 'n/d' },
          { k: 'Licenza', v: (inf.license || 'n/d').slice(0, 40) },
        ];
      }
      var md = '**' + params.target + '** (`' + ver + '`):\n\n' + rows.map(function (r) { return '- **' + r.k + ':** `' + r.v + '`'; }).join('\n');
      var pkgChips = params.kind === 'gh'
        ? [{ label: 'Repo Health ' + params.target, q: 'repo ' + params.target, accent: true }, 'progetti-open-source-fabrizio-salmi']
        : (params.kind === 'npm' || params.kind === 'pypi' || params.kind === 'crates' || params.kind === 'go'
          ? [{ label: 'Deps & Licenze', q: 'deps ' + (params.kind === 'crates' ? 'cargo' : params.kind) + ' ' + params.target, accent: true }, 'cos-e-la-supply-chain-security']
          : ['cos-e-la-supply-chain-security', 'aggiornamenti-meglio-subito-o-aspettare']);
      return {
        kind: 'live_pkg', label: params.target + ' ' + ver, answer: md,
        card: { type: 'kv_card', kicker: 'PACKAGE · ' + params.kind.toUpperCase(), badge: ver, icon: 'pkg', title: params.target, subtitle: sub, rows: rows },
        suggest: pkgChips,
      };
    },
  });

  /* ---------- B6. EndOfLife.date Live Lookup ---------- */
  C.register({
    id: 'eol_live',
    category: 'infra',
    origins: ['https://endoflife.date'],
    dataSent: 'nome prodotto',
    ttlMs: 3600000,
    priority: 76,
    match: function (text) {
      var m = text.match(/^eol\s+live\s+([a-z0-9-]+)\s*[?!.]*$/i);
      if (!m) return null;
      return { params: { product: m[1].toLowerCase() }, label: 'EOL live: ' + m[1].toLowerCase() };
    },
    run: async function (params, rt) {
      var res = await rt.getJson('https://endoflife.date/api/' + encodeURIComponent(params.product) + '.json');
      if (!Array.isArray(res.data) || !res.data.length) return null;
      return { cycles: res.data.slice(0, 5), origin: res.origin, cached: res.cached, latencyMs: res.latencyMs, fetchedAt: res.fetchedAt };
    },
    render: function (res, params) {
      var rows = res.cycles.map(function (c) {
        return { k: params.product + ' ' + c.cycle + (c.lts ? ' (LTS)' : ''), v: 'EOL: ' + String(c.eol) + (c.latest ? ' · latest ' + c.latest : '') };
      });
      var md = '**EndOfLife.date live: `' + params.product + '`**\n\n' + rows.map(function (r) { return '- **' + r.k + ':** ' + r.v; }).join('\n');
      return {
        kind: 'live_eol', label: 'EOL live ' + params.product, answer: md,
        card: { type: 'kv_card', kicker: 'ENDOFLIFE.DATE · LIVE', badge: res.cycles.length + ' cicli', icon: 'calendar', title: params.product, subtitle: 'Cicli di rilascio e date EOL ufficiali', rows: rows },
        suggest: [
          { label: 'EOL Airlock offline', q: 'eol ' + params.product, accent: true },
          'aggiornamenti-meglio-subito-o-aspettare',
          'cos-e-proxmox-ve',
        ],
      };
    },
  });

  /* ---------- B7. IETF RFC Technical Summary ---------- */
  C.register({
    id: 'rfc_lookup',
    category: 'reference',
    origins: ['https://datatracker.ietf.org'],
    dataSent: 'numero RFC',
    ttlMs: 86400000,
    priority: 77,
    match: function (text) {
      var m = text.match(/^rfc\s*(\d{1,5})\s*[?!.]*$/i);
      if (!m) return null;
      return { params: { num: m[1] }, label: 'RFC ' + m[1] };
    },
    run: async function (params, rt) {
      var res = await rt.getJson('https://datatracker.ietf.org/api/v1/doc/document/rfc' + encodeURIComponent(params.num) + '/?format=json');
      if (!res.data || !res.data.title) return null;
      return { doc: res.data, origin: res.origin, cached: res.cached, latencyMs: res.latencyMs, fetchedAt: res.fetchedAt };
    },
    render: function (res, params) {
      var d = res.doc;
      var url = 'https://www.rfc-editor.org/rfc/rfc' + params.num;
      var desc = 'IETF RFC ' + params.num + (d.time ? ' · ' + String(d.time).slice(0, 10) : '') + (d.pages ? ' · ' + d.pages + ' pagine' : '');
      var md = '**RFC ' + params.num + ': ' + d.title + '**\n\n' + (d.abstract || 'Nessun abstract disponibile.') + '\n\nFonte: [' + url + '](' + url + ')';
      return {
        kind: 'live_rfc', label: 'RFC ' + params.num, answer: md,
        card: { type: 'reference_card', kicker: 'IETF DATATRACKER · RFC ' + params.num, host: 'datatracker.ietf.org', title: d.title, description: desc, extract: d.abstract || '', url: url },
        suggest: [
          'differenza-http-https-tls',
          'cos-e-doh-dns-over-https',
        ],
      };
    },
  });

  /* ---------- B8. Live Infrastructure Status (14 verified Statuspage providers + status all) ---------- */
  var STATUS_URLS = {
    cloudflare: { name: 'Cloudflare', url: 'https://www.cloudflarestatus.com/api/v2/status.json' },
    github: { name: 'GitHub', url: 'https://www.githubstatus.com/api/v2/status.json' },
    npm: { name: 'npm Registry', url: 'https://status.npmjs.org/api/v2/status.json' },
    pypi: { name: 'PyPI / Python', url: 'https://status.python.org/api/v2/status.json' },
    docker: { name: 'Docker Hub', url: 'https://www.dockerstatus.com/api/v2/status.json' },
    tailscale: { name: 'Tailscale', url: 'https://status.tailscale.com/api/v2/status.json' },
    vercel: { name: 'Vercel', url: 'https://www.vercel-status.com/api/v2/status.json' },
    netlify: { name: 'Netlify', url: 'https://www.netlifystatus.com/api/v2/status.json' },
    digitalocean: { name: 'DigitalOcean', url: 'https://status.digitalocean.com/api/v2/status.json' },
    fastly: { name: 'Fastly CDN', url: 'https://www.fastlystatus.com/api/v2/status.json' },
    openai: { name: 'OpenAI', url: 'https://status.openai.com/api/v2/status.json' },
    anthropic: { name: 'Anthropic', url: 'https://status.anthropic.com/api/v2/status.json' },
    discord: { name: 'Discord', url: 'https://discordstatus.com/api/v2/status.json' },
    atlassian: { name: 'Atlassian', url: 'https://status.atlassian.com/api/v2/status.json' },
  };
  var STATUS_CORE = ['cloudflare', 'github', 'npm', 'pypi', 'docker', 'tailscale'];

  C.register({
    id: 'status_live',
    category: 'infra',
    origins: [
      'https://www.cloudflarestatus.com', 'https://www.githubstatus.com',
      'https://status.npmjs.org', 'https://status.python.org',
      'https://www.dockerstatus.com', 'https://status.tailscale.com',
      'https://www.vercel-status.com', 'https://www.netlifystatus.com',
      'https://status.digitalocean.com', 'https://www.fastlystatus.com',
      'https://status.openai.com', 'https://status.anthropic.com',
      'https://discordstatus.com', 'https://status.atlassian.com',
    ],
    dataSent: 'nessun parametro utente (GET statico status.json)',
    ttlMs: 120000,
    priority: 77,
    match: function (text) {
      var mAll = text.match(/^(?:status|stato)\s+(?:all|tutti|infra|servizi)\s*[?!.]*$/i);
      if (mAll) return { params: { provider: 'all' }, label: 'Status infra (6 core)' };
      var m = text.match(/^(?:status|stato)\s+([a-z0-9-]+)\s*[?!.]*$/i);
      if (!m) return null;
      var key = m[1].toLowerCase();
      if (!STATUS_URLS[key]) return null;
      return { params: { provider: key }, label: 'Status ' + STATUS_URLS[key].name };
    },
    run: async function (params, rt) {
      if (params.provider === 'all') {
        var settled = await Promise.all(STATUS_CORE.map(async function (k) {
          var t = STATUS_URLS[k];
          try {
            var r = await rt.getJson(t.url);
            var ind = r.data && r.data.status ? r.data.status.indicator : 'unknown';
            var desc = r.data && r.data.status ? r.data.status.description : 'n/d';
            return { name: t.name, status: ind === 'none' ? 'operational' : 'degraded', latency_ms: r.latencyMs, note: desc, origin: r.origin, cached: r.cached };
          } catch (_) {
            return { name: t.name, status: 'outage', note: 'Non raggiungibile', origin: t.url, cached: false };
          }
        }));
        return {
          multi: true,
          services: settled,
          origin: 'multi',
          origins: settled.map(function (x) { return x.origin; }),
          cached: settled.every(function (x) { return x.cached; }),
          latencyMs: Math.max.apply(null, settled.map(function (x) { return x.latency_ms || 0; })),
          fetchedAt: new Date().toISOString(),
        };
      }
      var target = STATUS_URLS[params.provider];
      var res = await rt.getJson(target.url);
      if (!res.data || !res.data.status) return null;
      return { multi: false, target: target, payload: res.data, origin: res.origin, cached: res.cached, latencyMs: res.latencyMs, fetchedAt: res.fetchedAt };
    },
    render: function (res) {
      if (res.multi) {
        var okN = res.services.filter(function (s) { return s.status === 'operational'; }).length;
        var cfDeg = res.services.some(function (s) { return s.name === 'Cloudflare' && s.status !== 'operational'; });
        var mdAll = '**Stato Infrastruttura Core (' + okN + '/' + res.services.length + ' operativi):**\n\n' +
          res.services.map(function (s) {
            var host = String(s.origin || '').replace(/^https?:\/\//, '').replace(/\/.*$/, '');
            return '- **' + s.name + ':** ' + s.note + (s.latency_ms != null ? ' (`' + s.latency_ms + 'ms` · `' + host + '`)' : '');
          }).join('\n');
        var stChips = [];
        if (cfDeg) stChips.push({ label: 'DNS Audit cloudflare.com', q: 'dns audit cloudflare.com', accent: true });
        else stChips.push({ label: 'Stato Vercel', q: 'status vercel', accent: true });
        stChips.push('errore-525-cloudflare-ssl-handshake-failed-risoluzione', 'cos-e-una-cdn', { label: 'Tool offline (/tools)', q: '/tools' });
        return {
          kind: 'live_status', label: 'Status infra: ' + okN + '/' + res.services.length + ' OK', answer: mdAll,
          card: { type: 'status_card', kicker: 'STATO INFRASTRUTTURA · LIVE', checkedAt: new Date().toISOString().slice(11, 16) + ' UTC', services: res.services },
          suggest: stChips,
        };
      }
      var st = res.payload.status;
      var isOp = st.indicator === 'none';
      var svcs = [{ name: res.target.name, status: isOp ? 'operational' : 'degraded', latency_ms: res.latencyMs, note: st.description }];
      var md = '**Stato ' + res.target.name + ':** ' + st.description + ' (`' + st.indicator + '`)';
      return {
        kind: 'live_status', label: res.target.name + ': ' + st.description, answer: md,
        card: { type: 'status_card', kicker: 'STATUSPAGE · LIVE', checkedAt: new Date().toISOString().slice(11, 16) + ' UTC', services: svcs },
        suggest: [
          { label: 'Stato 6 infra core (status all)', q: 'status all', accent: true },
          'errore-525-cloudflare-ssl-handshake-failed-risoluzione',
          'cos-e-una-cdn',
        ],
      };
    },
  });
})(typeof self !== 'undefined' ? self : this);
