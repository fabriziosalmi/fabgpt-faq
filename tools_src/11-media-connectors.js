/* Browser-Pure Media Card & Verified 3rd-Party Media Whitelist
 * ============================================================
 * Enforces the 3-mode contract (AIRGAP / AIRLOCK / CONNECTED) for images,
 * native audio/video, and sandboxed iframes:
 *   - Strict third-party domain whitelist (Single Source of Truth for build.py CSP)
 *   - Zero remote bytes before explicit user click + origin consent (local SVG facade)
 *   - Zero innerHTML: all DOM nodes built via createElement / textContent
 *   - crossorigin="anonymous" on all remote native media (preserves credentials:'omit')
 *   - Strict static YouTube ID allowlist (only repo-approved institutional IDs)
 *   - Always-visible text fallback + mandatory license/author attribution
 */
(function (root) {
  'use strict';
  var FT = (typeof module === 'object' && module.exports) ? module.exports : root.FabTools;
  if (!FT || !FT.connectors) return;
  var C = FT.connectors;

  /* ---------- Strict Third-Party Media Whitelist (extracted by build.py into CSP) ---------- */
  var WHITELIST = {
    mediaImgOrigins: [
      'https://thumb.wikimedia.org',
      'https://upload.wikimedia.org',
      'https://view.eumetsat.int',
    ],
    mediaAvOrigins: [
      'https://upload.wikimedia.org',
    ],
    mediaFrameOrigins: [
      'https://www.youtube-nocookie.com',
    ],
  };

  /* Static YouTube institutional video ID allowlist (Option 2: strict ID gate).
   * Add verified institutional IDs here (DPC, INGV, ACN, CertMate). Any unlisted ID is rejected fail-closed. */
  var YT_ALLOWLIST = Object.create(null);

  function allowYouTube(id, meta) {
    if (!/^[A-Za-z0-9_-]{11}$/.test(String(id || ''))) return false;
    YT_ALLOWLIST[id] = {
      id: id,
      title: String((meta && meta.title) || ('Video ' + id)),
      channel: String((meta && meta.channel) || 'Canale istituzionale'),
      license: String((meta && meta.license) || 'YouTube Standard (embed)'),
      sourceUrl: 'https://www.youtube.com/watch?v=' + id,
      summary: String((meta && meta.summary) || ''),
      steps: Array.isArray(meta && meta.steps) ? meta.steps.slice() : [],
    };
    return true;
  }

  /* Verified canonical test video (Google for Developers embedded player demo, verified via oEmbed) */
  allowYouTube('M7lc1UVf-VE', {
    title: 'YouTube Developers Live: Embedded Web Player',
    channel: 'Google for Developers',
    license: 'YouTube Standard (embed)',
    summary: 'Video canonico di test per verificare il player YouTube embeddato dietro facade locale, consenso esplicito e iframe sandboxed su www.youtube-nocookie.com.',
    steps: [
      'Prima del click sul facade: 0 byte verso YouTube e nessuna miniatura remota.',
      'Dopo il consenso: iframe sandboxed su www.youtube-nocookie.com con referrerpolicy strict-origin-when-cross-origin.',
      'Qualsiasi altro ID YouTube non presente nella allowlist statica viene bloccato fail-closed.',
    ],
  });

  function isAllowedMediaUrl(url, kind) {
    var parsed;
    try { parsed = new URL(String(url)); } catch (_) { return false; }
    if (parsed.protocol !== 'https:') return false;
    var list = kind === 'frame'
      ? WHITELIST.mediaFrameOrigins
      : (kind === 'av' ? WHITELIST.mediaAvOrigins : WHITELIST.mediaImgOrigins);
    return list.indexOf(parsed.origin) !== -1;
  }

  function stripHtml(s) {
    return String(s || '').replace(/<[^>]+>/g, ' ').replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&').replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/\s+/g, ' ').trim();
  }

  async function sha256Hex(buf) {
    var d = await crypto.subtle.digest('SHA-256', buf);
    return Array.from(new Uint8Array(d)).map(function (b) { return b.toString(16).padStart(2, '0'); }).join('');
  }

  async function verifiedBlobUrl(asset, base) {
    var target = new URL(asset.path, new URL(base || './', root.location ? root.location.href : 'https://localhost/'));
    var res = await fetch(target, { credentials: 'omit', referrerPolicy: 'no-referrer', cache: 'force-cache' });
    if (!res.ok) throw new Error('HTTP ' + res.status + ' for ' + asset.path);
    var buf = await res.arrayBuffer();
    if (typeof asset.bytes === 'number' && buf.byteLength !== asset.bytes) {
      throw new Error('Unexpected byte length for ' + asset.path);
    }
    if (asset.sha256 && (await sha256Hex(buf)) !== asset.sha256) {
      throw new Error('SHA-256 mismatch for ' + asset.path);
    }
    return URL.createObjectURL(new Blob([buf], { type: asset.mime || 'application/octet-stream' }));
  }

  function domEl(doc, tag, attrs, text) {
    var n = doc.createElement(tag);
    if (attrs) {
      Object.keys(attrs).forEach(function (k) {
        var v = attrs[k];
        if (v !== undefined && v !== false && v !== null) {
          n.setAttribute(k, v === true ? '' : String(v));
        }
      });
    }
    if (text !== undefined) n.textContent = text;
    return n;
  }

  /* ---------- media_card Interactive DOM Mounter (zero innerHTML) ---------- */
  function mountCard(container, spec) {
    if (!container || !spec || spec.type !== 'media_card') return null;
    var doc = container.ownerDocument || document;
    var state = 'poster';
    container.textContent = '';
    container.classList.add('mc-card');
    container.setAttribute('role', 'figure');
    container.setAttribute('aria-label', spec.title || 'Media');
    container.dataset.state = state;

    function setState(next) {
      state = next;
      container.dataset.state = next;
    }

    // Header
    var head = domEl(doc, 'div', { class: 'mc-head' });
    var headLeft = domEl(doc, 'div', { class: 'mc-head-left' });
    if (spec.kicker) headLeft.appendChild(domEl(doc, 'div', { class: 'mc-kicker' }, spec.kicker));
    headLeft.appendChild(domEl(doc, 'div', { class: 'mc-title' }, spec.title || 'Media'));
    head.appendChild(headLeft);
    var badgeLabel = spec.badge || (spec.kind === 'youtube_nocookie' ? 'Facade · YouTube' : 'Online · Facade');
    head.appendChild(domEl(doc, 'span', { class: 'mc-badge' }, badgeLabel));
    container.appendChild(head);

    // Stage (16:9)
    var stage = domEl(doc, 'div', { class: 'mc-stage', 'data-aspect': spec.aspect || '16:9' });
    container.appendChild(stage);

    function renderPoster() {
      stage.textContent = '';
      setState('poster');
      var wrap = domEl(doc, 'div', { class: 'mc-facade' });
      wrap.appendChild(domEl(doc, 'div', { class: 'mc-facade-origin' }, spec.originLabel || 'Contenuto remoto'));
      if (spec.subtitle) wrap.appendChild(domEl(doc, 'div', { class: 'mc-facade-sub' }, spec.subtitle));
      var btn = domEl(doc, 'button', { type: 'button', class: 'mc-play-btn' },
        spec.kind === 'youtube_nocookie' ? 'Carica video (richiede consenso)' : 'Carica media da ' + (spec.originHost || 'origine verificata'));
      btn.addEventListener('click', renderConsent);
      wrap.appendChild(btn);
      stage.appendChild(wrap);
    }

    function renderConsent() {
      stage.textContent = '';
      setState('consent');
      var box = domEl(doc, 'div', { class: 'mc-consent' });
      var msg = spec.kind === 'youtube_nocookie'
        ? 'Aprire questo video invia il tuo IP e l\'origine della pagina a www.youtube-nocookie.com (iframe sandboxed, nessun cookie prima del click).'
        : 'Caricare questo media contatta ' + (spec.originHost || 'l\'origine dichiarata') + ' con crossorigin="anonymous" (senza cookie di terze parti).';
      box.appendChild(domEl(doc, 'p', { class: 'mc-consent-text' }, msg));
      var row = domEl(doc, 'div', { class: 'mc-consent-actions' });
      var okBtn = domEl(doc, 'button', { type: 'button', class: 'mc-btn-ok' }, spec.kind === 'youtube_nocookie' ? 'Apri video' : 'Carica ora');
      var noBtn = domEl(doc, 'button', { type: 'button', class: 'mc-btn-cancel' }, 'Annulla');
      okBtn.addEventListener('click', loadMedia);
      noBtn.addEventListener('click', renderPoster);
      row.appendChild(okBtn);
      row.appendChild(noBtn);
      box.appendChild(row);
      stage.appendChild(box);
    }

    function showError(msg) {
      stage.textContent = '';
      setState('error');
      stage.appendChild(domEl(doc, 'p', { class: 'mc-error', role: 'status' }, msg || 'Media non disponibile: consulta i dettagli testuali qui sotto.'));
    }

    function loadMedia() {
      stage.textContent = '';
      setState('loading');
      try {
        if (spec.kind === 'youtube_nocookie') {
          var allowed = YT_ALLOWLIST[spec.videoId];
          if (!allowed) {
            showError('Video bloccato fail-closed: ID non presente nella allowlist istituzionale.');
            return;
          }
          var embedUrl = 'https://www.youtube-nocookie.com/embed/' + encodeURIComponent(spec.videoId) + '?rel=0&playsinline=1';
          if (!isAllowedMediaUrl(embedUrl, 'frame')) {
            showError('Origine iframe non autorizzata.');
            return;
          }
          var ifr = domEl(doc, 'iframe', {
            class: 'mc-iframe',
            src: embedUrl,
            title: spec.title || 'Video istituzionale',
            sandbox: 'allow-scripts allow-same-origin allow-presentation',
            allow: 'fullscreen; picture-in-picture',
            referrerpolicy: 'strict-origin-when-cross-origin',
            loading: 'lazy',
          });
          stage.appendChild(ifr);
          setState('ready');
          return;
        }

        if (spec.kind === 'image_sequence' && Array.isArray(spec.frames) && spec.frames.length) {
          for (var fi = 0; fi < spec.frames.length; fi++) {
            if (!isAllowedMediaUrl(spec.frames[fi].url, 'img')) {
              showError('Origine frame non presente nella whitelist media.');
              return;
            }
          }
          var idx = spec.frames.length - 1;
          var seqImg = domEl(doc, 'img', {
            class: 'mc-img',
            src: spec.frames[idx].url,
            alt: spec.alt || spec.title || 'Sequenza satellitare',
            crossorigin: 'anonymous',
            referrerpolicy: 'no-referrer',
            decoding: 'async',
          });
          seqImg.addEventListener('error', function () { showError('Impossibile caricare il frame satellitare da ' + (spec.originHost || 'upstream') + '.'); });
          var cap = domEl(doc, 'div', { class: 'mc-seq-bar' });
          var tsEl = domEl(doc, 'span', { class: 'mc-seq-ts' }, 'Frame: ' + spec.frames[idx].label);
          var prevBtn = domEl(doc, 'button', { type: 'button', class: 'mc-seq-btn' }, 'Prec');
          var nextBtn = domEl(doc, 'button', { type: 'button', class: 'mc-seq-btn' }, 'Succ');
          var setFrame = function (n) {
            idx = (n + spec.frames.length) % spec.frames.length;
            seqImg.src = spec.frames[idx].url;
            tsEl.textContent = 'Frame: ' + spec.frames[idx].label;
          };
          prevBtn.addEventListener('click', function () { setFrame(idx - 1); });
          nextBtn.addEventListener('click', function () { setFrame(idx + 1); });
          cap.appendChild(tsEl);
          cap.appendChild(prevBtn);
          cap.appendChild(nextBtn);
          stage.appendChild(seqImg);
          stage.appendChild(cap);
          setState('ready');
          return;
        }

        if (spec.kind === 'video' || spec.kind === 'audio') {
          if (!isAllowedMediaUrl(spec.url, 'av')) {
            showError('Origine audio/video non presente nella whitelist media.');
            return;
          }
          var av = domEl(doc, spec.kind, {
            class: 'mc-av',
            src: spec.url,
            controls: true,
            crossorigin: 'anonymous',
            preload: 'metadata',
            playsinline: true,
          });
          av.addEventListener('error', function () { showError('Errore di riproduzione media.'); });
          stage.appendChild(av);
          setState('ready');
          return;
        }

        // Default: native remote image
        if (!isAllowedMediaUrl(spec.url, 'img')) {
          showError('Origine immagine non presente nella whitelist media.');
          return;
        }
        var img = domEl(doc, 'img', {
          class: 'mc-img',
          src: spec.url,
          alt: spec.alt || spec.title || 'Immagine',
          crossorigin: 'anonymous',
          referrerpolicy: 'no-referrer',
          decoding: 'async',
        });
        img.addEventListener('error', function () { showError('Impossibile caricare l\'immagine da ' + (spec.originHost || 'upstream') + '.'); });
        stage.appendChild(img);
        setState('ready');
      } catch (err) {
        showError(String(err && err.message ? err.message : err));
      }
    }

    renderPoster();

    // Mandatory attribution footer
    if (spec.attribution || spec.sourceUrl || spec.license) {
      var attr = domEl(doc, 'div', { class: 'mc-attr' });
      if (spec.attribution) attr.appendChild(domEl(doc, 'span', {}, spec.attribution));
      if (spec.license) {
        if (spec.attribution) attr.appendChild(doc.createTextNode(' · '));
        attr.appendChild(domEl(doc, 'span', {}, spec.license));
      }
      if (spec.sourceUrl && /^https:\/\//.test(spec.sourceUrl)) {
        attr.appendChild(doc.createTextNode(' · '));
        attr.appendChild(domEl(doc, 'a', { href: spec.sourceUrl, target: '_blank', rel: 'noopener noreferrer' }, 'Fonte'));
      }
      container.appendChild(attr);
    }

    // Always-visible text fallback (zero dead-ends, printable)
    if (spec.textFallback && (spec.textFallback.summary || (spec.textFallback.steps && spec.textFallback.steps.length))) {
      var fb = domEl(doc, 'div', { class: 'mc-fallback' });
      if (spec.textFallback.summary) fb.appendChild(domEl(doc, 'p', { class: 'mc-fb-sum' }, spec.textFallback.summary));
      if (Array.isArray(spec.textFallback.steps) && spec.textFallback.steps.length) {
        var ol = domEl(doc, 'ol', { class: 'mc-fb-steps' });
        spec.textFallback.steps.forEach(function (st) { ol.appendChild(domEl(doc, 'li', {}, st)); });
        fb.appendChild(ol);
      }
      container.appendChild(fb);
    }

    return { getState: function () { return state; }, load: loadMedia, reset: renderPoster };
  }

  /* ---------- M1. Wikimedia Commons (CORS * verified; thumb.wikimedia.org 500px standard bucket) ---------- */
  C.register({
    id: 'commons_media',
    category: 'media',
    origins: ['https://commons.wikimedia.org'],
    dataSent: 'termine di ricerca (Wikimedia Commons API)',
    ttlMs: 3600000,
    priority: 75,
    match: function (text) {
      var m = text.match(/^(?:immagine|foto|commons)\s+(.{2,80})\s*[?!.]*$/i);
      if (!m) return null;
      return { params: { q: m[1].trim() }, label: 'Wikimedia Commons: ' + m[1].trim() };
    },
    run: async function (params, rt) {
      var url = 'https://commons.wikimedia.org/w/api.php?action=query&generator=search&gsrnamespace=6&gsrlimit=5&gsrsearch=' +
        encodeURIComponent(params.q) + '&prop=imageinfo&iiprop=url|size|mime|extmetadata&iiurlwidth=500&format=json&origin=*';
      var res = await rt.getJson(url);
      var pages = res.data && res.data.query && res.data.query.pages ? Object.values(res.data.query.pages) : [];
      var pick = null;
      for (var i = 0; i < pages.length; i++) {
        var ii = pages[i].imageinfo && pages[i].imageinfo[0];
        if (!ii) continue;
        var mime = String(ii.mime || '');
        if (/^image\/(jpeg|png|webp|svg\+xml)$/i.test(mime)) {
          var candidateUrl = ii.thumburl || ii.url;
          if (isAllowedMediaUrl(candidateUrl, 'img')) {
            pick = { title: String(pages[i].title || '').replace(/^File:/, ''), info: ii, url: candidateUrl };
            break;
          }
        }
      }
      if (!pick) return null;
      return { pick: pick, origin: res.origin, cached: res.cached, latencyMs: res.latencyMs, fetchedAt: res.fetchedAt };
    },
    render: function (res, params) {
      var p = res.pick;
      var meta = (p.info && p.info.extmetadata) || {};
      var artist = stripHtml(meta.Artist && meta.Artist.value) || 'Autore Wikimedia Commons';
      var license = stripHtml(meta.LicenseShortName && meta.LicenseShortName.value) || 'Licenza libera';
      var desc = stripHtml(meta.ImageDescription && meta.ImageDescription.value).slice(0, 220);
      var srcPage = p.info.descriptionurl || ('https://commons.wikimedia.org/wiki/File:' + encodeURIComponent(p.title));
      var host = '';
      try { host = new URL(p.url).hostname; } catch (_) { host = 'thumb.wikimedia.org'; }
      var md = '**Wikimedia Commons: ' + p.title + '**\n\n' +
        (desc ? desc + '\n\n' : '') +
        '- **Autore:** ' + artist + '\n' +
        '- **Licenza:** ' + license + '\n' +
        '- **Dimensioni:** ' + (p.info.width || '?') + 'x' + (p.info.height || '?') + ' px (`' + (p.info.mime || 'image') + '`)\n' +
        '- **Fonte:** [' + srcPage + '](' + srcPage + ')';
      return {
        kind: 'live_media_commons',
        label: 'Commons: ' + params.q,
        answer: md,
        card: {
          type: 'media_card',
          kind: 'image',
          kicker: 'WIKIMEDIA COMMONS · LICENZA LIBERA',
          badge: license,
          title: p.title,
          subtitle: desc || ('Immagine ' + (p.info.width || '') + 'x' + (p.info.height || '') + ' px'),
          originLabel: 'Immagine verificata · ' + host,
          originHost: host,
          url: p.url,
          alt: desc || p.title,
          attribution: artist,
          license: license,
          sourceUrl: srcPage,
          textFallback: { summary: desc || ('File multimediale su Wikimedia Commons: ' + p.title) },
        },
        suggest: [
          { label: 'Wikipedia: ' + params.q, q: 'wiki ' + params.q, accent: true },
          'cos-e-un-air-gap',
        ],
      };
    },
  });

  /* ---------- M3. EUMETSAT View Satellite Italia (CORS * verified PNG GetMap) ---------- */
  C.register({
    id: 'eumetsat_sat',
    category: 'media',
    origins: ['https://view.eumetsat.int'],
    dataSent: 'nessun parametro personale (bounding box Italia fisso)',
    ttlMs: 900000,
    priority: 79,
    match: function (text) {
      var m = text.match(/^(?:satellite|satellitare|eumetsat|nuvole)\s*(?:italia|europa|meteo)?\s*[?!.]*$/i);
      if (!m) return null;
      return { params: { region: 'italia' }, label: 'Satellite EUMETSAT Italia' };
    },
    run: async function () {
      // Build 4 hourly WMS GetMap frames ending 30 min ago (zero metadata egress; images load only after facade click)
      var now = Date.now() - 1800000;
      var step = 3600000;
      var end = Math.floor(now / step) * step;
      var frames = [];
      for (var i = 3; i >= 0; i--) {
        var dt = new Date(end - i * step);
        var iso = dt.toISOString().replace(/\.\d{3}Z$/, 'Z');
        var hhmm = iso.slice(11, 16) + ' UTC';
        var u = 'https://view.eumetsat.int/geoserver/ows?service=WMS&version=1.3.0&request=GetMap' +
          '&layers=msg_iodc:rgb_naturalenhncd&bbox=35.0,6.0,47.5,19.0&crs=EPSG:4326&width=680&height=510&format=image/png&time=' +
          encodeURIComponent(iso);
        frames.push({ url: u, label: hhmm });
      }
      return { frames: frames, origin: 'https://view.eumetsat.int', cached: false, latencyMs: 0, fetchedAt: new Date().toISOString() };
    },
    render: function (res) {
      var last = res.frames[res.frames.length - 1];
      var md = '**Satellite Meteosat EUMETSAT (Italia, Natural Enhanced RGB)**\n\n' +
        '- **Layer:** `msg_iodc:rgb_naturalenhncd` (copertura nuvolosa e fronti)\n' +
        '- **Ultimo frame:** `' + last.label + '` (4 frame orari navigabili)\n' +
        '- **Caricamento:** dietro facade locale con `crossorigin="anonymous"`';
      return {
        kind: 'live_media_sat',
        label: 'Satellite EUMETSAT Italia',
        answer: md,
        card: {
          type: 'media_card',
          kind: 'image_sequence',
          aspect: '4:3',
          kicker: 'EUMETSAT VIEW · SATELLITE ITALIA',
          badge: '4 frame · WMS',
          title: 'Copertura nuvolosa Italia (Meteosat)',
          subtitle: 'Ultimo scatto ' + last.label + ' · Natural Enhanced RGB',
          originLabel: 'Immagini PNG · view.eumetsat.int',
          originHost: 'view.eumetsat.int',
          frames: res.frames,
          alt: 'Immagine satellitare EUMETSAT della copertura nuvolosa sull\'Italia',
          attribution: 'EUMETSAT',
          license: 'EUMETSAT View WMS',
          sourceUrl: 'https://view.eumetsat.int/',
          textFallback: {
            summary: 'Immagine satellitare istituzionale EUMETSAT (Meteosat, canale Natural Enhanced RGB) sull\'area italiana.',
            steps: [
              'Le nubi alte e i temporali intensi appaiono in bianco/ciano brillante.',
              'Usa i pulsanti Prec / Succ per confrontare il movimento del fronte nelle ultime 4 ore.',
              'Per valutare il rischio al suolo verifica sempre il bollettino ufficiale della Protezione Civile.',
            ],
          },
        },
        suggest: [
          { label: 'Allerta DPC Genova', q: 'allerta Genova', accent: true },
          { label: 'Mare Genova', q: 'mare Genova' },
          { label: 'Meteo Genova', q: 'meteo Genova' },
        ],
      };
    },
  });

  /* ---------- M4. YouTube Institutional Embed (Strict Static ID Allowlist + Facade) ---------- */
  C.register({
    id: 'youtube_embed',
    category: 'media',
    origins: ['https://www.youtube-nocookie.com'],
    dataSent: 'ID video YouTube (solo dopo click esplicito su facade)',
    ttlMs: 3600000,
    priority: 81,
    match: function (text) {
      var m = text.match(/^(?:video\s+)?(?:https?:\/\/(?:www\.|m\.)?(?:youtube\.com\/watch\?[^\s]*v=|youtu\.be\/|youtube-nocookie\.com\/embed\/))([A-Za-z0-9_-]{11})(?:[^\s]*)?\s*$/i);
      if (m) return { params: { videoId: m[1] }, label: 'YouTube embed ' + m[1] };
      var mId = text.match(/^(?:video|yt)\s+([A-Za-z0-9_-]{11})\s*[?!.]*$/i);
      if (mId) return { params: { videoId: mId[1] }, label: 'YouTube embed ' + mId[1] };
      return null;
    },
    run: async function (params) {
      var entry = YT_ALLOWLIST[params.videoId] || null;
      return { allowed: !!entry, entry: entry, origin: 'https://www.youtube-nocookie.com', cached: true, latencyMs: 0, fetchedAt: new Date().toISOString() };
    },
    render: function (res, params) {
      if (!res.allowed) {
        var mdBlk = '**Embed YouTube bloccato (allowlist stretta):** l\'ID `' + params.videoId + '` non e presente nella whitelist istituzionale versionata nel repository.\n\n' +
          '- **Politica:** 0 byte inviati a YouTube, nessun `<iframe>` montato.\n' +
          '- **Dominio autorizzato:** solo `www.youtube-nocookie.com` per ID esplicitamente approvati.';
        return {
          kind: 'live_media_blocked',
          label: 'YouTube bloccato (non in allowlist)',
          answer: mdBlk,
          card: {
            type: 'kv_card',
            kicker: 'MEDIA WHITELIST · FAIL-CLOSED',
            badge: 'BLOCCATO',
            icon: 'shieldWarn',
            title: 'YouTube ID non autorizzato',
            subtitle: 'Sono ammessi solo video istituzionali nella whitelist statica',
            rows: [
              { k: 'ID richiesto', v: params.videoId },
              { k: 'Egress effettuato', v: '0 byte (bloccato prima del DOM)', accent: true },
              { k: 'Dominio embed', v: 'www.youtube-nocookie.com (solo allowlist)' },
            ],
          },
          suggest: ['cos-e-un-air-gap', 'content-security-policy-strict'],
        };
      }
      var e = res.entry;
      return {
        kind: 'live_media_yt',
        label: 'Video: ' + e.title,
        answer: '**' + e.title + '** (' + e.channel + ')\n\n' + (e.summary || '') + '\n\nFonte: [' + e.sourceUrl + '](' + e.sourceUrl + ')',
        card: {
          type: 'media_card',
          kind: 'youtube_nocookie',
          kicker: 'YOUTUBE INSTITUTIONAL · FACADE',
          badge: 'Consenso richiesto',
          title: e.title,
          subtitle: e.channel,
          originLabel: 'Embed sandboxed · www.youtube-nocookie.com',
          originHost: 'www.youtube-nocookie.com',
          videoId: e.id,
          attribution: e.channel,
          license: e.license,
          sourceUrl: e.sourceUrl,
          textFallback: { summary: e.summary, steps: e.steps },
        },
        suggest: ['cos-e-un-air-gap'],
      };
    },
  });

  FT.media = {
    WHITELIST: WHITELIST,
    YT_ALLOWLIST: YT_ALLOWLIST,
    allowYouTube: allowYouTube,
    isAllowedMediaUrl: isAllowedMediaUrl,
    verifiedBlobUrl: verifiedBlobUrl,
    mountCard: mountCard,
  };
})(typeof self !== 'undefined' ? self : this);
