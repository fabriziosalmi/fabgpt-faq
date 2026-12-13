/* FabGPT-FAQ: Browser-Pure Live Connector Runtime & Airlock 1-Shot Sync (tools_src/06-connectors.js).
 * Strict 3-mode contract built on top of 05-airlock.js:
 *   1. AIRGAP    (default): 0 bytes egress. Connectors still match synchronously to show transparent consent.
 *   2. AIRLOCK   (1-shot):  single GET to verified snapshot -> SHA-256 check -> localStorage -> back to AIRGAP.
 *   3. CONNECTED (opt-in):  explicit user consent (1-shot or session) -> browser-pure CORS-native fetch only,
 *                           fail-closed origin allowlist, pre-egress secret scanner, TTL cache, AbortController.
 * Zero external dependencies. Every render()/fallback() is pure so CI tests run 100% offline.
 */
(function (root) {
  'use strict';
  var FT = (typeof module === 'object' && module.exports) ? module.exports : root.FabTools;
  if (!FT) return;

  var SESSION_KEY = 'fabgpt_connected_session_v1';
  var DEFAULT_TIMEOUT_MS = 6000;
  var DEFAULT_TTL_MS = 300000;
  var MAX_CACHE_ENTRIES = 64;

  var CONNECTORS = [];
  var CACHE = Object.create(null);
  var sessionConnected = false;

  // Restore session-scoped opt-in only (fresh tab/browser always boots in AIRGAP)
  try {
    if (typeof sessionStorage !== 'undefined') {
      sessionConnected = sessionStorage.getItem(SESSION_KEY) === '1';
    }
  } catch (_) {}

  function setConnected(enabled) {
    sessionConnected = !!enabled;
    try {
      if (typeof sessionStorage !== 'undefined') {
        if (sessionConnected) sessionStorage.setItem(SESSION_KEY, '1');
        else sessionStorage.removeItem(SESSION_KEY);
      }
    } catch (_) {}
    return getMode();
  }

  function getMode() {
    return sessionConnected ? 'connected' : 'airgap';
  }

  function clearCache() {
    CACHE = Object.create(null);
  }

  function cacheStats() {
    var keys = Object.keys(CACHE);
    var now = Date.now();
    var valid = 0;
    for (var i = 0; i < keys.length; i++) {
      if (CACHE[keys[i]].expiresAt > now) valid++;
    }
    return { entries: valid, total: keys.length };
  }

  function normalizeOrigin(u) {
    try {
      var parsed = new URL(String(u));
      if (parsed.protocol !== 'https:') return null;
      return parsed.origin;
    } catch (_) {
      return null;
    }
  }

  function register(def) {
    if (!def || !def.id || typeof def.match !== 'function' || typeof def.run !== 'function' || typeof def.render !== 'function') {
      return false;
    }
    var rawOrigins = Array.isArray(def.origins) ? def.origins : [];
    var cleanOrigins = [];
    for (var i = 0; i < rawOrigins.length; i++) {
      var o = normalizeOrigin(rawOrigins[i]);
      if (o && cleanOrigins.indexOf(o) === -1) cleanOrigins.push(o);
    }
    if (!cleanOrigins.length) return false; // Fail-closed: every live connector MUST declare exact HTTPS origins

    CONNECTORS = CONNECTORS.filter(function (c) { return c.id !== def.id; });
    CONNECTORS.push({
      id: def.id,
      category: def.category || 'context',
      origins: cleanOrigins,
      dataSent: def.dataSent || 'query',
      ttlMs: typeof def.ttlMs === 'number' && def.ttlMs >= 0 ? def.ttlMs : DEFAULT_TTL_MS,
      priority: typeof def.priority === 'number' ? def.priority : 50,
      match: def.match,
      run: def.run,
      render: def.render,
      fallback: typeof def.fallback === 'function' ? def.fallback : defaultFallback,
    });
    CONNECTORS.sort(function (a, b) { return b.priority - a.priority; });
    return true;
  }

  function list() {
    return CONNECTORS.map(function (c) {
      return {
        id: c.id,
        category: c.category,
        origins: c.origins.slice(),
        dataSent: c.dataSent,
        ttlMs: c.ttlMs,
        priority: c.priority,
      };
    });
  }

  function declaredOrigins() {
    var set = Object.create(null);
    for (var i = 0; i < CONNECTORS.length; i++) {
      for (var j = 0; j < CONNECTORS[i].origins.length; j++) {
        set[CONNECTORS[i].origins[j]] = 1;
      }
    }
    return Object.keys(set).sort();
  }

  function defaultFallback(reason, params, lang, connector) {
    var en = lang === 'en';
    var orgList = connector.origins.map(function (o) { return '`' + o.replace(/^https:\/\//, '') + '`'; }).join(', ');
    if (reason === 'airgap') {
      var md = en
        ? '**Airgap active (0 bytes egress):** this request needs a live browser call.\n\n' +
          '- **Connector:** `' + connector.id + '`\n' +
          '- **Declared origin(s):** ' + orgList + '\n' +
          '- **Data sent:** ' + connector.dataSent + '\n\n' +
          'Approve a single call (`1-shot`) or enable session Online mode (`/online on`) below.'
        : '**Modalità AIRGAP attiva (0 byte egress):** questa richiesta usa un connector online.\n\n' +
          '- **Connector:** `' + connector.id + '`\n' +
          '- **Origini dichiarate:** ' + orgList + '\n' +
          '- **Dati inviati:** ' + connector.dataSent + '\n\n' +
          'Puoi autorizzare una singola chiamata (`1-shot`) oppure attivare la modalità Online per questa sessione (`/online on`).';
      return {
        kind: 'connector_consent',
        consentRequired: true,
        connectorId: connector.id,
        origins: connector.origins.slice(),
        label: en ? 'Consent required: ' + connector.id : 'Consenso richiesto: ' + connector.id,
        answer: md,
        suggest: [],
      };
    }
    if (reason === 'secret_blocked') {
      return {
        kind: 'connector_error',
        label: 'Egress bloccato (anti-leak)',
        answer: en
          ? '**Egress blocked (anti-leak guard):** the query matched a secret/credential pattern. Zero bytes were sent.'
          : '**Egress bloccato (guardia anti-leak):** la richiesta contiene un pattern simile a una chiave o credenziale. Zero byte inviati in rete.',
        suggest: [],
      };
    }
    if (reason === 'origin_blocked') {
      return {
        kind: 'connector_error',
        label: 'Origine non dichiarata',
        answer: en
          ? '**Fail-closed:** attempted fetch to an undeclared origin. Blocked.'
          : '**Fail-closed:** tentativo di chiamata verso un\'origine non dichiarata nel manifest del connector. Bloccato.',
        suggest: [],
      };
    }
    if (reason === 'not_found') {
      return {
        kind: 'connector_error',
        label: connector.id + ' (nessun risultato)',
        answer: en
          ? 'No live result found from ' + orgList + ' for this query.'
          : 'Nessun risultato trovato su ' + orgList + ' per questa richiesta.',
        suggest: [],
      };
    }
    if (reason === 'timeout') {
      return {
        kind: 'connector_error',
        label: connector.id + ' (timeout)',
        answer: en
          ? 'Live request to ' + orgList + ' timed out. Try again or stay in offline mode.'
          : 'Richiesta verso ' + orgList + ' scaduta per timeout. Riprova tra poco o continua offline.',
        suggest: [],
      };
    }
    return {
      kind: 'connector_error',
      label: connector.id + ' (offline / errore rete)',
      answer: en
        ? 'Could not reach ' + orgList + ' (offline, CORS or upstream error). Core offline tools and runbooks remain fully available.'
        : 'Impossibile raggiungere ' + orgList + ' (rete assente o errore upstream). I tool offline e i runbook restano completamente disponibili.',
      suggest: [],
    };
  }

  function match(text, opts) {
    var raw = String(text || '').trim();
    if (!raw) return null;
    for (var i = 0; i < CONNECTORS.length; i++) {
      var c = CONNECTORS[i];
      var m = c.match(raw, opts || {});
      if (m) {
        return {
          connector: c,
          id: c.id,
          params: m.params || {},
          label: m.label || c.id,
          origins: c.origins.slice(),
          dataSent: c.dataSent,
        };
      }
    }
    return null;
  }

  function makeRuntime(connector, opts) {
    var fetchFn = (opts && typeof opts.fetch === 'function')
      ? opts.fetch
      : (typeof fetch === 'function' ? fetch : null);
    var externalSignal = opts && opts.signal ? opts.signal : null;
    var defaultTimeout = (opts && typeof opts.timeoutMs === 'number') ? opts.timeoutMs : DEFAULT_TIMEOUT_MS;

    async function getJson(url, reqOpts) {
      var rOpts = reqOpts || {};
      var parsed;
      try {
        parsed = new URL(String(url));
      } catch (_) {
        var eBad = new Error('INVALID_URL');
        eBad.code = 'origin_blocked';
        throw eBad;
      }
      if (parsed.protocol !== 'https:' || connector.origins.indexOf(parsed.origin) === -1) {
        var eOrg = new Error('ORIGIN_NOT_ALLOWED: ' + parsed.origin);
        eOrg.code = 'origin_blocked';
        throw eOrg;
      }
      // Anti-leak guard: never exfiltrate accidental secrets/tokens
      if (typeof FT.scanSecrets === 'function' && FT.scanSecrets(String(url))) {
        var eSec = new Error('SECRET_LEAK_BLOCKED');
        eSec.code = 'secret_blocked';
        throw eSec;
      }

      var ttl = typeof rOpts.cacheTtlMs === 'number' ? rOpts.cacheTtlMs : connector.ttlMs;
      var cacheKey = connector.id + '::' + parsed.href;
      var now = Date.now();
      if (ttl > 0 && !rOpts.bypassCache && CACHE[cacheKey] && CACHE[cacheKey].expiresAt > now) {
        return {
          data: CACHE[cacheKey].data,
          url: parsed.href,
          origin: parsed.origin,
          cached: true,
          latencyMs: 0,
          fetchedAt: CACHE[cacheKey].fetchedAt,
        };
      }

      if (!fetchFn) {
        var eNoFetch = new Error('FETCH_UNAVAILABLE');
        eNoFetch.code = 'network';
        throw eNoFetch;
      }

      var timeoutMs = typeof rOpts.timeoutMs === 'number' ? rOpts.timeoutMs : defaultTimeout;
      var ctrl = typeof AbortController !== 'undefined' ? new AbortController() : null;
      var timer = null;
      var timedOut = false;
      if (ctrl && timeoutMs > 0) {
        timer = setTimeout(function () {
          timedOut = true;
          try { ctrl.abort(); } catch (_) {}
        }, timeoutMs);
      }
      if (ctrl && externalSignal) {
        if (externalSignal.aborted) {
          try { ctrl.abort(); } catch (_) {}
        } else if (typeof externalSignal.addEventListener === 'function') {
          externalSignal.addEventListener('abort', function () {
            try { ctrl.abort(); } catch (_) {}
          }, { once: true });
        }
      }

      var t0 = Date.now();
      var res;
      try {
        var headers = Object.assign({ 'Accept': 'application/json' }, rOpts.headers || {});
        res = await fetchFn(parsed.href, {
          method: 'GET',
          headers: headers,
          credentials: 'omit',
          referrerPolicy: 'no-referrer',
          signal: ctrl ? ctrl.signal : undefined,
        });
      } catch (err) {
        if (timer) clearTimeout(timer);
        var eNet = new Error(timedOut ? 'TIMEOUT' : (err && err.message ? err.message : 'NETWORK_ERROR'));
        eNet.code = timedOut ? 'timeout' : 'network';
        throw eNet;
      }
      if (timer) clearTimeout(timer);

      if (!res || !res.ok) {
        var status = res ? res.status : 0;
        var eHttp = new Error('HTTP_' + status);
        eHttp.code = status === 404 ? 'not_found' : 'http_error';
        eHttp.status = status;
        throw eHttp;
      }

      var data = await res.json();
      var latencyMs = Math.max(0, Date.now() - t0);
      var fetchedAt = new Date().toISOString();

      if (ttl > 0) {
        var keys = Object.keys(CACHE);
        if (keys.length >= MAX_CACHE_ENTRIES) delete CACHE[keys[0]];
        CACHE[cacheKey] = { data: data, expiresAt: Date.now() + ttl, fetchedAt: fetchedAt };
      }

      return {
        data: data,
        url: parsed.href,
        origin: parsed.origin,
        cached: false,
        latencyMs: latencyMs,
        fetchedAt: fetchedAt,
      };
    }

    async function postJson(url, payload, reqOpts) {
      var rOpts = reqOpts || {};
      var parsed;
      try {
        parsed = new URL(String(url));
      } catch (_) {
        var eBad = new Error('INVALID_URL');
        eBad.code = 'origin_blocked';
        throw eBad;
      }
      if (parsed.protocol !== 'https:' || connector.origins.indexOf(parsed.origin) === -1) {
        var eOrg = new Error('ORIGIN_NOT_ALLOWED: ' + parsed.origin);
        eOrg.code = 'origin_blocked';
        throw eOrg;
      }
      var bodyStr = JSON.stringify(payload || {});
      if (typeof FT.scanSecrets === 'function' && (FT.scanSecrets(String(url)) || FT.scanSecrets(bodyStr))) {
        var eSec = new Error('SECRET_LEAK_BLOCKED');
        eSec.code = 'secret_blocked';
        throw eSec;
      }
      var ttl = typeof rOpts.cacheTtlMs === 'number' ? rOpts.cacheTtlMs : connector.ttlMs;
      var cacheKey = connector.id + '::POST::' + parsed.href + '::' + bodyStr;
      var now = Date.now();
      if (ttl > 0 && !rOpts.bypassCache && CACHE[cacheKey] && CACHE[cacheKey].expiresAt > now) {
        return { data: CACHE[cacheKey].data, url: parsed.href, origin: parsed.origin, cached: true, latencyMs: 0, fetchedAt: CACHE[cacheKey].fetchedAt };
      }
      if (!fetchFn) {
        var eNoFetch = new Error('FETCH_UNAVAILABLE');
        eNoFetch.code = 'network';
        throw eNoFetch;
      }
      var timeoutMs = typeof rOpts.timeoutMs === 'number' ? rOpts.timeoutMs : defaultTimeout;
      var ctrl = typeof AbortController !== 'undefined' ? new AbortController() : null;
      var timer = null;
      var timedOut = false;
      if (ctrl && timeoutMs > 0) {
        timer = setTimeout(function () { timedOut = true; try { ctrl.abort(); } catch (_) {} }, timeoutMs);
      }
      var t0 = Date.now();
      var res;
      try {
        res = await fetchFn(parsed.href, {
          method: 'POST',
          headers: Object.assign({ 'Accept': 'application/json', 'Content-Type': 'application/json' }, rOpts.headers || {}),
          body: bodyStr,
          credentials: 'omit',
          referrerPolicy: 'no-referrer',
          signal: ctrl ? ctrl.signal : undefined,
        });
      } catch (err) {
        if (timer) clearTimeout(timer);
        var eNet = new Error(timedOut ? 'TIMEOUT' : (err && err.message ? err.message : 'NETWORK_ERROR'));
        eNet.code = timedOut ? 'timeout' : 'network';
        throw eNet;
      }
      if (timer) clearTimeout(timer);
      if (!res || !res.ok) {
        var status = res ? res.status : 0;
        var eHttp = new Error('HTTP_' + status);
        eHttp.code = status === 404 ? 'not_found' : 'http_error';
        eHttp.status = status;
        throw eHttp;
      }
      var data = await res.json();
      var latencyMs = Math.max(0, Date.now() - t0);
      var fetchedAt = new Date().toISOString();
      if (ttl > 0) {
        var keys = Object.keys(CACHE);
        if (keys.length >= MAX_CACHE_ENTRIES) delete CACHE[keys[0]];
        CACHE[cacheKey] = { data: data, expiresAt: Date.now() + ttl, fetchedAt: fetchedAt };
      }
      return { data: data, url: parsed.href, origin: parsed.origin, cached: false, latencyMs: latencyMs, fetchedAt: fetchedAt };
    }

    return {
      getJson: getJson,
      postJson: postJson,
      signal: externalSignal,
      now: function () { return Date.now(); },
    };
  }

  async function execute(hitOrText, opts) {
    var o = opts || {};
    var hit = (typeof hitOrText === 'string') ? match(hitOrText, o) : hitOrText;
    if (!hit || !hit.connector) return null;

    var c = hit.connector;
    var lang = o.lang || (typeof FT.detectLang === 'function' && typeof hitOrText === 'string' ? FT.detectLang(hitOrText) : 'it');
    var allowed = !!(o.allowConnected || o.oneShot || sessionConnected);

    if (!allowed) {
      var fb = c.fallback('airgap', hit.params, lang, c);
      // Say what the consent is for: after "meteo" then "Genova", the request is "Meteo: Genova".
      if (fb && fb.consentRequired && hit.label && typeof fb.answer === 'string') {
        fb.answer = (lang === 'en' ? 'Request: ' : 'Richiesta: ') + '`' + hit.label + '`\n\n' + fb.answer;
      }
      return fb;
    }

    // Pre-egress anti-leak check on serialized params
    if (typeof FT.scanSecrets === 'function') {
      try {
        if (FT.scanSecrets(JSON.stringify(hit.params))) {
          return c.fallback('secret_blocked', hit.params, lang, c);
        }
      } catch (_) {}
    }

    var rt = makeRuntime(c, o);
    try {
      var res = await c.run(hit.params, rt, lang);
      if (!res) return c.fallback('not_found', hit.params, lang, c);
      var out = c.render(res, hit.params, lang);
      out.mode = 'connected';
      out.connectorId = c.id;
      out.meta = Object.assign({
        origin: res.origin || c.origins[0],
        origins: Array.isArray(res.origins) && res.origins.length ? res.origins : [res.origin || c.origins[0]],
        cached: !!res.cached,
        latencyMs: typeof res.latencyMs === 'number' ? res.latencyMs : 0,
        fetchedAt: res.fetchedAt || new Date().toISOString(),
        oneShot: !!o.oneShot && !sessionConnected,
      }, out.meta || {});
      return out;
    } catch (err) {
      var code = (err && err.code) ? err.code : 'network';
      return c.fallback(code, hit.params, lang, c);
    }
  }

  /* ---------- Airlock 1-Shot Daily Snapshot Sync ---------- */

  function isAirlockStale(maxAgeMs) {
    if (!FT.airlock || typeof FT.airlock.getStatus !== 'function') return true;
    var st = FT.airlock.getStatus();
    var ts = Date.parse(st.generated_at || '');
    if (!Number.isFinite(ts)) return true;
    var limit = typeof maxAgeMs === 'number' ? maxAgeMs : 86400000;
    return (Date.now() - ts) > limit;
  }

  async function syncAirlock(opts) {
    var o = opts || {};
    if (!FT.airlock || typeof FT.airlock.loadBundle !== 'function') {
      return { ok: false, error: 'Modulo airlock non disponibile.' };
    }
    var endpoint = o.endpoint || FT.airlock.getStatus().endpoint || 'airlock/snapshot-v1.json';
    var fetchFn = (typeof o.fetch === 'function') ? o.fetch : (typeof fetch === 'function' ? fetch : null);
    if (!fetchFn) {
      return { ok: false, error: 'fetch() non disponibile in questo ambiente.' };
    }
    try {
      var res = await fetchFn(endpoint, {
        method: 'GET',
        headers: { 'Accept': 'application/json' },
        credentials: 'omit',
        referrerPolicy: 'no-referrer',
        cache: 'no-cache',
      });
      if (!res || !res.ok) {
        return { ok: false, error: 'HTTP ' + (res ? res.status : 0) + ' su ' + endpoint };
      }
      var bundle = await res.json();
      var loaded = FT.airlock.loadBundle(bundle, 'airlock-1shot');
      if (!loaded.ok) return loaded;
      return { ok: true, status: loaded.status, endpoint: endpoint };
    } catch (err) {
      return { ok: false, error: err && err.message ? err.message : 'Errore di rete durante il sync Airlock.' };
    } finally {
      // Guarantee: Airlock 1-shot NEVER leaves the session in connected mode
      if (!o.keepConnected) setConnected(false);
    }
  }

  /* ---------- Built-in Connector 1: Weather (Open-Meteo, CORS-native, EU, 0 API key) ---------- */

  var WMO_IT = {
    0: 'Sereno', 1: 'Prevalentemente sereno', 2: 'Parzialmente nuvoloso', 3: 'Coperto',
    45: 'Nebbia', 48: 'Nebbia con brina',
    51: 'Pioviggine debole', 53: 'Pioviggine moderata', 55: 'Pioviggine intensa',
    61: 'Pioggia debole', 63: 'Pioggia moderata', 65: 'Pioggia forte',
    71: 'Neve debole', 73: 'Neve moderata', 75: 'Neve intensa',
    80: 'Rovesci deboli', 81: 'Rovesci moderati', 82: 'Rovesci forti',
    95: 'Temporale', 96: 'Temporale con grandine debole', 99: 'Temporale con grandine forte',
  };
  var WMO_EN = {
    0: 'Clear sky', 1: 'Mainly clear', 2: 'Partly cloudy', 3: 'Overcast',
    45: 'Fog', 48: 'Depositing rime fog',
    51: 'Light drizzle', 53: 'Moderate drizzle', 55: 'Dense drizzle',
    61: 'Slight rain', 63: 'Moderate rain', 65: 'Heavy rain',
    71: 'Slight snow', 73: 'Moderate snow', 75: 'Heavy snow',
    80: 'Slight rain showers', 81: 'Moderate rain showers', 82: 'Violent rain showers',
    95: 'Thunderstorm', 96: 'Thunderstorm with slight hail', 99: 'Thunderstorm with heavy hail',
  };

  // Words a place-taking grammar would read as a town: "weather forecast", "mare mosso",
  // "allerta rossa". A query whose place is one of these is the bare intent (13-intents.js).
  var NOT_PLACE = /^(?:oggi|domani|adesso|ora|stasera|qui|qua|now|today|tomorrow|tonight|here|forecast|forecasts|alert|alerts|meteo|previsioni|tempo|allerta|allerte|mosso|calmo|agitato|fiume|fiumi|livello|rossa|arancione|gialla|verde|news|report)$/i;
  function notPlace(s) { return NOT_PLACE.test(String(s || '').trim()); }

  // "La mia posizione" sends coordinates already rounded to two decimals (13-intents.js): the
  // place connectors take them as they are and skip the geocoding request.
  var COORD_RE = /^(-?\d{1,2}(?:\.\d{1,4})?)\s*,\s*(-?\d{1,3}(?:\.\d{1,4})?)$/;
  function coordParams(s) {
    var m = String(s || '').trim().match(COORD_RE);
    if (!m) return null;
    var lat = +m[1], lon = +m[2];
    if (Math.abs(lat) > 90 || Math.abs(lon) > 180) return null;
    return { city: m[1] + ',' + m[2], lat: lat, lon: lon };
  }
  // The place to forecast: the coordinates given, or the first Open-Meteo geocoding result.
  // loc.q is what a follow-up query should carry (the coordinates, or the town name).
  async function locate(params, rt, lang) {
    if (params.lat != null) {
      return { loc: { name: params.lat.toFixed(2) + ', ' + params.lon.toFixed(2), q: params.city, latitude: params.lat, longitude: params.lon, country: '' }, geo: null };
    }
    var geo = await rt.getJson('https://geocoding-api.open-meteo.com/v1/search?name=' + encodeURIComponent(params.city) + '&count=1&language=' + (lang === 'en' ? 'en' : 'it') + '&format=json', { cacheTtlMs: 3600000 });
    if (!geo.data || !Array.isArray(geo.data.results) || !geo.data.results.length) return null;
    var loc = geo.data.results[0];
    loc.q = loc.name;
    return { loc: loc, geo: geo };
  }

  register({
    id: 'weather',
    category: 'context',
    origins: ['https://geocoding-api.open-meteo.com', 'https://api.open-meteo.com'],
    dataSent: 'nome citta, oppure coordinate arrotondate a 2 decimali se premi La mia posizione',
    ttlMs: 600000,
    priority: 80,
    match: function (text) {
      var mc = text.match(/^(?:meteo|weather)\s+(\S+\s*,\s*\S+)$/i);
      var cp = mc && coordParams(mc[1]);
      if (cp) return { params: cp, label: 'Meteo: ' + cp.city };
      var m = text.match(/^(?:(?:che\s+)?meteo\s+(?:fa\s+)?(?:(?:a|ad|in|su|per)\s+)?|che\s+tempo\s+fa\s+(?:a|ad|in)\s+|weather\s+(?:(?:in|for|at)\s+)?)([A-Za-zÀ-ÿ0-9' -]{2,48})[?!.]*$/i);
      if (!m) return null;
      var city = m[1].trim().replace(/\s+/g, ' ');
      if (!city || notPlace(city)) return null;
      return { params: { city: city }, label: 'Meteo: ' + city };
    },
    run: async function (params, rt, lang) {
      var where = await locate(params, rt, lang);
      if (!where) return null;
      var loc = where.loc, geo = where.geo;
      var fUrl = 'https://api.open-meteo.com/v1/forecast?latitude=' + encodeURIComponent(loc.latitude) +
        '&longitude=' + encodeURIComponent(loc.longitude) +
        '&current=temperature_2m,apparent_temperature,relative_humidity_2m,wind_speed_10m,weather_code' +
        '&hourly=temperature_2m,precipitation_probability&daily=uv_index_max,sunrise,sunset&forecast_days=1&timezone=auto';
      var fc = await rt.getJson(fUrl);
      var hourly = [];
      if (fc.data && fc.data.hourly && Array.isArray(fc.data.hourly.time)) {
        var curH = (fc.data.current && fc.data.current.time) ? fc.data.current.time.slice(0, 13) : '';
        var startIdx = 0;
        if (curH) {
          var found = fc.data.hourly.time.findIndex(function (x) { return x.slice(0, 13) >= curH; });
          if (found >= 0) startIdx = found;
        }
        for (var hi = startIdx; hi < fc.data.hourly.time.length && hourly.length < 4; hi += 3) {
          hourly.push({
            hour: fc.data.hourly.time[hi].slice(11, 16),
            temp_c: fc.data.hourly.temperature_2m[hi],
            rain_pct: fc.data.hourly.precipitation_probability ? fc.data.hourly.precipitation_probability[hi] : null,
          });
        }
      }
      var daily = fc.data && fc.data.daily ? {
        uvMax: Array.isArray(fc.data.daily.uv_index_max) ? fc.data.daily.uv_index_max[0] : null,
        sunrise: Array.isArray(fc.data.daily.sunrise) && fc.data.daily.sunrise[0] ? fc.data.daily.sunrise[0].slice(11, 16) : '',
        sunset: Array.isArray(fc.data.daily.sunset) && fc.data.daily.sunset[0] ? fc.data.daily.sunset[0].slice(11, 16) : '',
      } : null;
      return {
        loc: loc,
        current: fc.data && fc.data.current ? fc.data.current : null,
        hourly: hourly,
        daily: daily,
        timezone: fc.data && fc.data.timezone ? fc.data.timezone : '',
        origin: fc.origin,
        origins: geo ? [geo.origin, fc.origin] : [fc.origin],
        cached: fc.cached,
        latencyMs: (geo ? geo.latencyMs : 0) + fc.latencyMs,
        fetchedAt: fc.fetchedAt,
      };
    },
    render: function (res, params, lang) {
      var cur = res.current;
      var loc = res.loc;
      var place = loc.name + (loc.country ? ' (' + loc.country + ')' : '');
      var en = lang === 'en';
      var wmo = (en ? WMO_EN : WMO_IT)[cur.weather_code] || ('WMO ' + cur.weather_code);
      var dExtra = res.daily && (res.daily.uvMax != null || res.daily.sunrise)
        ? '\n- **UV max:** `' + (res.daily.uvMax != null ? res.daily.uvMax : 'n/d') + '` · **Alba/Tramonto:** `' + (res.daily.sunrise || '-') + '` / `' + (res.daily.sunset || '-') + '`'
        : '';
      var md = en
        ? '**Weather in ' + place + '** (Open-Meteo live):\n\n' +
          '- **Conditions:** ' + wmo + '\n' +
          '- **Temperature:** `' + cur.temperature_2m + ' C` (feels like `' + cur.apparent_temperature + ' C`)\n' +
          '- **Humidity:** `' + cur.relative_humidity_2m + '%` · **Wind:** `' + cur.wind_speed_10m + ' km/h`\n' +
          '- **Local time:** `' + (cur.time || '') + '` (' + (res.timezone || 'UTC') + ')' + dExtra
        : '**Meteo a ' + place + '** (Open-Meteo live):\n\n' +
          '- **Condizioni:** ' + wmo + '\n' +
          '- **Temperatura:** `' + cur.temperature_2m + ' C` (percepita `' + cur.apparent_temperature + ' C`)\n' +
          '- **Umidità:** `' + cur.relative_humidity_2m + '%` · **Vento:** `' + cur.wind_speed_10m + ' km/h`\n' +
          '- **Ora locale:** `' + (cur.time || '') + '` (' + (res.timezone || 'UTC') + ')' + dExtra;
      return {
        kind: 'live_weather',
        label: 'Meteo ' + loc.name + ': ' + cur.temperature_2m + ' C',
        answer: md,
        card: {
          type: 'weather_card',
          kicker: en ? 'WEATHER · OPEN-METEO' : 'METEO · OPEN-METEO',
          name: loc.name,
          country: loc.country || '',
          timezone: res.timezone || 'UTC',
          updatedAt: (cur.time || '').slice(11, 16),
          wmoCode: cur.weather_code,
          condition: wmo + (res.daily && res.daily.uvMax != null ? (' · UV ' + res.daily.uvMax) : ''),
          tempC: cur.temperature_2m,
          feelsLikeC: cur.apparent_temperature,
          humidityPct: cur.relative_humidity_2m,
          windKmh: cur.wind_speed_10m,
          hourly: res.hourly && res.hourly.length >= 2 ? res.hourly : undefined,
          en: en,
        },
        suggest: [
          { label: 'Qualità aria e pollini (' + loc.name + ')', q: 'aria ' + loc.q, accent: true },
          { label: 'Terremoti Italia (INGV)', q: 'terremoti italia' },
          { label: 'Tool offline (/tools)', q: '/tools' },
        ],
      };
    },
  });

  /* ---------- Built-in Connector 2: Live DNS over HTTPS (Cloudflare DoH, CORS-native) ---------- */

  var DNS_TYPES = { A: 1, AAAA: 28, CNAME: 5, MX: 15, TXT: 16, NS: 2, CAA: 257, SOA: 6 };

  register({
    id: 'dns_live',
    category: 'network',
    origins: ['https://cloudflare-dns.com'],
    dataSent: 'nome dominio e tipo record DNS',
    ttlMs: 120000,
    priority: 78,
    match: function (text) {
      var mAud = text.match(/^dns\s+audit\s+([a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)+)\s*[?!.]*$/i);
      if (mAud) return { params: { domain: mAud[1].toLowerCase(), audit: true }, label: 'DNS Audit ' + mAud[1].toLowerCase() };
      var m = text.match(/^(?:dig|doh|dns\s+live)\s+([a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)+)(?:\s+(A|AAAA|CNAME|MX|TXT|NS|CAA|SOA))?\s*[?!.]*$/i);
      if (!m) return null;
      var domain = m[1].toLowerCase();
      var rtype = (m[2] || 'A').toUpperCase();
      return { params: { domain: domain, type: rtype, audit: false }, label: 'DoH ' + rtype + ' ' + domain };
    },
    run: async function (params, rt) {
      if (params.audit) {
        var q = function (name, type) {
          return rt.getJson('https://cloudflare-dns.com/dns-query?name=' + encodeURIComponent(name) + '&type=' + type, { headers: { 'Accept': 'application/dns-json' } });
        };
        var all = await Promise.all([
          q(params.domain, 'A'),
          q(params.domain, 'MX'),
          q(params.domain, 'TXT'),
          q('_dmarc.' + params.domain, 'TXT'),
          q(params.domain, 'CAA'),
        ]);
        return {
          audit: true,
          a: all[0].data, mx: all[1].data, txt: all[2].data, dmarc: all[3].data, caa: all[4].data,
          origin: all[0].origin,
          cached: all.every(function (x) { return x.cached; }),
          latencyMs: Math.max.apply(null, all.map(function (x) { return x.latencyMs; })),
          fetchedAt: all[0].fetchedAt,
        };
      }
      var url = 'https://cloudflare-dns.com/dns-query?name=' + encodeURIComponent(params.domain) + '&type=' + encodeURIComponent(params.type);
      var res = await rt.getJson(url, { headers: { 'Accept': 'application/dns-json' } });
      return {
        audit: false,
        payload: res.data,
        origin: res.origin,
        cached: res.cached,
        latencyMs: res.latencyMs,
        fetchedAt: res.fetchedAt,
      };
    },
    render: function (res, params, lang) {
      if (res.audit) {
        var stripQ = function (s) { return String(s || '').replace(/^"|"$/g, '').replace(/"\s*"/g, ''); };
        var aRecs = (res.a && Array.isArray(res.a.Answer)) ? res.a.Answer.map(function (r) { return r.data; }) : [];
        var mxRecs = (res.mx && Array.isArray(res.mx.Answer)) ? res.mx.Answer.map(function (r) { return r.data; }) : [];
        var txtRecs = (res.txt && Array.isArray(res.txt.Answer)) ? res.txt.Answer.map(function (r) { return stripQ(r.data); }) : [];
        var dmarcRecs = (res.dmarc && Array.isArray(res.dmarc.Answer)) ? res.dmarc.Answer.map(function (r) { return stripQ(r.data); }) : [];
        var caaRecs = (res.caa && Array.isArray(res.caa.Answer)) ? res.caa.Answer.map(function (r) { return r.data; }) : [];
        var spfStr = txtRecs.find(function (x) { return /^v=spf1\b/i.test(x); }) || '';
        var dmarcStr = dmarcRecs.find(function (x) { return /^v=DMARC1\b/i.test(x); }) || '';
        var spfEval = (spfStr && typeof FT.analyzeSpf === 'function') ? FT.analyzeSpf(spfStr) : null;
        var dmarcEval = (dmarcStr && typeof FT.analyzeDmarc === 'function') ? FT.analyzeDmarc(dmarcStr) : null;
        var spfVal = spfEval ? (spfEval.verdict + ' (' + spfEval.lookups + '/10 lookup)') : (spfStr ? 'Presente' : 'Mancante');
        var dmarcVal = dmarcEval ? (dmarcEval.verdict + ' (p=' + (dmarcEval.p || dmarcEval.policy || '?') + ')') : (dmarcStr ? 'Presente' : 'Mancante');
        var dnssec = !!(res.a && res.a.AD);
        var rows = [
          { k: 'DNSSEC', v: dnssec ? 'Attivo (AD=1)' : 'Non firmato (AD=0)', accent: dnssec },
          { k: 'Record A', v: aRecs.length ? aRecs.slice(0, 3).join(', ') : 'Nessuno' },
          { k: 'Record MX', v: mxRecs.length ? (mxRecs.length + ' host (' + mxRecs[0] + ')') : 'Nessuno' },
          { k: 'SPF (RFC 7208)', v: spfVal, accent: !!(spfEval && spfEval.verdict === 'OK') },
          { k: 'DMARC (RFC 7489)', v: dmarcVal, accent: !!(dmarcEval && dmarcEval.verdict === 'OK') },
          { k: 'CAA', v: caaRecs.length ? (caaRecs.length + ' policy') : 'Assente (qualsiasi CA)' },
        ];
        var mdAud = '**DNS Security Audit `' + params.domain + '`** (DoH Cloudflare + linter SPF/DMARC offline):\n\n' +
          rows.map(function (r) { return '- **' + r.k + ':** `' + r.v + '`'; }).join('\n');
        return {
          kind: 'live_dns_audit',
          label: 'DNS Audit ' + params.domain,
          answer: mdAud,
          card: {
            type: 'kv_card', kicker: 'DNS SECURITY AUDIT · DOH + LINTER',
            badge: dnssec ? 'DNSSEC AD=1' : 'AD=0', icon: dnssec ? 'shieldOk' : 'shield',
            title: params.domain, subtitle: '5 query DoH parallele + verifica SPF/DMARC offline', rows: rows,
          },
          suggest: [
            { label: 'RDAP ' + params.domain, q: 'rdap ' + params.domain, accent: true },
            { label: 'HSTS Preload', q: 'hsts ' + params.domain },
            'spf-dkim-dmarc',
            'cos-e-dnssec',
          ],
        };
      }
      var d = res.payload || {};
      var ans = Array.isArray(d.Answer) ? d.Answer : [];
      var en = lang === 'en';
      var md = '**DNS over HTTPS (`' + params.type + '` `' + params.domain + '`)** · RCODE `' + (d.Status != null ? d.Status : '?') + '` · DNSSEC `' + (d.AD ? 'AD=1' : 'AD=0') + '`\n\n';
      if (!ans.length) {
        md += en ? 'No `' + params.type + '` records returned.' : 'Nessun record `' + params.type + '` restituito.';
      } else {
        md += ans.slice(0, 12).map(function (r) {
          return '- `' + r.name + '` · TTL `' + r.TTL + 's` · `' + r.data + '`';
        }).join('\n');
      }
      return {
        kind: 'live_dns',
        label: 'DoH ' + params.type + ' ' + params.domain + ' (' + ans.length + ')',
        answer: md,
        card: {
          type: 'dns_card',
          domain: params.domain,
          recordType: params.type,
          rcode: d.Status != null ? d.Status : 0,
          ad: !!d.AD,
          records: ans,
        },
        suggest: [
          { label: 'DNS Audit completo (' + params.domain + ')', q: 'dns audit ' + params.domain, accent: true },
          'cos-e-doh-dns-over-https',
          'cos-e-dnssec',
        ],
      };
    },
  });

  /* ---------- Built-in Connector 3: Wikipedia Verified Summary (CORS-native) ---------- */

  register({
    id: 'wiki_context',
    category: 'reference',
    origins: ['https://it.wikipedia.org', 'https://en.wikipedia.org'],
    dataSent: 'titolo voce cercata',
    ttlMs: 3600000,
    priority: 70,
    match: function (text) {
      var m = text.match(/^(?:wiki|wikipedia)\s+(.{2,80})[?!.]*$/i);
      if (!m) return null;
      var topic = m[1].trim().replace(/\s+/g, ' ');
      return { params: { topic: topic }, label: 'Wikipedia: ' + topic };
    },
    run: async function (params, rt, lang) {
      var host = lang === 'en' ? 'https://en.wikipedia.org' : 'https://it.wikipedia.org';
      var slug = encodeURIComponent(params.topic.replace(/\s+/g, '_'));
      var url = host + '/api/rest_v1/page/summary/' + slug;
      var res = await rt.getJson(url);
      if (!res.data || !res.data.extract) return null;
      return {
        summary: res.data,
        origin: res.origin,
        cached: res.cached,
        latencyMs: res.latencyMs,
        fetchedAt: res.fetchedAt,
      };
    },
    render: function (res, params, lang) {
      var s = res.summary;
      var link = s.content_urls && s.content_urls.desktop ? s.content_urls.desktop.page : '';
      var md = '**' + s.title + '**' + (s.description ? ' (' + s.description + ')' : '') + '\n\n' + s.extract;
      if (link) md += '\n\nFonte: [' + link + '](' + link + ')';
      return {
        kind: 'live_wiki',
        label: 'Wiki: ' + s.title,
        answer: md,
        card: {
          type: 'reference_card',
          kicker: 'CONTESTO VERIFICATO · WIKIPEDIA',
          host: (res.origin || '').replace(/^https:\/\//, ''),
          title: s.title,
          description: s.description || '',
          extract: s.extract || '',
          url: link,
        },
        suggest: [
          { label: 'Tool offline (/tools)', q: '/tools' },
          'cos-e-un-air-gap',
          'quanto-costa-far-girare-fabgpt-faq',
        ],
      };
    },
  });

  /* ---------- Built-in Connector 4: ECB Exchange Rate (Frankfurter, CORS-native, 0 API key) ---------- */

  register({
    id: 'fx_rate',
    category: 'context',
    origins: ['https://api.frankfurter.dev'],
    dataSent: 'importo e coppia valute',
    ttlMs: 1800000,
    priority: 76,
    match: function (text) {
      var m = text.match(/^(?:cambio|fx|converti|convert)\s+([0-9]+(?:[.,][0-9]+)?)\s*([a-z]{3})\s+(?:in|to|->)\s+([a-z]{3})\s*[?!.]*$/i);
      if (!m) return null;
      var amount = parseFloat(m[1].replace(',', '.'));
      if (!Number.isFinite(amount) || amount <= 0) return null;
      var from = m[2].toUpperCase();
      var to = m[3].toUpperCase();
      if (from === to) return null;
      return { params: { amount: amount, from: from, to: to }, label: 'Cambio ' + amount + ' ' + from + ' -> ' + to };
    },
    run: async function (params, rt) {
      // api.frankfurter.app answers 301 to api.frankfurter.dev/v1, an origin the CSP did not list.
      var url = 'https://api.frankfurter.dev/v1/latest?amount=' + encodeURIComponent(params.amount) +
        '&from=' + encodeURIComponent(params.from) + '&to=' + encodeURIComponent(params.to);
      var res = await rt.getJson(url);
      if (!res.data || !res.data.rates || typeof res.data.rates[params.to] !== 'number') return null;
      return {
        rate: res.data,
        origin: res.origin,
        cached: res.cached,
        latencyMs: res.latencyMs,
        fetchedAt: res.fetchedAt,
      };
    },
    render: function (res, params, lang) {
      var val = res.rate.rates[params.to];
      var unit = (val / params.amount).toFixed(4);
      var en = lang === 'en';
      var md = en
        ? '**ECB Exchange Rate** (`' + res.rate.date + '`):\n\n' +
          '- `' + params.amount + ' ' + params.from + '` = **`' + val.toFixed(2) + ' ' + params.to + '`**\n' +
          '- Unit rate: `1 ' + params.from + ' = ' + unit + ' ' + params.to + '`'
        : '**Cambio BCE** (`' + res.rate.date + '`):\n\n' +
          '- `' + params.amount + ' ' + params.from + '` = **`' + val.toFixed(2) + ' ' + params.to + '`**\n' +
          '- Tasso unitario: `1 ' + params.from + ' = ' + unit + ' ' + params.to + '`';
      return {
        kind: 'live_fx',
        label: params.amount + ' ' + params.from + ' = ' + val.toFixed(2) + ' ' + params.to,
        answer: md,
        card: {
          type: 'fx_card',
          kicker: en ? 'ECB RATE · FRANKFURTER' : 'CAMBIO BCE · FRANKFURTER',
          date: res.rate.date || '',
          amount: params.amount,
          from: params.from,
          to: params.to,
          converted: val.toFixed(2),
          unitRate: unit,
        },
        suggest: [
          { label: 'Scorporo IVA offline (1000 EUR)', q: 'scorporo iva 1000', accent: true },
          { label: 'Tool offline (/tools)', q: '/tools' },
          { label: 'Stato rete (/online)', q: '/online' },
        ],
      };
    },
  });

  /* ---------- Entity-First Detection (0ms, 0 bytes network) & Connector Catalog ---------- */

  var NON_DOMAIN_EXT = /\.(?:js|mjs|cjs|ts|tsx|jsx|py|rb|go|rs|sh|bash|zsh|yml|yaml|json|toml|xml|html|htm|css|scss|md|txt|log|conf|cfg|ini|env|service|socket|timer|sql|csv|pdf|png|jpg|jpeg|svg|webp|zip|tar|gz|deb|rpm|exe|dmg)$/i;

  function detectEntity(text) {
    var raw = String(text || '').trim();
    if (!raw || /\s/.test(raw) || raw.length > 160) return null;

    // 1. Bare CVE identifier
    var mCve = raw.match(/^(CVE-\d{4}-\d{4,7})$/i);
    if (mCve) {
      var cve = mCve[1].toUpperCase();
      return {
        kind: 'entity_cve',
        value: cve,
        label: 'Entita ' + cve,
        actions: [
          { label: 'EPSS Exploit Score (' + cve + ')', q: 'epss ' + cve, accent: true },
          { label: 'CISA KEV (' + cve + ')', q: 'kev ' + cve },
        ],
      };
    }

    // 2. GitHub repository URL
    var mGh = raw.match(/^https?:\/\/(?:www\.)?github\.com\/([a-zA-Z0-9_.-]+\/[a-zA-Z0-9_.-]+?)(?:\.git)?(?:\/.*)?$/i);
    if (mGh) {
      var repo = mGh[1];
      return {
        kind: 'entity_github',
        value: repo,
        label: 'GitHub ' + repo,
        actions: [
          { label: 'Repo Health (' + repo + ')', q: 'repo ' + repo, accent: true },
          { label: 'Ultima Release', q: 'release ' + repo },
        ],
      };
    }

    // 3. Bare 13-digit EAN barcode (exclude Unix ms timestamps starting with 16/17/18/19)
    if (/^\d{13}$/.test(raw) && !/^1[6-9]\d{11}$/.test(raw)) {
      return {
        kind: 'entity_ean',
        value: raw,
        label: 'Barcode EAN ' + raw,
        actions: [
          { label: 'Scheda OpenFoodFacts (' + raw + ')', q: 'ean ' + raw, accent: true },
        ],
      };
    }

    // 4. Bare domain or http(s) URL -> operational domain actions
    var host = raw;
    if (/^https?:\/\//i.test(raw)) {
      try { host = new URL(raw).hostname.toLowerCase(); } catch (_) { return null; }
    } else {
      host = raw.toLowerCase().replace(/\.$/, '');
    }
    if (host && host.indexOf('.') > 0 && !NON_DOMAIN_EXT.test(host) &&
        /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)*\.[a-z]{2,12}$/.test(host)) {
      return {
        kind: 'entity_domain',
        value: host,
        label: 'Dominio ' + host,
        actions: [
          { label: 'DNS Audit (SPF/DMARC/DNSSEC)', q: 'dns audit ' + host, accent: true },
          { label: 'RDAP / WHOIS', q: 'rdap ' + host },
          { label: 'CT Log (crt.sh)', q: 'crt ' + host },
          { label: 'HSTS Preload', q: 'hsts ' + host },
        ],
      };
    }
    return null;
  }

  var CATALOG = [
    { id: 'dns_live', title: 'DNS Security Audit (SPF, DMARC, DNSSEC, CAA)', example: 'dns audit cloudflare.com', group: 'Sicurezza' },
    { id: 'status_live', title: 'Stato Infrastruttura Core (6 provider live)', example: 'status all', group: 'Infrastruttura' },
    { id: 'cisa_kev', title: 'CISA KEV: vulnerabilita sfruttate in natura', example: 'kev CVE-2024-3094', group: 'Sicurezza' },
    { id: 'shodan_idb', title: 'Shodan InternetDB: porte, CVE e CPE IP pubblico', example: 'shodan 1.1.1.1', group: 'Sicurezza' },
    { id: 'osv_cve', title: 'Verifica CVE pacchetto (OSV.dev)', example: 'osv npm next 14.2.0', group: 'Sicurezza' },
    { id: 'epss_score', title: 'Probabilita exploit CVE a 30gg (EPSS)', example: 'epss CVE-2024-3094', group: 'Sicurezza' },
    { id: 'bgp_asn', title: 'BGP, ASN e validazione RPKI (RIPEstat)', example: 'bgp 1.1.1.1', group: 'Infrastruttura' },
    { id: 'peeringdb', title: 'PeeringDB: IXP, policy peering e NOC per ASN', example: 'peering 13335', group: 'Infrastruttura' },
    { id: 'deps_scorecard', title: 'Supply Chain & Licenze (Google deps.dev)', example: 'deps npm react', group: 'Sicurezza' },
    { id: 'hsts_preload', title: 'Verifica HSTS Preload browser', example: 'hsts fabriziosalmi.com', group: 'Sicurezza' },
    { id: 'crt_sh', title: 'Certificate Transparency log (crt.sh)', example: 'crt fabriziosalmi.com', group: 'Sicurezza' },
    { id: 'rdap_lookup', title: 'RDAP / WHOIS moderno (RFC 9083)', example: 'rdap cloudflare.com', group: 'Infrastruttura' },
    { id: 'pkg_latest', title: 'Ultima release GitHub / npm / PyPI / Brew / Cargo / Go', example: 'release fabriziosalmi/certmate', group: 'Sviluppo' },
    { id: 'gh_repo', title: 'GitHub Repo Health (stelle, licenza, push)', example: 'repo fabriziosalmi/certmate', group: 'Sviluppo' },
    { id: 'eol_live', title: 'Cicli EOL live (endoflife.date)', example: 'eol live debian', group: 'Infrastruttura' },
    { id: 'rfc_lookup', title: 'Scheda tecnica IETF RFC', example: 'rfc 9110', group: 'Sviluppo' },
    { id: 'gleif_lei', title: 'Anagrafica societaria LEI (GLEIF ufficiale)', example: 'lei Enel', group: 'Ricerca' },
    { id: 'doi_paper', title: 'Verifica paper DOI, citazioni e ritrattazioni', example: 'doi 10.1038/nature12373', group: 'Ricerca' },
    { id: 'dpc_allerta', title: 'Allerta Protezione Civile Italia (DPC)', example: 'allerta Genova', group: 'Quotidiano' },
    { id: 'eumetsat_sat', title: 'Satellite Meteosat Italia (EUMETSAT WMS)', example: 'satellite italia', group: 'Quotidiano' },
    { id: 'commons_media', title: 'Immagini libere verificate (Wikimedia Commons)', example: 'immagine Monte Bianco', group: 'Ricerca' },
    { id: 'youtube_embed', title: 'Video istituzionale YouTube (allowlist stretta)', example: 'video https://youtu.be/M7lc1UVf-VE', group: 'Ricerca' },
    { id: 'ecb_rates', title: 'Tassi BCE: Euribor 3M e €STR (mutui)', example: 'euribor 3 mesi', group: 'Quotidiano' },
    { id: 'marine_flood', title: 'Onde marine e portata fiumi GloFAS (Open-Meteo)', example: 'mare Genova', group: 'Quotidiano' },
    { id: 'weather', title: 'Meteo live, UV e sparkline (Open-Meteo)', example: 'meteo Genova', group: 'Quotidiano' },
    { id: 'air_quality', title: 'Qualita aria EAQI e pollini (Open-Meteo)', example: 'aria Genova', group: 'Quotidiano' },
    { id: 'ingv_quake', title: 'Ultimi terremoti Italia (INGV ufficiale)', example: 'terremoti italia', group: 'Quotidiano' },
    { id: 'osm_geo', title: 'Mappa e coordinate OpenStreetMap', example: 'mappa Piazza De Ferrari Genova', group: 'Quotidiano' },
    { id: 'osm_route', title: 'Distanza e tempi percorso auto (OSRM)', example: 'distanza Genova -> Milano', group: 'Quotidiano' },
    { id: 'cap_lookup', title: 'Lookup CAP / Codice Postale', example: 'cap 16121', group: 'Quotidiano' },
    { id: 'fx_rate', title: 'Cambio valute ufficiale BCE', example: 'cambio 100 EUR in USD', group: 'Quotidiano' },
    { id: 'food_ean', title: 'Prodotto alimentare EAN (OpenFoodFacts)', example: 'ean 8076800195057', group: 'Quotidiano' },
    { id: 'holidays_world', title: 'Festivita pubbliche mondiali (Nager.Date)', example: 'festivi 2026 US', group: 'Quotidiano' },
    { id: 'wiki_context', title: 'Contesto enciclopedico verificato (Wikipedia)', example: 'wiki Proxmox', group: 'Quotidiano' },
  ];

  FT.connectors = {
    register: register,
    list: list,
    catalog: function () { return CATALOG.slice(); },
    declaredOrigins: declaredOrigins,
    getMode: getMode,
    setConnected: setConnected,
    match: match,
    notPlace: notPlace,
    coordParams: coordParams,
    locate: locate,
    detectEntity: detectEntity,
    execute: execute,
    syncAirlock: syncAirlock,
    isAirlockStale: isAirlockStale,
    clearCache: clearCache,
    cacheStats: cacheStats,
  };
})(typeof self !== 'undefined' ? self : this);
