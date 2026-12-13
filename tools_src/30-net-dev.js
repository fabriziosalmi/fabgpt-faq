/* FabGPT-FAQ: Networking, Status Codes & Dev Air-Gapped Plugin Module (tools_src/30-net-dev.js).
 * Zero external dependencies: Netmask Converter & Subnet Splitter (C2),
 * Cloudflare 5xx / HTTP / DNS RCODE Decoder (C4), and JSON Validator & Exact Error Locator (D1).
 */
(function (root) {
  'use strict';
  var FT = (typeof module === 'object' && module.exports) ? module.exports : root.FabTools;
  if (!FT || typeof FT.register !== 'function') return;

  /* ---------- 1. Netmask Converter & Subnet Splitter (C2) ---------- */

  function maskToPrefix(ipStr) {
    var n = FT.parseIp(ipStr);
    if (n === null) return null;
    // Valid contiguous IPv4 subnet mask: inverted bits + 1 must be a power of 2
    var inv = (~n) >>> 0;
    if ((inv & (inv + 1)) !== 0) return null;
    var bits = 0;
    var tmp = n;
    for (var i = 0; i < 32; i++) {
      if (tmp & 0x80000000) bits++;
      else break;
      tmp = (tmp << 1) >>> 0;
    }
    // Reject 0.0.0.0 unless explicitly asked via keyword (avoid noise)
    return bits;
  }

  function splitSubnet(ipStr, fromPrefix, toPrefix) {
    var base = FT.subnetInfo(ipStr, fromPrefix);
    if (!base) return null;
    if (toPrefix <= fromPrefix || toPrefix > 32) {
      return {
        kind: 'subnet_split',
        answer: '**Subnet Splitter**: il prefisso target `/' + toPrefix + '` deve essere piu specifico di `/' + fromPrefix + '` (es. `' + base.network + '/' + fromPrefix + ' split /' + Math.min(32, fromPrefix + 2) + '`).',
        suggest: ['subnetting-cidr'],
        label: 'Subnet split non valido'
      };
    }
    var count = Math.pow(2, toPrefix - fromPrefix);
    var step = Math.pow(2, 32 - toPrefix);
    var startIp = FT.parseIp(base.network);
    var show = Math.min(count, 16);
    var rows = [];
    for (var i = 0; i < show; i++) {
      var netNum = (startIp + i * step) >>> 0;
      var sub = FT.subnetInfo(FT.fmtIp(netNum), toPrefix);
      var range = toPrefix >= 31 ? (sub.firstHost + ' / ' + sub.lastHost) : (sub.firstHost + ' .. ' + sub.lastHost);
      rows.push('| `' + sub.network + '/' + toPrefix + '` | `' + range + '` | `' + sub.broadcast + '` | ' + sub.usableHosts + ' |');
    }
    var D3 = '-'.repeat(3);
    var md = '**Subnet Split: `' + base.network + '/' + fromPrefix + '` -> `' + count + '` sottoreti `/' + toPrefix + '`**:\n\n';
    md += '| Sottorete | Host usabili | Broadcast | Host |\n|' + D3 + '|' + D3 + '|' + D3 + '|' + D3 + '|\n' + rows.join('\n');
    if (count > show) {
      md += '\n\n*Mostrate le prime ' + show + ' di ' + count.toLocaleString('it-IT') + ' sottoreti (step ' + step.toLocaleString('it-IT') + ' indirizzi ciascuna).*';
    }
    return {
      kind: 'subnet_split',
      answer: md,
      suggest: ['subnetting-cidr'],
      label: 'Split ' + base.network + '/' + fromPrefix + ' -> ' + count + 'x /' + toPrefix
    };
  }

  FT.register({
    id: 'netmask_split',
    category: 'net',
    mode: 'airgap',
    priority: 88,
    detect: function (t) {
      // Mode A: "<ip>/<p1> split /<p2>" or "dividi <ip>/<p1> in /<p2>"
      var ms = t.match(/\b(\d{1,3}(?:\.\d{1,3}){3})\/(\d{1,2})\s+(?:split|in|to|dividi(?:\s+in)?)\s+\/?(\d{1,2})\b/i);
      if (ms) {
        return splitSubnet(ms[1], parseInt(ms[2], 10), parseInt(ms[3], 10));
      }
      // Mode B: bare or prefixed IPv4 netmask (e.g. "255.255.252.0", "254.0.0.0" or "netmask 255.255.255.192")
      var mm = t.match(/^\s*(?:netmask\s+|mask\s+|maschera\s+)?(\d{1,3}\.\d{1,3}\.\d{1,3}\.\d{1,3})\s*[?!.]*\s*$/i);
      if (mm) {
        var pfx = maskToPrefix(mm[1]);
        if (pfx === null) {
          // Only intercept bare IPv4 if prefixed with netmask/mask/maschera, otherwise let subnet/IP tools handle it
          if (!/^\s*(?:netmask|mask|maschera)\s+/i.test(t) && !/^255\./.test(mm[1])) return null;
          return {
            kind: 'netmask',
            answer: '**Netmask `' + mm[1] + '` non valida**: i bit `1` di una subnet mask IPv4 devono essere contigui (es. `255.255.252.0` = `/22`).',
            suggest: ['subnetting-cidr'],
            label: 'Netmask non valida'
          };
        }
        var sample = FT.subnetInfo('10.0.0.0', pfx);
        var md = '**Netmask `' + mm[1] + '` = `/' + pfx + '`** (calcolo deterministico):\n\n';
        md += '- **Notazione CIDR**: `/' + pfx + '`\n';
        md += '- **Wildcard mask (ACL/OSPF)**: `' + sample.wildcard + '`\n';
        md += '- **Indirizzi totali**: ' + sample.totalAddresses.toLocaleString('it-IT') + ' (**' + sample.usableHosts.toLocaleString('it-IT') + '** host usabili)';
        return {
          kind: 'netmask',
          answer: md,
          suggest: ['subnetting-cidr'],
          label: 'Netmask ' + mm[1] + ' = /' + pfx
        };
      }
      return null;
    }
  });

  /* ---------- 2. JSON Validator & Exact Error Locator (D1) ---------- */

  function jsonStats(val, depth) {
    depth = depth || 0;
    if (val === null || typeof val !== 'object') return { keys: 0, nodes: 1, maxDepth: depth };
    var keys = 0, nodes = 1, maxDepth = depth;
    if (Array.isArray(val)) {
      for (var i = 0; i < val.length; i++) {
        var r = jsonStats(val[i], depth + 1);
        keys += r.keys; nodes += r.nodes;
        if (r.maxDepth > maxDepth) maxDepth = r.maxDepth;
      }
    } else {
      var ks = Object.keys(val);
      keys += ks.length;
      for (var j = 0; j < ks.length; j++) {
        var rv = jsonStats(val[ks[j]], depth + 1);
        keys += rv.keys; nodes += rv.nodes;
        if (rv.maxDepth > maxDepth) maxDepth = rv.maxDepth;
      }
    }
    return { keys: keys, nodes: nodes, maxDepth: maxDepth };
  }

  function posToLineCol(str, pos) {
    var line = 1, col = 1;
    for (var i = 0; i < pos && i < str.length; i++) {
      if (str.charCodeAt(i) === 10) { line++; col = 1; }
      else col++;
    }
    return { line: line, col: col };
  }

  FT.register({
    id: 'json_lint',
    category: 'dev',
    mode: 'airgap',
    priority: 90,
    detect: function (t) {
      var s = t.trim();
      if (s.length < 2) return null;
      var first = s.charAt(0), last = s.charAt(s.length - 1);
      var looksJson = (first === '{' && (last === '}' || s.indexOf('\n') !== -1 || s.indexOf(':') !== -1)) ||
        (first === '[' && (last === ']' || s.indexOf('\n') !== -1) && /["{},\d]|true|false|null/.test(s));
      if (!looksJson) return null;
      // Avoid stealing single-line markdown/prose starting with [link](...)
      if (first === '[' && /^\[[^\]]+\]\(/.test(s)) return null;
      try {
        var parsed = JSON.parse(s);
        var st = jsonStats(parsed, 0);
        var pretty = JSON.stringify(parsed, null, 2);
        var preview = pretty.length > 900 ? (pretty.slice(0, 900) + '\n... (troncato)') : pretty;
        var rootType = Array.isArray(parsed) ? ('Array (' + parsed.length + ' elementi)') : (parsed && typeof parsed === 'object' ? ('Object (' + Object.keys(parsed).length + ' chiavi root)') : typeof parsed);

        // Detect duplicate keys & IEEE 754 unsafe integers (> Number.MAX_SAFE_INTEGER) before JSON.parse drops/rounds them
        var dupKeys = [], unsafeInts = [];
        var stack = [], tokRe = /"(?:\\.|[^"\\])*"|[{}\[\]:,]|-?\d+(?:\.\d+)?(?:[eE][+-]?\d+)?/g, tokM;
        var prevTok = '';
        while ((tokM = tokRe.exec(s)) !== null) {
          var tk = tokM[0];
          if (tk === '{') stack.push({ type: 'obj', keys: Object.create(null), expectKey: true });
          else if (tk === '[') stack.push({ type: 'arr' });
          else if (tk === '}' || tk === ']') stack.pop();
          else if (tk === ',' && stack.length && stack[stack.length - 1].type === 'obj') stack[stack.length - 1].expectKey = true;
          else if (tk === ':' && stack.length && stack[stack.length - 1].type === 'obj') stack[stack.length - 1].expectKey = false;
          else if (tk.charAt(0) === '"' && stack.length && stack[stack.length - 1].type === 'obj' && stack[stack.length - 1].expectKey) {
            var keyName = JSON.parse(tk);
            if (Object.prototype.hasOwnProperty.call(stack[stack.length - 1].keys, keyName) && dupKeys.indexOf(keyName) === -1) dupKeys.push(keyName);
            stack[stack.length - 1].keys[keyName] = true;
            stack[stack.length - 1].expectKey = false;
          } else if (/^-?\d+$/.test(tk) && prevTok !== '{') {
            var nVal = Number(tk);
            if (!Number.isSafeInteger(nVal) && unsafeInts.indexOf(tk) === -1) unsafeInts.push(tk);
          }
          prevTok = tk;
        }

        var md = '**JSON valido** (offline):\n\n';
        md += '- **Tipo root**: ' + rootType + ' · **Chiavi totali**: ' + st.keys + ' · **Profondita**: ' + st.maxDepth + ' · **Dimensione**: ' + s.length + ' byte\n';
        if (dupKeys.length) md += '- **Attenzione (RFC 8259):** chiavi duplicate rilevate (`' + dupKeys.join('`, `') + '`): `JSON.parse` sovrascrive i valori precedenti.\n';
        if (unsafeInts.length) md += '- **Attenzione (precision loss > `Number.MAX_SAFE_INTEGER`):** `' + unsafeInts.join('`, `') + '` supera `9007199254740991` e perde precisione in IEEE 754 float64.\n';
        md += '\n```json\n' + preview + '\n```';
        return {
          kind: 'json',
          answer: md,
          suggest: ['syslog-rfc5424-strutturato-json', 'json-ld'],
          label: 'JSON valido (' + st.keys + ' chiavi, ' + s.length + ' B)'
        };
      } catch (e) {
        var msg = String(e && e.message ? e.message : e);
        var loc = '';
        var pm = msg.match(/position\s+(\d+)/i);
        var lm = msg.match(/line\s+(\d+)\s+column\s+(\d+)/i);
        if (lm) {
          loc = ' (riga **' + lm[1] + '**, colonna **' + lm[2] + '**)';
        } else if (pm) {
          var lc = posToLineCol(s, parseInt(pm[1], 10));
          loc = ' (riga **' + lc.line + '**, colonna **' + lc.col + '**)';
        }
        var mdErr = '**JSON non valido**' + loc + ':\n\n';
        mdErr += '- **Errore parser**: `' + msg + '`\n';
        mdErr += '- **Cause frequenti**: virgola finale (trailing comma), apici singoli invece di doppi `"..."`, chiave non quotata o parentesi non chiusa.';
        return {
          kind: 'json',
          answer: mdErr,
          suggest: ['syslog-rfc5424-strutturato-json', 'json-ld'],
          label: 'JSON non valido' + (lm ? (' L' + lm[1] + ':C' + lm[2]) : '')
        };
      }
    }
  });

  /* ---------- 3. Cloudflare 5xx / HTTP / DNS RCODE Decoder (C4) ---------- */

  var STATUS_DB = {
    '200': { title: 'HTTP 200 OK', cause: 'Richiesta riuscita; il body contiene la risorsa o il risultato.', cmd: 'curl -i https://tuodominio.tld/', suggest: ['codici-stato-http-guida'] },
    '201': { title: 'HTTP 201 Created', cause: 'Risorsa creata con successo (tipico di `POST` REST); spesso accompagnato da header `Location`.', cmd: 'curl -i -X POST https://tuodominio.tld/api/items -d "{}"', suggest: ['codici-stato-http-guida'] },
    '204': { title: 'HTTP 204 No Content', cause: 'Richiesta elaborata senza body di risposta (tipico di `DELETE` o `PUT` idempotenti).', cmd: 'curl -i -X DELETE https://tuodominio.tld/api/items/1', suggest: ['codici-stato-http-guida'] },
    '301': { title: 'HTTP 301 Moved Permanently', cause: 'Redirect permanente verso l\'URL in `Location` (cacheabile da browser e crawler).', cmd: 'curl -sI https://tuodominio.tld/ | grep -i location', suggest: ['codici-stato-http-guida'] },
    '302': { title: 'HTTP 302 Found', cause: 'Redirect temporaneo (non cacheabile di default; i client possono trasformare `POST` in `GET`).', cmd: 'curl -sI https://tuodominio.tld/ | grep -i location', suggest: ['codici-stato-http-guida'] },
    '304': { title: 'HTTP 304 Not Modified', cause: 'Risorsa in cache ancora valida secondo `ETag` / `If-Modified-Since`: nessun body inviato.', cmd: 'curl -sI -H \'If-None-Match: "etag"\' https://tuodominio.tld/', suggest: ['codici-stato-http-guida'] },
    '307': { title: 'HTTP 307 Temporary Redirect', cause: 'Redirect temporaneo che preserva rigorosamente metodo HTTP e body originali (`POST` resta `POST`).', cmd: 'curl -sI https://tuodominio.tld/ | grep -i location', suggest: ['codici-stato-http-guida'] },
    '308': { title: 'HTTP 308 Permanent Redirect', cause: 'Redirect permanente che preserva metodo HTTP e body originali (`POST` resta `POST`).', cmd: 'curl -sI https://tuodominio.tld/ | grep -i location', suggest: ['codici-stato-http-guida'] },
    '400': { title: 'HTTP 400 Bad Request', cause: 'Sintassi della richiesta malformata (JSON invalido, header corrotti o parametri mancanti).', cmd: 'curl -sv https://tuodominio.tld/api -d "{}"', suggest: ['codici-stato-http-guida'] },
    '401': { title: 'HTTP 401 Unauthorized', cause: 'Autenticazione assente, scaduta o non valida (vedi header `WWW-Authenticate`).', cmd: 'curl -sI https://tuodominio.tld/api | grep -i www-authenticate', suggest: ['codici-stato-http-guida'] },
    '403': { title: 'HTTP 403 Forbidden', cause: 'Client identificato (o WAF/ACL) ma non autorizzato ad accedere alla risorsa.', cmd: 'curl -sI https://tuodominio.tld/admin', suggest: ['codici-stato-http-guida'] },
    '404': { title: 'HTTP 404 Not Found', cause: 'La risorsa richiesta non esiste su questo server/route.', cmd: 'curl -sI https://tuodominio.tld/percorso', suggest: ['codici-stato-http-guida'] },
    '405': { title: 'HTTP 405 Method Not Allowed', cause: 'Il metodo HTTP (`POST`, `PUT`, ecc.) non è ammesso su questo endpoint (vedi `Allow`).', cmd: 'curl -sI -X OPTIONS https://tuodominio.tld/api', suggest: ['codici-stato-http-guida'] },
    '409': { title: 'HTTP 409 Conflict', cause: 'Conflitto di stato sulla risorsa (es. risorsa già esistente o race condition su `ETag`).', cmd: 'curl -i https://tuodominio.tld/api', suggest: ['codici-stato-http-guida'] },
    '413': { title: 'HTTP 413 Content Too Large', cause: 'Payload oltre il limite del server/proxy (es. `client_max_body_size` in Nginx).', cmd: 'grep -rn client_max_body_size /etc/nginx/', suggest: ['codici-stato-http-guida'] },
    '418': { title: 'HTTP 418 I\'m a teapot', cause: 'Easter egg RFC 2324 (Hyper Text Coffee Pot Control Protocol); usato talvolta da WAF anti-bot.', cmd: 'curl -i https://tuodominio.tld/', suggest: ['codici-stato-http-guida'] },
    '422': { title: 'HTTP 422 Unprocessable Content', cause: 'Sintassi JSON valida ma validazione semantica/schema fallita.', cmd: 'curl -i https://tuodominio.tld/api', suggest: ['codici-stato-http-guida'] },
    '429': {
      title: 'HTTP 429 Too Many Requests',
      cause: 'Rate limit superato (WAF, reverse proxy o API).',
      cmd: 'curl -sI https://tuodominio.tld | grep -iE "retry-after|x-ratelimit|cf-ray"',
      suggest: ['errore-429']
    },
    '500': {
      title: 'HTTP 500 Internal Server Error',
      cause: 'Eccezione non gestita sull\'applicazione backend o configurazione server corrotta.',
      cmd: 'journalctl -u <servizio> -n 50',
      suggest: ['errore-522-cloudflare']
    },
    '502': {
      title: 'HTTP 502 Bad Gateway',
      cause: 'Il reverse proxy (Nginx/Caddy/Cloudflare) ha ricevuto una risposta invalida o connessione rifiutata dall\'upstream.',
      cmd: 'ss -tlnp && curl -v http://127.0.0.1:<porta_upstream>/',
      suggest: ['errore-522-cloudflare']
    },
    '503': {
      title: 'HTTP 503 Service Unavailable',
      cause: 'Servizio sovraccarico, in manutenzione o pool upstream senza nodi sani.',
      cmd: 'systemctl status <servizio> && free -h',
      suggest: ['errore-429']
    },
    '504': {
      title: 'HTTP 504 Gateway Timeout',
      cause: 'L\'upstream non ha risposto entro il timeout del reverse proxy (es. `proxy_read_timeout`).',
      cmd: 'curl -w "ttfb:%{time_starttransfer}s total:%{time_total}s\\n" -o /dev/null -s http://127.0.0.1:<porta>/',
      suggest: ['errore-522-cloudflare']
    },
    '520': {
      title: 'Cloudflare 520 Web Server Returned an Unknown Error',
      cause: 'L\'origine ha chiuso la connessione TCP (RST) o ha inviato header HTTP malformati/troppo grandi (> 16 KB).',
      cmd: 'curl -svo /dev/null https://<IP_ORIGINE> -H "Host: tuodominio.tld"',
      suggest: ['errore-522-cloudflare']
    },
    '521': {
      title: 'Cloudflare 521 Web Server Is Down',
      cause: 'L\'origine ha rifiutato attivamente la connessione TCP (porta 80/443 chiusa o firewall che droppa gli IP Cloudflare).',
      cmd: 'nc -zv <IP_ORIGINE> 443 && ss -tlnp | grep -E ":80|:443"',
      suggest: ['errore-522-cloudflare']
    },
    '522': {
      title: 'Cloudflare 522 Connection Timed Out',
      cause: 'Handshake TCP scaduto (15s) o ACK mai arrivato dall\'origine: firewall/rate-limit che blocca gli IP Cloudflare o origine satura.',
      cmd: 'mtr -rwzbc 20 <IP_ORIGINE> && curl -sv -m 10 https://<IP_ORIGINE> -H "Host: tuodominio.tld"',
      suggest: ['errore-522-cloudflare']
    },
    '523': {
      title: 'Cloudflare 523 Origin Is Unreachable',
      cause: 'Routing IP/BGP o record DNS A/AAAA verso l\'origine non raggiungibile.',
      cmd: 'dig +short A tuodominio.tld && traceroute <IP_ORIGINE>',
      suggest: ['errore-522-cloudflare']
    },
    '524': {
      title: 'Cloudflare 524 A Timeout Occurred',
      cause: 'Connessione TCP aperta ma l\'origine non ha inviato risposta HTTP entro 100 secondi (query lente, report sincroni).',
      cmd: 'curl -w "ttfb:%{time_starttransfer}s\\n" -o /dev/null -s https://<IP_ORIGINE>/endpoint -H "Host: tuodominio.tld"',
      suggest: ['errore-522-cloudflare']
    },
    '525': {
      title: 'Cloudflare 525 SSL Handshake Failed',
      cause: 'Handshake TLS fallito tra Cloudflare e origine (SNI/cipher incompatibili, certificato mancante su 443, SSL Full senza HTTPS attivo).',
      cmd: 'openssl s_client -connect <IP_ORIGINE>:443 -servername tuodominio.tld -brief',
      suggest: ['errore-525-cloudflare']
    },
    '526': {
      title: 'Cloudflare 526 Invalid SSL Certificate',
      cause: 'Modalita **Full (Strict)** attiva ma il certificato sull\'origine e scaduto, self-signed o con hostname/SAN non corrispondente.',
      cmd: 'openssl s_client -connect <IP_ORIGINE>:443 -servername tuodominio.tld </dev/null 2>/dev/null | openssl x509 -noout -dates -subject -ext subjectAltName',
      suggest: ['errore-525-cloudflare']
    },
    '530': {
      title: 'Cloudflare 530 Origin DNS / Tunnel Error (1016 / 1033)',
      cause: 'DNS dell\'origine irrisolvibile o Cloudflare Tunnel (`cloudflared`) disconnesso.',
      cmd: 'systemctl status cloudflared && dig +short tuodominio.tld',
      suggest: ['errore-522-cloudflare']
    },
    'NXDOMAIN': {
      title: 'DNS RCODE 3: NXDOMAIN (Non-Existent Domain)',
      cause: 'Il nome dominio richiesto non esiste nella zona autorevole (record mancante, typo o delega NS non propagata).',
      cmd: 'dig +trace +nodnssec tuodominio.tld',
      suggest: ['dns-rcode-differenze-tecniche']
    },
    'SERVFAIL': {
      title: 'DNS RCODE 2: SERVFAIL (Server Failure)',
      cause: 'Il resolver non riesce a completare la query: quasi sempre **DNSSEC bogus** (DS/DNSKEY non allineati) o nameserver autorevoli irraggiungibili.',
      cmd: 'dig +dnssec tuodominio.tld && dig +cd +short tuodominio.tld',
      suggest: ['dnssec-bogus-servfail-debug', 'dns-rcode-differenze-tecniche']
    },
    'REFUSED': {
      title: 'DNS RCODE 5: REFUSED',
      cause: 'Il nameserver rifiuta la query per policy (es. ricorsione disabilitata, ACL/view restrittiva o zona non ospitata su quel NS).',
      cmd: 'dig @<NS_IP> tuodominio.tld SOA',
      suggest: ['dns-rcode-differenze-tecniche']
    },
    'FORMERR': {
      title: 'DNS RCODE 1: FORMERR (Format Error)',
      cause: 'Il server DNS non ha saputo interpretare il pacchetto (spesso incompatibilita EDNS0 / middlebox firewall).',
      cmd: 'dig +noedns @<NS_IP> tuodominio.tld',
      suggest: ['dns-rcode-differenze-tecniche']
    }
  };

  FT.register({
    id: 'status_code',
    category: 'net',
    mode: 'airgap',
    priority: 68,
    detect: function (t) {
      // Strictly short lookup queries (1-2 tokens) so conceptual sentences route to KB
      var m = t.match(/^\s*(?:(?:http|cloudflare|cf|errore|error|status|rcode|dns)\s+)?(20[014]|30[12478]|40[013459]|41[38]|422|429|50[0234]|52[0-6]|530|nxdomain|servfail|refused|formerr)\s*[?!.]*\s*$/i);
      if (!m) return null;
      var key = m[1].toUpperCase();
      var item = STATUS_DB[key];
      if (!item) return null;
      var md = '**' + item.title + '** (lookup istantaneo):\n\n';
      md += '- **Causa tipica**: ' + item.cause + '\n';
      md += '- **Comando di diagnosi**:\n```bash\n' + item.cmd + '\n```';
      return {
        kind: 'status_code',
        answer: md,
        suggest: item.suggest,
        label: item.title
      };
    }
  });

  /* ---------- 4. IPv6 RFC 5952 Compressor / Expander & Prefix Calc ---------- */

  function parseIpv6(addr) {
    if (!addr || addr.indexOf(':') === -1) return null;
    var clean = String(addr).split('%')[0];
    if (clean.indexOf(':::') !== -1) return null;
    // Support IPv4-embedded IPv6 literals (RFC 4291 §2.2(3), e.g. ::ffff:192.0.2.128)
    var v4m = clean.match(/^(.*:)(\d{1,3}\.\d{1,3}\.\d{1,3}\.\d{1,3})$/);
    if (v4m) {
      var octs = v4m[2].split('.').map(Number);
      if (octs.length !== 4 || octs.some(function (n) { return !Number.isInteger(n) || n < 0 || n > 255; })) return null;
      var h1 = ((octs[0] << 8) | octs[1]).toString(16);
      var h2 = ((octs[2] << 8) | octs[3]).toString(16);
      clean = v4m[1] + h1 + ':' + h2;
    }
    var halves = clean.split('::');
    if (halves.length > 2) return null;
    var left = halves[0] ? halves[0].split(':') : [];
    var right = halves.length === 2 && halves[1] ? halves[1].split(':') : [];
    var groups;
    if (halves.length === 1) {
      if (left.length !== 8) return null;
      groups = left;
    } else {
      var missing = 8 - (left.length + right.length);
      if (missing < 1) return null;
      groups = left.concat(Array(missing).fill('0')).concat(right);
    }
    var nums = [];
    for (var i = 0; i < 8; i++) {
      if (!/^[0-9a-fA-F]{1,4}$/.test(groups[i])) return null;
      nums.push(parseInt(groups[i], 16));
    }
    return nums;
  }

  function formatIpv6Rfc5952(nums) {
    // RFC 5952: compress longest run of >=2 consecutive 0 hextets (leftmost wins ties)
    var bestStart = -1, bestLen = 0, curStart = -1, curLen = 0;
    for (var i = 0; i < 8; i++) {
      if (nums[i] === 0) {
        if (curStart === -1) curStart = i;
        curLen++;
        if (curLen > bestLen) { bestStart = curStart; bestLen = curLen; }
      } else {
        curStart = -1; curLen = 0;
      }
    }
    var hex = nums.map(function (n) { return n.toString(16); });
    if (bestLen < 2) return hex.join(':');
    var pre = hex.slice(0, bestStart).join(':');
    var post = hex.slice(bestStart + bestLen).join(':');
    return pre + '::' + post;
  }

  function classifyIpv6(nums) {
    var allZero = nums.every(function (n) { return n === 0; });
    if (allZero) return 'Unspecified (`::/128`)';
    if (nums.slice(0, 7).every(function (n) { return n === 0; }) && nums[7] === 1) return 'Loopback (`::1/128`)';
    if ((nums[0] & 0xffc0) === 0xfe80) return 'Link-Local (`fe80::/10`, non instradabile)';
    if ((nums[0] & 0xfe00) === 0xfc00) return 'Unique Local Address / ULA (`fc00::/7`, privato RFC 4193)';
    if ((nums[0] & 0xff00) === 0xff00) return 'Multicast (`ff00::/8`)';
    if (nums[0] === 0x2001 && nums[1] === 0x0db8) return 'Documentation (`2001:db8::/32`, RFC 3849)';
    if (nums[0] === 0 && nums[1] === 0 && nums[2] === 0 && nums[3] === 0 && nums[4] === 0 && nums[5] === 0xffff) return 'IPv4-mapped IPv6 (`::ffff:0:0/96`)';
    if ((nums[0] & 0xe000) === 0x2000) return 'Global Unicast (`2000::/3`, pubblico instradabile)';
    return 'Riservato IANA';
  }

  function maskIpv6Prefix(nums, prefix) {
    var out = nums.slice();
    for (var i = 0; i < 8; i++) {
      var bitStart = i * 16;
      if (prefix <= bitStart) out[i] = 0;
      else if (prefix < bitStart + 16) {
        var keep = prefix - bitStart;
        var mask = (0xffff << (16 - keep)) & 0xffff;
        out[i] = out[i] & mask;
      }
    }
    return out;
  }

  FT.register({
    id: 'ipv6',
    category: 'net',
    mode: 'airgap',
    priority: 87,
    detect: function (t) {
      var m = t.match(/^\s*(?:ipv6\s+)?([0-9a-fA-F:.]{2,45}(?:%[a-zA-Z0-9_.-]+)?)(?:\/(\d{1,3}))?\s*[?!.]*\s*$/i);
      if (!m) return null;
      var rawFull = m[1];
      var zIdx = rawFull.indexOf('%');
      var rawAddr = zIdx !== -1 ? rawFull.slice(0, zIdx) : rawFull;
      var zone = zIdx !== -1 ? rawFull.slice(zIdx + 1) : '';
      if ((rawAddr.match(/:/g) || []).length < 2) return null;
      var nums = parseIpv6(rawAddr);
      if (!nums) return null;
      var pfx = m[2] !== undefined ? parseInt(m[2], 10) : null;
      if (pfx !== null && (pfx < 0 || pfx > 128)) return null;

      var compressed = formatIpv6Rfc5952(nums);
      var expanded = nums.map(function (n) { return ('0000' + n.toString(16)).slice(-4); }).join(':');
      var scope = classifyIpv6(nums);
      var title = compressed + (pfx !== null ? '/' + pfx : '');

      var md = '**IPv6 `' + title + (zone ? '%' + zone : '') + '` (RFC 5952)**:\n\n';
      md += '- **Forma canonica (compressa)**: `' + compressed + (zone ? '%' + zone : '') + '`\n';
      md += '- **Forma espansa (128 bit)**: `' + expanded + '`\n';
      md += '- **Scope / Classe**: ' + scope;
      if (pfx !== null) {
        var netComp = formatIpv6Rfc5952(maskIpv6Prefix(nums, pfx));
        md += '\n- **Prefisso di rete**: `' + netComp + '/' + pfx + '`';
        if (pfx <= 64) {
          var sub64 = Math.pow(2, 64 - pfx);
          var subTxt = (64 - pfx) <= 53 ? sub64.toLocaleString('it-IT') : ('2^' + (64 - pfx));
          md += '\n- **Sottoreti `/64` (LAN standard SLAAC)**: **' + subTxt + '**';
        } else {
          var hostBits = 128 - pfx;
          var hostTxt = hostBits <= 53 ? Math.pow(2, hostBits).toLocaleString('it-IT') : ('2^' + hostBits);
          md += '\n- **Indirizzi nel prefisso**: **' + hostTxt + '** (attenzione: SLAAC richiede `/64`)';
        }
      }
      return {
        kind: 'ipv6',
        answer: md,
        suggest: ['ipv4-vs-ipv6', 'linux-ipv6-slaac-dhcpv6-ndp'],
        label: 'IPv6 ' + title
      };
    }
  });

  /* ---------- 5. ISO-8601 Log Timestamp & Delta Parser ---------- */

  function fmtDelta(diffMs) {
    var abs = Math.abs(diffMs);
    var sec = Math.round(abs / 1000);
    if (sec < 60) return diffMs >= 0 ? ('tra ' + sec + 's') : (sec + 's fa');
    var d = Math.floor(sec / 86400); sec %= 86400;
    var h = Math.floor(sec / 3600); sec %= 3600;
    var m = Math.floor(sec / 60);
    var parts = [];
    if (d) parts.push(d + 'g');
    if (h) parts.push(h + 'h');
    if (m || !parts.length) parts.push(m + 'm');
    var txt = parts.join(' ');
    return diffMs >= 0 ? ('tra ' + txt) : (txt + ' fa');
  }

  FT.register({
    id: 'iso_time',
    category: 'dev',
    mode: 'airgap',
    priority: 67,
    detect: function (t) {
      if (t.length > 80 || t.indexOf('\n') !== -1) return null;
      var m = t.match(/\b(\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,6})?(?:Z|[+-]\d{2}:?\d{2}))\b/i);
      if (!m) return null;
      var d = new Date(m[1]);
      if (isNaN(d.getTime())) return null;
      var ms = d.getTime();
      var sec = Math.floor(ms / 1000);
      var utcStr = d.toISOString().replace('T', ' ').replace(/\.\d+Z$/, ' UTC');
      var locStr = (typeof Intl !== 'undefined' && Intl.DateTimeFormat)
        ? new Intl.DateTimeFormat('it-IT', { dateStyle: 'medium', timeStyle: 'medium' }).format(d)
        : d.toLocaleString();
      var delta = fmtDelta(ms - Date.now());

      var md = '**Timestamp ISO-8601 `' + m[1] + '`**:\n\n';
      md += '- **UTC**: `' + utcStr + '`\n';
      md += '- **Ora locale**: `' + locStr + '`\n';
      md += '- **Unix Epoch**: `' + sec + '` s (`' + ms + '` ms)\n';
      md += '- **Delta rispetto ad adesso**: **' + delta + '**';
      return {
        kind: 'iso_time',
        answer: md,
        suggest: ['ntp-chrony-nts-clock', 'log-linux'],
        label: 'ISO-8601: ' + utcStr
      };
    }
  });

  FT.parseIpv6 = parseIpv6;
})(typeof self !== 'undefined' ? self : this);
