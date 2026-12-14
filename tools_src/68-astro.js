/* Astronomy, offline: Moon phases, sunrise and sunset in the Italian cities of 67-geo.js, seasons, eclipses seen from
 * Italy, meteor showers, the planets in numbers and the basic questions about the sky.
 * The Sun, the seasons and the Moon phases are computed (NOAA solar equations; Meeus, Astronomical Algorithms, ch. 27,
 * 48 and 49) and were compared with the US Naval Observatory. The rest is read from the tables below.
 * Sources: NASA planetary fact sheets, JPL satellite list (December 2026), NASA eclipse tables, with local times in Italy
 * computed with Astronomy Engine, and the IMO Meteor Shower Calendar 2027. */
(function (root) {
  'use strict';
  var FT = root.FabTools || (typeof module !== 'undefined' && module.exports);
  if (!FT || !FT.register || !FT.dates || !FT.geoCity) return;

  var R = Math.PI / 180, DAY = 864e5, ZONE = 'Europe/Rome';
  var MONTHS = 'gennaio febbraio marzo aprile maggio giugno luglio agosto settembre ottobre novembre dicembre'.split(' ');
  function sin(x) { return Math.sin(x * R); }
  function cos(x) { return Math.cos(x * R); }
  function norm(s) { return String(s).normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[’`ʻ]/g, "'").replace(/\s+/g, ' ').trim(); }
  function num(n) { return String(n).replace('.', ',').replace(/\B(?=(\d{3})+(?!\d)(?:,|$))/g, '.'); }
  function hit(label, answer, suggest) { return { kind: 'astro', label: label, answer: answer, lang: 'it', suggest: suggest || [] }; }
  function jd(ms) { return ms / DAY + 2440587.5; }
  function fromTT(j) { return (j - 2440587.5) * DAY - 70e3; } // dynamical time runs about 70 s ahead of the clock
  function show(ms, o) { o.timeZone = ZONE; return new Date(ms).toLocaleString('it-IT', o); }
  function clock(ms) { return show(Math.round(ms / 6e4) * 6e4, { hour: 'numeric', minute: '2-digit' }); }
  function day(ms, weekday) { var o = { day: 'numeric', month: 'long', year: 'numeric' }; if (weekday) o.weekday = 'long'; return show(ms, o).replace(/\b1 (?=[a-z])/, '1° '); }
  function noon(ms) { var p = show(ms, { day: 'numeric', month: 'numeric', year: 'numeric' }).split('/'); return Date.UTC(+p[2], p[1] - 1, +p[0], 12); } // the Italian day of an instant
  function utcNoon(d) { return Date.UTC(d.getFullYear(), d.getMonth(), d.getDate(), 12); }
  function toPct(n) { return (n === 1 || n === 8 || n === 11 || (n > 79 && n < 90) ? "all'" : 'al ') + n + '%'; }
  function at(d) { return d === 1 || d === 8 || d === 11 ? "l'" : 'il '; }

  /* ---- Sun ---- */
  function sun(j) {
    var T = (j - 2451545) / 36525, L = 280.46646 + T * (36000.76983 + T * 0.0003032), M = 357.52911 + T * (35999.05029 - 0.0001537 * T);
    var e = 0.016708634 - T * (0.000042037 + 0.0000001267 * T), O = 125.04 - 1934.136 * T;
    var C = sin(M) * (1.914602 - T * (0.004817 + 0.000014 * T)) + sin(2 * M) * (0.019993 - 0.000101 * T) + sin(3 * M) * 0.000289;
    var lam = L + C - 0.00569 - 0.00478 * sin(O), ep = 23 + (26 + (21.448 - T * (46.815 + T * (0.00059 - T * 0.001813))) / 60) / 60 + 0.00256 * cos(O);
    var y = Math.pow(Math.tan(ep / 2 * R), 2);
    return { lon: ((L + C) % 360 + 360) % 360, dec: Math.asin(sin(ep) * sin(lam)) / R,
      eq: 4 / R * (y * sin(2 * L) - 2 * e * sin(M) + 4 * e * y * sin(M) * cos(2 * L) - 0.5 * y * y * sin(4 * L) - 1.25 * e * e * sin(2 * M)) };
  }
  function rise(noonMs, lat, lon, k) { // k: -1 sunrise, 1 sunset
    var base = noonMs - DAY / 2, t = 720 - 4 * lon;
    for (var i = 0; i < 4; i++) {
      var p = sun(jd(base + t * 6e4)), h = cos(90.833) / (cos(lat) * cos(p.dec)) - Math.tan(lat * R) * Math.tan(p.dec * R);
      t = 720 - 4 * lon - p.eq + k * 4 * Math.acos(h) / R;
    }
    return base + t * 6e4;
  }

  /* ---- seasons: Meeus ch. 27 ---- */
  var EQ = [[2451623.80984, 365242.37404, 0.05169, -0.00411, -0.00057], [2451716.56767, 365241.62603, 0.00325, 0.00888, -0.0003],
    [2451810.21715, 365242.01767, -0.11575, 0.00337, 0.00078], [2451900.05952, 365242.74049, -0.06223, -0.00823, 0.00032]];
  var PT = [485, 324.96, 1934.136, 203, 337.23, 32964.467, 199, 342.08, 20.186, 182, 27.85, 445267.112, 156, 73.14, 45036.886, 136, 171.52, 22518.443,
    77, 222.54, 65928.934, 74, 296.72, 3034.906, 70, 243.58, 9037.513, 58, 119.81, 33718.147, 52, 297.17, 150.678, 50, 21.02, 2281.226,
    45, 247.54, 29929.562, 44, 325.15, 31555.956, 29, 60.93, 4443.417, 18, 155.12, 67555.328, 17, 288.79, 4562.452, 16, 198.04, 62894.029,
    14, 199.76, 31436.921, 12, 95.39, 14577.848, 12, 287.11, 31931.756, 12, 320.81, 34777.259, 9, 227.73, 1222.114, 8, 15.45, 16859.074];
  function season(y, i) {
    var Y = (y - 2000) / 1000, a = EQ[i], J = a[0] + Y * (a[1] + Y * (a[2] + Y * (a[3] + Y * a[4]))), T = (J - 2451545) / 36525, W = 35999.373 * T - 2.47, s = 0;
    for (var k = 0; k < PT.length; k += 3) s += PT[k] * cos(PT[k + 1] + PT[k + 2] * T);
    return fromTT(J + 0.00001 * s / (1 + 0.0334 * cos(W) + 0.0007 * cos(2 * W)));
  }
  var SEASON = [['La primavera', "l'equinozio di primavera"], ["L'estate", "il solstizio d'estate"], ["L'autunno", "l'equinozio d'autunno"], ["L'inverno", "il solstizio d'inverno"]];
  [/^(?:(?:la |l'inizio della )?primavera|(?:l')?equinozio di primavera)$/, /^(?:(?:l'|l'inizio dell')?estate|(?:il )?solstizio d'estate)$/,
    /^(?:(?:l'|l'inizio dell')?autunno|(?:l')?equinozio d'autunno)$/, /^(?:(?:l'|l'inizio dell')?inverno|(?:il )?solstizio d'inverno)$/].forEach(function (re, i) {
    FT.dates.feast(re, function (y) { var d = new Date(noon(season(y, i))); return new Date(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate(), 12); });
  });

  /* ---- Moon: Meeus ch. 49 (phases) and 48 (lit part) ---- */
  function phase(k) { // k whole: new Moon, +0.25 first quarter, +0.5 full, +0.75 last quarter
    var T = k / 1236.85, q = Math.round((k - Math.floor(k)) * 4) % 4, E = 1 - T * (0.002516 + 0.0000074 * T);
    var J = 2451550.09766 + 29.530588861 * k + T * T * (0.00015437 + T * (-0.00000015 + 0.00000000073 * T));
    var M = 2.5534 + 29.1053567 * k, N = 201.5643 + 385.81693528 * k, F = 160.7108 + 390.67050284 * k, O = 124.7746 - 1.56375588 * k, s;
    if (q % 2 === 0) {
      var a = q ? [-0.40614, 0.17302, 0.01614, 0.01043, 0.00734, -0.00515, 0.00209] : [-0.4072, 0.17241, 0.01608, 0.01039, 0.00739, -0.00514, 0.00208];
      s = a[0] * sin(N) + a[1] * E * sin(M) + a[2] * sin(2 * N) + a[3] * sin(2 * F) + a[4] * E * sin(N - M) + a[5] * E * sin(N + M) + a[6] * E * E * sin(2 * M) -
        0.00111 * sin(N - 2 * F) - 0.00057 * sin(N + 2 * F) + 0.00056 * E * sin(2 * N + M) - 0.00042 * sin(3 * N) + 0.00042 * E * sin(M + 2 * F) +
        0.00038 * E * sin(M - 2 * F) - 0.00024 * E * sin(2 * N - M) - 0.00017 * sin(O);
    } else {
      s = -0.62801 * sin(N) + 0.17172 * E * sin(M) - 0.01183 * E * sin(N + M) + 0.00862 * sin(2 * N) + 0.00804 * sin(2 * F) + 0.00454 * E * sin(N - M) +
        0.00204 * E * E * sin(2 * M) - 0.0018 * sin(N - 2 * F) - 0.0007 * sin(N + 2 * F) - 0.0004 * sin(3 * N) - 0.00034 * E * sin(2 * N - M) +
        0.00032 * E * sin(M + 2 * F) + 0.00032 * E * sin(M - 2 * F) - 0.00028 * E * E * sin(N + 2 * M) + 0.00027 * E * sin(2 * N + M) - 0.00017 * sin(O) +
        (q === 1 ? 1 : -1) * (0.00306 - 0.00038 * E * cos(M) + 0.00026 * cos(N) - 0.00002 * cos(N - M) + 0.00002 * cos(N + M) + 0.00002 * cos(2 * F));
    }
    return { q: q, ms: fromTT(J + s) };
  }
  function phases(a, b, q) { // phases between two instants; q: only that one
    var o = [], k = Math.floor((jd(a) - 2451550.1) / 29.530588861) - 1, p;
    for (; (p = phase(k)).ms < b; k += 0.25) if (p.ms >= a && (q == null || p.q === q)) o.push(p);
    return o;
  }
  function lit(ms) { // per cent of the disc
    var T = (jd(ms) - 2451545) / 36525, D = 297.8501921 + 445267.1114034 * T, M = 357.5291092 + 35999.0502909 * T, N = 134.9633964 + 477198.8675055 * T;
    var i = 180 - D - 6.289 * sin(N) + 2.1 * sin(M) - 1.274 * sin(2 * D - N) - 0.658 * sin(2 * D) - 0.214 * sin(2 * N) - 0.11 * sin(D);
    return Math.round((1 + cos(i)) * 50);
  }
  var QNAME = ['Luna nuova', 'Primo quarto', 'Luna piena', 'Ultimo quarto'], BETWEEN = ['Falce crescente', 'Gibbosa crescente', 'Gibbosa calante', 'Falce calante'];
  function moonOn(n) { // n: noon UTC of the day
    var p = phases(n - 2 * DAY, n + 2 * DAY).filter(function (x) { return noon(x.ms) === n; })[0];
    if (p) return { name: QNAME[p.q], exact: p };
    p = phases(n - 10 * DAY, n); return { name: BETWEEN[p[p.length - 1].q] };
  }

  /* ---- eclipses seen from Italy, umbral lunar ones only: date|S or L|label|text ---- */
  var ECL = [
    '2027-08-02|S|parziale, molto ampia|Dalle 10 alle 12:30 circa, con il massimo verso le 11:10. Il Sole sarà coperto al 62% a Milano, al 74% a Roma e all\'89% a Palermo. La totalità passa in Tunisia e in Libia: a Lampedusa la sfiora, con il 99,8%.',
    '2028-01-12|L|parziale, appena accennata|Fra le 4:43 e le 5:42. L\'ombra copre solo il 3% della Luna.',
    '2028-01-26|S|parziale, al tramonto|Comincia verso le 16:45 e il Sole tramonta già eclissato: coperto al 28% a Roma, al 37% a Milano e al 54% a Cagliari.',
    '2028-07-06|L|parziale|La Luna sorge già eclissata: da Roma si vede la parte finale, fino alle 21:30.',
    '2028-12-31|L|totale|Totale fra le 17:15 e le 18:28, con la Luna bassa a est. La fase parziale finisce alle 19:36.',
    '2029-06-26|L|totale|Comincia alle 3:32 ed è totale dalle 4:30. La Luna tramonta ancora eclissata.',
    '2029-12-20|L|totale|Comincia alle 21:54 ed è totale fra le 23:14 e le 0:09, con la Luna alta nel cielo.',
    '2030-06-01|S|parziale, al mattino|Dalle 6 alle 8:15 circa, con il massimo verso le 7. Il Sole sarà coperto al 65% a Milano, al 75% a Roma e all\'83% a Palermo.',
    '2030-06-15|L|parziale|La Luna sorge già eclissata: da Roma si vede la parte finale, fino alle 21:45.',
    '2032-10-18|L|totale|Comincia alle 19:24 ed è totale fra le 20:38 e le 21:26.',
    '2033-04-14|L|totale|Totale fra le 20:47 e le 21:37. La fase parziale finisce alle 23.',
    '2034-03-20|S|parziale, piccola|Fra le 10:30 e le 12:30 circa. Il Sole sarà coperto all\'8% a Milano, al 16% a Roma e al 24% a Palermo.',
    '2034-09-28|L|parziale, appena accennata|Fra le 4:30 e le 5:01. L\'ombra tocca solo il bordo della Luna.',
    '2035-08-19|L|parziale, piccola|Fra le 2:31 e le 3:50. L\'ombra copre il 5% della Luna.',
    '2036-02-11|L|totale|Comincia alle 21:30 ed è totale fra le 22:34 e le 23:49.',
    '2036-08-07|L|totale|Comincia alle 2:55 ed è totale fra le 4:03 e le 5:39.',
    '2036-08-21|S|parziale, al tramonto|Comincia verso le 19:30 e il Sole tramonta eclissato.'
  ].map(function (l) { var f = l.split('|'), d = f[0].split('-'); return { ms: Date.UTC(+d[0], d[1] - 1, +d[2], 12), y: +d[0], sun: f[1] === 'S', type: f[2], text: f[3] }; });
  function eclLine(e) { return '- **' + day(e.ms) + '**, ' + (e.sun ? 'di Sole' : 'di Luna') + ', ' + e.type + '. ' + e.text; }
  var EYES = '\n\nPer guardare il Sole servono **occhiali per eclissi a norma ISO 12312-2**: gli occhiali da sole non proteggono.';

  /* ---- meteor showers: name|solar longitude of the peak (J2000)|meteors per hour under a perfect sky|note ---- */
  var MET = [['Quadrantidi', 283.15, 80, 'Picco breve, di poche ore.'], ['Liridi', 32.32, 18, ''], ['Eta Aquaridi', 45.5, 50, 'Dall\'Italia se ne vedono meno, perché il radiante resta basso.'],
    ['Delta Aquaridi', 128, 25, 'Deboli e basse sull\'orizzonte.'], ['Perseidi', 140, 110, 'Sono le "lacrime di San Lorenzo". Il picco oggi cade qualche giorno dopo il 10 agosto.'],
    ['Orionidi', 208, 20, ''], ['Leonidi', 235.27, 15, ''], ['Geminidi', 262.2, 150, 'Le più ricche dell\'anno.'], ['Ursidi', 270.7, 10, '']];
  function peak(m, y) { // the instant the Sun reaches the longitude, and the night closest to it
    var lon = m[1] + 0.01397 * (y - 2000), ms = Date.UTC(y, 0, 1) + (((lon - 280) % 360 + 360) % 360) / 360 * 365.2422 * DAY;
    for (var i = 0; i < 6; i++) ms += (((lon - sun(jd(ms)).lon) % 360 + 540) % 360 - 180) / 360 * 365.2422 * DAY;
    var eve = Math.round((ms - Date.UTC(2000, 0, 2)) / DAY) * DAY + Date.UTC(2000, 0, 1, 12); // noon of the day whose following midnight is the closest
    return { m: m, ms: ms, eve: eve };
  }
  function nextPeaks(now) {
    var y = new Date(now).getUTCFullYear(), o = [];
    [y - 1, y, y + 1].forEach(function (a) { MET.forEach(function (m) { o.push(peak(m, a)); }); });
    return o.filter(function (p) { return p.eve + DAY >= noon(now); }).sort(function (a, b) { return a.eve - b.eve; });
  }
  function night(eve) {
    var a = show(eve, { day: 'numeric' }), b = show(eve + DAY, { day: 'numeric' }), ma = show(eve, { month: 'long' }), mb = show(eve + DAY, { month: 'long' });
    return 'la notte fra ' + at(+a) + a + (ma === mb ? '' : ' ' + ma) + ' e ' + at(+b) + b + ' ' + mb;
  }
  function metText(p) {
    var l = lit(p.eve + DAY / 2);
    return 'Le **' + p.m[0] + '** danno il meglio ' + night(p.eve) + ' ' + show(p.eve + DAY, { year: 'numeric' }) + ': fino a ' + p.m[2] + ' meteore l\'ora sotto un cielo perfetto, molte meno dalla città.' +
      (p.m[3] ? ' ' + p.m[3] : '') + ' La Luna quella notte è illuminata ' + toPct(l) + (l > 60 ? ', quindi disturba se è sopra l\'orizzonte.' : l < 25 ? ', quindi disturba poco.' : '.');
  }

  /* ---- bodies: name, of, on, diameter km, million km from the Sun, year, day, moons, temperature, gravity m/s2, distance from Earth min, max ---- */
  var B = {
    mercurio: ['Mercurio', 'di Mercurio', 'su Mercurio', 4879, 57.9, '88 giorni', '176 giorni terrestri da un\'alba all\'altra, cioè due dei suoi anni', 0, 'da circa `430 °C` di giorno a `-180 °C` di notte', 3.7, 77.3, 221.9],
    venere: ['Venere', 'di Venere', 'su Venere', 12104, 108.2, '225 giorni', '117 giorni terrestri da un\'alba all\'altra', 0, 'in media `464 °C`, la più alta fra i pianeti', 8.9, 38.2, 261],
    terra: ['La Terra', 'della Terra', 'sulla Terra', 12756, 149.6, '365 giorni e un quarto', '24 ore', 1, 'in media `15 °C`', 9.8],
    marte: ['Marte', 'di Marte', 'su Marte', 6792, 228, '687 giorni, quasi due anni terrestri', '24 ore e 40 minuti', 2, 'in media `-65 °C`', 3.7, 54.6, 401.4],
    giove: ['Giove', 'di Giove', 'su Giove', 142984, 778.5, '11,9 anni terrestri', '9 ore e 55 minuti', 115, 'in media `-110 °C` fra le nubi', 23.1, 588.5, 968.5],
    saturno: ['Saturno', 'di Saturno', 'su Saturno', 120536, 1432, '29,4 anni terrestri', '10 ore e 40 minuti circa', 293, 'in media `-140 °C` fra le nubi', 9, 1205.5, 1658.6],
    urano: ['Urano', 'di Urano', 'su Urano', 51118, 2867, '84 anni terrestri', '17 ore circa', 29, 'in media `-195 °C` fra le nubi', 8.7, 2580.6, 3153.5],
    nettuno: ['Nettuno', 'di Nettuno', 'su Nettuno', 49528, 4515, '164 anni terrestri', '16 ore circa', 16, 'in media `-200 °C` fra le nubi', 11, 4319, 4711],
    plutone: ['Plutone', 'di Plutone', 'su Plutone', 2376, 5906.4, '248 anni terrestri', '6 giorni e 9 ore', 5, 'in media `-225 °C`', 0.6],
    luna: ['La Luna', 'della Luna', 'sulla Luna', 3475, 0, '', '29 giorni e mezzo da un\'alba all\'altra', 0, 'in media `-20 °C`, ma con sbalzi enormi fra il giorno e la notte', 1.62],
    sole: ['Il Sole', 'del Sole', 'sul Sole', 1391400, 0, '', '', 0, 'circa `5.500 °C` in superficie e 15 milioni di gradi nel nucleo', 274]
  };
  var MOONS = { marte: ': Fobos e Deimos', giove: '. Le più grandi sono Io, Europa, Ganimede e Callisto, scoperte da Galileo nel 1610', saturno: ', più di ogni altro pianeta. La più grande è Titano', urano: '. Le più grandi sono Titania e Oberon', nettuno: '. La più grande è Tritone', plutone: '. La più grande è Caronte' };
  var NAMES = '(?:(?:il )?pianeta |il |la |l\')?(mercurio|venere|terra|marte|giove|saturno|urano|nettuno|plutone|luna|sole)';
  var ON = '(?:su |sul |sulla |di |del |della |da |dal |dalla |a |al |alla |per |il |la )?' + NAMES;
  function mln(x) { return x >= 1000 ? num((x / 1000).toFixed(1).replace(/\.0$/, '')) + ' miliardi di km' : num(Math.round(x)) + ' milioni di km'; }
  function light(mkm) { var s = mkm * 1e6 / 299792.458, h = Math.floor(s / 3600), m = Math.round(s / 60) % 60; return s < 5400 ? Math.round(s / 60) + ' minuti' : h + (h === 1 ? ' ora' : ' ore') + (m ? ' e ' + m + ' minuti' : ''); }
  function sizeOf(k) {
    var b = B[k], r = b[3] / 12756, cmp = k === 'terra' ? '. La circonferenza all\'equatore è di circa `40.075 km`' : r > 1 ? ', circa ' + num(r >= 10 ? Math.round(r) : r.toFixed(1)) + ' volte quello della Terra' : ', il ' + Math.round(r * 100) + '% di quello della Terra';
    return '**' + b[0] + '** ha un diametro di circa `' + num(b[3]) + ' km`' + cmp + '.';
  }
  function moonsOf(k) {
    var b = B[k];
    if (k === 'terra') return 'La Terra ha **una sola luna**, la Luna.';
    return b[7] ? '**' + b[0] + '** ha **' + b[7] + ' lune** conosciute' + MOONS[k] + '.' + (b[7] > 20 ? ' Il numero cresce ogni anno con le nuove scoperte: questo è l\'elenco del JPL a dicembre 2026.' : '') : '**' + b[0] + '** non ha lune.';
  }
  function weight(k, kg) {
    var r = B[k][9] / 9.8; kg = kg || 70;
    return hit(num((kg * r).toFixed(0)) + ' kg', (B[k][2].charAt(0).toUpperCase() + B[k][2].slice(1)) + ' la gravità è **' + (r > 1.05 ? num(r.toFixed(1)) + ' volte** quella della Terra' : 'il ' + Math.round(r * 100) + '%** di quella della Terra') +
      ': una bilancia che qui segna ' + num(kg) + ' kg là segnerebbe **' + num((kg * r).toFixed(0)) + ' kg**. La massa del corpo non cambia.');
  }
  function far(k) {
    var b = B[k];
    if (k === 'luna') return hit('384.400 km', 'La Luna dista in media **`384.400 km`** dalla Terra: circa 363.000 nel punto più vicino e 406.000 nel più lontano. La luce ci mette poco più di un secondo.');
    if (k === 'sole' || k === 'terra') return hit('150 milioni di km', 'Il Sole dista in media **`149,6 milioni di km`** dalla Terra. La sua luce ci mette circa **8 minuti e 20 secondi** ad arrivare.');
    if (!b[10]) return null;
    return hit(mln(b[10]) + ' - ' + mln(b[11]), '**' + b[0] + '** non ha una distanza fissa dalla Terra, perché tutti e due girano intorno al Sole: va da `' + mln(b[10]) + '` a `' + mln(b[11]) + '`.');
  }
  function card(k) {
    var b = B[k];
    return hit(b[0], '**' + b[0] + '** in numeri:\n\n- Diametro: `' + num(b[3]) + ' km`\n- Distanza media dal Sole: `' + mln(b[4]) + '`\n- Un anno dura ' + b[5] + '\n- Un giorno dura ' + b[6] + '\n- Temperatura: ' + b[8] + '\n- Lune: ' + (b[7] || 'nessuna') + '\n- Gravità: ' + num((b[9] / 9.8).toFixed(2)) + ' volte quella della Terra');
  }

  /* ---- the basic questions: pattern, label, text ---- */
  var CE = "(?:cos'e|che cos'e|cosa sono|che cosa sono|cosa e|definizione di|spiegami|cosa significa|come (?:nasce|si forma)) ";
  var ORDER = ['mercurio', 'venere', 'terra', 'marte', 'giove', 'saturno', 'urano', 'nettuno'];
  var BASE = [
    [CE + '(?:un |il |i )?buc(?:o|hi) ner[oi]|buc(?:o|hi) ner[oi]', 'Buco nero', 'Un **buco nero** è una regione dello spazio dove la gravità è così forte che niente riesce a uscire, nemmeno la luce. Molti nascono quando una stella di grande massa esaurisce il combustibile e crolla su se stessa. Il più vicino che conosciamo, Gaia BH1, è a circa 1.500 anni luce.'],
    ['(?:(?:che )?differenz[ae] (?:c\'e )?(?:tra|fra) (?:una |un |le |i )?(?:stell[ae] e (?:un |i )?pianet[ai]|pianet[ai] e (?:una |le )?stell[ae]))|' + CE + 'una stella', 'Stella o pianeta', 'Una **stella** produce luce propria: nel suo nucleo l\'idrogeno si fonde in elio. Un **pianeta** è molto più piccolo, gira intorno a una stella e ne riflette la luce. A occhio nudo le stelle scintillano, i pianeti hanno di solito una luce più ferma.'],
    ['(?:che )?differenz[ae] (?:c\'e )?(?:tra|fra) (?:(?:un |una |gli |le |i )?(?:asteroid[ei]|comet[ae]|meteorit[ei]|meteor[ae]|stell[ae] cadent[ei])(?:,? e |, | ))+(?:un |una |gli |le |i )?(?:asteroid[ei]|comet[ae]|meteorit[ei]|meteor[ae]|stell[ae] cadent[ei])|' + CE + '(?:un |una |gli |le |i )?(?:asteroid[ei]|comet[ae]|meteorit[ei]|meteor[ae])', 'Asteroidi, comete, meteoriti', '- **Asteroide**: un corpo roccioso che gira intorno al Sole. Molti stanno fra Marte e Giove.\n- **Cometa**: un corpo di ghiaccio e polvere. Vicino al Sole il ghiaccio evapora e forma la chioma e la coda.\n- **Meteora**, o stella cadente: la scia di luce di un frammento che brucia nell\'atmosfera.\n- **Meteorite**: il frammento che arriva fino a terra.'],
    [CE + '(?:la )?via lattea|quante stelle (?:ci sono|ha) (?:nella |la )?(?:via lattea|nostra galassia)|quanto e grande la via lattea|via lattea', 'Via Lattea', 'La **Via Lattea** è la nostra galassia: un disco a spirale largo più di 100.000 anni luce, con almeno 100 miliardi di stelle. Il Sole sta a circa 26.000 anni luce dal centro. Nelle notti buie la vediamo come una fascia chiara che attraversa il cielo.'],
    [CE + '(?:una |le )?galassi[ae]', 'Galassia', 'Una **galassia** è un insieme di stelle, gas, polvere e materia oscura tenuto insieme dalla gravità. Le più piccole hanno qualche migliaio di stelle, le più grandi migliaia di miliardi. La nostra si chiama Via Lattea; la grande galassia più vicina è Andromeda, a circa 2,5 milioni di anni luce.'],
    [CE + '(?:una |le )?supernov[ae]', 'Supernova', 'Una **supernova** è l\'esplosione di una stella. Succede quando una stella di grande massa crolla su se stessa, o quando una nana bianca riceve troppa materia da una compagna. Per qualche settimana può brillare quanto un\'intera galassia. L\'ultima vista a occhio nudo nella Via Lattea è del 1604.'],
    [CE + '(?:una |le )?nebulos[ae]', 'Nebulosa', 'Una **nebulosa** è una nube di gas e polvere fra le stelle. In alcune nascono nuove stelle, come in quella di Orione; altre sono ciò che resta di una stella morta.'],
    [CE + '(?:un |gli )?esopianet[ai]', 'Esopianeta', 'Un **esopianeta** è un pianeta che gira intorno a una stella diversa dal Sole. Ne conosciamo migliaia; il primo intorno a una stella simile al Sole fu scoperto nel 1995.'],
    [CE + '(?:il )?big bang|quanti anni ha l\'universo|quando e nato l\'universo|eta dell\'universo|come e nato l\'universo', '13,8 miliardi di anni', 'L\'universo ha circa **13,8 miliardi di anni**. Il **Big Bang** è l\'inizio della sua espansione: da uno stato caldissimo e densissimo, lo spazio ha cominciato ad allargarsi e a raffreddarsi. Non fu un\'esplosione in un punto dello spazio: si espanse lo spazio stesso, e si espande ancora.'],
    ['quanti anni ha (?:la terra|il pianeta terra|la luna|il sole|il sistema solare)|eta (?:della terra|del sole|della luna|del sistema solare)|quando (?:e nata la terra|e nato il sole|si e formata la (?:terra|luna))', 'Circa 4,5 miliardi di anni', 'La Terra ha circa **4,5 miliardi di anni**, come la Luna. Il Sole è appena più vecchio, circa 4,6 miliardi, ed è quasi a metà della sua vita.'],
    ['quanto (?:tempo )?(?:ci )?(?:mette|impiega) la luce (?:del sole|solare)(?: (?:ad arrivare|a raggiungere|a raggiungerci|per arrivare|per raggiungere).*)?|quanto (?:tempo )?(?:ci )?(?:mette|impiega) (?:la luce )?(?:ad arrivare )?dal sole alla terra', '8 minuti e 20 secondi', 'La luce del Sole ci mette circa **8 minuti e 20 secondi** ad arrivare sulla Terra, perché percorre `149,6 milioni di km` a `299.792 km` al secondo. Vediamo quindi il Sole com\'era 8 minuti fa.'],
    ['stella piu vicina(?: (?:alla terra|al sole|a noi))?', 'Proxima Centauri', 'La stella più vicina alla Terra è il **Sole**. Dopo il Sole viene **Proxima Centauri**, a circa 4,2 anni luce: si vede solo con il telescopio, e non dall\'Italia.'],
    ['stella piu (?:luminosa|brillante)(?: (?:del cielo|di tutte|che si vede))*', 'Sirio', 'Dopo il Sole, la stella più luminosa del cielo è **Sirio**, nella costellazione del Cane Maggiore, a circa 8,6 anni luce. Dall\'Italia si vede nelle sere d\'inverno verso sud. Venere e Giove sono spesso più luminosi, ma sono pianeti.'],
    ['(?:come (?:si )?(?:trov[ao]|riconosc[eo]|individu[ao]|vede) |dov\'e |trovare )?la stella polare|' + CE + 'la stella polare', 'Stella Polare', 'La **Stella Polare** indica il nord, con uno scarto di meno di un grado. Per trovarla:\n\n- Cerca il **Grande Carro**.\n- Prendi le due stelle del lato opposto al timone.\n- Prolunga la linea che le unisce di circa cinque volte, verso l\'alto del carro: la prima stella di luminosità simile è la Polare.\n\nNon è la stella più luminosa del cielo: quella è Sirio.'],
    ['(?:quante sono le|quante|numero di) costellazioni(?: (?:ci sono|esistono))?|' + CE + '(?:una |le )?costellazion[ei]', '88', 'Le **costellazioni** ufficiali sono **88**: l\'Unione Astronomica Internazionale le usa per dividere tutto il cielo. Le stelle di una costellazione sembrano vicine, ma spesso sono a distanze molto diverse fra loro.'],
    [CE + '(?:la )?(?:iss|stazione spaziale(?: internazionale)?)|(?:la )?stazione spaziale internazionale|a (?:che|quale) (?:altezza|quota) (?:orbita|sta|e|vola) la (?:iss|stazione spaziale.*)', 'ISS', 'La **Stazione Spaziale Internazionale** (ISS) è un laboratorio in orbita a circa `400 km` di altezza. Fa un giro della Terra in circa 90 minuti, quindi 16 giri al giorno. È abitata senza interruzioni dal novembre 2000. Dopo il tramonto o prima dell\'alba si vede a occhio nudo, come una luce che attraversa il cielo in pochi minuti senza lampeggiare.'],
    ['(?:perche|come mai) la luna (?:cambia (?:forma|aspetto)|ha le fasi|cresce e cala)|(?:quali sono le |quante sono le |le )?fasi (?:lunari|della luna)(?: quali sono| spiegazione)?|' + CE + 'le fasi lunari', 'Fasi lunari', 'La Luna non cambia forma: cambia la parte **illuminata dal Sole che vediamo dalla Terra**, mentre ci gira intorno. Il ciclo dura 29 giorni e mezzo: luna nuova, primo quarto, luna piena, ultimo quarto. Fra la luna nuova e la piena è crescente, poi calante. In Italia, se la parte chiara è a destra la Luna cresce, se è a sinistra cala.'],
    ['(?:perche|come mai) (?:vediamo|si vede|la luna (?:ci )?mostra) sempre la stessa faccia(?: della luna)?', 'Rotazione sincrona', 'Perché la Luna gira su se stessa **nello stesso tempo** in cui gira intorno alla Terra, circa 27 giorni. È un effetto della gravità terrestre, che con il tempo ha frenato la sua rotazione.'],
    ['(?:perche|come mai) (?:ci sono|esistono) le maree|' + CE + '(?:la |le )?mare[ae]|(?:cosa|chi|che cosa) (?:causa|provoca) le maree', 'Maree', 'Le **maree** sono causate soprattutto dalla **gravità della Luna**, e in parte da quella del Sole. Di solito ci sono due alte e due basse maree al giorno. Sono più forti con la luna nuova e con la luna piena, quando Sole e Luna sono allineati con la Terra. In Italia sono piccole, tranne nell\'alto Adriatico.'],
    [CE + '(?:l\'|un\'|le )?auror[ae](?: boreal[ei])?|(?:l\')?aurora boreale(?: in italia)?|(?:si (?:puo vedere|vede) )l\'aurora boreale in italia', 'Aurora', 'L\'**aurora** nasce quando le particelle emesse dal Sole colpiscono i gas dell\'alta atmosfera e li fanno brillare, vicino ai poli. Dall\'**Italia** si vede di rado, durante le tempeste solari più forti, come nel maggio 2024: di solito è un chiarore rosso verso nord.'],
    ['(?:che )?differenz[ae] (?:c\'e )?(?:tra|fra) (?:un\'|l\')?eclissi (?:solare|di sole|lunare|di luna) e (?:un\'|l\')?(?:eclissi )?(?:solare|di sole|lunare|di luna)|' + CE + '(?:un\'|l\')?eclissi(?: lunare| di luna)?', 'Eclissi', '- **Eclissi di Sole**: la Luna passa davanti al Sole. Succede solo con la luna nuova e si vede da una parte piccola della Terra.\n- **Eclissi di Luna**: la Terra fa ombra sulla Luna. Succede solo con la luna piena e si vede da tutta la metà notturna della Terra. Si guarda a occhio nudo, senza rischi.'],
    ['(?:plutone e (?:ancora )?un pianeta|(?:perche|come mai) plutone non e (?:piu )?un pianeta|plutone (?:e )?pianeta nano)', 'No, è un pianeta nano', '**No**: dal 2006 Plutone è classificato come **pianeta nano**. Gira intorno al Sole ed è quasi sferico, ma divide la sua zona con molti altri corpi, mentre un pianeta l\'ha ripulita.'],
    ['pianeta piu caldo(?: del sistema solare)?', 'Venere', 'Il pianeta più caldo è **Venere**, in media `464 °C`. Mercurio è più vicino al Sole, ma non ha un\'atmosfera che trattenga il calore; quella di Venere, densa e fatta quasi tutta di anidride carbonica, crea un effetto serra enorme.'],
    ['pianeta piu freddo(?: del sistema solare)?', 'Nettuno', 'In media il pianeta più freddo è **Nettuno**, circa `-200 °C` fra le nubi, seguito da Urano con `-195 °C`. La temperatura più bassa mai misurata, però, è stata registrata su Urano, circa `-224 °C`.'],
    ['pianeta piu piccolo(?: del sistema solare)?', 'Mercurio', 'Il pianeta più piccolo è **Mercurio**, con un diametro di `4.879 km`: poco più della Luna. Plutone è più piccolo, ma dal 2006 è un pianeta nano.'],
    ['pianeta piu (?:lontano|distante)(?: dal sole| del sistema solare)?', 'Nettuno', 'Il pianeta più lontano dal Sole è **Nettuno**, in media a `4,5 miliardi di km`. La luce del Sole ci mette circa 4 ore ad arrivarci.'],
    ['pianeta piu vicino (?:alla terra|a noi)', 'Venere', 'Il pianeta che si avvicina di più alla Terra è **Venere**, fino a circa `38 milioni di km`. In media nel tempo, però, il più vicino è **Mercurio**, perché resta sempre dalle parti del Sole.'],
    ['pianeta (?:con piu (?:lune|satelliti)|che ha piu (?:lune|satelliti))(?: del sistema solare)?|quale pianeta ha piu (?:lune|satelliti)', 'Saturno', function () { return moonsOf('saturno'); }],
    ['(?:quali |che )?pianeti (?:hanno|con) (?:gli )?anelli|(?:perche|di cosa sono fatti) (?:saturno ha gli anelli|gli anelli di saturno)', 'Anelli', 'Hanno anelli tutti e quattro i pianeti giganti: **Giove, Saturno, Urano e Nettuno**. Quelli di Saturno sono i più grandi e luminosi, fatti quasi tutti di pezzi di ghiaccio; gli altri sono sottili e scuri.'],
    ['(?:quali sono i |elenco |lista |nomi )?(?:dei )?pianeti(?: del sistema solare)? (?:in ordine(?: di distanza)?(?: dal sole)?|dal piu vicino al piu lontano.*)|ordine dei pianeti(?: dal sole| del sistema solare)?', 'Pianeti in ordine', function () { return 'I pianeti, dal più vicino al Sole al più lontano:\n\n' + ORDER.map(function (k) { return '- **' + B[k][0].replace('La ', '') + '**: ' + mln(B[k][4]); }).join('\n'); }],
    ['(?:quanti|quali) uomini (?:sono (?:stati|andati|sbarcati)|hanno camminato) sulla luna|quante persone (?:sono (?:state|andate)|hanno camminato) sulla luna', 'Dodici', 'Con le missioni Apollo hanno camminato sulla Luna **dodici uomini**, tutti americani, fra il luglio 1969 e il dicembre 1972. Il primo fu Neil Armstrong, l\'ultimo a lasciarla Eugene Cernan.']
  ].map(function (b) { return [new RegExp('^(?:' + b[0] + ')$'), b[1], b[2]]; });

  var WHEN = /(?:^| )(?:(?:per |di |del(?:la)? )?(oggi|stasera|stanotte|questa (?:sera|notte)|adesso|domani(?: sera| mattina)?|dopodomani)|(?:per |di |del |il |l')?((?:\d{1,2}|primo)°? (?:gennaio|febbraio|marzo|aprile|maggio|giugno|luglio|agosto|settembre|ottobre|novembre|dicembre)(?: (?:del )?\d{4})?|\d{1,2}\/\d{1,2}(?:\/\d{4})?))(?= |$)/;
  var MON = '(gennaio|febbraio|marzo|aprile|maggio|giugno|luglio|agosto|settembre|ottobre|novembre|dicembre)';
  function pick(s, now) { // takes the day out of the sentence
    var m = s.match(WHEN), o = { s: s, n: noon(now), word: 'oggi' }, r;
    if (!m) return o;
    o.s = s.replace(WHEN, '').replace(/\s+/g, ' ').trim(); o.given = true;
    if (m[1]) { var k = /^dopo/.test(m[1]) ? 2 : /^domani/.test(m[1]) ? 1 : 0; o.n += k * DAY; o.word = ['oggi', 'domani', 'dopodomani'][k]; return o; }
    if (!(r = FT.dates.readDate(m[2].replace('°', ''), true))) return null;
    o.n = utcNoon(r.d); o.word = (o.n === noon(now) ? 'oggi' : at(r.d.getDate()) + day(o.n)).replace("l'1° ", 'il 1° '); return o;
  }

  function moon(s, now) {
    var m, q, y, list, w;
    if ((m = s.match(new RegExp("^(?:quando (?:e|c'e|ci sara|sara|cade) )?(?:la |il )?(?:prossim[ao] )?(luna (?:piena|nuova)|plenilunio|novilunio|primo quarto|ultimo quarto)(?: di luna)?(?: (?:ad? |di |in |del(?:l'anno)? |nel )?(?:" + MON + ")?(?: ?(?:del )?(\\d{4}))?)?$")))) {
      q = /piena|plen/.test(m[1]) ? 2 : /nuova|nov/.test(m[1]) ? 0 : /primo/.test(m[1]) ? 1 : 3; w = QNAME[q];
      if (m[2] || m[3]) {
        y = m[3] ? +m[3] : new Date(noon(now)).getUTCFullYear();
        if (y < 1900 || y > 2100) return null;
        var mo = m[2] ? MONTHS.indexOf(m[2]) : -1;
        if (!m[3] && mo < new Date(noon(now)).getUTCMonth()) y++;
        list = phases(Date.UTC(y, mo < 0 ? 0 : mo, 1) - DAY, Date.UTC(y, mo < 0 ? 12 : mo + 1, 1) + DAY, q).filter(function (p) { var d = new Date(noon(p.ms)); return d.getUTCFullYear() === y && (mo < 0 || d.getUTCMonth() === mo); });
        var t = mo < 0 ? 'nel ' + y : (/^[a]/.test(MONTHS[mo]) ? 'ad ' : 'a ') + MONTHS[mo] + ' ' + y;
        if (!list.length) return hit('Nessuna', 'Nessuna ' + w.toLowerCase() + ' ' + t + '.');
        if (list.length === 1) return hit(day(list[0].ms), w + ' ' + t + ': **' + day(list[0].ms, true) + '**, alle `' + clock(list[0].ms) + '`.');
        return hit(w + ' ' + (mo < 0 ? y : t), w + ' ' + t + ', ora italiana:\n\n' + list.map(function (p) { return '- ' + day(p.ms, true) + ', alle `' + clock(p.ms) + '`'; }).join('\n'));
      }
      list = phases(now, now + 65 * DAY, q);
      return hit(day(list[0].ms), (q % 2 ? 'Il prossimo ' : 'La prossima ') + w.toLowerCase() + ' è **' + day(list[0].ms, true) + '**, alle `' + clock(list[0].ms) + '`. Quella dopo: ' + day(list[1].ms) + '.');
    }
    if ((m = s.match(new RegExp('^(?:calendario (?:lunare|delle fasi lunari)|fasi (?:lunari|della luna)|lune)(?: (?:di |del |nel |ad? )?(?:' + MON + ')?(?: ?(?:del )?(\\d{4}))?)?$'))) && (m[1] || m[2] || /^cal/.test(s))) {
      var d0 = new Date(noon(now)), M = m[1] ? MONTHS.indexOf(m[1]) : m[2] ? -1 : d0.getUTCMonth(); y = m[2] ? +m[2] : d0.getUTCFullYear() + (M < d0.getUTCMonth() ? 1 : 0);
      if (y < 1900 || y > 2100) return null;
      if (M < 0) return moon('luna piena ' + y, now);
      list = phases(Date.UTC(y, M, 1) - DAY, Date.UTC(y, M + 1, 1) + DAY).filter(function (p) { var d = new Date(noon(p.ms)); return d.getUTCFullYear() === y && d.getUTCMonth() === M; });
      return hit(MONTHS[M] + ' ' + y, 'Fasi lunari di **' + MONTHS[M] + ' ' + y + '**, ora italiana:\n\n' + list.map(function (p) { return '- **' + QNAME[p.q] + '**: ' + day(p.ms, true).replace(/ \d{4}$/, '') + ', alle `' + clock(p.ms) + '`'; }).join('\n'));
    }
    var p = pick(s, now); if (!p || p.n < Date.UTC(1900, 0, 1) || p.n > Date.UTC(2100, 11, 31)) return null;
    if (!/^(?:(?:in )?(?:che|quale|qual e la) (?:fase (?:lunare|della luna)|luna)(?: (?:c'e|e|abbiamo|sara|ci sara|siamo))?|(?:la )?fase (?:lunare|della luna)(?: attuale)?|com'(?:e|era) la luna|come (?:e|sara) la luna|(?:la )?luna (?:e )?(?:crescente o calante|calante o crescente)|(?:la )?luna)$/.test(p.s) || (p.s.replace(/^la /, '') === 'luna' && !p.given)) return null;
    var f = moonOn(p.n), next = phases(p.n + DAY / 2, p.n + 32 * DAY, 2)[0], nu = phases(p.n + DAY / 2, p.n + 32 * DAY, 0)[0];
    return hit(f.name, (p.word.charAt(0).toUpperCase() + p.word.slice(1)) + ': **' + f.name.toLowerCase() + '**' + (f.exact ? ', alle `' + clock(f.exact.ms) + '`' : '') + '. La sera il disco è illuminato ' + toPct(lit(p.n + 8 * 36e5)) + '.' + (p.n < noon(now) ? '' : '\n\n- Prossima luna piena: ' + day(next.ms, true) + '\n- Prossima luna nuova: ' + day(nu.ms, true)));
  }

  function sunAt(s, now) {
    var p = pick(s, now), m, c; if (!p) return null;
    m = p.s.match(/^(?:(?:a che ora|quando|che ora|orari[oi]?(?: d[ie]l?)?|ora(?: d[ie]l?)?) )?(?:(?:e |c'e |del |dell')?(?:(?:il |l')?(?:alba|tramonto)(?: (?:e|ed) (?:il )?(?:tramonto|alba))?|(?:sorge|tramonta|cala|si alza|nasce|sorgera|tramontera)(?: e (?:sorge|tramonta|cala))? il sole|il sole (?:sorge|tramonta|cala)(?: e (?:sorge|tramonta|cala))?)|(?:quante )?ore di (?:luce|sole)(?: (?:ci sono|abbiamo))?)(?: (?:a|ad|di|in|per) (.+)| (.+))?$/);
    if (!m || (!p.given && !m[1] && !m[2] && !/^(?:a che|quando|orari|ora|quante|alba e|tramonto e|l'alba e)/.test(p.s))) return null;
    var name = m[1] || m[2], yr = new Date(p.n).getUTCFullYear(); if (yr < 1900 || yr > 2100) return null;
    function row(c) { return { c: c, a: rise(p.n, c.lat, c.lon, -1), b: rise(p.n, c.lat, c.lon, 1) }; }
    function len(r) { var t = Math.round((r.b - r.a) / 6e4); return Math.floor(t / 60) + ' ore' + (t % 60 ? ' e ' + t % 60 + (t % 60 === 1 ? ' minuto' : ' minuti') : ''); }
    if (name) {
      if (!(c = FT.geoCity(name.replace(/^citta di /, '')))) return null; // not in the table: no guess
      var r = row(c);
      return hit(clock(r.a) + ' - ' + clock(r.b), 'A **' + c.name + '** ' + p.word + ' il Sole sorge alle `' + clock(r.a) + '` e tramonta alle `' + clock(r.b) + '`: ' + len(r) + ' di luce.\n\nGli orari valgono per un orizzonte libero: con i monti intorno il Sole sparisce prima.');
    }
    return hit('Alba e tramonto', 'Non so dove ti trovi, quindi ecco tre città, ' + p.word + ':\n\n' + ['Milano', 'Roma', 'Palermo'].map(function (n) { var r = row(FT.geoCity(n)); return '- **' + n + '**: sorge alle `' + clock(r.a) + '`, tramonta alle `' + clock(r.b) + '`'; }).join('\n') + '\n\nPer la tua città scrivi, per esempio, "tramonto a Genova".', ['tramonto a Genova', 'alba a Torino']);
  }

  function seasons(s, now) {
    var m = s.match(/^(?:(?:in che giorno|quando|che giorno|che data|a che ora)(?: (?:e|inizia|comincia|arriva|entra|cade|sara|iniziera|parte|finisce|termina))? |inizio (?:del)?|data )?(?:il |l'|la |lo |l')?(primavera|estate|autunno|inverno|solstizio d'estate|solstizio d'inverno|solstizio di giugno|solstizio di dicembre|equinozio di primavera|equinozio d'autunno|equinozio di marzo|equinozio di settembre|giorno piu (?:corto|lungo)(?: dell'anno)?|notte piu (?:lunga|corta)(?: dell'anno)?|solstizio|equinozio)(?: (?:astronomic[oa]))?(?: (?:del |nel |dell'anno )?(\d{4}))?$/);
    if (!m || (/^(?:primavera|estate|autunno|inverno)$/.test(m[1]) && !/^(?:in che|quando|che|a che|inizio|data)/.test(s))) return null;
    var w = m[1], y0 = new Date(noon(now)).getUTCFullYear(), i, y = m[2] ? +m[2] : 0, end = /finisce|termina/.test(s);
    if (y && (y < 1900 || y > 2100)) return null;
    i = /primavera|marzo/.test(w) ? 0 : /estate|giugno|piu lungo|piu corta/.test(w) ? 1 : /autunno|settembre/.test(w) ? 2 : /inverno|dicembre|piu corto|piu lunga/.test(w) ? 3 : -1;
    if (i < 0) { var c = (/^solst/.test(w) ? [1, 3] : [0, 2]); i = y || noon(season(y0, c[0])) >= noon(now) || noon(season(y0, c[1])) < noon(now) ? c[0] : c[1]; }
    if (end) { if (!/^(?:primavera|estate|autunno|inverno)$/.test(w)) return null; i = (i + 1) % 4; }
    if (!y) y = noon(season(y0, i)) >= noon(now) ? y0 : y0 + 1;
    var t = season(y, i), d = '**' + day(t, true) + '**, alle `' + clock(t) + '`';
    if (/^(?:giorno|notte)/.test(w)) return hit(day(t), (i === 1 ? 'Il giorno più lungo dell\'anno, con la notte più corta,' : 'Il giorno più corto dell\'anno, con la notte più lunga,') + ' è ' + d.replace(/, alle.*/, '') + ': è ' + SEASON[i][1] + '.');
    if (end) return hit(day(t), SEASON[(i + 3) % 4][0] + ' finisce ' + d + ', con ' + SEASON[i][1] + '.');
    return hit(day(t), SEASON[i][0] + ' astronomica comincia '.replace(/a(?= com)/, i === 2 || i === 3 ? 'o' : 'a') + d + ', con ' + SEASON[i][1] + '. Per la meteorologia comincia prima, il 1° ' + ['marzo', 'giugno', 'settembre', 'dicembre'][i] + '.');
  }

  function eclipses(s, now) {
    var m = s.match(/^(?:(?:quando (?:e|c'e|ci sara|sara|ci saranno|sono)|quando|a che ora e|data|ci sono) )?(?:la |le |l'|un'|una )?(?:prossim[ae] )?eclissi(?: (?:totale|parziale))?(?: (solar[ei]|di sole|lunar[ei]|di luna))?(?: (?:totale|parziale))?(?: (?:visibil[ei] )?(?:in|dall'|d'|dell')\s?(?:italia))?(?: (?:del |nel |il |dell'|dal )?(?:2 agosto )?(\d{4}))?(?: (?:visibil[ei] )?(?:(?:in|dall'|d')\s?)?italia)?$/);
    if (!m || s === 'eclissi') return null;
    var l = ECL.filter(function (e) { return e.ms + DAY / 2 > now && (!m[1] || e.sun === /sol/.test(m[1])); }), foot = '\n\nL\'elenco conta solo le eclissi visibili dall\'Italia, senza quelle di penombra, che a occhio nudo quasi non si notano.';
    if (m[2]) {
      if (+m[2] < new Date(noon(now)).getUTCFullYear() || +m[2] > 2036) return null;
      l = ECL.filter(function (e) { return e.y === +m[2] && (!m[1] || e.sun === /sol/.test(m[1])); });
      if (!l.length) return hit('Nessuna', 'Nel ' + m[2] + ' dall\'Italia non si vede nessuna eclissi' + (m[1] ? /sol/.test(m[1]) ? ' di Sole' : ' di Luna' : '') + '.' + foot);
      return hit('Eclissi ' + m[2], 'Eclissi del ' + m[2] + ' visibili dall\'Italia:\n\n' + l.map(eclLine).join('\n') + (l.some(function (e) { return e.sun; }) ? EYES : '') + foot);
    }
    if (!l.length) return null;
    var pickd = m[1] ? l.slice(0, 2) : [l.filter(function (e) { return e.sun; })[0], l.filter(function (e) { return !e.sun; })[0]].filter(Boolean).sort(function (a, b) { return a.ms - b.ms; });
    return hit(day(pickd[0].ms), 'Le prossime eclissi visibili dall\'Italia:\n\n' + pickd.map(eclLine).join('\n') + (pickd.some(function (e) { return e.sun; }) ? EYES : '') + foot);
  }

  function meteors(s, now) {
    var l = nextPeaks(now), m;
    if ((m = s.match(/^(?:(?:quando (?:sono|cadono|ci sono|si vedono|e il picco delle|vedere)|picco|sciame|cosa sono) )?(?:le |delle )?(quadrantidi|liridi|eta aquaridi|delta aquaridi|perseidi|orionidi|leonidi|geminidi|ursidi)(?: \d{4})?$/)) || (m = s.match(/^(?:(?:quando (?:e|cade)|le stelle (?:cadenti )?(?:di|della)|quando (?:cadono|si vedono) le stelle (?:cadenti )?(?:di|della)) )?(?:la )?(?:(?:notte|stelle cadenti|stelle|lacrime) di )?san lorenzo(?:,? (?:le )?stelle cadenti)?$/))) {
      if (!m[1] && !/stell|notte|lacrime/.test(s)) return null;
      var n = m[1] || 'perseidi', y = s.match(/ (\d{4})$/), p;
      if (y) { if (y[1] < 2020 || y[1] > 2060) return null; p = MET.filter(function (x) { return norm(x[0]) === n; })[0]; p = peak(p, +y[1]); } else p = l.filter(function (x) { return norm(x.m[0]) === n; })[0];
      return hit(night(p.eve), metText(p));
    }
    if (!/^(?:(?:quando|dove|come) (?:(?:ci sono|cadono|si vedono|vedere|posso vedere|passano) )?(?:le )?(?:prossime )?|(?:ci sono |le )?(?:prossime )?|calendario )(?:stelle cadenti|sciam[ei] (?:meteoric[oi]|di meteore)|pioggi[ae] di (?:stelle|meteore))(?: (?:di )?(?:oggi|stasera|stanotte|quest'anno|\d{4}))?$/.test(s)) return null;
    return hit('Stelle cadenti', metText(l[0]) + '\n\nPoi vengono:\n\n' + l.slice(1, 5).map(function (p) { return '- **' + p.m[0] + '**: ' + night(p.eve) + ', fino a ' + p.m[2] + ' l\'ora'; }).join('\n') + '\n\nServono un posto buio, occhi abituati all\'oscurità da una ventina di minuti e pazienza. Non serve il telescopio.');
  }

  function planets(s) {
    var m, k;
    function t(re) { return (m = s.match(new RegExp('^(?:' + re + ')$'))); }
    if (t('(?:quanto e (?:grande|grosso|grossa)|diametro|dimension[ei]|grandezza|raggio|circonferenza|che diametro ha|quanto misura) ' + ON + '(?: di diametro)?')) return hit(num(B[m[1]][3]) + ' km', sizeOf(m[1]));
    if (t('(?:quant[ei] (?:lune|satelliti(?: naturali)?) (?:ha|possiede)|(?:le )?lune|(?:i )?satelliti(?: naturali)?|numero di lune) ' + ON) || t(ON + ' (?:quant[ei] (?:lune|satelliti) ha)') || t(ON + ' ha (?:delle |una )?(?:lun[ae]|satelliti)')) return /luna|sole/.test(m[1]) ? null : hit(String(B[m[1]][7]), moonsOf(m[1]));
    if (t('(?:quanto dura |durata (?:di )?|quanti giorni dura )?(?:un |l\')?anno ' + ON) || t('(?:in )?quanto (?:tempo )?(?:ci mette|impiega) ' + NAMES + ' (?:a|per) (?:girare|fare un giro)(?: intorno| attorno)? (?:al|del) sole')) return B[m[1]][5] ? hit(B[m[1]][5], 'Un anno ' + B[m[1]][2] + ' dura **' + B[m[1]][5] + '**: è il tempo di un giro intorno al Sole.') : null;
    if (t('(?:quanto dura |durata (?:di )?|quante ore dura )(?:un |il )?giorno ' + ON)) return B[m[1]][6] ? hit(B[m[1]][6], 'Un giorno ' + B[m[1]][2] + ' dura **' + B[m[1]][6] + '**.') : null;
    if (t('(?:(?:che )?temperatura (?:c\'e |media |fa )?|quanti gradi (?:ci sono|fa) |quanto (?:fa )?(?:caldo|freddo) (?:fa )?)' + ON)) return k = m[1], hit(B[k][8].replace(/`|\*/g, ''), 'La temperatura ' + B[k][2] + ' è ' + B[k][8].replace(/`([^`]+)`/, '**$1**') + '.');
    if (t('(?:quanto (?:peso|peserei|pesa(?:no)?|si pesa|pesa una persona|peserebbe una persona)|peso|gravita|forza di gravita|che gravita c\'e) ' + ON + '(?: se (?:peso|pesassi) (\\d{1,3}) ?(?:kg|chili)?)?') || (t('se peso (\\d{1,3}) ?(?:kg|chili),? quanto (?:peso|peserei) ' + ON) && (m = [m[0], m[2], m[1]]))) return /terra/.test(m[1]) || (/^(?:quanto pesa|peso) (?:il|la|un)? ?(?:luna|sole|[a-z]+)$/.test(s) && !/ su/.test(s)) ? null : weight(m[1], +m[2]);
    if (t('(?:quanto (?:dista|e distante|e lontan[oa])|distanza(?: media)?(?: di| del| della| tra| fra)?|a (?:che|quale) distanza (?:e|si trova)|quanti (?:km|chilometri) (?:ci sono )?(?:tra|fra)) ' + NAMES + '(?: (?:(?:dal|dalla|da|e|al|alla|a|-) )?' + NAMES + ')?')) {
      var a = m[1], b = m[2] || 'terra', x;
      if (a === b) return m[2] ? null : far('sole');
      if (a === 'terra' || (a === 'sole' && b !== 'terra')) { x = a; a = b; b = x; }
      if (b === 'terra') return far(a);
      if (b === 'sole' && B[a][4]) return hit(mln(B[a][4]), '**' + B[a][0] + '** dista dal Sole in media **`' + mln(B[a][4]) + '`**. La luce del Sole ci mette circa ' + light(B[a][4]) + ' ad arrivarci.');
      return null;
    }
    if (t('(?:parlami (?:di|del) |info su |dati (?:su|di) |scheda )?(?:pianeta |del pianeta )(mercurio|venere|terra|marte|giove|saturno|urano|nettuno)') || t('(?:parlami di |info su |dati su )(venere|marte|giove|saturno|urano|nettuno|plutone)')) return card(m[1]);
    for (k = 0; k < BASE.length; k++) if (BASE[k][0].test(s)) return hit(BASE[k][1], typeof BASE[k][2] === 'function' ? BASE[k][2]() : BASE[k][2]);
    return null;
  }

  FT.register({
    id: 'astro',
    category: 'knowledge',
    mode: 'airgap',
    priority: 96,
    detect: function (t, opts) {
      var s = norm(t || '').replace(/[?!.\s]+$/, ''), now = opts && opts.now || Date.now();
      if (s.length < 5 || s.length > 100) return null;
      s = s.replace(/^(?:(?:mi (?:sai )?(?:dici|dire)|dimmi|sai(?: dirmi)?|e|ma|scusa|ciao|senti),? )+/, '').replace(/^(?:qual(?:e)?(?:'? e'?| sono)|qual'e'?) (?:(?:il |lo |la |i |gli |le |l')(?=\S))?/, '').replace(/\be' /g, 'e ');
      return eclipses(s, now) || seasons(s, now) || moon(s, now) || sunAt(s, now) || meteors(s, now) || planets(s);
    }
  });
})(typeof globalThis !== 'undefined' ? globalThis : this);
