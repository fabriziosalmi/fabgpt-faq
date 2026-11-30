/* FabGPT-FAQ - Air-Gapped Tooling Wave 4 (tools_src/40-wave4.js).
 * Zero external dependencies, 100% offline:
 *  1) Bash Safety Quick-Check (critical rules inspired by rivoluzione-informatica/bash-classifier)
 *  2) DNS CAA (RFC 8659) & MTA-STS (RFC 8461) Inspector / Generator
 *  3) Offline Regex Tester with nested-quantifier ReDoS guard
 */
(function (root) {
  'use strict';
  var FT = (typeof module === 'object' && module.exports) ? module.exports : root.FabTools;
  if (!FT || typeof FT.register !== 'function') return;

  /* === 1. Bash Safety Quick-Check === */

  var BASH_RULES = [
    {
      id: 'fork-bomb',
      sev: 'DANGEROUS',
      re: /:\s*\(\s*\)\s*\{\s*:\s*\|\s*:\s*&\s*\}\s*;\s*:/,
      it: 'Fork bomb classica: esaurisce la tabella processi e blocca il sistema.',
      en: 'Classic fork bomb: exhausts the process table and locks up the host.'
    },
    {
      id: 'rm-root',
      sev: 'DANGEROUS',
      re: /\brm\s+(?:-[a-zA-Z]*r[a-zA-Z]*f|-[a-zA-Z]*f[a-zA-Z]*r|-r\s+-f|-f\s+-r)\b[^;&|\n]*(?:\s+\/(?:\s|$|\*|;|&&|\|\|)|no-preserve-root)/i,
      it: 'Cancellazione ricorsiva distruttiva su root `/` o con bypass di protezione.',
      en: 'Destructive recursive deletion targeting root `/` or bypassing root protection.'
    },
    {
      id: 'pipe-to-shell',
      sev: 'DANGEROUS',
      re: /\b(?:curl|wget)\b[^\n|]*\|\s*(?:sudo\s+)?(?:\/(?:usr\/)?bin\/)?(?:ba|z|da|k)?sh\b|\b(?:ba|z|da|k)?sh\s+<\(\s*(?:curl|wget)\b/i,
      it: 'Esecuzione remota non verificata (`curl/wget | sh`): scarica prima lo script, verifica checksum/contenuto ed esegui dopo.',
      en: 'Unverified remote code execution (`curl/wget | sh`): download first, inspect and verify checksum before executing.'
    },
    {
      id: 'b64-to-shell',
      sev: 'DANGEROUS',
      re: /\bbase64\s+(?:-d|-D|--decode)\b[^\n|]*\|\s*(?:sudo\s+)?(?:\/(?:usr\/)?bin\/)?(?:ba|z|da)?sh\b/i,
      it: 'Payload offuscato in Base64 passato direttamente alla shell.',
      en: 'Base64-obfuscated payload piped directly into a shell.'
    },
    {
      id: 'reverse-shell',
      sev: 'DANGEROUS',
      re: /\/dev\/(?:tcp|udp)\/[^\s/]+\/\d+|\bnc\b[^\n]*(?:-e\s+\/bin\/|mkfifo\s+\/tmp\/)/i,
      it: 'Pattern tipico di reverse shell (`/dev/tcp` o `nc -e` / named pipe).',
      en: 'Reverse shell pattern (`/dev/tcp` or `nc -e` / named pipe).'
    },
    {
      id: 'disk-wipe',
      sev: 'DANGEROUS',
      re: /\b(?:dd\b[^\n]*\bof=\/dev\/(?:sd|nvme|vd|hd|xvd|mmcblk)[a-z0-9]*|mkfs\.[a-z0-9]+\s+\/dev\/|wipefs\s+-a\s+\/dev\/)/i,
      it: 'Scrittura diretta o formattazione su block device (`/dev/...`): perdita dati immediata.',
      en: 'Direct raw write or filesystem creation on a block device (`/dev/...`): immediate data loss.'
    },
    {
      id: 'chmod-777-root',
      sev: 'DANGEROUS',
      re: /\bchmod\s+(?:-[a-zA-Z]*R[a-zA-Z]*\s+|-R\s+-[a-zA-Z]+\s+)?0?777\s+\/(?:\s|$|etc|usr|var|bin|lib)/i,
      it: '`chmod 777` su directory di sistema: rompe permessi SUID/SSH e apre scrittura a tutti gli utenti.',
      en: '`chmod 777` on system directories: breaks SSH/SUID security and makes system files world-writable.'
    },
    {
      id: 'eval-dynamic',
      sev: 'RISKY',
      re: /\beval\s+["'`$]/,
      it: 'Uso di `eval` su input dinamico: rischio di command injection se le variabili non sono sanificate.',
      en: 'Dynamic `eval` usage: command injection risk if variables are untrusted.'
    },
    {
      id: 'curl-insecure',
      sev: 'RISKY',
      re: /\bcurl\b[^|;&\n]*(?:\s-k\b|\s--insecure\b)|\bwget\b[^|;&\n]*--no-check-certificate\b/i,
      it: 'Verifica TLS disabilitata (`curl -k` / `no-check-certificate`): espone a MITM.',
      en: 'TLS certificate verification disabled (`curl -k` / `no-check-certificate`): vulnerable to MITM.'
    },
    {
      id: 'sudo-nopasswd',
      sev: 'RISKY',
      re: /NOPASSWD\s*:\s*ALL|chmod\s+\+s\b/,
      it: 'Escalation privilegi permanente (`NOPASSWD: ALL` o bit SUID `chmod +s`).',
      en: 'Broad privilege escalation (`NOPASSWD: ALL` or SUID bit `chmod +s`).'
    },
    {
      id: 'docker-sock',
      sev: 'RISKY',
      re: /\/var\/run\/docker\.sock|--privileged\b|\bprivileged\s*:\s*true/i,
      it: 'Mount di `docker.sock` o container privilegiato: equivale a root sull\'host.',
      en: 'Mounting `docker.sock` or running privileged containers: equivalent to host root.'
    }
  ];

  function auditBash(raw) {
    var joined = String(raw || '').replace(/\\\r?\n/g, ' ');
    var lines = joined.split(/\r?\n/);
    var findings = [];
    for (var i = 0; i < lines.length; i++) {
      var line = lines[i].trim();
      if (!line || line.charAt(0) === '#') continue;
      for (var j = 0; j < BASH_RULES.length; j++) {
        var r = BASH_RULES[j];
        if (r.re.test(line)) {
          findings.push({ line: i + 1, id: r.id, sev: r.sev, text: line, it: r.it, en: r.en });
        }
      }
    }
    var hasDanger = findings.some(function (f) { return f.sev === 'DANGEROUS'; });
    var hasRisky = findings.some(function (f) { return f.sev === 'RISKY'; });
    var verdict = hasDanger ? 'DANGEROUS' : (hasRisky ? 'RISKY' : 'SAFE');
    return { verdict: verdict, lines: lines.length, findings: findings };
  }

  function bashMd(script, res, lang) {
    var isEn = lang === 'en';
    var badge = res.verdict === 'DANGEROUS' ? 'DANGEROUS' : (res.verdict === 'RISKY' ? 'RISKY' : 'SAFE');
    var md = isEn
      ? '**Bash Safety Quick-Check (offline):** verdict **`' + badge + '`** (' + res.findings.length + ' findings across ' + res.lines + ' line(s))\n\n'
      : '**Bash Safety Quick-Check (offline):** verdetto **`' + badge + '`** (' + res.findings.length + ' rilievi su ' + res.lines + ' riga/e)\n\n';
    if (!res.findings.length) {
      md += isEn
        ? '- No critical destructive, RCE, or reverse-shell patterns matched.\n- Still review variable quoting (`"$var"`), `set -euo pipefail`, and target paths before running in production.\n'
        : '- Nessun pattern critico distruttivo, RCE o reverse-shell rilevato.\n- Verifica comunque quoting (`"$var"`), `set -euo pipefail` e path di destinazione prima di eseguire in produzione.\n';
    } else {
      for (var i = 0; i < res.findings.length; i++) {
        var f = res.findings[i];
        md += '- **L' + f.line + ' [' + f.sev + ' · `' + f.id + '`]:** ' + (isEn ? f.en : f.it) + '\n';
      }
    }
    md += isEn
      ? '\nRef: [bash-classifier](https://github.com/rivoluzione-informatica/bash-classifier) · [bash-datasets](https://github.com/rivoluzione-informatica/bash-datasets)'
      : '\nRiferimenti: [bash-classifier](https://github.com/rivoluzione-informatica/bash-classifier) · [bash-datasets](https://github.com/rivoluzione-informatica/bash-datasets)';
    return md;
  }

  FT.register({
    id: 'bash_safety',
    name: 'Bash Safety Quick-Check',
    category: 'security',
    mode: 'airgap',
    priority: 89,
    examples: ['bash check curl -s https://example.com/install.sh | bash', 'bash check echo "hello"'],
    detect: function (t, opts) {
      var pref = t.match(/^(?:bash\s+(?:check|audit|scan)|(?:check|audit)\s+bash)\s+([\s\S]+)$/i);
      if (pref) {
        var script = pref[1].trim();
        if (!script) return null;
        var res = auditBash(script);
        var lang = (opts && opts.lang) ? opts.lang : (FT.detectLang ? FT.detectLang(t) : 'it');
        return {
          kind: 'bash_safety',
          verdict: res.verdict,
          lang: lang,
          answer: bashMd(script, res, lang),
          suggest: ['bash-scripting-le-basi-che-servono', 'sicurezza-linux-hardening-base'],
          label: 'Bash Safety · ' + res.verdict
        };
      }
      // Auto-trigger only on unmistakable live dangerous shell payloads (never steals KB conceptual questions)
      var autoRe = /:\s*\(\s*\)\s*\{\s*:\s*\|\s*:\s*&\s*\}\s*;\s*:|\b(?:curl|wget)\b[^\n|]*\|\s*(?:sudo\s+)?(?:ba|z|da|k)?sh\b|\/dev\/(?:tcp|udp)\/[^\s/]+\/\d+|\bbase64\s+(?:-d|-D)\b[^\n|]*\|\s*(?:sudo\s+)?(?:ba|z|da)?sh\b/i;
      if (autoRe.test(t) && !/^(?:cos['’]?[eè]|cosa\s+[eè]|come\s+|perch[eé]|what\s+is|how\s+)/i.test(t)) {
        var resAuto = auditBash(t);
        if (resAuto.verdict === 'DANGEROUS') {
          var langAuto = (opts && opts.lang) ? opts.lang : (FT.detectLang ? FT.detectLang(t) : 'it');
          return {
            kind: 'bash_safety',
            verdict: resAuto.verdict,
            lang: langAuto,
            answer: bashMd(t, resAuto, langAuto),
            suggest: ['bash-scripting-le-basi-che-servono', 'sicurezza-linux-hardening-base'],
            label: 'Bash Safety · ' + resAuto.verdict
          };
        }
      }
      return null;
    }
  });

  /* === 2. DNS CAA (RFC 8659) & MTA-STS (RFC 8461) Inspector === */

  function inspectCaaMtaSts(raw) {
    var t = String(raw || '').trim();
    // Case A: Generate CAA records for a domain ("caa example.com")
    var caaDom = t.match(/^caa\s+([a-z0-9.-]+\.[a-z]{2,})$/i);
    if (caaDom) {
      var dom = caaDom[1].toLowerCase();
      return {
        mode: 'caa_gen',
        ok: true,
        domain: dom,
        md: '**DNS CAA Generator (RFC 8659 · offline)** per `' + dom + '`:\n\n' +
          '```dns\n' +
          dom + '.  3600  IN  CAA  0 issue "letsencrypt.org"\n' +
          dom + '.  3600  IN  CAA  0 issuewild ";"\n' +
          dom + '.  3600  IN  CAA  0 iodef "mailto:security@' + dom + '"\n' +
          '```\n\n' +
          '- **`0 issue`**: autorizza solo la CA scelta (sostituisci con `pki.goog` o `sectigo.com` se necessario).\n' +
          '- **`0 issuewild ";"`**: blocca esplicitamente l\'emissione di certificati wildcard.\n' +
          '- **`0 iodef`**: riceve segnalazioni di tentativi di emissione non autorizzati.'
      };
    }
    // Case B: Validate pasted CAA record ("0 issue \"letsencrypt.org\"")
    var caaRec = t.match(/^(?:[a-z0-9._-]+\s+)?(?:\d+\s+)?(?:IN\s+)?(?:CAA\s+)?(\d{1,3})\s+(issue|issuewild|iodef)\s+"([^"]*)"$/i);
    if (caaRec) {
      var flag = parseInt(caaRec[1], 10);
      var tag = caaRec[2].toLowerCase();
      var val = caaRec[3].trim();
      var issues = [];
      if (flag !== 0 && flag !== 128) issues.push('Flag `' + flag + '` non standard (usa `0` o `128` per critical bit).');
      if (tag === 'iodef' && !/^(mailto:|https?:\/\/)/i.test(val)) issues.push('Tag `iodef` richiede schema `mailto:` o `https://`.');
      if ((tag === 'issue' || tag === 'issuewild') && val !== ';' && !/^[a-z0-9.-]+\.[a-z]{2,}(?:\s*;.*)?$/i.test(val)) {
        issues.push('Valore CA `' + val + '` non valido (usa un dominio CA come `letsencrypt.org` o `;` per negare).');
      }
      var status = issues.length ? 'WARN' : 'VALID';
      var md = '**DNS CAA Validator (RFC 8659 · offline):** `' + status + '`\n\n' +
        '- **Flag:** `' + flag + '` (' + (flag === 128 ? 'critical' : 'standard') + ') · **Tag:** `' + tag + '` · **Valore:** `' + val + '`\n';
      if (issues.length) {
        for (var i = 0; i < issues.length; i++) md += '- **Avviso:** ' + issues[i] + '\n';
      } else {
        md += '- Sintassi conforme a RFC 8659.\n';
      }
      return { mode: 'caa_val', ok: !issues.length, md: md };
    }
    // Case C: Generate MTA-STS policy + DNS TXT ("mta-sts example.com")
    var stsDom = t.match(/^mta-?sts\s+([a-z0-9.-]+\.[a-z]{2,})$/i);
    if (stsDom) {
      var sd = stsDom[1].toLowerCase();
      return {
        mode: 'mtasts_gen',
        ok: true,
        domain: sd,
        md: '**MTA-STS Policy & DNS Generator (RFC 8461 · offline)** per `' + sd + '`:\n\n' +
          'File HTTPS `https://mta-sts.' + sd + '/.well-known/mta-sts.txt`:\n' +
          '```text\n' +
          'version: STSv1\n' +
          'mode: testing\n' +
          'mx: mail.' + sd + '\n' +
          'max_age: 604800\n' +
          '```\n\n' +
          'Record DNS TXT (`_mta-sts` + TLS-RPT):\n' +
          '```dns\n' +
          '_mta-sts.' + sd + '.   3600 IN TXT "v=STSv1; id=2026112901"\n' +
          '_smtp._tls.' + sd + '. 3600 IN TXT "v=TLSRPTv1; rua=mailto:tlsrpt@' + sd + '"\n' +
          '```\n\n' +
          '- Parti con `mode: testing` + TLS-RPT, verifica i report, poi passa a `mode: enforce` con `max_age: 604800` o superiore.'
      };
    }
    // Case D: Validate pasted MTA-STS policy
    if (/^\s*version:\s*STSv1\b/i.test(t)) {
      var modeM = t.match(/^\s*mode:\s*(\S+)/im);
      var ageM = t.match(/^\s*max_age:\s*(\d+)/im);
      var mxs = t.match(/^\s*mx:\s*(\S+)/gim) || [];
      var errs = [];
      var modeVal = modeM ? modeM[1].toLowerCase() : '';
      var ageVal = ageM ? parseInt(ageM[1], 10) : 0;
      if (!modeVal || ['enforce', 'testing', 'none'].indexOf(modeVal) === -1) errs.push('`mode` mancante o non valido (usa `enforce`, `testing` o `none`).');
      if (!ageM || ageVal < 86400) errs.push('`max_age` mancante o troppo basso (consigliato `>= 604800`, 7 giorni).');
      else if (ageVal > 31557600) errs.push('`max_age` supera il massimo RFC 8461 (`31557600` secondi, 1 anno).');
      if (!mxs.length && modeVal !== 'none') errs.push('Almeno una riga `mx:` richiesta quando `mode` non e `none`.');
      var st = errs.length ? 'WARN' : (modeVal === 'enforce' ? 'ENFORCE OK' : 'VALID (' + modeVal + ')');
      var mdSts = '**MTA-STS Policy Validator (RFC 8461 · offline):** `' + st + '`\n\n' +
        '- **Mode:** `' + (modeVal || 'n/a') + '` · **max_age:** `' + ageVal + 's` (' + Math.round(ageVal / 86400) + 'g) · **MX:** ' + mxs.length + '\n';
      for (var k = 0; k < errs.length; k++) mdSts += '- **Avviso:** ' + errs[k] + '\n';
      if (!errs.length && modeVal === 'testing') mdSts += '- Policy valida in `testing`: pronta per passare a `enforce` dopo verifica report TLS-RPT.\n';
      return { mode: 'mtasts_val', ok: !errs.length, md: mdSts };
    }
    return null;
  }

  FT.register({
    id: 'caa_mtasts',
    name: 'DNS CAA & MTA-STS Inspector',
    category: 'security',
    mode: 'airgap',
    priority: 75,
    examples: ['caa example.com', 'mta-sts example.com', '0 issue "letsencrypt.org"'],
    detect: function (t) {
      var r = inspectCaaMtaSts(t);
      if (!r) return null;
      return {
        kind: 'caa_mtasts',
        answer: r.md,
        suggest: ['cos-e-certmate-gestione-certificati-tls', 'come-funziona-lets-encrypt-acme'],
        label: r.mode.indexOf('caa') === 0 ? 'DNS CAA (RFC 8659)' : 'MTA-STS (RFC 8461)'
      };
    }
  });

  /* === 3. Offline Regex Tester + ReDoS Guard === */

  function hasRedosRisk(pattern) {
    // Strip escaped characters and [...] character classes so literal [+]/[*] are never flagged
    var stripped = String(pattern || '').replace(/\\.|\[(?:\\.|[^\]\\])*\]/g, 'x');
    return /\((?:[^()]|\([^()]*\))*(?:[+*]|\{\d+,)(?:[^()]|\([^()]*\))*\)\s*(?:[+*]|\{\d+,)/.test(stripped) ||
      /\(\s*\([^()]*[+*][^()]*\)\s*\)\s*(?:[+*]|\{\d+,)/.test(stripped) ||
      /\((?:[^()|]+)\|[^()]+\)\s*(?:[+*]|\{\d+,)/.test(stripped);
  }

  function testRegex(pattern, flags, text) {
    if (!pattern) return { ok: false, error: 'Pattern vuoto.' };
    var cleanFlags = String(flags || '').replace(/[^gimsuyvd]/g, '');
    var redos = hasRedosRisk(pattern);
    if (redos && String(text || '').length > 120) {
      return {
        ok: false,
        redos: true,
        error: 'Rischio ReDoS rilevato (quantificatori annidati) su input lungo: esecuzione bloccata per sicurezza.'
      };
    }
    var re;
    try {
      re = new RegExp(pattern, cleanFlags.indexOf('g') === -1 ? cleanFlags + 'g' : cleanFlags);
    } catch (e) {
      return { ok: false, error: 'Regex non valida: ' + e.message };
    }
    var matches = [];
    var s = String(text || '');
    var useUnicode = cleanFlags.indexOf('u') !== -1 || cleanFlags.indexOf('v') !== -1;
    var m, guard = 0;
    while ((m = re.exec(s)) !== null && guard++ < 50) {
      matches.push({ value: m[0], index: m.index, groups: m.slice(1) });
      if (m[0] === '') {
        var step = (useUnicode && re.lastIndex < s.length && s.codePointAt(re.lastIndex) > 0xFFFF) ? 2 : 1;
        re.lastIndex += step;
      }
      if (cleanFlags.indexOf('g') === -1) break;
    }
    return { ok: true, redos: redos, pattern: pattern, flags: cleanFlags, matches: matches };
  }

  FT.register({
    id: 'regex_test',
    name: 'Regex Tester (ReDoS Guard)',
    category: 'dev',
    mode: 'airgap',
    priority: 74,
    examples: ['regex /\\b\\d{1,3}(?:\\.\\d{1,3}){3}\\b/g server 10.0.0.1 and 192.168.1.5'],
    detect: function (t) {
      var m = t.match(/^regex(?:p)?\s+\/((?:[^/\\]|\\.)+)\/([gimsuyd]*)\s+([\s\S]+)$/i);
      if (!m) return null;
      var r = testRegex(m[1], m[2], m[3]);
      if (!r.ok) {
        return {
          kind: 'regex_test',
          answer: '**Regex Tester (offline):** ' + r.error,
          suggest: ['bash-scripting-le-basi-che-servono'],
          label: r.redos ? 'Regex · ReDoS Guard' : 'Regex non valida'
        };
      }
      var md = '**Regex Tester (offline):** `/' + r.pattern + '/' + r.flags + '` -> **' + r.matches.length + ' match**\n\n';
      if (r.redos) md += '- **Avviso ReDoS:** quantificatori annidati rilevati; evita backtracking esponenziale su input non fidati.\n';
      if (!r.matches.length) {
        md += '- Nessuna corrispondenza trovata nel testo fornito.\n';
      } else {
        for (var i = 0; i < Math.min(r.matches.length, 10); i++) {
          var hit = r.matches[i];
          md += '- **#' + (i + 1) + '** @' + hit.index + ': `' + hit.value + '`' +
            (hit.groups.length ? ' · gruppi: `' + JSON.stringify(hit.groups) + '`' : '') + '\n';
        }
      }
      return {
        kind: 'regex_test',
        answer: md,
        suggest: ['bash-scripting-le-basi-che-servono'],
        label: 'Regex · ' + r.matches.length + ' match'
      };
    }
  });

  FT.auditBash = auditBash;
  FT.inspectCaaMtaSts = inspectCaaMtaSts;
  FT.testRegex = testRegex;
  FT.hasRedosRisk = hasRedosRisk;
})(typeof self !== 'undefined' ? self : this);
