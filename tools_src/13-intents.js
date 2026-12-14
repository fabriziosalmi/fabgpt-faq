/* FabGPT-FAQ: intents without their argument (tools_src/13-intents.js).
 * A connector or a tool knows what to do with "meteo Genova" or a pasted JWT. Written alone,
 * "meteo" or "jwt" used to fall through to the knowledge base, which had no answer or an old
 * one. Each intent below lists the words that name a tool without its argument, the question
 * to ask, and how the next message completes the query. The completed query goes back through
 * the normal router, so every intent lands on a real connector or tool: tools_test.mjs checks
 * that for each example. Nothing is fetched until the argument is there.
 */
(function (root) {
  'use strict';
  var FT = (typeof module === 'object' && module.exports) ? module.exports : root.FabTools;
  if (!FT || typeof FT.register !== 'function') return;

  // Lowercase, no accents, no trailing punctuation, no polite or filler words around the intent.
  function norm(t) {
    var s = String(t || '').toLowerCase().replace(/[\u2019\u0060]/g, "'");
    if (s.normalize) s = s.normalize('NFD').replace(/[\u0300-\u036f]/g, '');
    s = s.replace(/[?!.,;:]+\s*$/g, '').replace(/\s+/g, ' ').trim();
    s = s.replace(/^(?:dimmi|dammi|mostrami|fammi vedere|vorrei sapere|vorrei|voglio|mi serve|serve|cerca|show me|give me|tell me|check|i want|i need)\s+/, '');
    s = s.replace(/^(?:il|lo|la|i|gli|le|un|una|uno|the|a|an)\s+/, '').replace(/^l'/, '');
    s = s.replace(/\s+(?:per favore|perfavore|grazie|please|pls)$/, '');
    return s.trim();
  }

  var WHEN = /\s+(?:oggi|domani|adesso|ora|stasera|stanotte|nel weekend|questa settimana|today|tomorrow|now|tonight|this week)$/;
  var STOP = /^(?:si|no|ok|okay|grazie|thanks|boh|niente|nulla|basta|ciao|e poi|poi|oggi|domani|qui|qua|li|meteo|weather|yes|nope)$/;
  var QWORD = /^(?:come|cosa|cos'e|perche|quando|quanto|quale|chi|dove|what|how|why|when|which|who|where)\b/;

  function place(x) {
    var s = String(x || '').trim().replace(/[?!.]+$/, '').replace(/^(?:a|ad|in|di|per|su|da|at|for)\s+/i, '').trim();
    if (s.length < 2 || s.length > 40 || !/^[A-Za-z\u00C0-\u00FF' -]+$/.test(s)) return null;
    if (s.split(/\s+/).length > 4 || STOP.test(norm(s)) || QWORD.test(norm(s))) return null;
    return s;
  }
  function domain(x) {
    var m = String(x || '').trim().toLowerCase().match(/^(?:https?:\/\/)?((?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63})\.?\/?$/);
    return m ? m[1] : null;
  }
  function ipv4(x) {
    var m = String(x || '').trim().match(/^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/);
    if (!m) return null;
    for (var i = 1; i < 5; i++) if (+m[i] > 255) return null;
    return m[0];
  }
  function asn(x) {
    var m = String(x || '').trim().match(/^(?:as)?\s*(\d{1,10})$/i);
    return m ? m[1] : null;
  }
  function cve(x) {
    var m = String(x || '').trim().match(/^cve-\d{4}-\d{4,7}$/i);
    return m ? m[0].toUpperCase() : null;
  }
  function text(min, max) {
    return function (x) {
      var s = String(x || '').trim().replace(/[?!.]+$/, '').trim();
      if (s.length < min || s.length > max || /\n/.test(s) || STOP.test(norm(s))) return null;
      return s;
    };
  }
  function paste(re) {
    return function (x) {
      var s = String(x || '').trim();
      return s && re.test(s) ? s : null;
    };
  }
  function tpl(t, fn) {
    return function (x) {
      var v = fn(x);
      return v == null ? null : t.replace('{x}', v);
    };
  }

  // Coordinates from "La mia posizione": rounded to two decimals (about 1 km) before they leave.
  function coords(lat, lon) {
    if (!isFinite(lat) || !isFinite(lon) || Math.abs(lat) > 90 || Math.abs(lon) > 180) return null;
    return (Math.round(lat * 100) / 100).toFixed(2) + ',' + (Math.round(lon * 100) / 100).toFixed(2);
  }

  var CUR = {
    euro: 'EUR', euros: 'EUR', euri: 'EUR', eur: 'EUR', dollaro: 'USD', dollari: 'USD', dollar: 'USD', dollars: 'USD', usd: 'USD',
    sterlina: 'GBP', sterline: 'GBP', pound: 'GBP', pounds: 'GBP', gbp: 'GBP', franco: 'CHF', franchi: 'CHF', chf: 'CHF',
    yen: 'JPY', jpy: 'JPY', yuan: 'CNY', cny: 'CNY', 'franco svizzero': 'CHF', 'dollaro canadese': 'CAD', cad: 'CAD',
    'dollaro australiano': 'AUD', aud: 'AUD', corona: 'SEK', sek: 'SEK', zloty: 'PLN', pln: 'PLN',
  };
  var CUR_RE = '(franco svizzero|dollaro canadese|dollaro australiano|[a-z]{3,8})';
  function fxPair(x) {
    var s = norm(x).replace(/^(?:cambio|tasso di cambio|converti|convert|fx)\s+/, '');
    var m = s.match(new RegExp('^(?:(\\d+(?:[.,]\\d+)?)\\s*)?' + CUR_RE + '\\s*(?:in|to|->|a|vs|\\/|-)?\\s*' + CUR_RE + '$'));
    if (!m) return null;
    var a = CUR[m[2]] || (/^[a-z]{3}$/.test(m[2]) ? m[2].toUpperCase() : null);
    var b = CUR[m[3]] || (/^[a-z]{3}$/.test(m[3]) ? m[3].toUpperCase() : null);
    if (!a || !b || a === b) return null;
    return 'cambio ' + (m[1] ? m[1].replace(',', '.') : '1') + ' ' + a + ' in ' + b;
  }
  function route(x) {
    var s = String(x || '').trim().replace(/[?!.]+$/, '');
    var m = s.match(/^(?:da\s+|from\s+|tra\s+|fra\s+|between\s+)?(.{2,40}?)\s*(?:->|\u2192|\s-\s|\s+a\s+|\s+ad\s+|\s+to\s+|\s+e\s+|\s+and\s+|\s+da\s+)\s*(.{2,40})$/i);
    if (!m) return null;
    var a = place(m[1]), b = place(m[2]);
    return a && b ? 'distanza ' + a + ' -> ' + b : null;
  }

  var I = [];
  function add(o) { I.push(o); }

  // ---------- Live connectors (connected mode, or one-shot consent in airgap) ----------
  add({ id: 'weather', target: 'weather', live: true, geo: 'meteo', when: true, kb: false,
    name: { it: 'Meteo', en: 'Weather' },
    words: ['meteo', 'che tempo fa', 'che tempo fara', "che tempo c'e", 'previsioni', 'previsioni meteo', 'previsioni del tempo', 'piove', 'piovera', 'pioggia', 'quanti gradi ci sono', 'quanti gradi fa', 'fa freddo', 'fa caldo'],
    en: ['weather', 'weather forecast', 'forecast', "what's the weather", 'whats the weather', 'what is the weather', "how's the weather", 'is it raining', 'will it rain'],
    ask: { it: 'Meteo: per quale città?', en: 'Weather: for which city?' },
    fill: tpl('meteo {x}', place), ex: ['Genova', 'Milano', 'Roma'] });
  add({ id: 'air', target: 'air_quality', live: true, geo: 'aria', when: true, kb: false,
    name: { it: 'Qualità dell\'aria', en: 'Air quality' },
    words: ['aria', "qualita dell'aria", 'qualita aria', 'inquinamento', 'smog', 'pollini', 'polline', 'allergie', 'aqi', 'pm10', 'pm2.5'],
    en: ['air quality', 'air pollution', 'pollen'],
    ask: { it: 'Qualità dell\'aria e pollini: per quale città?', en: 'Air quality and pollen: for which city?' },
    fill: tpl('aria {x}', place), ex: ['Milano', 'Torino', 'Genova'] });
  add({ id: 'sea', target: 'marine_flood', live: true, geo: 'mare', when: true, kb: false,
    name: { it: 'Mare', en: 'Sea' },
    words: ['mare', 'onde', 'condizioni del mare', "com'e il mare", 'mare mosso', 'temperatura del mare', "temperatura dell'acqua"],
    en: ['sea', 'waves', 'sea conditions', 'sea temperature', 'surf'],
    ask: { it: 'Onde e temperatura del mare: per quale località?', en: 'Waves and sea temperature: for which place?' },
    fill: tpl('mare {x}', place), ex: ['Genova', 'Rimini', 'Palermo'] });
  add({ id: 'river', target: 'marine_flood', live: true, geo: 'fiume', when: true, kb: false,
    name: { it: 'Fiumi', en: 'Rivers' },
    words: ['fiume', 'fiumi', 'piena', 'piene', 'portata', 'portata fiume', 'livello fiume', 'livello dei fiumi'],
    en: ['river', 'rivers', 'flood', 'river level'],
    ask: { it: 'Portata dei fiumi (GloFAS): per quale località?', en: 'River discharge (GloFAS): for which place?' },
    fill: tpl('fiume {x}', place), ex: ['Firenze', 'Torino', 'Roma'] });
  add({ id: 'alert', target: 'dpc_allerta', live: true, when: true, kb: false,
    name: { it: 'Allerta Protezione Civile', en: 'Civil protection alert' },
    words: ['allerta', 'allerte', 'allerta meteo', 'allerte meteo', 'protezione civile', 'criticita', 'bollettino allerta', 'bollettino di allerta', 'allerta rossa', 'allerta arancione', 'allerta gialla'],
    en: ['weather alert', 'weather alerts', 'civil protection'],
    ask: { it: 'Allerta della Protezione Civile: per quale comune?', en: 'Civil protection alert: for which Italian town?' },
    fill: tpl('allerta {x}', place), ex: ['Genova', 'Firenze', 'Napoli'] });
  add({ id: 'map', target: 'osm_geo', live: true, kb: false,
    name: { it: 'Mappa', en: 'Map' },
    words: ['mappa', 'cartina', 'dove si trova', "dov'e", 'coordinate', 'trova un luogo'],
    en: ['map', 'where is', 'coordinates', 'find a place'],
    ask: { it: 'Mappa: quale luogo o indirizzo?', en: 'Map: which place or address?' },
    fill: tpl('mappa {x}', text(2, 80)), ex: ['Piazza De Ferrari Genova', 'Colosseo', 'Monte Bianco'] });
  add({ id: 'route', target: 'osm_route', live: true, kb: false,
    name: { it: 'Distanza in auto', en: 'Driving distance' },
    words: ['distanza', 'quanto dista', 'quanto e distante', 'percorso', 'tragitto', 'quanto ci vuole', 'quanto ci metto', 'calcola percorso'],
    en: ['distance', 'how far', 'route', 'driving time', 'travel time'],
    ask: { it: 'Distanza in auto: da dove a dove? (es. Genova -> Milano)', en: 'Driving distance: from where to where? (e.g. Genoa -> Milan)' },
    fill: route, ex: ['Genova -> Milano', 'Roma -> Napoli', 'Torino -> Bologna'] });
  add({ id: 'cap', target: 'cap_lookup', live: true, kb: false,
    name: { it: 'CAP', en: 'Postal code' },
    words: ['cap', 'codice postale', 'codice di avviamento postale'],
    en: ['zip', 'zip code', 'postcode', 'postal code'],
    ask: { it: 'Quale CAP? (5 cifre, es. 16121)', en: 'Which postal code? (Italian 5 digits, or country and code, e.g. us 90210)' },
    fill: function (x) {
      var s = String(x || '').trim();
      if (/^\d{5}$/.test(s)) return 'cap ' + s;
      var m = s.match(/^([a-z]{2})\s+([a-z0-9 -]{3,10})$/i);
      return m ? 'cap ' + m[1].toLowerCase() + ' ' + m[2] : null;
    }, ex: ['16121', '00184', 'us 90210'] });
  add({ id: 'fx', target: 'fx_rate', live: true, kb: false,
    name: { it: 'Cambio BCE', en: 'ECB exchange rate' },
    words: ['cambio', 'cambi', 'cambio valuta', 'cambio valute', 'tasso di cambio', 'tassi di cambio', 'converti valuta', 'convertitore valuta', 'fx'],
    en: ['exchange rate', 'exchange rates', 'currency', 'currency converter'],
    ask: { it: 'Cambio BCE: quale importo e quali valute? (es. 100 EUR in USD)', en: 'ECB rate: which amount and currencies? (e.g. 100 EUR in USD)' },
    fill: fxPair, ex: ['100 EUR in USD', 'euro sterlina', '50 CHF in EUR'] });
  add({ id: 'holidays', target: 'holidays_world', live: true, kb: false,
    name: { it: 'Festività nel mondo', en: 'Public holidays' },
    words: ['festivi nel mondo'],
    en: ['holidays', 'public holidays', 'bank holidays'],
    ask: { it: 'Festività di quale anno e paese? (es. 2026 US). Per l\'Italia basta scrivere: festivi', en: 'Which year and country? (e.g. 2026 US)' },
    fill: function (x) { var m = String(x || '').trim().match(/^(\d{4})\s+([a-z]{2})$/i); return m ? 'festivi ' + m[1] + ' ' + m[2].toUpperCase() : null; },
    ex: ['2026 US', '2026 DE', '2027 FR'] });
  add({ id: 'wiki', target: 'wiki_context', live: true, kb: false,
    name: { it: 'Wikipedia', en: 'Wikipedia' },
    words: ['wiki', 'wikipedia', 'enciclopedia', 'cerca su wikipedia'],
    en: ['search wikipedia'],
    ask: { it: 'Wikipedia: quale voce cerco?', en: 'Wikipedia: which article?' },
    fill: tpl('wiki {x}', text(2, 80)), ex: ['Proxmox', 'Genova', 'Alan Turing'] });
  add({ id: 'image', target: 'commons_media', live: true, kb: false,
    name: { it: 'Immagini libere', en: 'Free images' },
    words: ['immagine', 'immagini', 'foto', 'cerca immagine', 'immagini libere'],
    en: ['image', 'images', 'picture', 'photo'],
    ask: { it: 'Immagini libere (Wikimedia Commons): cosa cerco?', en: 'Free images (Wikimedia Commons): what should I look for?' },
    fill: tpl('immagine {x}', text(2, 80)), ex: ['Monte Bianco', 'Lanterna di Genova', 'Colosseo'] });
  add({ id: 'dns', target: 'dns_live', live: true, kb: true,
    name: { it: 'DNS live', en: 'Live DNS' },
    words: ['dns', 'dig', 'doh', 'dns lookup', 'record dns', 'interroga dns', 'risolvi dominio'],
    en: ['resolve domain'],
    ask: { it: 'DNS live (DoH): quale dominio?', en: 'Live DNS (DoH): which domain?' },
    fill: tpl('dns audit {x}', domain), ex: ['cloudflare.com', 'github.com', 'fabriziosalmi.com'] });
  add({ id: 'status', target: 'status_live', live: true, kb: false,
    name: { it: 'Stato servizi', en: 'Service status' },
    words: ['status', 'stato dei servizi', 'e giu', 'e down', 'servizi down', 'down'],
    en: ['status page', 'is it down', 'outage'],
    ask: { it: 'Stato di quale servizio? (cloudflare, github, npm, docker, ... oppure all)', en: 'Status of which service? (cloudflare, github, npm, docker, ... or all)' },
    fill: function (x) { var s = norm(x); return /^(?:all|tutti|[a-z0-9-]{2,20})$/.test(s) ? 'status ' + s : null; },
    ex: ['all', 'cloudflare', 'github'] });
  add({ id: 'shodan', target: 'shodan_idb', live: true, kb: false,
    name: { it: 'Porte esposte (Shodan InternetDB)', en: 'Exposed ports (Shodan InternetDB)' },
    words: ['shodan', 'porte esposte', 'esposizione ip'],
    en: ['exposed ports'],
    ask: { it: 'Porte esposte: quale IP pubblico?', en: 'Exposed ports: which public IP?' },
    fill: tpl('shodan {x}', ipv4), ex: ['1.1.1.1', '8.8.8.8'] });
  add({ id: 'osv', target: 'osv_cve', live: true, kb: false, own: true,
    name: { it: 'Vulnerabilità di un pacchetto (OSV)', en: 'Package vulnerabilities (OSV)' },
    words: ['osv', 'vulnerabilita pacchetto', 'cve pacchetto', 'pacchetto vulnerabile'],
    en: ['package vulnerabilities'],
    ask: { it: 'Quale pacchetto? Ecosistema, nome e versione (es. npm next 14.2.0)', en: 'Which package? Ecosystem, name and version (e.g. npm next 14.2.0)' },
    fill: tpl('osv {x}', paste(/^(?:npm|pypi|python|go|crates|cargo|rust|debian)\s+[@a-zA-Z0-9_./-]+(?:\s+[0-9][0-9a-zA-Z._+-]*)?$/i)), ex: ['npm next 14.2.0', 'pypi django 4.2.0'] });
  add({ id: 'epss', target: 'epss_score', live: true, kb: true,
    name: { it: 'EPSS', en: 'EPSS' },
    words: ['epss', 'probabilita exploit'],
    en: ['exploit probability'],
    ask: { it: 'Probabilità di exploit (EPSS): quale CVE?', en: 'Exploit probability (EPSS): which CVE?' },
    fill: tpl('epss {x}', cve), ex: ['CVE-2024-3094', 'CVE-2021-44228'] });
  add({ id: 'bgp', target: 'bgp_asn', live: true, kb: true,
    name: { it: 'BGP e RPKI', en: 'BGP and RPKI' },
    words: ['bgp', 'rpki', 'asn', 'sistema autonomo'],
    en: ['as number', 'autonomous system'],
    ask: { it: 'BGP e RPKI: quale IP o ASN?', en: 'BGP and RPKI: which IP or ASN?' },
    fill: function (x) { var ip = ipv4(x); if (ip) return 'bgp ' + ip; var a = asn(x); return a ? 'asn ' + a : null; },
    ex: ['1.1.1.1', 'AS13335'] });
  add({ id: 'peering', target: 'peeringdb', live: true, kb: false,
    name: { it: 'PeeringDB', en: 'PeeringDB' },
    words: ['peering', 'peeringdb', 'ixp', 'policy di peering'],
    en: ['peering policy'],
    ask: { it: 'PeeringDB: quale ASN?', en: 'PeeringDB: which ASN?' },
    fill: tpl('peering {x}', asn), ex: ['13335', '15169'] });
  add({ id: 'deps', target: 'deps_scorecard', live: true, kb: false, own: true,
    name: { it: 'Supply chain e licenze (deps.dev)', en: 'Supply chain and licenses (deps.dev)' },
    words: ['deps', 'scorecard', 'licenza pacchetto', 'dipendenze', 'supply chain pacchetto'],
    en: ['package license'],
    ask: { it: 'Quale pacchetto? Ecosistema e nome (es. npm react)', en: 'Which package? Ecosystem and name (e.g. npm react)' },
    fill: tpl('deps {x}', paste(/^(?:npm|pypi|python|go|cargo|crates|maven)\s+[@a-zA-Z0-9_./:-]+$/i)), ex: ['npm react', 'pypi requests'] });
  add({ id: 'hsts', target: 'hsts_preload', live: true, kb: true,
    name: { it: 'HSTS preload', en: 'HSTS preload' },
    words: ['hsts', 'hsts preload', 'preload'],
    en: [],
    ask: { it: 'HSTS preload: quale dominio?', en: 'HSTS preload: which domain?' },
    fill: tpl('hsts {x}', domain), ex: ['github.com', 'fabriziosalmi.com'] });
  add({ id: 'crt', target: 'crt_sh', live: true, kb: false,
    name: { it: 'Certificate Transparency', en: 'Certificate Transparency' },
    words: ['crt', 'crt.sh', 'certificate transparency', 'ct log', 'ct logs', 'certificati emessi'],
    en: ['issued certificates'],
    ask: { it: 'Certificate Transparency: quale dominio?', en: 'Certificate Transparency: which domain?' },
    fill: tpl('crt {x}', domain), ex: ['fabriziosalmi.com', 'github.com'] });
  add({ id: 'whois', target: 'rdap_lookup', live: true, kb: false,
    name: { it: 'RDAP / WHOIS', en: 'RDAP / WHOIS' },
    words: ['rdap', 'whois', 'chi possiede il dominio', 'registrar', 'intestatario dominio'],
    en: ['domain owner'],
    ask: { it: 'RDAP / WHOIS: quale dominio o IP?', en: 'RDAP / WHOIS: which domain or IP?' },
    fill: function (x) { var d = ipv4(x) || domain(x); return d ? 'whois ' + d : null; }, ex: ['cloudflare.com', 'google.com', '1.1.1.1'] });
  add({ id: 'release', target: 'pkg_latest', live: true, kb: false,
    name: { it: 'Ultima release', en: 'Latest release' },
    words: ['release', 'ultima release', 'ultima versione', 'ultime release', 'nuova versione'],
    en: ['latest release', 'latest version'],
    ask: { it: 'Ultima release: quale repo GitHub (owner/nome) o pacchetto (npm, pypi, brew)?', en: 'Latest release: which GitHub repo (owner/name) or package (npm, pypi, brew)?' },
    fill: function (x) {
      var s = String(x || '').trim().replace(/^https?:\/\/github\.com\//i, '').replace(/\/$/, '');
      if (/^[a-zA-Z0-9_.-]+\/[a-zA-Z0-9_.-]+$/.test(s)) return 'release ' + s;
      return /^(?:npm\s+[@a-zA-Z0-9_./-]+|pypi\s+[a-zA-Z0-9_.-]+|brew\s+[a-zA-Z0-9_@.-]+)$/i.test(s) ? s : null;
    }, ex: ['fabriziosalmi/certmate', 'npm react', 'pypi fastapi'] });
  add({ id: 'repo', target: 'gh_repo', live: true, kb: true,
    name: { it: 'Salute di un repo GitHub', en: 'GitHub repo health' },
    words: ['repo', 'repository', 'github repo', 'salute repo'],
    en: ['repo health'],
    ask: { it: 'Quale repo GitHub? (owner/nome)', en: 'Which GitHub repo? (owner/name)' },
    fill: function (x) { var s = String(x || '').trim().replace(/^https?:\/\/github\.com\//i, '').replace(/\/$/, ''); return /^[a-zA-Z0-9_.-]+\/[a-zA-Z0-9_.-]+$/.test(s) ? 'repo ' + s : null; },
    ex: ['fabriziosalmi/certmate', 'fabriziosalmi/caddy-waf'] });
  add({ id: 'rfc', target: 'rfc_lookup', live: true, kb: false,
    name: { it: 'RFC IETF', en: 'IETF RFC' },
    words: ['rfc', 'cerca rfc'],
    en: ['find rfc'],
    ask: { it: 'Quale RFC? (numero)', en: 'Which RFC? (number)' },
    fill: function (x) { var m = String(x || '').trim().match(/^(?:rfc\s*)?(\d{1,5})$/i); return m ? 'rfc ' + m[1] : null; }, ex: ['9110', '8446', '6125'] });
  add({ id: 'lei', target: 'gleif_lei', live: true, kb: false,
    name: { it: 'Codice LEI (GLEIF)', en: 'LEI code (GLEIF)' },
    words: ['lei', 'codice lei', 'anagrafica societaria', 'gleif'],
    en: ['legal entity identifier'],
    ask: { it: 'Anagrafica LEI: quale società o codice LEI?', en: 'LEI record: which company or LEI code?' },
    fill: tpl('lei {x}', text(2, 60)), ex: ['Enel', 'Eni', 'Ferrari'] });
  add({ id: 'doi', target: 'doi_paper', live: true, kb: false,
    name: { it: 'Paper (DOI)', en: 'Paper (DOI)' },
    words: ['doi', 'paper', 'articolo scientifico', 'verifica paper'],
    en: ['check paper'],
    ask: { it: 'Quale DOI? (es. 10.1038/nature12373)', en: 'Which DOI? (e.g. 10.1038/nature12373)' },
    fill: function (x) { var m = String(x || '').trim().match(/^(?:https?:\/\/(?:dx\.)?doi\.org\/)?(10\.\d{4,9}\/\S+)$/i); return m ? 'doi ' + m[1] : null; },
    ex: ['10.1038/nature12373'] });
  add({ id: 'ean', target: 'food_ean', live: true, kb: false,
    name: { it: 'Prodotto alimentare (EAN)', en: 'Food product (EAN)' },
    words: ['ean', 'codice a barre', 'barcode', 'prodotto alimentare', 'etichetta alimentare', 'nutriscore'],
    en: ['food product'],
    ask: { it: 'Quale codice a barre? (8-14 cifre)', en: 'Which barcode? (8 to 14 digits)' },
    fill: function (x) { var s = String(x || '').replace(/\s+/g, ''); return /^\d{8,14}$/.test(s) ? 'ean ' + s : null; }, ex: ['8076800195057'] });
  add({ id: 'video', target: 'youtube_embed', live: true, kb: false,
    name: { it: 'Video YouTube', en: 'YouTube video' },
    words: ['video', 'youtube', 'video youtube'],
    en: ['youtube video'],
    ask: { it: 'Incolla il link YouTube (o l\'ID di 11 caratteri).', en: 'Paste the YouTube link (or the 11-character ID).' },
    fill: function (x) {
      var s = String(x || '').trim();
      if (/^https?:\/\/(?:www\.|m\.)?(?:youtube\.com\/watch\?|youtu\.be\/|youtube-nocookie\.com\/embed\/)\S+$/i.test(s)) return s;
      return /^[A-Za-z0-9_-]{11}$/.test(s) ? 'video ' + s : null;
    }, ex: [], probe: ['dQw4w9WgXcQ', 'https://youtu.be/dQw4w9WgXcQ'] });
  add({ id: 'quakes', alias: 'terremoti italia', target: 'ingv_quake', live: true,
    name: { it: 'Terremoti', en: 'Earthquakes' },
    words: ['scosse', 'scossa', 'ultime scosse', 'terremoti oggi'],
    en: ['earthquake', 'earthquakes', 'latest earthquakes'] });

  // ---------- Offline tools (computed in the browser, nothing leaves) ----------
  add({ id: 'jwt', target: 'jwt', kb: false, page: 'tools/decodifica-jwt/',
    name: { it: 'Decodifica JWT', en: 'JWT decoder' },
    words: ['jwt', 'token jwt', 'decodifica jwt', 'decodifica token'],
    en: ['decode jwt', 'jwt decoder'],
    ask: { it: 'Incolla il token JWT: lo decodifico qui, offline.', en: 'Paste the JWT: I decode it here, offline.' },
    fill: paste(/^ey[A-Za-z0-9_-]{3,}\.[A-Za-z0-9_-]{4,}\.[A-Za-z0-9_-]*$/), ex: [],
    probe: ['eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJzdWIiOiIxMjM0NTY3ODkwIiwiaWF0IjoxNTE2MjM5MDIyfQ.SflKxwRJSMeKKF2QT4fwpMeJf36POk6yJV_adQssw5c'] });
  add({ id: 'epoch', target: 'epoch', kb: false, page: 'tools/timestamp-unix/',
    name: { it: 'Timestamp Unix', en: 'Unix timestamp' },
    words: ['epoch', 'timestamp', 'timestamp unix', 'converti timestamp'],
    en: ['unix timestamp', 'unix time', 'epoch converter'],
    ask: { it: 'Quale timestamp Unix converto? (10 o 13 cifre). Per l\'ora attuale: che ore sono', en: 'Which Unix timestamp? (10 or 13 digits). For the current time: what time is it' },
    fill: function (x) { var s = String(x || '').trim(); return /^\d{10}(?:\d{3})?$/.test(s) ? 'timestamp ' + s : null; },
    ex: ['1725167999', '1700000000000'] });
  add({ id: 'iban', target: 'iban', kb: false,
    name: { it: 'Verifica IBAN', en: 'IBAN check' },
    words: ['iban', 'verifica iban', 'controlla iban', 'valida iban'],
    en: ['check iban', 'validate iban'],
    ask: { it: 'Incolla l\'IBAN: controllo formato e cifre di controllo, offline.', en: 'Paste the IBAN: I check format and check digits, offline.' },
    fill: function (x) { var s = String(x || '').trim().replace(/^iban\s*:?\s*/i, ''); return /^[A-Z]{2}\d{2}(?:\s?[A-Z0-9]){11,30}$/i.test(s) ? 'iban ' + s : null; },
    ex: ['IT60X0542811101000000123456'] });
  add({ id: 'cf', target: 'cf', kb: false,
    name: { it: 'Codice fiscale', en: 'Italian tax code' },
    words: ['codice fiscale', 'verifica codice fiscale', 'controlla codice fiscale', 'valida codice fiscale'],
    en: [],
    ask: { it: 'Incolla il codice fiscale: controllo il carattere di controllo, offline.', en: 'Paste the Italian tax code: I check its control character, offline.' },
    fill: function (x) { var s = String(x || '').trim().toUpperCase(); return /^[A-Z]{6}[0-9LMNPQRSTUV]{2}[ABCDEHLMPRST][0-9LMNPQRSTUV]{2}[A-Z][0-9LMNPQRSTUV]{3}[A-Z]$/.test(s) ? 'codice fiscale ' + s : null; },
    ex: ['RSSMRA85T10A562S'] });
  add({ id: 'piva', target: 'piva', kb: false,
    name: { it: 'Partita IVA', en: 'Italian VAT number' },
    words: ['partita iva', 'p.iva', 'piva', 'p iva', 'verifica partita iva', 'controlla partita iva'],
    en: ['vat number'],
    ask: { it: 'Incolla la partita IVA (11 cifre): controllo la cifra di controllo, offline.', en: 'Paste the Italian VAT number (11 digits): I check its check digit, offline.' },
    fill: function (x) { var s = String(x || '').trim().replace(/^IT/i, ''); return /^\d{11}$/.test(s) ? 'partita iva ' + s : null; },
    ex: ['00743110157'] });
  add({ id: 'b64', target: 'base64', kb: false,
    name: { it: 'Base64', en: 'Base64' },
    words: ['base64', 'codifica base64'],
    en: ['encode base64'],
    ask: { it: 'Quale testo codifico in Base64?', en: 'Which text should I encode in Base64?' },
    fill: tpl('base64 {x}', text(1, 2000)), ex: ['hello world'] });
  add({ id: 'b64d', target: 'base64', kb: false,
    name: { it: 'Base64 decode', en: 'Base64 decode' },
    words: ['decodifica base64'],
    en: ['decode base64'],
    ask: { it: 'Incolla la stringa Base64 da decodificare.', en: 'Paste the Base64 string to decode.' },
    fill: tpl('base64 decode {x}', paste(/^[A-Za-z0-9+/=_\s-]{2,}$/)), ex: ['aGVsbG8gd29ybGQ='] });
  add({ id: 'pem', target: 'pem', kb: false, page: 'tools/decoder-certificato-pem/',
    name: { it: 'Decoder certificato PEM', en: 'PEM certificate decoder' },
    words: ['pem', 'certificato pem', 'analizza certificato', 'decodifica certificato', 'leggi certificato', 'x509', 'x.509'],
    en: ['decode certificate'],
    ask: { it: 'Incolla il certificato PEM (da `-----BEGIN CERTIFICATE-----`): lo leggo offline.', en: 'Paste the PEM certificate (from `-----BEGIN CERTIFICATE-----`): I read it offline.' },
    fill: paste(/-----BEGIN [A-Z ]+-----/), ex: [], probe: ['@fixtures/p256/amazon-root-ca-3.pem'] });
  add({ id: 'http', target: 'status_code', kb: false, page: 'tools/codici-stato-http/',
    name: { it: 'Codici di stato HTTP', en: 'HTTP status codes' },
    words: ['codice http', 'codici http', 'codice di stato', 'codici di stato', 'errore http'],
    en: ['status code', 'http status', 'http code', 'http error'],
    ask: { it: 'Quale codice? (es. 404, 502, 525, NXDOMAIN)', en: 'Which code? (e.g. 404, 502, 525, NXDOMAIN)' },
    fill: function (x) { var s = String(x || '').trim(); return /^(?:\d{3}|nxdomain|servfail|refused|formerr)$/i.test(s) ? 'http ' + s : null; },
    ex: ['404', '502', '525'] });
  add({ id: 'port', target: 'port', kb: false,
    name: { it: 'Porte TCP/UDP', en: 'TCP/UDP ports' },
    words: ['porta', 'porte', 'che porta', 'numero di porta', 'numero porta'],
    en: ['port', 'ports', 'port number'],
    ask: { it: 'Quale porta? (es. 22, 443, 8006)', en: 'Which port? (e.g. 22, 443, 8006)' },
    fill: function (x) { var s = String(x || '').trim(); return /^\d{1,5}$/.test(s) && +s >= 1 && +s <= 65535 ? 'porta ' + s : null; },
    ex: ['22', '443', '8006'] });
  add({ id: 'san', target: 'san_match', kb: true, page: 'tools/validatore-hostname-san/',
    name: { it: 'Copertura hostname (RFC 6125)', en: 'Hostname coverage (RFC 6125)' },
    words: ['hostname', 'san', 'verifica san', 'copertura certificato', 'copertura wildcard'],
    en: ['hostname match'],
    ask: { it: 'Quale nome del certificato e quale hostname? (es. `*.example.com copre a.b.example.com`)', en: 'Which certificate name and which hostname? (e.g. `*.example.com covers a.b.example.com`)' },
    fill: paste(/^(?:\*\.[a-z0-9.-]+|[a-z0-9.-]+\.[a-z]{2,})\s+(?:match|copre|vs|covers)\s+[a-z0-9.-]+$/i), ex: ['*.example.com copre a.b.example.com', '*.example.com copre www.example.com'] });
  add({ id: 'transfer', target: 'transfer', kb: false, page: 'tools/calcolatore-trasferimento/',
    name: { it: 'Tempo di trasferimento', en: 'Transfer time' },
    words: ['trasferimento', 'tempo di trasferimento', 'quanto ci mette', 'tempo di download', 'tempo di upload'],
    en: ['download time', 'transfer time', 'upload time'],
    ask: { it: 'Quanti dati e a che velocità? (es. 50 GB a 100 Mbps)', en: 'How much data and at what speed? (e.g. 50 GB at 100 Mbps)' },
    fill: paste(/^\d+(?:[.,]\d+)?\s*(?:mb|gb|tb|mib|gib|tib)\s*(?:@|su|over|at|a)\s*\d+(?:[.,]\d+)?\s*(?:kbps|mbps|gbps)$/i), ex: ['50 GB a 100 Mbps', '2 TB a 1 Gbps'] });
  add({ id: 'install', target: 'install_recipe', kb: false,
    name: { it: 'Comando di installazione', en: 'Install command' },
    words: ['installa', 'installare', 'come installo', 'come si installa'],
    en: ['install', 'how to install'],
    ask: { it: 'Cosa vuoi installare? (es. docker, nginx, caddy)', en: 'What do you want to install? (e.g. docker, nginx, caddy)' },
    fill: function (x) { var s = norm(x); return /^[a-z0-9][a-z0-9._-]{0,40}$/.test(s) && !STOP.test(s) ? 'installa ' + s : null; },
    ex: ['docker', 'nginx', 'caddy'] });
  add({ id: 'calc', target: 'arith', kb: false,
    name: { it: 'Calcolatrice', en: 'Calculator' },
    words: ['calcolatrice', 'calcola', 'calcolo', 'fai un calcolo', 'fai i conti'],
    en: ['calculator', 'calculate'],
    ask: { it: 'Scrivi l\'espressione (es. `(1024 - 128) / 8`, `2**10`, `15% di 80`)', en: 'Type the expression (e.g. `(1024 - 128) / 8`, `2**10`, `15% of 80`)' },
    fill: paste(/^(?=.*\d)[0-9\s+\-*/().,%^xX\u00D7\u00F7a-z]{2,80}$/i), ex: ['24 * 7', '2**10', '15% di 80'] });
  add({ id: 'csp', target: 'csp', kb: false, page: 'tools/verifica-csp/', see: 'csp-content-security-policy-nonce-strict-dynamic',
    name: { it: 'Verifica CSP', en: 'CSP grader' },
    words: ['csp', 'content security policy', 'content-security-policy', 'verifica csp', 'analizza csp'],
    en: ['csp grader'],
    ask: { it: 'Incolla l\'header Content-Security-Policy: gli do un voto, offline.', en: 'Paste the Content-Security-Policy header: I grade it, offline.' },
    fill: function (x) {
      var s = String(x || '').trim();
      if (/^content-security-policy(?:-report-only)?\s*:/i.test(s)) return s;
      return /\b(?:default-src|script-src)\b/i.test(s) ? 'Content-Security-Policy: ' + s + (s.indexOf(';') === -1 ? ';' : '') : null;
    }, ex: ["default-src 'self'; script-src 'self' 'unsafe-inline'"] });
  add({ id: 'spf', target: ['spf', 'dmarc'], kb: true, page: 'tools/verifica-spf-dmarc/',
    name: { it: 'Verifica SPF e DMARC', en: 'SPF and DMARC check' },
    words: ['spf', 'dmarc', 'verifica spf', 'verifica dmarc', 'record spf', 'record dmarc'],
    en: ['check spf', 'check dmarc'],
    ask: { it: 'Incolla il record SPF (v=spf1 ...) o DMARC (v=DMARC1; ...).', en: 'Paste the SPF (v=spf1 ...) or DMARC (v=DMARC1; ...) record.' },
    fill: paste(/\bv=(?:spf1|DMARC1)\b/i), ex: ['v=spf1 include:_spf.google.com ~all', 'v=DMARC1; p=none; rua=mailto:dmarc@example.com'] });
  add({ id: 'redact', target: 'legal_redact', kb: false, own: true,
    name: { it: 'Anonimizza testo e log', en: 'Redact text and logs' },
    words: ['anonimizza', 'anonimizzazione', 'anonimizzare', 'oscura dati', 'oscura pii', 'redazione pii'],
    en: ['redact'],
    ask: { it: 'Incolla il testo o il log: oscuro password, token, chiavi, email, IP, telefoni, codici fiscali, IBAN e carte. I nomi di persona no.', en: 'Paste the text or log: I mask passwords, tokens, keys, emails, IPs, phones, tax codes, IBANs and cards. Not people\'s names.' },
    // A pasted log has many lines and may hold a token, which the router would answer with an alarm:
    // what the redactor finds something in, or spans lines, is the argument.
    fill: function (x) {
      var s = String(x || '').trim();
      if (/\n/.test(s) || FT.cinquecento.redactPii(s).total) return 'anonimizza ' + s;
      if ((FT.connectors && FT.connectors.match(s)) || FT.detect(s, {})) return null;
      return tpl('anonimizza {x}', text(4, 4000))(s);
    }, ex: [], probe: ['Mario Rossi, codice fiscale RSSMRA85T10A562S, scrive a mario.rossi@example.com'] });
  add({ id: 'systemd', target: 'systemd_unit', kb: false, page: 'tools/verifica-systemd/', see: 'gestire-servizi-linux-con-systemctl',
    name: { it: 'Verifica unit systemd', en: 'systemd unit check' },
    words: ['systemd', 'unit systemd', 'file unit', 'file di unit', 'verifica systemd', 'verifica unit'],
    en: ['systemd unit'],
    ask: { it: 'Incolla il file .service (con [Service] e ExecStart): controllo l\'hardening, offline.', en: 'Paste the .service file (with [Service] and ExecStart): I check its hardening, offline.' },
    fill: paste(/^\s*\[Service\]/m), ex: [], probe: ['[Unit]\nDescription=demo\n[Service]\nExecStart=/usr/bin/demo\nUser=root\n[Install]\nWantedBy=multi-user.target'] });
  add({ id: 'json', target: 'json', tool: 'json_lint', kb: false, page: 'tools/validatore-json/',
    name: { it: 'Validatore JSON', en: 'JSON validator' },
    words: ['json', 'valida json', 'validare json', 'json lint', 'controlla json', 'validatore json'],
    en: ['json validator'],
    ask: { it: 'Incolla il JSON da validare.', en: 'Paste the JSON to validate.' },
    fill: paste(/^\s*[[{][\s\S]*[\]}]\s*$/), ex: ['{"a": 1, "b": [true, null]}'] });
  add({ id: 'compose', target: 'docker_compose', kb: true, page: 'tools/linter-docker-compose/',
    name: { it: 'Linter docker-compose', en: 'docker-compose linter' },
    words: ['docker compose', 'docker-compose', 'compose', 'verifica docker compose', 'linter docker compose'],
    en: [],
    ask: { it: 'Incolla il docker-compose.yml (con services:).', en: 'Paste the docker-compose.yml (with services:).' },
    fill: paste(/^\s*(?:version:|services:)/m), ex: [], probe: ['services:\n  web:\n    image: nginx:latest\n    privileged: true\n    ports:\n      - "80:80"'] });
  add({ id: 'cron', target: 'cron', kb: true, page: 'tools/spiega-cron/',
    name: { it: 'Spiega cron', en: 'Cron explainer' },
    words: ['cron', 'crontab', 'espressione cron', 'spiega cron'],
    en: ['cron expression'],
    ask: { it: 'Quale espressione cron? (es. `*/5 * * * *`)', en: 'Which cron expression? (e.g. `*/5 * * * *`)' },
    fill: function (x) { var s = String(x || '').trim(); return /^(?:(?:[\d*/,-]+\s+){4}[\d*/,-]+|@(?:reboot|yearly|annually|monthly|weekly|daily|midnight|hourly))$/.test(s) ? 'cron ' + s : null; },
    ex: ['*/5 * * * *', '0 3 * * 1'] });
  add({ id: 'chmod', target: 'chmod', kb: true, page: 'tools/calcolatore-chmod/',
    name: { it: 'Calcolatore chmod', en: 'chmod calculator' },
    words: ['chmod', 'permessi', 'permessi file', 'permessi linux'],
    en: ['file permissions'],
    ask: { it: 'Quali permessi? (es. `755` o `rwxr-x---`)', en: 'Which permissions? (e.g. `755` or `rwxr-x---`)' },
    fill: function (x) { var s = String(x || '').trim(); return /^[0-7]{3,4}$/.test(s) ? 'chmod ' + s : (/^(?:[r-][w-][xsS-]){2}[r-][w-][xtT-]$/.test(s) ? 'chmod ' + s : null); },
    ex: ['755', '640', 'rwxr-x---'] });
  add({ id: 'subnet', target: 'subnet', kb: false, page: 'tools/calcolatore-subnet/', see: 'cos-e-il-subnetting-e-il-cidr',
    name: { it: 'Calcolatore subnet', en: 'Subnet calculator' },
    words: ['subnet', 'subnetting', 'calcolatore subnet', 'calcola subnet', 'cidr', 'sottorete', 'maschera di rete', 'netmask'],
    en: ['subnet calculator'],
    ask: { it: 'Quale rete? (es. 192.168.1.0/24)', en: 'Which network? (e.g. 192.168.1.0/24)' },
    fill: function (x) { var s = String(x || '').trim(); return /^\d{1,3}(?:\.\d{1,3}){3}\/\d{1,2}$/.test(s) ? s : null; },
    ex: ['192.168.1.0/24', '10.0.0.0/22'] });
  add({ id: 'ipv6', target: 'ipv6', kb: true, page: 'tools/calcolatore-ipv6/',
    name: { it: 'Calcolatore IPv6', en: 'IPv6 calculator' },
    words: ['ipv6', 'calcolatore ipv6', 'indirizzo ipv6'],
    en: ['ipv6 address'],
    ask: { it: 'Quale indirizzo IPv6? (es. 2001:db8::1/64)', en: 'Which IPv6 address? (e.g. 2001:db8::1/64)' },
    fill: function (x) { var s = String(x || '').trim(); return /^[0-9a-f:.]{2,45}(?:\/\d{1,3})?$/i.test(s) && (s.match(/:/g) || []).length >= 2 ? 'ipv6 ' + s : null; },
    ex: ['2001:db8::1/64', 'fe80::1'] });
  add({ id: 'regex', target: 'regex_test', kb: true, page: 'tools/tester-regex/',
    name: { it: 'Tester regex', en: 'Regex tester' },
    words: ['regex', 'regexp', 'espressione regolare', 'espressioni regolari', 'tester regex'],
    en: ['regex tester'],
    ask: { it: 'Scrivi /pattern/ e poi il testo (es. `/\\d+/g ordine 42 e 7`)', en: 'Type /pattern/ then the text (e.g. `/\\d+/g order 42 and 7`)' },
    fill: function (x) { var s = String(x || '').trim(); return /^\/(?:[^/\\]|\\.)+\/[gimsuyd]*\s+\S/.test(s) ? 'regex ' + s : null; },
    ex: ['/\\d+/g ordine 42 e 7'] });
  add({ id: 'vram', target: 'vram', tool: 'llm-vram', kb: true, page: 'tools/calcolatore-vram-llm/',
    name: { it: 'Calcolatore VRAM LLM', en: 'LLM VRAM calculator' },
    words: ['vram', 'quanta vram', 'calcolatore vram', 'quanta vram serve', 'quanta ram serve per un llm'],
    en: ['vram calculator'],
    ask: { it: 'Quale modello, quantizzazione e contesto? (es. qwen 32b q4 16k)', en: 'Which model, quantization and context? (e.g. qwen 32b q4 16k)' },
    fill: function (x) { var s = String(x || '').trim(); return /\b\d+(?:[.,]\d+)?\s*b\b/i.test(s) && s.length <= 90 ? s : null; },
    ex: ['qwen 32b q4 16k', 'llama 70b q4 8k'] });
  add({ id: 'zfs', target: 'zfs', kb: true, page: 'tools/calcolatore-zfs/',
    name: { it: 'Calcolatore ZFS', en: 'ZFS calculator' },
    words: ['zfs', 'calcolatore zfs', 'raidz'],
    en: ['zfs calculator'],
    ask: { it: 'Quale pool? (es. raidz2 6x4tb, mirror 2x8tb)', en: 'Which pool? (e.g. raidz2 6x4tb, mirror 2x8tb)' },
    fill: function (x) { var s = String(x || '').trim().replace(/^zfs\s+/i, ''); return /^(?:raidz[123]?|mirror|stripe)\s+\d+\s*[x\u00D7]\s*\d+(?:[.,]\d+)?\s*(?:tb|gb)$/i.test(s) ? 'zfs ' + s : null; },
    ex: ['raidz2 6x4tb', 'mirror 2x8tb'] });
  add({ id: 'bash', target: 'bash_safety', kb: true, page: 'tools/audit-bash/',
    name: { it: 'Audit script Bash', en: 'Bash script audit' },
    words: ['bash', 'audit bash', 'script bash', 'verifica script bash'],
    en: ['bash audit'],
    ask: { it: 'Incolla lo script o il comando Bash: cerco i pattern pericolosi, offline.', en: 'Paste the Bash script or command: I look for dangerous patterns, offline.' },
    fill: tpl('bash check {x}', text(2, 4000)), ex: ['rm -rf $DIR/', 'chmod -R 777 /var/www'] });
  add({ id: 'renewal', target: 'renewal', kb: true, own: true, page: 'tools/calcolatore-rinnovo-47-giorni/',
    name: { it: 'Calendario rinnovi 47 giorni', en: '47-day renewal schedule' },
    words: ['scadenza certificato', 'rinnovo 47 giorni', 'certificati 47 giorni', 'sc-081', 'sc081'],
    en: ['47 day certificates', 'certificate expiry'],
    ask: { it: 'Quando scade il certificato? (AAAA-MM-GG)', en: 'When does the certificate expire? (YYYY-MM-DD)' },
    fill: function (x) { var s = String(x || '').trim(); return /^\d{4}-\d{2}-\d{2}$/.test(s) ? 'scadenza ' + s : null; },
    ex: ['2027-03-15'] });
  add({ id: 'tz', target: 'world_time', kb: false,
    name: { it: 'Ora nel mondo', en: 'World time' },
    words: ['fuso orario', 'fusi orari', 'ora nel mondo'],
    en: ['world time', 'time zone', 'timezone'],
    ask: { it: 'Che ore sono dove? (città)', en: 'What time is it where? (city)' },
    fill: tpl('ora a {x}', place), ex: ['Tokyo', 'New York', 'Londra'] });
  add({ id: 'eol', target: 'eol', tool: 'eol_lookup', kb: false, page: 'tools/verifica-eol-lts/',
    name: { it: 'Fine supporto (EOL)', en: 'End of life (EOL)' },
    words: ['eol', 'fine supporto', 'fine vita', 'supporto lts', 'quando scade il supporto'],
    en: ['end of life'],
    ask: { it: 'Quali prodotti e versioni? Anche più di uno (es. debian 12, postgresql 16, nginx 1.28)', en: 'Which products and versions? More than one is fine (e.g. debian 12, postgresql 16, nginx 1.28)' },
    fill: function (x) {
      var s = norm(x), raw = String(x || '').trim();
      if (/^[a-z]+(?:\s+\d+(?:\.\d+)*)?$/.test(s) && !STOP.test(s)) return 'eol ' + s;
      var many = raw.length <= 600 && /\d/.test(raw) ? FT.detect('eol ' + raw) : null;   // a list, as the tool reads it
      return many && many.kind === 'eol' ? 'eol ' + raw : null;
    },
    ex: ['debian 12', 'ubuntu 22.04', 'postgresql 16'] });

  // Tools reached with their bare word already, or with no argument to ask for: the test that
  // every connector and plugin has an intent reads this list, so a new one cannot be forgotten.
  var EXEMPT = {
    cisa_kev: 'kev alone lists the latest exploited CVEs',
    eumetsat_sat: 'satellite alone shows Italy',
    ecb_rates: 'euribor alone shows the 3-month rate',
    ingv_quake: 'terremoti alone lists the latest events (English words go through the quakes alias)',
    it_calendar: 'festivi alone lists Italian holidays',
    airlock_status: 'a command (/airlock), not a lookup',
    ai_guard: 'it reacts to injection attempts, it has nothing to ask',
    service_op: 'riavvia servizio already answers with the command card',
    fatturapa_offline: 'needs a pasted XML invoice; fattura elettronica alone has its runbook',
    'llm-config': 'a pasted config.json; the vram intent asks for the model',
    http_headers: 'needs pasted response headers; header http alone has its runbook',
    caa_mtasts: 'needs pasted CAA or MTA-STS records; the words alone have their runbooks',
    netmask_split: 'same tool page as subnet, reached from the subnet intent',
    eol_live: 'reached as eol live <product>; the eol intent answers offline from the airlock snapshot first',
    iso_time: 'part of the epoch tool',
    astro: 'the sky: Moon, Sun, seasons, eclipses and planets, every question is complete on its own',
    geo: 'capitals and Italian geography: every question names its own place',
    everyday: 'units, bases, VAT, draws: every question carries its own numbers',
    dates: 'che giorno è oggi already answers with the date; the other questions carry their own day',
  };

  var BY_ID = {};
  var BY_WORD = {};
  for (var i = 0; i < I.length; i++) {
    BY_ID[I[i].id] = I[i];
    for (var e = 0; e < (I[i].en || []).length; e++) BY_WORD[norm(I[i].en[e])] = { it: I[i], lang: 'en' };
  }
  // Shared words last: "check iban" normalizes to "iban", which must stay language-neutral.
  for (var j = 0; j < I.length; j++) {
    for (var w = 0; w < I[j].words.length; w++) BY_WORD[norm(I[j].words[w])] = { it: I[j], lang: null };
  }

  // The intent a message names with nothing else, or null. A time word after a weather-like
  // intent ("meteo domani") is still the bare intent.
  function bare(t) {
    var s = norm(t);
    if (!s || s.length > 48) return null;
    var hit = BY_WORD[s];
    if (!hit) {
      var s2 = s.replace(WHEN, '');
      if (s2 !== s && BY_WORD[s2] && BY_WORD[s2].it.when) hit = BY_WORD[s2];
    }
    if (!hit) return null;
    // lang: 'en' for an English-only word, null when the word is shared (the page language decides).
    return { id: hit.it.id, lang: hit.lang };
  }

  // A phrase that already holds its argument in a form the connector grammar does not take:
  // "cambio euro dollaro", "quanto dista Genova da Milano", "earthquakes".
  function direct(t) {
    var raw = String(t || '').trim();
    var s = norm(raw);
    var b = bare(s);
    if (b && BY_ID[b.id].alias) return BY_ID[b.id].alias;
    var fx = s.match(/^(?:cambio|tasso di cambio|cambio valuta|converti|exchange rate|convert)\s+(.+)$/);
    if (fx) { var q = fxPair(fx[1]); if (q) return q; }
    // Without "cambio" both words have to be currencies we know: "100 euro in dollari", "quanti dollari sono 50 euro".
    var fx2 = s.match(/^(?:(?:quanto|quanti)\s+(?:sono|fanno|valgono|vale|fa)\s+|how\s+much\s+(?:is|are)\s+|what\s+is\s+)?(\d+(?:[.,]\d+)?)\s*([a-z ]+?)\s+(?:in|a|to)\s+([a-z ]+)$/);
    var fx3 = !fx2 && s.match(/^(?:quant[ie]|how\s+many)\s+([a-z ]+?)\s+(?:sono|are|fanno)\s+(\d+(?:[.,]\d+)?)\s*([a-z ]+)$/);
    if (fx3) fx2 = [0, fx3[2], fx3[3], fx3[1]];
    if (fx2 && CUR[fx2[2]] && CUR[fx2[3]]) { var q3 = fxPair(fx2[1] + ' ' + fx2[2] + ' in ' + fx2[3]); if (q3) return q3; }
    var r = raw.replace(/[?!.]+$/, '').match(/^(?:quanto\s+dista|quanti\s+km\s+(?:ci\s+sono\s+)?(?:da|tra|fra)|distanza\s+(?:da|tra|fra)|percorso\s+da|how\s+far\s+is|distance\s+(?:from|between))\s+(.+)$/i);
    if (r) { var q2 = route(r[1].replace(/^(?:da|from)\s+/i, '')); if (q2) return q2; }
    return null;
  }

  // The query a reply completes, or null when the reply is something else.
  function fill(id, t) {
    var it = BY_ID[id];
    if (!it || !it.fill) return null;
    var s = String(t || '').trim();
    // A message the router already understands is a new request, not the missing argument; an
    // intent marked own takes arguments that read like other commands ("npm react", a date).
    if (!s || bare(s)) return null;
    var d = direct(s);
    if (d) return it.fill(s) === d ? d : null;   // "100 EUR in USD" is both a request and the answer to "which currencies?"
    if (!it.own && FT.connectors && FT.connectors.match(s)) return null;
    if (!it.own && typeof FT.detect === 'function' && FT.detect(s, {})) return null;
    return it.fill(s) || null;
  }

  // The question to ask, with its chips. ctx: { lang, connected, lastPlace, geo, base }.
  function prompt(id, ctx) {
    var it = BY_ID[id];
    if (!it || !it.ask) return null;
    ctx = ctx || {};
    var en = ctx.lang === 'en';
    var lines = ['**' + (en ? it.ask.en : it.ask.it) + '**'];
    var chips = [];
    if (it.geo && ctx.geo) chips.push({ label: en ? 'My location' : 'La mia posizione', geo: it.id, accent: true });
    var seen = {};
    if (ctx.lastPlace && it.fill && it.fill(ctx.lastPlace) && /^(?:weather|air|sea|river|alert|tz|wiki|map)$/.test(it.id)) {
      chips.push({ label: ctx.lastPlace, q: it.fill(ctx.lastPlace), accent: !chips.length });
      seen[ctx.lastPlace.toLowerCase()] = 1;
    }
    for (var k = 0; k < (it.ex || []).length && chips.length < 4; k++) {
      if (seen[it.ex[k].toLowerCase()]) continue;
      var q = it.fill(it.ex[k]);
      if (q) chips.push({ label: it.ex[k], q: q });
    }
    if (it.live && !ctx.connected) {
      lines.push(en ? 'Airgap mode: I will ask your consent before the live query.' : 'Modalità airgap: prima della richiesta live ti chiedo il consenso.');
    } else if (!it.live) {
      lines.push(en ? 'Computed in your browser: nothing leaves this page.' : 'Calcolo nel browser: non esce nulla da questa pagina.');
    }
    if (it.page) lines.push((en ? 'Full tool: ' : 'Strumento completo: ') + '[' + (en ? it.name.en : it.name.it) + '](' + (ctx.base || '') + (en ? 'en/' : '') + it.page + ')');
    return {
      md: lines.join('\n\n'),
      chips: chips,
      see: it.see || null,
      label: (en ? 'Needs input · ' : 'Serve un dato · ') + (en ? it.name.en : it.name.it),
    };
  }

  FT.intents = {
    list: function () { return I.slice(); },
    exempt: function () { var o = {}; for (var k in EXEMPT) o[k] = EXEMPT[k]; return o; },
    get: function (id) { return BY_ID[id] || null; },
    norm: norm,
    bare: bare,
    direct: direct,
    fill: fill,
    prompt: prompt,
    coords: coords,
    // The query "La mia posizione" sends: the intent's word and the rounded coordinates.
    geoQuery: function (id, lat, lon) { var it = BY_ID[id], c = coords(lat, lon); return it && it.geo && c ? it.geo + ' ' + c : null; },
    place: place,
  };
})(typeof self !== 'undefined' ? self : this);
