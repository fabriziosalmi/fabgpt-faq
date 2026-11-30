/* FabGPT-FAQ: Infra, Storage & HTTP Security Air-Gapped Plugin Module (tools_src/20-infra.js).
 * Zero external dependencies: HTTP Security Headers bundle grader (curl -sI),
 * ZFS RAIDZ/Mirror capacity & ARC memory tuner, and Bandwidth/Backup transfer time calculator.
 */
(function (root) {
  'use strict';
  var FT = (typeof module === 'object' && module.exports) ? module.exports : root.FabTools;
  if (!FT || typeof FT.register !== 'function') return;

  /* ---------- 1. HTTP Security Headers Bundle Grader (curl -sI) ---------- */

  var KNOWN_HTTP_HDRS = {
    'strict-transport-security': 1, 'content-security-policy': 1, 'x-content-type-options': 1,
    'x-frame-options': 1, 'referrer-policy': 1, 'permissions-policy': 1,
    'server': 1, 'x-powered-by': 1, 'cache-control': 1, 'content-type': 1,
    'set-cookie': 1, 'date': 1, 'vary': 1, 'etag': 1, 'location': 1,
    'cross-origin-opener-policy': 1, 'cross-origin-resource-policy': 1, 'cross-origin-embedder-policy': 1
  };

  function parseHttpHeaders(raw) {
    var lines = String(raw).split(/\r?\n/).map(function (l) { return l.trim(); }).filter(Boolean);
    if (lines.length < 3) return null;
    var status = null;
    var headers = {};
    var cookies = [];
    var knownCount = 0;
    var validHdrLines = 0;
    for (var i = 0; i < lines.length; i++) {
      var sm = lines[i].match(/^HTTP\/(\d(?:\.\d)?)\s+(\d{3})(?:\s+(.*))?$/i);
      if (sm) {
        status = 'HTTP/' + sm[1] + ' ' + sm[2] + (sm[3] ? ' ' + sm[3].trim() : '');
        continue;
      }
      var hm = lines[i].match(/^([A-Za-z][A-Za-z0-9-]{1,40})\s*:\s*(.*)$/);
      if (!hm) continue;
      var k = hm[1].toLowerCase();
      var v = hm[2].trim();
      validHdrLines++;
      if (KNOWN_HTTP_HDRS[k]) knownCount++;
      if (k === 'set-cookie') cookies.push(v);
      else headers[k] = headers[k] ? (headers[k] + '; ' + v) : v;
    }
    if (status && validHdrLines >= 2) return { status: status, headers: headers, cookies: cookies, count: validHdrLines };
    if (!status && knownCount >= 3) return { status: null, headers: headers, cookies: cookies, count: validHdrLines };
    return null;
  }

  function gradeHttpHeaders(parsed) {
    var h = parsed.headers;
    var score = 0;
    var okList = [];
    var warnList = [];
    var missingFix = [];

    // 1. HSTS (25 pts)
    var hsts = h['strict-transport-security'] || '';
    if (hsts) {
      var ma = hsts.match(/max-age=(\d+)/i);
      var secs = ma ? parseInt(ma[1], 10) : 0;
      if (secs >= 31536000) {
        score += 25;
        okList.push('`Strict-Transport-Security`: presente (`max-age=' + secs + '`' + (/includesubdomains/i.test(hsts) ? ', includeSubDomains' : '') + ')');
      } else if (secs === 0) {
        warnList.push('`Strict-Transport-Security` ha `max-age=0`: **disabilita** HSTS (RFC 6797 §6.1.1)! Imposta `max-age=31536000`.');
      } else {
        score += 12;
        warnList.push('`Strict-Transport-Security` ha `max-age=' + secs + '` (< 31536000 / 1 anno).');
      }
    } else {
      warnList.push('Manca `Strict-Transport-Security` (HSTS): esposto a downgrade HTTP.');
      missingFix.push('Strict-Transport-Security: max-age=31536000; includeSubDomains');
    }

    // 2. CSP (25 pts)
    var csp = h['content-security-policy'] || '';
    if (csp) {
      var hasNonceOrDyn = /'strict-dynamic'|'nonce-|'sha(?:256|384|512)-/i.test(csp);
      var hasUnsafeInline = /'unsafe-inline'/i.test(csp) && !hasNonceOrDyn;
      var hasUnsafeEval = /'unsafe-eval'/i.test(csp);
      var hasWildcard = /(?:^|\s|;)\*(?:\s|;|$)/.test(csp);
      if (!hasUnsafeInline && !hasUnsafeEval && !hasWildcard) {
        score += 25;
        okList.push('`Content-Security-Policy`: presente e senza `unsafe-inline`, `unsafe-eval` o wildcard `*`');
      } else {
        if (!hasWildcard) score += 12;
        var cspIssues = [
          hasWildcard ? 'wildcard `*`' : '',
          hasUnsafeInline ? '`unsafe-inline`' : '',
          hasUnsafeEval ? '`unsafe-eval`' : ''
        ].filter(Boolean);
        warnList.push('`Content-Security-Policy` indebolita da ' + cspIssues.join(' e ') + '.');
      }
    } else {
      warnList.push('Manca `Content-Security-Policy` (CSP): nessuna difesa browser-side contro XSS.');
      missingFix.push("Content-Security-Policy: default-src 'self'; object-src 'none'; base-uri 'self'; frame-ancestors 'none'");
    }

    // 3. X-Content-Type-Options (15 pts)
    var xcto = (h['x-content-type-options'] || '').toLowerCase();
    if (xcto === 'nosniff') {
      score += 15;
      okList.push('`X-Content-Type-Options: nosniff`');
    } else {
      warnList.push('Manca `X-Content-Type-Options: nosniff` (rischio MIME sniffing).');
      missingFix.push('X-Content-Type-Options: nosniff');
    }

    // 4. Frame protection (15 pts: X-Frame-Options or CSP frame-ancestors)
    var xfo = (h['x-frame-options'] || '').toUpperCase();
    var hasFA = /frame-ancestors\s+[^;]+/i.test(csp);
    if (hasFA || xfo === 'DENY' || xfo === 'SAMEORIGIN') {
      score += 15;
      okList.push('Protezione clickjacking attiva (' + (hasFA ? 'CSP `frame-ancestors`' : '`X-Frame-Options: ' + xfo + '`') + ')');
    } else {
      warnList.push('Manca protezione clickjacking (`frame-ancestors` in CSP o `X-Frame-Options: DENY`).');
      missingFix.push('X-Frame-Options: DENY');
    }

    // 5. Referrer-Policy (10 pts)
    var rp = (h['referrer-policy'] || '').toLowerCase();
    if (rp && !/unsafe-url/i.test(rp)) {
      score += 10;
      okList.push('`Referrer-Policy: ' + h['referrer-policy'] + '`');
    } else {
      warnList.push(rp ? '`Referrer-Policy: unsafe-url` espone URL completi.' : 'Manca `Referrer-Policy` (consigliato `strict-origin-when-cross-origin`).');
      missingFix.push('Referrer-Policy: strict-origin-when-cross-origin');
    }

    // 6. Permissions-Policy (10 pts)
    if (h['permissions-policy']) {
      score += 10;
      okList.push('`Permissions-Policy`: presente');
    } else {
      warnList.push('Manca `Permissions-Policy` (disabilita API browser inutilizzate: camera, mic, geolocation).');
      missingFix.push('Permissions-Policy: camera=(), microphone=(), geolocation=()');
    }

    // Penalties: info leak & cookie flags
    var srv = h['server'] || '';
    if (srv && /\d+\.\d+/.test(srv)) {
      score = Math.max(0, score - 5);
      warnList.push('Info leak: `Server: ' + srv + '` espone versione software (nascondi con `server_tokens off`).');
    }
    if (h['x-powered-by']) {
      score = Math.max(0, score - 5);
      warnList.push('Info leak: `X-Powered-By: ' + h['x-powered-by'] + '` va rimosso.');
    }
    for (var c = 0; c < parsed.cookies.length; c++) {
      var ck = parsed.cookies[c];
      var missCk = [];
      if (!/;\s*secure\b/i.test(ck)) missCk.push('Secure');
      if (!/;\s*httponly\b/i.test(ck)) missCk.push('HttpOnly');
      if (!/;\s*samesite=/i.test(ck)) missCk.push('SameSite');
      if (missCk.length) {
        score = Math.max(0, score - 5);
        warnList.push('`Set-Cookie` senza flag: ' + missCk.join(', ') + '.');
        break;
      }
    }

    var grade = score >= 95 ? 'A+' : score >= 85 ? 'A' : score >= 70 ? 'B' : score >= 55 ? 'C' : score >= 35 ? 'D' : 'F';
    var md = '**HTTP Security Headers Grader** (offline): voto **' + grade + '** (' + score + '/100)';
    if (parsed.status) md += ' su `' + parsed.status + '`';
    md += ' (' + parsed.count + ' header analizzati)\n\n';
    if (okList.length) {
      md += '**OK**:\n' + okList.map(function (x) { return '- ' + x; }).join('\n') + '\n\n';
    }
    if (warnList.length) {
      md += '**Interventi consigliati**:\n' + warnList.map(function (x) { return '- ' + x; }).join('\n');
    }
    if (missingFix.length) {
      md += '\n\n**Header da aggiungere (reverse proxy)**:\n```\n' + missingFix.join('\n') + '\n```';
    }
    return {
      kind: 'http_headers',
      answer: md,
      suggest: ['security-headers', 'csp-strict-nonce-dynamic', 'agssh'],
      label: 'HTTP Headers: ' + grade + ' (' + score + '/100)'
    };
  }

  FT.register({
    id: 'http_headers',
    category: 'security',
    mode: 'airgap',
    priority: 92,
    detect: function (t) {
      if (t.indexOf('\n') === -1) return null;
      var parsed = parseHttpHeaders(t);
      if (!parsed) return null;
      return gradeHttpHeaders(parsed);
    }
  });

  /* ---------- 2. ZFS RAIDZ / Mirror & ARC Tuner ---------- */

  function fmtDec(n, digits) {
    return n.toFixed(digits === undefined ? 2 : digits).replace('.', ',');
  }

  function calcZfsPool(layout, count, sizeVal, unit) {
    var lay = layout.toLowerCase();
    if (lay === 'raidz') lay = 'raidz1';
    var minDisks = lay === 'raidz1' ? 2 : lay === 'raidz2' ? 3 : lay === 'raidz3' ? 4 : lay === 'mirror' ? 2 : 1;
    if (count < minDisks || count > 128 || sizeVal <= 0) {
      return {
        kind: 'zfs',
        answer: '**ZFS ' + lay.toUpperCase() + '**: configurazione non valida (`' + count + '` dischi). Minimo richiesto per `' + lay + '`: **' + minDisks + '** dischi.',
        suggest: ['zfs-proxmox', 'zfs-ashift-recordsize-tuning'],
        label: 'ZFS ' + lay.toUpperCase() + ' non valido'
      };
    }
    var isTb = unit.toLowerCase() === 'tb';
    var rawTb = isTb ? (count * sizeVal) : (count * sizeVal / 1000);
    var usableDisks, parityDisks, faultTol;
    if (lay === 'mirror') {
      usableDisks = 1;
      parityDisks = count - 1;
      faultTol = count - 1;
    } else if (lay === 'stripe') {
      usableDisks = count;
      parityDisks = 0;
      faultTol = 0;
    } else {
      parityDisks = parseInt(lay.charAt(lay.length - 1), 10);
      usableDisks = count - parityDisks;
      faultTol = parityDisks;
    }
    var usableTb = isTb ? (usableDisks * sizeVal) : (usableDisks * sizeVal / 1000);
    var usableTibRaw = usableTb * 1e12 / Math.pow(1024, 4);
    var slopTib = Math.min(usableTibRaw / 32, 0.125); // OpenZFS spa_slop_shift=5 (1/32, capped at 128 GiB)
    var usableTib = Math.max(0, usableTibRaw - slopTib);
    var safe80Tib = usableTib * 0.80;
    var effPct = Math.round((usableDisks / count) * 100);

    var md = '**ZFS ' + lay.toUpperCase() + ' (' + count + 'x ' + sizeVal + ' ' + unit.toUpperCase() + ')**: calcolo deterministico:\n\n';
    md += '- **Capacita raw**: ' + fmtDec(rawTb) + ' TB (' + count + ' dischi)\n';
    md += '- **Spazio usabile (netto parita + slop OpenZFS 1/32 cap 128 GiB)**: **' + fmtDec(usableTb) + ' TB** (**' + fmtDec(usableTib) + ' TiB**, efficienza ' + effPct + '%)\n';
    md += '- **Soglia operativa 80% (regola ZFS CoW)**: **' + fmtDec(safe80Tib) + ' TiB** (oltre l\'80% calano IOPS e cresce la frammentazione)\n';
    md += '- **Tolleranza guasti**: fino a **' + faultTol + '** ' + (faultTol === 1 ? 'disco' : 'dischi') + (faultTol === 0 ? ' (ATTENZIONE: nessuna ridondanza!)' : ' simultanei') + '\n';
    md += '- **Creazione consigliata**: `ashift=12` (settori 4K), `compression=lz4`, `atime=off`\n\n';
    md += 'Strumento interattivo completo: [Calcolatore ZFS](/tools/calcolatore-zfs/)';
    return {
      kind: 'zfs',
      answer: md,
      suggest: ['zfs-proxmox', 'zfs-ashift-recordsize-tuning', 'zfs-arc-tuning-proxmox'],
      label: 'ZFS ' + lay.toUpperCase() + ' ' + fmtDec(usableTib) + ' TiB'
    };
  }

  function calcZfsArc(ramVal, unit, role) {
    var ramGb = unit.toLowerCase() === 'tb' ? ramVal * 1024 : ramVal;
    if (ramGb < 2 || ramGb > 16384) return null;
    var isNas = /^(nas|truenas)$/i.test(role || '');
    var maxGb = isNas
      ? Math.max(2, Math.floor(ramGb * 0.50))
      : Math.max(2, Math.min(16, Math.round(ramGb * 0.10 * 10) / 10)); // Proxmox VE 8.1+ default: 10% RAM capped at 16 GiB
    var minGb = Math.max(1, Math.min(4, Math.floor(maxGb / 2)));
    var minBytes = Math.round(minGb * 1073741824);
    var maxBytes = Math.round(maxGb * 1073741824);
    var profile = isNas ? 'NAS / Storage dedicato (50% RAM)' : 'Hypervisor / Proxmox VE 8.1+ (10% RAM, cap 16 GiB)';

    var md = '**ZFS ARC Tuning su ' + ramGb + ' GB RAM** (' + profile + '):\n\n';
    md += '- **zfs_arc_min**: **' + minGb + ' GiB** (`' + minBytes + '` byte)\n';
    md += '- **zfs_arc_max**: **' + maxGb + ' GiB** (`' + maxBytes + '` byte)\n\n';
    md += 'Copia in `/etc/modprobe.d/zfs.conf` e poi esegui `update-initramfs -u`:\n\n';
    md += '```ini\noptions zfs zfs_arc_min=' + minBytes + '\noptions zfs zfs_arc_max=' + maxBytes + '\n```';
    return {
      kind: 'zfs',
      answer: md,
      suggest: ['zfs-arc-tuning-proxmox', 'zfs-proxmox'],
      label: 'ZFS ARC max ' + maxGb + ' GB'
    };
  }

  FT.register({
    id: 'zfs',
    category: 'infra',
    mode: 'airgap',
    priority: 70,
    detect: function (t) {
      var mPool = t.match(/\bzfs\s+(raidz[123]?|mirror|stripe)\s+(\d+)\s*[x×]\s*(\d+(?:[.,]\d+)?)\s*(tb|gb)\b/i);
      if (mPool) {
        return calcZfsPool(mPool[1], parseInt(mPool[2], 10), parseFloat(mPool[3].replace(',', '.')), mPool[4]);
      }
      var mArc = t.match(/\bzfs\s+arc\s+(\d+(?:[.,]\d+)?)\s*(gb|tb)(?:\s+(proxmox|pve|nas|truenas))?\b/i);
      if (mArc) {
        return calcZfsArc(parseFloat(mArc[1].replace(',', '.')), mArc[2], mArc[3]);
      }
      return null;
    }
  });

  /* ---------- 3. Bandwidth & Backup Transfer Time Calculator ---------- */

  function fmtDuration(sec) {
    if (sec < 1) return '< 1s';
    var s = Math.round(sec);
    var d = Math.floor(s / 86400); s %= 86400;
    var h = Math.floor(s / 3600); s %= 3600;
    var m = Math.floor(s / 60); s %= 60;
    var parts = [];
    if (d) parts.push(d + 'g');
    if (h) parts.push(h + 'h');
    if (m) parts.push(m + 'm');
    if (!d && (s || !parts.length)) parts.push(s + 's');
    return parts.join(' ');
  }

  var SIZE_MULT = {
    mb: 1e6, gb: 1e9, tb: 1e12,
    mib: Math.pow(1024, 2), gib: Math.pow(1024, 3), tib: Math.pow(1024, 4)
  };
  var RATE_MULT = { kbps: 1e3, mbps: 1e6, gbps: 1e9 };

  FT.register({
    id: 'transfer',
    category: 'net',
    mode: 'airgap',
    priority: 69,
    detect: function (t) {
      var m = t.match(/\b(\d+(?:[.,]\d+)?)\s*(mb|gb|tb|mib|gib|tib)\s*(?:@|su|over|at|a)\s*(\d+(?:[.,]\d+)?)\s*(kbps|mbps|gbps)\b/i);
      if (!m) return null;
      var sz = parseFloat(m[1].replace(',', '.'));
      var szUnit = m[2].toLowerCase();
      var rt = parseFloat(m[3].replace(',', '.'));
      var rtUnit = m[4].toLowerCase();
      if (!(sz > 0) || !(rt > 0)) return null;
      var bytes = sz * SIZE_MULT[szUnit];
      var bitsPerSec = rt * RATE_MULT[rtUnit];
      var theoSec = (bytes * 8) / bitsPerSec;
      var realSec = theoSec / 0.85;
      var theoMBs = (bitsPerSec / 8) / 1e6;
      var realMBs = theoMBs * 0.85;

      var md = '**Tempo trasferimento: ' + m[1] + ' ' + m[2].toUpperCase() + ' su ' + m[3] + ' ' + m[4] + '**:\n\n';
      md += '- **Teorico (100% linea)**: **' + fmtDuration(theoSec) + '** (' + fmtDec(theoMBs, 1) + ' MB/s)\n';
      md += '- **Realistico TCP/TLS (~85% efficienza)**: **' + fmtDuration(realSec) + '** (' + fmtDec(realMBs, 1) + ' MB/s)\n';
      md += '- **Note operative**: per backup incrementali (PBS, restic, borg) il primo full segue questa stima; i successivi trasferiscono solo i blocchi cambiati.';
      return {
        kind: 'transfer',
        answer: md,
        suggest: ['backup-321', 'backup-pbs-howto', 'backup-restic-borg'],
        label: 'Transfer ' + m[1] + m[2].toUpperCase() + ' @ ' + m[3] + m[4] + ': ~' + fmtDuration(realSec)
      };
    }
  });

  /* ---------- 4. Docker Compose Quick-Linter (paste YAML) ---------- */

  function stripYamlComments(txt) {
    return String(txt).split(/\r?\n/).map(function (ln) {
      return ln.replace(/(^|\s)#.*$/, '');
    }).join('\n');
  }

  function lintDockerCompose(raw) {
    var clean = stripYamlComments(raw);
    var lines = clean.split(/\r?\n/);
    if (lines.length < 3) return null;
    if (!/^\s*services\s*:/m.test(clean)) return null;
    if (!/^\s*(?:image|build)\s*:/m.test(clean)) return null;

    var crit = [];
    var warn = [];
    var okList = [];
    var score = 100;

    // 1. privileged: true
    if (/^\s*privileged\s*:\s*true\b/im.test(clean)) {
      score -= 30;
      crit.push('`privileged: true` rilevato: equivale a root pieno sull\'host. Sostituisci con `cap_drop: [ALL]` + sole capability necessarie.');
    } else {
      okList.push('Nessun container `privileged: true`');
    }

    // 2. docker.sock mounted
    if (/\/var\/run\/docker\.sock/i.test(clean)) {
      score -= 25;
      crit.push('Mount di `/var/run/docker.sock` rilevato: accesso root-equivalent al daemon Docker. Usa un socket proxy read-only (es. tecnativa/docker-socket-proxy).');
    }

    // 3. network_mode: host
    if (/^\s*network_mode\s*:\s*["']?host["']?\b/im.test(clean)) {
      score -= 15;
      warn.push('`network_mode: host` disattiva l\'isolamento di rete del container (espone tutte le porte in ascolto sull\'host).');
    }

    // 4. :latest tag or unpinned image (handle registry port like localhost:5000/myapp)
    var latestImgs = [];
    for (var i = 0; i < lines.length; i++) {
      var im = lines[i].match(/^\s*image\s*:\s*["']?([^\s"'#]+)["']?/i);
      if (!im) continue;
      var ref = im[1];
      var lastPart = ref.split('/').pop();
      if (/:latest$/i.test(ref) || (lastPart.indexOf(':') === -1 && ref.indexOf('@sha256:') === -1)) {
        latestImgs.push(ref);
      }
    }
    if (latestImgs.length) {
      score -= 15;
      warn.push('Immagini non pinnate (`:latest` o senza tag): ' + latestImgs.slice(0, 4).map(function (x) { return '`' + x + '`'; }).join(', ') + '. Fissa versione esplicita o digest `@sha256:`.');
    } else {
      okList.push('Immagini con tag/digest esplicito');
    }

    // 5. Wildcard ports (short "8080:80" or long syntax published: 8080 without host_ip: 127.0.0.1)
    var openPorts = [];
    var inPorts = false;
    var longItem = null;
    for (var j = 0; j < lines.length; j++) {
      var ln = lines[j];
      if (/^\s*ports\s*:/i.test(ln)) { inPorts = true; longItem = null; continue; }
      if (inPorts && /^\s*[a-zA-Z0-9_-]+\s*:/.test(ln) && !/^\s*-/.test(ln) && !/^\s+(?:target|published|protocol|mode|host_ip)\s*:/i.test(ln)) {
        if (longItem && longItem.pub && !longItem.local) openPorts.push(longItem.pub);
        longItem = null;
        inPorts = false;
      }
      if (inPorts) {
        var pm = ln.match(/^\s*-\s*["']?(?:0\.0\.0\.0:)?(\d{1,5}:\d{1,5}(?:\/(?:tcp|udp))?)["']?/i);
        if (pm && !/127\.0\.0\.1/.test(ln)) openPorts.push(pm[1]);
        var pubM = ln.match(/^\s*(?:-\s*)?published\s*:\s*["']?(\d{1,5})["']?/i);
        if (pubM) {
          if (longItem && longItem.pub && !longItem.local) openPorts.push(longItem.pub);
          longItem = { pub: pubM[1], local: false };
        } else if (longItem && /^\s*(?:-\s*)?host_ip\s*:\s*["']?127\.0\.0\.1["']?/i.test(ln)) {
          longItem.local = true;
        }
      }
    }
    if (longItem && longItem.pub && !longItem.local) openPorts.push(longItem.pub);
    if (openPorts.length) {
      score -= 10;
      warn.push('Porte esposte su tutte le interfacce (`0.0.0.0`): ' + openPorts.slice(0, 4).map(function (p) { return '`' + p + '`'; }).join(', ') + '. Dietro reverse proxy lega a `127.0.0.1:' + openPorts[0] + '`.');
    }

    // 6. Restart policy
    if (!/^\s*restart\s*:/im.test(clean)) {
      score -= 5;
      warn.push('Manca `restart: unless-stopped` (o `on-failure`): il servizio non riparte dopo un reboot o crash.');
    } else {
      okList.push('Policy `restart:` definita');
    }

    // 7. Memory limits (mem_limit or deploy.resources.limits.memory, NOT reservations.memory)
    var hasMemLimit = /^\s*mem_limit\s*:/im.test(clean) || /limits\s*:\s*(?:\r?\n\s+[^\n]*)*?\r?\n\s+memory\s*:/im.test(clean);
    if (!hasMemLimit) {
      score -= 10;
      warn.push('Nessun limite memoria (`mem_limit` o `deploy.resources.limits.memory`): un leak puo mandare in OOM l\'intero host.');
    } else {
      okList.push('Limiti memoria presenti');
    }

    // 8. Hardening: read_only / no-new-privileges
    var hasRo = /^\s*read_only\s*:\s*true\b/im.test(clean);
    var hasNnp = /no-new-privileges\s*:\s*true/i.test(clean);
    if (!hasRo && !hasNnp) {
      score -= 5;
      warn.push('Hardening opzionale assente: valuta `read_only: true` e `security_opt: [no-new-privileges:true]`.');
    } else {
      okList.push('Hardening container attivo (' + [hasRo ? '`read_only`' : '', hasNnp ? '`no-new-privileges`' : ''].filter(Boolean).join(', ') + ')');
    }

    score = Math.max(0, Math.min(100, score));
    var grade = score >= 90 ? 'A' : score >= 75 ? 'B' : score >= 55 ? 'C' : score >= 35 ? 'D' : 'F';
    var md = '**Docker Compose Quick-Linter** (offline): voto **' + grade + '** (' + score + '/100)\n\n';
    if (crit.length) {
      md += '**Critici**:\n' + crit.map(function (x) { return '- ' + x; }).join('\n') + '\n\n';
    }
    if (warn.length) {
      md += '**Miglioramenti consigliati**:\n' + warn.map(function (x) { return '- ' + x; }).join('\n') + '\n\n';
    }
    if (okList.length) {
      md += '**OK**: ' + okList.join(' · ');
    }
    return {
      kind: 'docker_compose',
      answer: md.trim(),
      suggest: ['docker-compose', 'docker-compose-healthcheck-depends-on', 'docker-log-rotation-limits'],
      label: 'Docker Compose Lint: ' + grade + ' (' + score + '/100)'
    };
  }

  FT.register({
    id: 'docker_compose',
    category: 'infra',
    mode: 'airgap',
    priority: 91,
    detect: function (t) {
      if (t.indexOf('\n') === -1) return null;
      return lintDockerCompose(t);
    }
  });

  /* ---------- 5. Systemd .service Hardening Quick-Linter ---------- */

  function lintSystemdUnit(raw) {
    if (!/^\s*\[Service\]/m.test(raw)) return null;
    if (!/^\s*(?:ExecStart|\[Unit\]|\[Install\])/m.test(raw)) return null;

    var score = 100;
    var crit = [];
    var warn = [];
    var okList = [];
    var fixes = [];

    var hasDynUser = /^\s*DynamicUser\s*=\s*(?:yes|true|1)\b/im.test(raw);
    var userM = raw.match(/^\s*User\s*=\s*(\S+)/im);
    if (hasDynUser) {
      okList.push('Utente dinamico effimero (`DynamicUser=yes`)');
    } else if (!userM || /^(?:root|0)$/i.test(userM[1])) {
      score -= 25;
      crit.push('Servizio eseguito come `root` (' + (userM ? '`User=' + userM[1] + '`' : 'manca `User=`') + '). Crea un utente di sistema dedicato o usa `DynamicUser=yes`.');
      fixes.push('DynamicUser=yes');
    } else {
      okList.push('Utente non-root (`User=' + userM[1] + '`)');
    }

    if (!hasDynUser && !/^\s*NoNewPrivileges\s*=\s*(?:yes|true|1)\b/im.test(raw)) {
      score -= 15;
      warn.push('Manca `NoNewPrivileges=yes`: un processo compromesso puo ottenere privilegi via setuid/file capabilities.');
      fixes.push('NoNewPrivileges=yes');
    } else {
      okList.push(hasDynUser ? '`NoNewPrivileges=yes` (implicito con `DynamicUser=yes`)' : '`NoNewPrivileges=yes`');
    }

    var psM = raw.match(/^\s*ProtectSystem\s*=\s*(\S+)/im);
    if (!hasDynUser && (!psM || !/^(?:strict|full)$/i.test(psM[1]))) {
      score -= 15;
      warn.push('Manca `ProtectSystem=strict` (filesystem di sistema montato in sola lettura; aggiungi `ReadWritePaths=` solo dove serve).');
      fixes.push('ProtectSystem=strict');
    } else {
      okList.push(psM ? '`ProtectSystem=' + psM[1] + '`' : '`ProtectSystem=strict` (implicito con `DynamicUser=yes`)');
    }

    if (!hasDynUser && !/^\s*PrivateTmp\s*=\s*(?:yes|true|1)\b/im.test(raw)) {
      score -= 10;
      warn.push('Manca `PrivateTmp=yes`: il servizio condivide `/tmp` con il resto dell\'host.');
      fixes.push('PrivateTmp=yes');
    } else {
      okList.push(hasDynUser ? '`PrivateTmp=yes` (implicito con `DynamicUser=yes`)' : '`PrivateTmp=yes`');
    }

    if (!/^\s*ProtectHome\s*=\s*(?:yes|true|read-only|tmpfs)\b/im.test(raw)) {
      score -= 10;
      warn.push('Manca `ProtectHome=yes`: `/home` e `/root` restano accessibili al processo.');
      fixes.push('ProtectHome=yes');
    } else {
      okList.push('`ProtectHome` attivo');
    }

    var rstM = raw.match(/^\s*Restart\s*=\s*(\S+)/im);
    if (!rstM || /^no$/i.test(rstM[1])) {
      score -= 10;
      warn.push((rstM ? '`Restart=no` disattiva il riavvio automatico' : 'Manca `Restart=on-failure`') + ': in caso di crash il daemon resta fermo.');
      fixes.push('Restart=on-failure\nRestartSec=5');
    } else {
      okList.push('Policy `Restart=' + rstM[1] + '` definita');
    }

    if (!/^\s*Memory(?:Max|High)\s*=\s*\S+/im.test(raw)) {
      score -= 10;
      warn.push('Manca `MemoryMax=`: un memory leak puo saturare la RAM dell\'host.');
      fixes.push('MemoryMax=512M');
    } else {
      okList.push('Limite RAM (`MemoryMax`/`MemoryHigh`) presente');
    }

    if (!/^\s*(?:CapabilityBoundingSet|RestrictAddressFamilies)\s*=/im.test(raw)) {
      score -= 5;
      warn.push('Valuta `CapabilityBoundingSet=` (vuoto se non servono capability) per ridurre la superficie di attacco.');
    }

    score = Math.max(0, Math.min(100, score));
    var grade = score >= 90 ? 'A' : score >= 75 ? 'B' : score >= 55 ? 'C' : score >= 35 ? 'D' : 'F';
    var md = '**Systemd Unit Hardening Linter** (offline): voto **' + grade + '** (' + score + '/100)\n\n';
    if (crit.length) md += '**Critici**:\n' + crit.map(function (x) { return '- ' + x; }).join('\n') + '\n\n';
    if (warn.length) md += '**Miglioramenti consigliati**:\n' + warn.map(function (x) { return '- ' + x; }).join('\n') + '\n\n';
    if (okList.length) md += '**OK**: ' + okList.join(' · ') + '\n\n';
    if (fixes.length) {
      md += '**Blocco hardening da aggiungere sotto `[Service]`**:\n```ini\n' + fixes.join('\n') + '\n```\n\nVerifica poi lo score reale con `systemd-analyze security <unit>.service`.';
    }
    return {
      kind: 'systemd_unit',
      answer: md.trim(),
      suggest: ['systemd-sandboxing-hardening', 'systemd-servizi', 'systemd-unit-failed'],
      label: 'Systemd Hardening: ' + grade + ' (' + score + '/100)'
    };
  }

  FT.register({
    id: 'systemd_unit',
    category: 'infra',
    mode: 'airgap',
    priority: 90,
    detect: function (t) {
      if (t.indexOf('\n') === -1) return null;
      return lintSystemdUnit(t);
    }
  });
})(typeof self !== 'undefined' ? self : this);
