/* FabGPT-FAQ: Editorial Apple-Like Responsive SVG Card Renderer (tools_src/07-cards-svg.js).
 * Strictly decoupled Desktop (viewBox 680, generous 18-20px icons) vs Mobile (viewBox 360, 1-col, 1:1 legible).
 * Theme-aware across Paper, Obsidian, and E-Ink skins; zero external deps; 100% pure & unit-testable.
 * Card types: weather_card, advisory_card, status_card, dns_card, fx_card, reference_card, aqi_card, geo_card, kv_card.
 */
(function (root) {
  'use strict';
  var FT = (typeof module === 'object' && module.exports) ? module.exports : root.FabTools;
  if (!FT) return;

  var UI_FONT = '-apple-system, BlinkMacSystemFont, "SF Pro Display", "SF Pro Text", "Inter", system-ui, sans-serif';

  function esc(s) {
    return String(s == null ? '' : s)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function trunc(s, max) {
    var str = String(s == null ? '' : s).trim();
    if (str.length <= max) return str;
    return str.slice(0, Math.max(1, max - 1)).trim() + '...';
  }

  function wrapLines(text, maxChars, maxLines) {
    var words = String(text || '').trim().split(/\s+/).filter(Boolean);
    var lines = [];
    var cur = '';
    for (var i = 0; i < words.length; i++) {
      var w = words[i];
      if (!cur) cur = w;
      else if (cur.length + 1 + w.length <= maxChars) cur += ' ' + w;
      else {
        lines.push(cur);
        cur = w;
        if (lines.length >= maxLines - 1) break;
      }
    }
    if (cur && lines.length < maxLines) lines.push(cur);
    if (lines.length === maxLines && words.join(' ').length > lines.join(' ').length) {
      lines[maxLines - 1] = trunc(lines[maxLines - 1], maxChars);
    }
    return lines;
  }

  /* ---------- Minimalist 16x16 Vector Icons (SF Symbols geometry, scaled cleanly per viewport) ---------- */
  var ICONS = {
    sun: '<circle cx="8" cy="8" r="3"/><path d="M8 1.5v1.6M8 12.9v1.6M1.5 8h1.6M12.9 8h1.6M3.4 3.4l1.1 1.1M11.5 11.5l1.1 1.1M12.6 3.4l-1.1 1.1M4.5 11.5l-1.1 1.1"/>',
    shield: '<path d="M8 1.8 2.8 4v3.8c0 3.3 2.2 5.6 5.2 6.6 3-1 5.2-3.3 5.2-6.6V4L8 1.8Z"/><path d="M8 5.6v3M8 10.6h.01"/>',
    shieldOk: '<path d="M8 1.8 2.8 4v3.8c0 3.3 2.2 5.6 5.2 6.6 3-1 5.2-3.3 5.2-6.6V4L8 1.8Z"/><path d="m5.6 8.1 1.6 1.6 3.2-3.3"/>',
    pulse: '<path d="M1.5 8.5h2.6l1.7-4.5 2.4 8 1.7-3.5h4.6"/>',
    globe: '<circle cx="8" cy="8" r="6"/><path d="M2 8h12M8 2a9.2 9.2 0 0 1 2.4 6A9.2 9.2 0 0 1 8 14a9.2 9.2 0 0 1-2.4-6A9.2 9.2 0 0 1 8 2Z"/>',
    exchange: '<path d="M2.5 5.5h10.5M10 2.8l3 2.7-3 2.7M13.5 10.5H3M6 7.8l-3 2.7 3 2.7"/>',
    book: '<path d="M2.5 3.5h4a2 2 0 0 1 1.5.7 2 2 0 0 1 1.5-.7h4v9.5h-4a2 2 0 0 0-1.5.7 2 2 0 0 0-1.5-.7h-4Z"/><path d="M8 4.2v9.5"/>',
    thermo: '<path d="M9.5 9.2V3.8a1.5 1.5 0 0 0-3 0v5.4a2.7 2.7 0 1 0 3 0Z"/><path d="M8 7v3.2"/>',
    drop: '<path d="M8 2.2C6 5.1 4 7.2 4 9.5a4 4 0 0 0 8 0C12 7.2 10 5.1 8 2.2Z"/>',
    wind: '<path d="M2 6.2h8.2a1.8 1.8 0 1 0-1.8-1.8M2 9.5h10.2a1.8 1.8 0 1 1-1.8 1.8M2 12.5h5.5"/>',
    checkCircle: '<circle cx="8" cy="8" r="6"/><path d="m5.5 8.2 1.7 1.7 3.4-3.6"/>',
    warnTri: '<path d="M7.1 2.6 1.8 12a1 1 0 0 0 .9 1.5h10.6a1 1 0 0 0 .9-1.5L8.9 2.6a1 1 0 0 0-1.8 0Z"/><path d="M8 6.2v3.1M8 11.4h.01"/>',
    xCircle: '<circle cx="8" cy="8" r="6"/><path d="m5.8 5.8 4.4 4.4M10.2 5.8l-4.4 4.4"/>',
    infoCircle: '<circle cx="8" cy="8" r="6"/><path d="M8 7.3v3.5M8 5.1h.01"/>',
    arrowRight: '<path d="M3 8h10M9.2 4.2 13 8l-3.8 3.8"/>',
    clock: '<circle cx="8" cy="8" r="6"/><path d="M8 4.8V8l2.2 1.4"/>',
    calendar: '<rect x="2.2" y="3.2" width="11.6" height="10.6" rx="2"/><path d="M5.2 1.8v2.6M10.8 1.8v2.6M2.2 6.6h11.6"/>',
    extLink: '<path d="M9.5 2.5h4v4M13.5 2.5 7.5 8.5M11.8 9.2v3.1a1.2 1.2 0 0 1-1.2 1.2H3.7a1.2 1.2 0 0 1-1.2-1.2V5.4a1.2 1.2 0 0 1 1.2-1.2h3.1"/>',
    leaf: '<path d="M13.5 2.5C8 2.5 3.5 5.8 3.5 11.2c0 .8.1 1.5.3 2.3.8.2 1.5.3 2.3.3 5.4 0 8.4-4.5 7.4-11.3Z"/><path d="M3.5 13.5 9.5 7.5"/>',
    pin: '<path d="M8 14.2s4.8-3.8 4.8-7.4a4.8 4.8 0 1 0-9.6 0c0 3.6 4.8 7.4 4.8 7.4Z"/><circle cx="8" cy="6.8" r="1.7"/>',
    route: '<circle cx="3.8" cy="4" r="1.8"/><circle cx="12.2" cy="12" r="1.8"/><path d="M5.6 4h3.2a2.2 2.2 0 0 1 0 4.4H7.2a2.2 2.2 0 0 0 0 4.4h3.2"/>',
    pkg: '<path d="M8 1.8 13.5 4.8v6.4L8 14.2 2.5 11.2V4.8L8 1.8Z"/><path d="M2.5 4.8 8 7.8l5.5-3M8 7.8v6.4"/>',
  };

  function icon(name, x, y, size, color) {
    var path = ICONS[name];
    if (!path) return '';
    var s = (size || 18) / 16;
    return '<g transform="translate(' + x + ',' + y + ') scale(' + s.toFixed(3) + ')" fill="none" stroke="' + (color || 'var(--text-dim)') + '" stroke-width="1.65" stroke-linecap="round" stroke-linejoin="round">' + path + '</g>';
  }

  function layoutFor(opts) {
    var mobile = !!(opts && opts.variant === 'mobile');
    var W = mobile ? 360 : 680;
    var PAD = mobile ? 16 : 24;
    return {
      mobile: mobile,
      W: W,
      PAD: PAD,
      INNER: W - PAD * 2,
      icHdr: mobile ? 15 : 20,
      icBody: mobile ? 15 : 19,
      icSm: mobile ? 13 : 16,
    };
  }

  function svgShell(L, h, ariaLabel, body) {
    return '<svg class="live-card-svg ' + (L.mobile ? 'is-mobile' : 'is-desktop') + '" xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ' + L.W + ' ' + h + '" width="100%" role="img" aria-label="' + esc(ariaLabel) + '">' +
      '<rect x="0.5" y="0.5" width="' + (L.W - 1) + '" height="' + (h - 1) + '" rx="14" fill="var(--bg-raised)" stroke="var(--border-strong)" stroke-width="1"/>' +
      body +
      '</svg>';
  }

  function headerRow(L, iconName, kicker, rightText, accentColor, rightIcon) {
    var col = accentColor || 'var(--accent)';
    var hdrH = L.mobile ? 42 : 48;
    var ty = L.mobile ? 26 : 30;
    var iy = L.mobile ? 14 : 15;
    var cleanKicker = L.mobile && kicker.length > 20 && kicker.indexOf(' · ') > 0
      ? kicker.split(' · ')[0]
      : trunc(kicker, L.mobile ? 22 : 40);
    var out = icon(iconName, L.PAD, iy, L.icHdr, col) +
      '<text x="' + (L.PAD + L.icHdr + 8) + '" y="' + ty + '" font-family=\'' + UI_FONT + '\' font-size="' + (L.mobile ? 10.5 : 11.5) + '" font-weight="600" letter-spacing="0.06em" fill="var(--text-dim)">' + esc(cleanKicker) + '</text>';
    if (rightText) {
      var rt = trunc(rightText, L.mobile ? 16 : 34);
      var hasRIc = !!(rightIcon && !L.mobile);
      var rx = hasRIc ? (L.W - L.PAD - L.icSm - 8) : (L.W - L.PAD);
      out += '<text x="' + rx + '" y="' + ty + '" text-anchor="end" font-family=\'' + UI_FONT + '\' font-size="' + (L.mobile ? 11 : 12) + '" font-weight="500" fill="var(--text-dim)">' + esc(rt) + '</text>';
      if (hasRIc) {
        out += icon(rightIcon, L.W - L.PAD - L.icSm, 17, L.icSm, 'var(--text-dim)');
      }
    }
    out += '<line x1="' + L.PAD + '" y1="' + hdrH + '" x2="' + (L.W - L.PAD) + '" y2="' + hdrH + '" stroke="var(--border)" stroke-width="1"/>';
    return out;
  }

  function weatherGlyph(code, x, y, scale) {
    var c = Number(code);
    var sc = scale || 1.25;
    var g = '<g transform="translate(' + x + ',' + y + ') scale(' + sc + ')" fill="none" stroke="var(--accent)" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round">';
    if (c === 0 || c === 1) {
      g += '<circle cx="18" cy="18" r="7"/>' +
        '<path d="M18 4v3M18 29v3M4 18h3M29 18h3M8.1 8.1l2.1 2.1M25.8 25.8l2.1 2.1M27.9 8.1l-2.1 2.1M10.2 25.8l-2.1 2.1"/>';
    } else if (c === 2) {
      g += '<circle cx="13" cy="13" r="5" stroke="var(--sem-gate)"/>' +
        '<path d="M13 4v2M4 13h2M6.8 6.8l1.4 1.4" stroke="var(--sem-gate)"/>' +
        '<path d="M11 27h16a5.5 5.5 0 0 0 .8-10.9A7.5 7.5 0 0 0 13.4 15 5.2 5.2 0 0 0 11 27Z" fill="var(--bg-raised)" stroke="var(--text)"/>';
    } else if (c === 45 || c === 48) {
      g += '<path d="M7 13h22M5 19h26M9 25h18" stroke="var(--text-dim)"/>';
    } else if (c >= 95) {
      g += '<path d="M10 22h17a5 5 0 0 0 .7-9.9A7 7 0 0 0 14 11a5 5 0 0 0-4 11Z" stroke="var(--text)"/>' +
        '<path d="M19 22l-3 6h4l-2 5" stroke="var(--sem-sec)"/>';
    } else if ((c >= 51 && c <= 67) || (c >= 80 && c <= 82)) {
      g += '<path d="M10 21h17a5 5 0 0 0 .7-9.9A7 7 0 0 0 14 10a5 5 0 0 0-4 11Z" stroke="var(--text)"/>' +
        '<path d="M13 25l-1.5 5M19 25l-1.5 5M25 25l-1.5 5" stroke="var(--sem-infra)"/>';
    } else {
      g += '<path d="M10 25h17a5.5 5.5 0 0 0 .8-10.9A7.5 7.5 0 0 0 13.4 13 5.2 5.2 0 0 0 10 25Z" stroke="var(--text)"/>';
    }
    return g + '</g>';
  }

  /* ---------- 1. Weather / Metric Card ---------- */
  function renderWeatherCard(d, L) {
    var hasHourly = Array.isArray(d.hourly) && d.hourly.length >= 2;
    var place = d.name + (d.country ? ', ' + d.country : '');
    var right = (d.timezone ? d.timezone + ' · ' : '') + (d.updatedAt || '');
    var metrics = [
      { ic: 'thermo', k: d.en ? 'Feels like' : 'Percepita', v: d.feelsLikeC + ' °C' },
      { ic: 'drop', k: d.en ? 'Humidity' : 'Umidità', v: d.humidityPct + '%' },
      { ic: 'wind', k: d.en ? 'Wind' : 'Vento', v: d.windKmh + ' km/h' },
    ];

    if (L.mobile) {
      var Hm = hasHourly ? 318 : 242;
      var bm = headerRow(L, 'sun', (d.kicker || 'METEO · LIVE').toUpperCase(), d.updatedAt || '', 'var(--accent)');
      bm += weatherGlyph(d.wmoCode, L.PAD, 56, 1.1);
      bm += '<text x="' + (L.PAD + 48) + '" y="90" font-family=\'' + UI_FONT + '\' font-size="36" font-weight="600" letter-spacing="-0.03em" fill="var(--text)">' + esc(d.tempC) + '<tspan font-size="19" font-weight="400" fill="var(--text-dim)"> °C</tspan></text>';
      bm += '<text x="' + L.PAD + '" y="118" font-family=\'' + UI_FONT + '\' font-size="15" font-weight="600" fill="var(--text)">' + esc(trunc(place, 32)) + '</text>';
      bm += '<text x="' + L.PAD + '" y="136" font-family=\'' + UI_FONT + '\' font-size="13" fill="var(--text-dim)">' + esc(trunc(d.condition || '', 36)) + '</text>';
      var mwm = Math.floor(L.INNER / 3);
      bm += '<rect x="' + L.PAD + '" y="150" width="' + L.INNER + '" height="78" rx="10" fill="var(--bg-soft)" stroke="var(--border)" stroke-width="1"/>';
      for (var im = 0; im < 3; im++) {
        var cxm = L.PAD + im * mwm;
        if (im > 0) bm += '<line x1="' + cxm + '" y1="162" x2="' + cxm + '" y2="216" stroke="var(--border)" stroke-width="1"/>';
        bm += icon(metrics[im].ic, Math.round(cxm + mwm / 2 - 7.5), 160, 15, 'var(--text-dim)');
        bm += '<text x="' + (cxm + mwm / 2) + '" y="189" text-anchor="middle" font-family=\'' + UI_FONT + '\' font-size="11" font-weight="500" fill="var(--text-dim)">' + esc(metrics[im].k) + '</text>';
        bm += '<text x="' + (cxm + mwm / 2) + '" y="213" text-anchor="middle" font-family=\'' + UI_FONT + '\' font-size="14.5" font-weight="600" fill="var(--text)">' + esc(metrics[im].v) + '</text>';
      }
      if (hasHourly) {
        bm += '<line x1="' + L.PAD + '" y1="244" x2="' + (L.W - L.PAD) + '" y2="244" stroke="var(--border)" stroke-width="1"/>';
        var hrsm = d.hourly.slice(0, 4);
        var tm = hrsm.map(function (h) { return Number(h.temp_c); });
        var mn = Math.min.apply(null, tm), mx = Math.max.apply(null, tm), sp = Math.max(1, mx - mn);
        var stp = L.INNER / hrsm.length, ptsm = [];
        for (var jm = 0; jm < hrsm.length; jm++) {
          ptsm.push(Math.round(L.PAD + stp * jm + stp / 2) + ',' + Math.round(288 - ((tm[jm] - mn) / sp) * 12));
        }
        bm += '<polyline points="' + ptsm.join(' ') + '" fill="none" stroke="var(--accent)" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/>';
        for (var km = 0; km < hrsm.length; km++) {
          var xkm = Math.round(L.PAD + stp * km + stp / 2);
          var ykm = Math.round(288 - ((tm[km] - mn) / sp) * 12);
          bm += '<circle cx="' + xkm + '" cy="' + ykm + '" r="3.2" fill="var(--bg-raised)" stroke="var(--accent)" stroke-width="1.8"/>';
          bm += '<text x="' + xkm + '" y="261" text-anchor="middle" font-family=\'' + UI_FONT + '\' font-size="12.5" font-weight="600" fill="var(--text)">' + esc(hrsm[km].temp_c) + '°</text>';
          bm += '<text x="' + xkm + '" y="308" text-anchor="middle" font-family=\'' + UI_FONT + '\' font-size="11" fill="var(--text-dim)">' + esc(hrsm[km].hour) + '</text>';
        }
      }
      return svgShell(L, Hm, 'Meteo ' + place + ': ' + d.tempC + ' C', bm);
    }

    var H = hasHourly ? 250 : 172;
    var body = headerRow(L, 'sun', (d.kicker || 'METEO · LIVE').toUpperCase(), right, 'var(--accent)', 'clock');

    body += weatherGlyph(d.wmoCode, L.PAD, 62, 1.32);
    body += '<text x="' + (L.PAD + 58) + '" y="102" font-family=\'' + UI_FONT + '\' font-size="42" font-weight="600" letter-spacing="-0.03em" fill="var(--text)">' + esc(d.tempC) + '<tspan font-size="22" font-weight="400" fill="var(--text-dim)"> °C</tspan></text>';
    body += '<text x="' + L.PAD + '" y="132" font-family=\'' + UI_FONT + '\' font-size="15" font-weight="600" letter-spacing="-0.01em" fill="var(--text)">' + esc(trunc(place, 32)) + '</text>';
    body += '<text x="' + L.PAD + '" y="152" font-family=\'' + UI_FONT + '\' font-size="13" fill="var(--text-dim)">' + esc(trunc(d.condition || '', 36)) + '</text>';

    var mx0 = 328, mw = 106;
    body += '<rect x="' + mx0 + '" y="64" width="' + (mw * 3 + 10) + '" height="92" rx="12" fill="var(--bg-soft)" stroke="var(--border)" stroke-width="1"/>';
    for (var i = 0; i < metrics.length; i++) {
      var cx = mx0 + 5 + i * mw;
      if (i > 0) body += '<line x1="' + cx + '" y1="78" x2="' + cx + '" y2="142" stroke="var(--border)" stroke-width="1"/>';
      body += icon(metrics[i].ic, Math.round(cx + mw / 2 - 9.5), 74, 19, 'var(--text-dim)');
      body += '<text x="' + (cx + mw / 2) + '" y="110" text-anchor="middle" font-family=\'' + UI_FONT + '\' font-size="11" font-weight="500" fill="var(--text-dim)">' + esc(metrics[i].k) + '</text>';
      body += '<text x="' + (cx + mw / 2) + '" y="136" text-anchor="middle" font-family=\'' + UI_FONT + '\' font-size="16" font-weight="600" letter-spacing="-0.02em" fill="var(--text)">' + esc(metrics[i].v) + '</text>';
    }

    if (hasHourly) {
      body += '<line x1="' + L.PAD + '" y1="172" x2="' + (L.W - L.PAD) + '" y2="172" stroke="var(--border)" stroke-width="1"/>';
      var hrs = d.hourly.slice(0, 6);
      var temps = hrs.map(function (h) { return Number(h.temp_c); });
      var tMin = Math.min.apply(null, temps);
      var tMax = Math.max.apply(null, temps);
      var span = Math.max(1, tMax - tMin);
      var step = L.INNER / hrs.length;
      var pts = [];
      for (var j = 0; j < hrs.length; j++) {
        pts.push(Math.round(L.PAD + step * j + step / 2) + ',' + Math.round(216 - ((temps[j] - tMin) / span) * 13));
      }
      body += '<polyline points="' + pts.join(' ') + '" fill="none" stroke="var(--accent)" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/>';
      for (var k = 0; k < hrs.length; k++) {
        var xk = Math.round(L.PAD + step * k + step / 2);
        var yk = Math.round(216 - ((temps[k] - tMin) / span) * 13);
        body += '<circle cx="' + xk + '" cy="' + yk + '" r="3.5" fill="var(--bg-raised)" stroke="var(--accent)" stroke-width="2"/>';
        body += '<text x="' + xk + '" y="188" text-anchor="middle" font-family=\'' + UI_FONT + '\' font-size="12.5" font-weight="600" fill="var(--text)">' + esc(hrs[k].temp_c) + '°</text>';
        body += '<text x="' + xk + '" y="238" text-anchor="middle" font-family=\'' + UI_FONT + '\' font-size="11.5" font-weight="500" fill="var(--text-dim)">' + esc(hrs[k].hour) + (hrs[k].rain_pct != null ? ' · ' + hrs[k].rain_pct + '%' : '') + '</text>';
      }
    }

    return svgShell(L, H, 'Meteo ' + place + ': ' + d.tempC + ' C', body);
  }

  /* ---------- 2. Security Advisories / Daily Feed Card ---------- */
  function renderAdvisoryCard(d, L) {
    var items = Array.isArray(d.items) ? d.items.slice(0, 5) : [];
    var rowH = L.mobile ? 90 : 74;
    var yStart = L.mobile ? 54 : 62;
    var H = yStart + items.length * rowH + 12;
    var body = headerRow(L, 'shield', (d.kicker || 'BOLLETTINO SICUREZZA · AIRLOCK').toUpperCase(), (d.date || '') + (d.source && !L.mobile ? ' · ' + d.source : ''), 'var(--sem-sec)', 'calendar');

    var sevCol = { critical: 'var(--sem-sec)', high: 'var(--sem-gate)', medium: 'var(--sem-infra)', info: 'var(--accent)' };
    var sevLbl = { critical: 'CRIT', high: 'HIGH', medium: 'MED', info: 'INFO' };
    var sevIc = { critical: 'warnTri', high: 'warnTri', medium: 'infoCircle', info: 'infoCircle' };

    for (var i = 0; i < items.length; i++) {
      var it = items[i];
      var y = yStart + i * rowH;
      if (i > 0) body += '<line x1="' + L.PAD + '" y1="' + (y - 6) + '" x2="' + (L.W - L.PAD) + '" y2="' + (y - 6) + '" stroke="var(--border)" stroke-width="1"/>';
      var sev = String(it.severity || 'info').toLowerCase();
      var col = sevCol[sev] || 'var(--text-dim)';
      var lbl = sevLbl[sev] || sev.toUpperCase().slice(0, 4);

      if (L.mobile) {
        body += '<rect x="' + L.PAD + '" y="' + (y + 2) + '" width="56" height="22" rx="6" fill="var(--bg-soft)" stroke="' + col + '" stroke-width="1.2"/>';
        body += icon(sevIc[sev] || 'infoCircle', L.PAD + 6, y + 6.5, 13, col);
        body += '<text x="' + (L.PAD + 23) + '" y="' + (y + 17) + '" font-family=\'' + UI_FONT + '\' font-size="10" font-weight="700" fill="' + col + '">' + esc(lbl) + '</text>';
        body += '<text x="' + (L.PAD + 66) + '" y="' + (y + 17) + '" font-family=\'' + UI_FONT + '\' font-size="12.5" font-weight="600" fill="var(--text)">' + esc(trunc(it.id || '', 18)) + '</text>';
        if (it.cvss != null) body += '<text x="' + (L.W - L.PAD) + '" y="' + (y + 17) + '" text-anchor="end" font-family=\'' + UI_FONT + '\' font-size="11.5" font-weight="600" fill="' + col + '">CVSS ' + esc(it.cvss) + '</text>';
        body += '<text x="' + L.PAD + '" y="' + (y + 40) + '" font-family=\'' + UI_FONT + '\' font-size="12.5" font-weight="600" fill="var(--text)">' + esc(trunc(it.product || '', 42)) + '</text>';
        body += '<text x="' + L.PAD + '" y="' + (y + 57) + '" font-family=\'' + UI_FONT + '\' font-size="12" fill="var(--text-dim)">' + esc(trunc(it.summary || '', 48)) + '</text>';
        if (it.action) body += '<text x="' + L.PAD + '" y="' + (y + 73) + '" font-family=\'' + UI_FONT + '\' font-size="11.5" font-weight="500" fill="var(--accent)">' + esc(trunc(it.action, 48)) + '</text>';
      } else {
        body += '<rect x="' + L.PAD + '" y="' + (y + 2) + '" width="68" height="26" rx="7" fill="var(--bg-soft)" stroke="' + col + '" stroke-width="1.2"/>';
        body += icon(sevIc[sev] || 'infoCircle', L.PAD + 7, y + 7, 16, col);
        body += '<text x="' + (L.PAD + 28) + '" y="' + (y + 19) + '" font-family=\'' + UI_FONT + '\' font-size="10.5" font-weight="700" letter-spacing="0.04em" fill="' + col + '">' + esc(lbl) + '</text>';

        body += '<text x="' + (L.PAD + 82) + '" y="' + (y + 20) + '" font-family=\'' + UI_FONT + '\' font-size="13" font-weight="600" letter-spacing="-0.01em" fill="var(--text)">' + esc(it.id || '') + '</text>';
        body += '<text x="' + (L.PAD + 216) + '" y="' + (y + 20) + '" font-family=\'' + UI_FONT + '\' font-size="13" font-weight="600" fill="var(--text)">' + esc(trunc(it.product || '', 28)) + '</text>';
        if (it.cvss != null) {
          body += '<text x="' + (L.W - L.PAD) + '" y="' + (y + 20) + '" text-anchor="end" font-family=\'' + UI_FONT + '\' font-size="12" font-weight="600" fill="' + col + '">CVSS ' + esc(it.cvss) + '</text>';
        }
        body += '<text x="' + (L.PAD + 82) + '" y="' + (y + 41) + '" font-family=\'' + UI_FONT + '\' font-size="12.5" fill="var(--text-dim)">' + esc(trunc(it.summary || '', 78)) + '</text>';
        if (it.action) {
          body += icon('arrowRight', L.PAD + 82, y + 48, 16, 'var(--accent)');
          body += '<text x="' + (L.PAD + 104) + '" y="' + (y + 60) + '" font-family=\'' + UI_FONT + '\' font-size="12" font-weight="500" fill="var(--accent)">' + esc(trunc(it.action, 74)) + '</text>';
        }
      }
    }

    return svgShell(L, H, 'Bollettino sicurezza (' + items.length + ' voci)', body);
  }

  /* ---------- 3. Service Status Grid Card ---------- */
  function renderStatusCard(d, L) {
    var svcs = Array.isArray(d.services) ? d.services.slice(0, 6) : [];
    var cols = L.mobile ? 1 : 2;
    var rows = Math.ceil(svcs.length / cols);
    var cellH = L.mobile ? 56 : 64;
    var gap = 10;
    var yStart = L.mobile ? 54 : 64;
    var H = yStart + rows * cellH + Math.max(0, rows - 1) * gap + 18;
    var okCount = svcs.filter(function (s) { return s.status === 'operational'; }).length;
    var allOk = okCount === svcs.length;
    var body = headerRow(L, 'pulse', (d.kicker || 'STATO SERVIZI').toUpperCase(), okCount + '/' + svcs.length + ' operativi' + (!L.mobile && d.checkedAt ? ' · ' + d.checkedAt : ''), allOk ? 'var(--accent)' : 'var(--sem-gate)', 'clock');

    var colW = cols === 1 ? L.INNER : Math.floor((L.INNER - gap) / 2);
    for (var i = 0; i < svcs.length; i++) {
      var s = svcs[i];
      var colIdx = i % cols;
      var rowIdx = Math.floor(i / cols);
      var x = L.PAD + colIdx * (colW + gap);
      var y = yStart + rowIdx * (cellH + gap);
      var isOp = s.status === 'operational';
      var isDeg = s.status === 'degraded';
      var dotCol = isOp ? 'var(--accent)' : (isDeg ? 'var(--sem-gate)' : 'var(--sem-sec)');
      var stIc = isOp ? 'checkCircle' : (isDeg ? 'warnTri' : 'xCircle');
      var icSz = L.mobile ? 17 : 20;

      body += '<rect x="' + x + '" y="' + y + '" width="' + colW + '" height="' + cellH + '" rx="10" fill="var(--bg-soft)" stroke="' + (isOp ? 'var(--border)' : dotCol) + '" stroke-width="1"/>';
      body += icon(stIc, x + 13, y + (L.mobile ? 12 : 14), icSz, dotCol);
      body += '<text x="' + (x + 13 + icSz + 10) + '" y="' + (y + (L.mobile ? 25 : 29)) + '" font-family=\'' + UI_FONT + '\' font-size="13.5" font-weight="600" letter-spacing="-0.01em" fill="var(--text)">' + esc(trunc(s.name, 24)) + '</text>';
      var rightLbl = s.latency_ms != null ? (s.latency_ms + ' ms') : (isDeg ? 'DEGRADED' : String(s.status || '').toUpperCase());
      body += '<text x="' + (x + colW - 14) + '" y="' + (y + (L.mobile ? 25 : 29)) + '" text-anchor="end" font-family=\'' + UI_FONT + '\' font-size="12" font-weight="600" fill="' + dotCol + '">' + esc(rightLbl) + '</text>';
      var sub = s.note || (isOp ? 'Operational' : 'Check upstream');
      body += '<text x="' + (x + 13 + icSz + 10) + '" y="' + (y + (L.mobile ? 43 : 48)) + '" font-family=\'' + UI_FONT + '\' font-size="11.5" fill="var(--text-dim)">' + esc(trunc(sub, 36)) + '</text>';
    }

    return svgShell(L, H, 'Stato servizi: ' + okCount + ' su ' + svcs.length + ' operativi', body);
  }

  /* ---------- 4. DNS Record Table Card ---------- */
  function renderDnsCard(d, L) {
    var recs = Array.isArray(d.records) ? d.records.slice(0, 8) : [];
    var adLbl = d.ad ? 'DNSSEC AD=1' : 'DNSSEC AD=0';
    var rtype = String(d.recordType || 'A').toUpperCase();
    var body = headerRow(L, 'globe', 'DNS OVER HTTPS · ' + rtype, 'RCODE ' + (d.rcode != null ? d.rcode : 0), d.ad ? 'var(--accent)' : 'var(--sem-infra)');

    if (L.mobile) {
      var rowHm = 44;
      var Hm = 94 + Math.max(1, recs.length) * rowHm + 14;
      body += '<text x="' + L.PAD + '" y="68" font-family=\'' + UI_FONT + '\' font-size="14.5" font-weight="600" fill="var(--text)">' + esc(trunc(d.domain || '', 24)) + '</text>';
      body += '<rect x="' + (L.W - L.PAD - 108) + '" y="51" width="108" height="24" rx="6" fill="var(--bg-soft)" stroke="' + (d.ad ? 'var(--accent)' : 'var(--border)') + '" stroke-width="1"/>';
      body += icon(d.ad ? 'shieldOk' : 'shield', L.W - L.PAD - 101, 56, 14, d.ad ? 'var(--accent)' : 'var(--text-dim)');
      body += '<text x="' + (L.W - L.PAD - 82) + '" y="67" font-family=\'' + UI_FONT + '\' font-size="10.5" font-weight="600" fill="' + (d.ad ? 'var(--accent)' : 'var(--text-dim)') + '">' + esc(adLbl) + '</text>';
      if (!recs.length) {
        body += '<text x="' + L.PAD + '" y="114" font-family=\'' + UI_FONT + '\' font-size="12.5" fill="var(--text-dim)">Nessun record restituito.</text>';
      } else {
        for (var im = 0; im < recs.length; im++) {
          var rm = recs[im], rym = 90 + im * rowHm;
          body += '<line x1="' + L.PAD + '" y1="' + rym + '" x2="' + (L.W - L.PAD) + '" y2="' + rym + '" stroke="var(--border)" stroke-width="1"/>';
          body += '<text x="' + L.PAD + '" y="' + (rym + 18) + '" font-family="var(--font-mono)" font-size="12" font-weight="600" fill="var(--accent)">' + esc(trunc(rm.data, 34)) + '</text>';
          body += '<text x="' + L.PAD + '" y="' + (rym + 35) + '" font-family=\'' + UI_FONT + '\' font-size="11" fill="var(--text-dim)">' + esc(trunc(rm.name, 28)) + ' · TTL ' + esc(rm.TTL + 's') + '</text>';
        }
      }
      return svgShell(L, Hm, 'DNS ' + rtype + ' ' + (d.domain || ''), body);
    }

    var rowH = 32;
    var H = 108 + Math.max(1, recs.length) * rowH + 16;
    body += '<text x="' + L.PAD + '" y="76" font-family=\'' + UI_FONT + '\' font-size="16" font-weight="600" letter-spacing="-0.01em" fill="var(--text)">' + esc(d.domain || '') + '</text>';
    body += '<rect x="' + (L.W - L.PAD - 122) + '" y="57" width="122" height="28" rx="7" fill="var(--bg-soft)" stroke="' + (d.ad ? 'var(--accent)' : 'var(--border)') + '" stroke-width="1"/>';
    body += icon(d.ad ? 'shieldOk' : 'shield', L.W - L.PAD - 114, 62.5, 17, d.ad ? 'var(--accent)' : 'var(--text-dim)');
    body += '<text x="' + (L.W - L.PAD - 91) + '" y="75" font-family=\'' + UI_FONT + '\' font-size="11" font-weight="600" fill="' + (d.ad ? 'var(--accent)' : 'var(--text-dim)') + '">' + esc(adLbl) + '</text>';

    body += '<rect x="' + L.PAD + '" y="94" width="' + L.INNER + '" height="26" rx="6" fill="var(--bg-soft)"/>';
    body += '<text x="' + (L.PAD + 12) + '" y="111" font-family=\'' + UI_FONT + '\' font-size="11" font-weight="600" letter-spacing="0.04em" fill="var(--text-dim)">NAME</text>';
    body += icon('clock', L.PAD + 220, 99.5, 15, 'var(--text-dim)');
    body += '<text x="' + (L.PAD + 240) + '" y="111" font-family=\'' + UI_FONT + '\' font-size="11" font-weight="600" letter-spacing="0.04em" fill="var(--text-dim)">TTL</text>';
    body += '<text x="' + (L.PAD + 310) + '" y="111" font-family=\'' + UI_FONT + '\' font-size="11" font-weight="600" letter-spacing="0.04em" fill="var(--text-dim)">DATA</text>';

    if (!recs.length) {
      body += '<text x="' + (L.PAD + 12) + '" y="142" font-family=\'' + UI_FONT + '\' font-size="12.5" fill="var(--text-dim)">Nessun record restituito.</text>';
    } else {
      for (var i = 0; i < recs.length; i++) {
        var r = recs[i], ry = 122 + i * rowH;
        if (i > 0) body += '<line x1="' + L.PAD + '" y1="' + ry + '" x2="' + (L.W - L.PAD) + '" y2="' + ry + '" stroke="var(--border)" stroke-width="1"/>';
        body += '<text x="' + (L.PAD + 12) + '" y="' + (ry + 21) + '" font-family=\'' + UI_FONT + '\' font-size="12.5" font-weight="500" fill="var(--text)">' + esc(trunc(r.name, 28)) + '</text>';
        body += '<text x="' + (L.PAD + 240) + '" y="' + (ry + 21) + '" font-family=\'' + UI_FONT + '\' font-size="12.5" fill="var(--text-dim)">' + esc(r.TTL + 's') + '</text>';
        body += '<text x="' + (L.PAD + 310) + '" y="' + (ry + 21) + '" font-family="var(--font-mono)" font-size="12" font-weight="600" fill="var(--accent)">' + esc(trunc(r.data, 40)) + '</text>';
      }
    }

    return svgShell(L, H, 'DNS ' + rtype + ' ' + (d.domain || ''), body);
  }

  /* ---------- 5. FX / Conversion Strip Card ---------- */
  function renderFxCard(d, L) {
    var extras = Array.isArray(d.extras) ? d.extras.slice(0, 4) : [];
    var body = headerRow(L, 'exchange', (d.kicker || 'CAMBIO BCE · FRANKFURTER').toUpperCase(), d.date || '', 'var(--sem-infra)', 'calendar');

    if (L.mobile) {
      var Hm = extras.length ? 214 : 156;
      body += '<text x="' + L.PAD + '" y="76" font-family=\'' + UI_FONT + '\' font-size="15" font-weight="500" fill="var(--text-dim)">' + esc(d.amount + ' ' + d.from) + '</text>';
      body += '<text x="' + L.PAD + '" y="112" font-family=\'' + UI_FONT + '\' font-size="32" font-weight="600" letter-spacing="-0.03em" fill="var(--text)">' + esc(d.converted) + '<tspan font-size="18" font-weight="600" fill="var(--accent)"> ' + esc(d.to) + '</tspan></text>';
      body += '<text x="' + L.PAD + '" y="136" font-family=\'' + UI_FONT + '\' font-size="12" fill="var(--text-dim)">1 ' + esc(d.from) + ' = ' + esc(d.unitRate) + ' ' + esc(d.to) + '</text>';
      if (extras.length) {
        body += '<line x1="' + L.PAD + '" y1="152" x2="' + (L.W - L.PAD) + '" y2="152" stroke="var(--border)" stroke-width="1"/>';
        var ewm = Math.floor(L.INNER / Math.min(3, extras.length));
        for (var im = 0; im < Math.min(3, extras.length); im++) {
          var exm = L.PAD + im * ewm;
          body += '<text x="' + (exm + 4) + '" y="174" font-family=\'' + UI_FONT + '\' font-size="11" fill="var(--text-dim)">' + esc(extras[im].code) + '</text>';
          body += '<text x="' + (exm + 4) + '" y="196" font-family=\'' + UI_FONT + '\' font-size="14.5" font-weight="600" fill="var(--text)">' + esc(extras[im].rate) + '</text>';
        }
      }
      return svgShell(L, Hm, 'Cambio ' + d.amount + ' ' + d.from + ' = ' + d.converted + ' ' + d.to, body);
    }

    var H = extras.length ? 196 : 148;
    body += '<text x="' + L.PAD + '" y="102" font-family=\'' + UI_FONT + '\' font-size="25" font-weight="500" letter-spacing="-0.02em" fill="var(--text-dim)">' + esc(d.amount + ' ' + d.from) + '</text>';
    body += icon('arrowRight', L.PAD + 150, 82, 22, 'var(--text-dim)');
    body += '<text x="' + (L.PAD + 186) + '" y="103" font-family=\'' + UI_FONT + '\' font-size="33" font-weight="600" letter-spacing="-0.03em" fill="var(--text)">' + esc(d.converted) + '<tspan font-size="20" font-weight="600" fill="var(--accent)"> ' + esc(d.to) + '</tspan></text>';

    body += '<rect x="' + (L.W - L.PAD - 190) + '" y="70" width="190" height="48" rx="10" fill="var(--bg-soft)" stroke="var(--border)" stroke-width="1"/>';
    body += '<text x="' + (L.W - L.PAD - 95) + '" y="88" text-anchor="middle" font-family=\'' + UI_FONT + '\' font-size="10.5" font-weight="500" fill="var(--text-dim)">Tasso unitario</text>';
    body += '<text x="' + (L.W - L.PAD - 95) + '" y="108" text-anchor="middle" font-family=\'' + UI_FONT + '\' font-size="13" font-weight="600" fill="var(--text)">1 ' + esc(d.from) + ' = ' + esc(d.unitRate) + ' ' + esc(d.to) + '</text>';

    if (extras.length) {
      body += '<line x1="' + L.PAD + '" y1="134" x2="' + (L.W - L.PAD) + '" y2="134" stroke="var(--border)" stroke-width="1"/>';
      var ew = Math.floor(L.INNER / extras.length);
      for (var i = 0; i < extras.length; i++) {
        var ex = L.PAD + i * ew;
        body += '<text x="' + (ex + 8) + '" y="156" font-family=\'' + UI_FONT + '\' font-size="11.5" font-weight="500" fill="var(--text-dim)">1 ' + esc(d.from) + ' · ' + esc(extras[i].code) + '</text>';
        body += '<text x="' + (ex + 8) + '" y="178" font-family=\'' + UI_FONT + '\' font-size="15.5" font-weight="600" letter-spacing="-0.01em" fill="var(--text)">' + esc(extras[i].rate) + '</text>';
      }
    }

    return svgShell(L, H, 'Cambio ' + d.amount + ' ' + d.from + ' = ' + d.converted + ' ' + d.to, body);
  }

  /* ---------- 6. Verified Reference Excerpt Card ---------- */
  function renderReferenceCard(d, L) {
    var lines = wrapLines(d.extract || '', L.mobile ? 44 : 84, L.mobile ? 5 : 4);
    var lh = L.mobile ? 19 : 21;
    var yStart = L.mobile ? 58 : 66;
    var H = yStart + (d.description ? 56 : 38) + lines.length * lh + (d.url ? 30 : 10);
    var body = headerRow(L, 'book', (d.kicker || 'CONTESTO VERIFICATO · WIKIPEDIA').toUpperCase(), d.host || '', 'var(--sem-ai)', 'globe');

    body += '<rect x="' + L.PAD + '" y="' + yStart + '" width="3" height="' + (H - yStart - 16) + '" rx="1.5" fill="var(--accent)"/>';
    body += '<text x="' + (L.PAD + 15) + '" y="' + (yStart + 16) + '" font-family=\'' + UI_FONT + '\' font-size="' + (L.mobile ? 15.5 : 17.5) + '" font-weight="600" letter-spacing="-0.02em" fill="var(--text)">' + esc(trunc(d.title || '', L.mobile ? 34 : 58)) + '</text>';
    if (d.description) {
      body += '<text x="' + (L.PAD + 15) + '" y="' + (yStart + 35) + '" font-family=\'' + UI_FONT + '\' font-size="12" fill="var(--text-dim)">' + esc(trunc(d.description, L.mobile ? 44 : 84)) + '</text>';
    }
    var y0 = yStart + (d.description ? 58 : 40);
    for (var i = 0; i < lines.length; i++) {
      body += '<text x="' + (L.PAD + 15) + '" y="' + (y0 + i * lh) + '" font-family=\'' + UI_FONT + '\' font-size="' + (L.mobile ? 12.5 : 13.5) + '" fill="var(--text)">' + esc(lines[i]) + '</text>';
    }
    if (d.url) {
      var uy = y0 + lines.length * lh + 14;
      var uInner = icon('extLink', L.PAD + 15, uy - (L.mobile ? 11 : 13), L.icSm, 'var(--link)') +
        '<text x="' + (L.PAD + 15 + L.icSm + 6) + '" y="' + uy + '" font-family=\'' + UI_FONT + '\' font-size="12" font-weight="500" fill="var(--link)">' + esc(trunc(d.url, L.mobile ? 38 : 78)) + '</text>';
      body += /^https:\/\//i.test(d.url)
        ? '<a href="' + esc(d.url) + '" target="_blank" rel="noopener noreferrer">' + uInner + '</a>'
        : uInner;
    }

    return svgShell(L, H, 'Riferimento: ' + (d.title || ''), body);
  }

  /* ---------- 7. Air Quality & Pollen Card ---------- */
  function renderAqiCard(d, L) {
    var hasPollen = Array.isArray(d.pollen) && d.pollen.length > 0;
    var aqi = Number(d.aqi || 0);
    var col = aqi <= 20 ? 'var(--accent)' : (aqi <= 40 ? 'var(--sem-infra)' : (aqi <= 60 ? 'var(--sem-gate)' : 'var(--sem-sec)'));
    var metrics = [
      { k: 'PM2.5', v: (d.pm25 != null ? d.pm25 : '-') + ' ug/m3' },
      { k: 'PM10', v: (d.pm10 != null ? d.pm10 : '-') + ' ug/m3' },
      { k: 'NO2', v: (d.no2 != null ? d.no2 : '-') + ' ug/m3' },
    ];
    var body = headerRow(L, 'leaf', (d.kicker || 'QUALITA ARIA · OPEN-METEO').toUpperCase(), d.updatedAt || '', col, 'clock');

    if (L.mobile) {
      var Hm = hasPollen ? 278 : 206;
      body += '<text x="' + L.PAD + '" y="86" font-family=\'' + UI_FONT + '\' font-size="36" font-weight="600" fill="var(--text)">' + esc(aqi) + '<tspan font-size="14" font-weight="600" fill="' + col + '">  EAQI · ' + esc(d.level || '') + '</tspan></text>';
      body += '<text x="' + L.PAD + '" y="109" font-family=\'' + UI_FONT + '\' font-size="14" font-weight="600" fill="var(--text)">' + esc(trunc(d.place || '', 32)) + '</text>';
      var mwm = Math.floor(L.INNER / 3);
      body += '<rect x="' + L.PAD + '" y="122" width="' + L.INNER + '" height="66" rx="10" fill="var(--bg-soft)" stroke="var(--border)" stroke-width="1"/>';
      for (var im = 0; im < 3; im++) {
        var cxm = L.PAD + im * mwm;
        if (im > 0) body += '<line x1="' + cxm + '" y1="132" x2="' + cxm + '" y2="178" stroke="var(--border)" stroke-width="1"/>';
        body += '<text x="' + (cxm + mwm / 2) + '" y="145" text-anchor="middle" font-family=\'' + UI_FONT + '\' font-size="11" fill="var(--text-dim)">' + esc(metrics[im].k) + '</text>';
        body += '<text x="' + (cxm + mwm / 2) + '" y="170" text-anchor="middle" font-family=\'' + UI_FONT + '\' font-size="13" font-weight="600" fill="var(--text)">' + esc(metrics[im].v) + '</text>';
      }
      if (hasPollen) {
        body += '<line x1="' + L.PAD + '" y1="204" x2="' + (L.W - L.PAD) + '" y2="204" stroke="var(--border)" stroke-width="1"/>';
        var plsm = d.pollen.slice(0, 3), pwm = Math.floor(L.INNER / plsm.length);
        for (var jm = 0; jm < plsm.length; jm++) {
          var pxm = L.PAD + jm * pwm;
          body += '<text x="' + (pxm + 4) + '" y="228" font-family=\'' + UI_FONT + '\' font-size="11" fill="var(--text-dim)">' + esc(plsm[jm].name) + '</text>';
          body += '<text x="' + (pxm + 4) + '" y="252" font-family=\'' + UI_FONT + '\' font-size="15" font-weight="600" fill="var(--text)">' + esc(plsm[jm].val) + '<tspan font-size="10.5" font-weight="400" fill="var(--text-dim)"> gr/m3</tspan></text>';
        }
      }
      return svgShell(L, Hm, 'Qualita aria ' + (d.place || '') + ': EAQI ' + aqi, body);
    }

    var H = hasPollen ? 228 : 158;
    body += '<text x="' + L.PAD + '" y="100" font-family=\'' + UI_FONT + '\' font-size="40" font-weight="600" letter-spacing="-0.03em" fill="var(--text)">' + esc(aqi) + '<tspan font-size="15" font-weight="600" fill="' + col + '">  EAQI · ' + esc(d.level || '') + '</tspan></text>';
    body += '<text x="' + L.PAD + '" y="128" font-family=\'' + UI_FONT + '\' font-size="14.5" font-weight="600" fill="var(--text)">' + esc(trunc(d.place || '', 34)) + '</text>';

    var mx0 = 330, mw = 106;
    body += '<rect x="' + mx0 + '" y="64" width="' + (mw * 3 + 8) + '" height="78" rx="10" fill="var(--bg-soft)" stroke="var(--border)" stroke-width="1"/>';
    for (var i = 0; i < metrics.length; i++) {
      var cx = mx0 + 4 + i * mw;
      if (i > 0) body += '<line x1="' + cx + '" y1="76" x2="' + cx + '" y2="130" stroke="var(--border)" stroke-width="1"/>';
      body += '<text x="' + (cx + mw / 2) + '" y="90" text-anchor="middle" font-family=\'' + UI_FONT + '\' font-size="11" font-weight="500" fill="var(--text-dim)">' + esc(metrics[i].k) + '</text>';
      body += '<text x="' + (cx + mw / 2) + '" y="118" text-anchor="middle" font-family=\'' + UI_FONT + '\' font-size="14" font-weight="600" fill="var(--text)">' + esc(metrics[i].v) + '</text>';
    }

    if (hasPollen) {
      body += '<line x1="' + L.PAD + '" y1="158" x2="' + (L.W - L.PAD) + '" y2="158" stroke="var(--border)" stroke-width="1"/>';
      var pls = d.pollen.slice(0, 4), pw = Math.floor(L.INNER / pls.length);
      for (var j = 0; j < pls.length; j++) {
        var px = L.PAD + j * pw;
        body += '<text x="' + (px + 6) + '" y="182" font-family=\'' + UI_FONT + '\' font-size="11.5" font-weight="500" fill="var(--text-dim)">' + esc(pls[j].name) + '</text>';
        body += '<text x="' + (px + 6) + '" y="206" font-family=\'' + UI_FONT + '\' font-size="15.5" font-weight="600" fill="var(--text)">' + esc(pls[j].val) + '<tspan font-size="11" font-weight="400" fill="var(--text-dim)"> gr/m3</tspan></text>';
      }
    }

    return svgShell(L, H, 'Qualita aria ' + (d.place || '') + ': EAQI ' + aqi, body);
  }

  /* ---------- 8. Geo / Map / Route Card ---------- */
  function renderGeoCard(d, L) {
    var hasRoute = !!(d.distanceKm || d.durationMin);
    var H = hasRoute ? (L.mobile ? 182 : 194) : (L.mobile ? 156 : 168);
    var body = headerRow(L, hasRoute ? 'route' : 'pin', (d.kicker || 'MAPPA · OPENSTREETMAP').toUpperCase(), d.coords || '', 'var(--sem-infra)', 'globe');

    body += '<text x="' + L.PAD + '" y="' + (L.mobile ? 72 : 82) + '" font-family=\'' + UI_FONT + '\' font-size="' + (L.mobile ? 15.5 : 17.5) + '" font-weight="600" letter-spacing="-0.02em" fill="var(--text)">' + esc(trunc(d.title || '', L.mobile ? 34 : 54)) + '</text>';
    if (d.subtitle) {
      body += '<text x="' + L.PAD + '" y="' + (L.mobile ? 92 : 103) + '" font-family=\'' + UI_FONT + '\' font-size="12.5" fill="var(--text-dim)">' + esc(trunc(d.subtitle, L.mobile ? 44 : 76)) + '</text>';
    }

    if (hasRoute) {
      var ry = L.mobile ? 108 : 118;
      body += '<rect x="' + L.PAD + '" y="' + ry + '" width="' + L.INNER + '" height="48" rx="10" fill="var(--bg-soft)" stroke="var(--border)" stroke-width="1"/>';
      body += icon('route', L.PAD + 14, ry + 14, L.icBody, 'var(--accent)');
      body += '<text x="' + (L.PAD + 14 + L.icBody + 10) + '" y="' + (ry + 30) + '" font-family=\'' + UI_FONT + '\' font-size="' + (L.mobile ? 15 : 17) + '" font-weight="600" fill="var(--text)">' + esc(d.distanceKm) + ' km</text>';
      var midX = L.PAD + Math.floor(L.INNER / 2);
      body += '<line x1="' + midX + '" y1="' + (ry + 10) + '" x2="' + midX + '" y2="' + (ry + 38) + '" stroke="var(--border)" stroke-width="1"/>';
      body += icon('clock', midX + 16, ry + 14, L.icBody, 'var(--sem-infra)');
      body += '<text x="' + (midX + 16 + L.icBody + 10) + '" y="' + (ry + 30) + '" font-family=\'' + UI_FONT + '\' font-size="' + (L.mobile ? 15 : 17) + '" font-weight="600" fill="var(--text)">' + esc(d.durationMin) + '</text>';
    } else if (d.url) {
      var uy = L.mobile ? 132 : 142;
      var gInner = icon('extLink', L.PAD, uy - (L.mobile ? 11 : 13), L.icSm, 'var(--link)') +
        '<text x="' + (L.PAD + L.icSm + 8) + '" y="' + uy + '" font-family=\'' + UI_FONT + '\' font-size="12" font-weight="500" fill="var(--link)">' + esc(trunc(d.url, L.mobile ? 38 : 78)) + '</text>';
      body += /^https:\/\//i.test(d.url)
        ? '<a href="' + esc(d.url) + '" target="_blank" rel="noopener noreferrer">' + gInner + '</a>'
        : gInner;
    }

    return svgShell(L, H, d.title || 'Mappa OSM', body);
  }

  /* ---------- 9. Structured Key-Value / Metadata Card ---------- */
  function renderKvCard(d, L) {
    var rows = Array.isArray(d.rows) ? d.rows.slice(0, 7) : [];
    var rowH = L.mobile ? 42 : 34;
    var yStart = L.mobile ? 100 : 112;
    var H = yStart + rows.length * rowH + 14;
    var body = headerRow(L, d.icon || 'pkg', (d.kicker || 'SCHEDA TECNICA').toUpperCase(), d.right || '', d.accentColor || 'var(--accent)');

    body += '<text x="' + L.PAD + '" y="' + (L.mobile ? 68 : 76) + '" font-family=\'' + UI_FONT + '\' font-size="' + (L.mobile ? 15 : 17) + '" font-weight="600" letter-spacing="-0.02em" fill="var(--text)">' + esc(trunc(d.title || '', L.mobile ? 28 : 48)) + '</text>';
    if (d.subtitle) {
      body += '<text x="' + L.PAD + '" y="' + (L.mobile ? 87 : 96) + '" font-family=\'' + UI_FONT + '\' font-size="12" fill="var(--text-dim)">' + esc(trunc(d.subtitle, L.mobile ? 44 : 74)) + '</text>';
    }
    if (d.badge) {
      var bw = Math.min(L.mobile ? 110 : 156, Math.max(68, d.badge.length * 7.4 + 24));
      body += '<rect x="' + (L.W - L.PAD - bw) + '" y="' + (L.mobile ? 52 : 58) + '" width="' + bw + '" height="26" rx="7" fill="var(--bg-soft)" stroke="var(--accent)" stroke-width="1"/>';
      body += '<text x="' + (L.W - L.PAD - bw / 2) + '" y="' + (L.mobile ? 69 : 75) + '" text-anchor="middle" font-family=\'' + UI_FONT + '\' font-size="11" font-weight="600" fill="var(--accent)">' + esc(trunc(d.badge, 18)) + '</text>';
    }

    for (var i = 0; i < rows.length; i++) {
      var r = rows[i], ry = yStart + i * rowH;
      body += '<line x1="' + L.PAD + '" y1="' + ry + '" x2="' + (L.W - L.PAD) + '" y2="' + ry + '" stroke="var(--border)" stroke-width="1"/>';
      if (L.mobile) {
        body += '<text x="' + L.PAD + '" y="' + (ry + 16) + '" font-family=\'' + UI_FONT + '\' font-size="11" font-weight="500" fill="var(--text-dim)">' + esc(trunc(r.k || '', 36)) + '</text>';
        body += '<text x="' + L.PAD + '" y="' + (ry + 33) + '" font-family=\'' + UI_FONT + '\' font-size="13" font-weight="' + (r.accent ? '600' : '500') + '" fill="' + (r.accent ? 'var(--accent)' : 'var(--text)') + '">' + esc(trunc(r.v || '', 42)) + '</text>';
      } else {
        body += '<text x="' + L.PAD + '" y="' + (ry + 22) + '" font-family=\'' + UI_FONT + '\' font-size="12.5" font-weight="500" fill="var(--text-dim)">' + esc(trunc(r.k || '', 26)) + '</text>';
        body += '<text x="' + (L.W - L.PAD) + '" y="' + (ry + 22) + '" text-anchor="end" font-family=\'' + UI_FONT + '\' font-size="13" font-weight="' + (r.accent ? '600' : '500') + '" fill="' + (r.accent ? 'var(--accent)' : 'var(--text)') + '">' + esc(trunc(r.v || '', 54)) + '</text>';
      }
    }

    return svgShell(L, H, d.title || 'Scheda', body);
  }

  var RENDERERS = {
    weather_card: renderWeatherCard,
    advisory_card: renderAdvisoryCard,
    status_card: renderStatusCard,
    dns_card: renderDnsCard,
    fx_card: renderFxCard,
    reference_card: renderReferenceCard,
    aqi_card: renderAqiCard,
    geo_card: renderGeoCard,
    kv_card: renderKvCard,
  };

  function renderSvg(spec, opts) {
    if (!spec || !spec.type || !RENDERERS[spec.type]) return '';
    return RENDERERS[spec.type](spec, layoutFor(opts));
  }

  function renderResponsive(spec) {
    if (!spec || !spec.type || !RENDERERS[spec.type]) return '';
    return '<div class="live-card-desktop">' + renderSvg(spec, { variant: 'desktop' }) + '</div>' +
      '<div class="live-card-mobile">' + renderSvg(spec, { variant: 'mobile' }) + '</div>';
  }

  function listTypes() {
    return Object.keys(RENDERERS);
  }

  FT.cards = {
    renderSvg: renderSvg,
    renderResponsive: renderResponsive,
    listTypes: listTypes,
  };
})(typeof self !== 'undefined' ? self : this);
