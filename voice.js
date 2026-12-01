/* @fabgpt-provenance | Fabrizio Salmi | https://chat.fabriziosalmi.com/ | https://github.com/fabriziosalmi/fabgpt-faq | file:voice.js | fp:cd668d0027950fdc */
/* FabGPT-FAQ - Deterministic Voice Input Adapter (voice.js / FabVoice).
 * Audio -> browser ASR (SpeechRecognition) -> sampei-derived filters -> technical normalization -> text input.
 * Zero external dependencies, zero TTS, zero audio sent to FabGPT servers.
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.FabVoice = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  // Stock phrases ASR engines hallucinate on silence or hesitation (ported from sampei/stt.py).
  var HALLUCINATIONS = new Set([
    'thank you',
    'thank you very much',
    'thanks',
    'thank you for watching',
    'thanks for watching',
    'grazie per la visione',
    'sottotitoli',
    'sottotitoli creati dalla comunita'
  ]);

  var FOREIGN_MARKS = /[\u00a1\u00bf]/; // inverted exclamation/question marks

  function wordsOnly(s) {
    return (String(s || '').toLowerCase().match(/[a-z0-9\u00c0-\u024f]+/g) || []).join(' ');
  }

  function isHallucination(text) {
    var w = wordsOnly(text);
    if (!w) return true;
    return HALLUCINATIONS.has(w);
  }

  // True when transcript contains non-Latin scripts or spurious inverted punctuation (ported from sampei/stt.py).
  function isForeignScript(text) {
    var s = String(text || '');
    if (FOREIGN_MARKS.test(s)) return true;
    for (var i = 0; i < s.length; i++) {
      var code = s.charCodeAt(i);
      if (code > 0x024f) {
        var ch = s.charAt(i);
        var isLatinExt = (code >= 0x02b0 && code <= 0x02ff) || (code >= 0x1e00 && code <= 0x1eff);
        if (!isLatinExt && /\p{L}/u.test(ch)) return true;
      }
    }
    return false;
  }

  // Deterministic technical ASR post-processor (IT + EN acronyms, CIDR, ports).
  var TECH_FIXES = [
    [/\b(?:uaf|waff|guaf)\b/gi, 'WAF'],
    [/\bcert\s*mate\b/gi, 'CertMate'],
    [/\bcaddy\s+(?:uaf|waf)\b/gi, 'caddy-waf'],
    [/\b(?:caddi|cadi)\b/gi, 'Caddy'],
    [/\b(?:prossmox|prosmox|prox\s*mox)\b/gi, 'Proxmox'],
    [/\b(?:emme\s+tls|m\s+tls)\b/gi, 'mTLS'],
    [/\b(?:s\s+s\s+h|esse\s+esse\s+acca)\b/gi, 'SSH'],
    [/\b(?:d\s+n\s+s|di\s+enne\s+esse)\b/gi, 'DNS'],
    [/\b(?:z\s+f\s+s|zeta\s+effe\s+esse)\b/gi, 'ZFS'],
    [/\b(?:a\s*i\s+d\s*l\s*p|ai\s+dlp)\b/gi, 'aidlp'],
    [/\b(?:l\s+l\s+m\s+proxy)\b/gi, 'llmproxy'],
    [/\b(?:l\s*x\s*c)\b/gi, 'LXC'],
    [/\b(?:c\s*i\s*d\s*r)\b/gi, 'CIDR'],
    [/\b(?:j\s*w\s*t)\b/gi, 'JWT'],
    [/\b(?:c\s*s\s*p)\b/gi, 'CSP'],
    [/\b(?:s\s*p\s*f)\b/gi, 'SPF'],
    [/\b(?:d\s*m\s*a\s*r\s*c)\b/gi, 'DMARC'],
    [/\b(?:t\s*l\s*s)\b/gi, 'TLS'],
    [/\b(?:s\s*s\s*l)\b/gi, 'SSL'],
    [/\b(?:v\s*p\s*n)\b/gi, 'VPN']
  ];

  function normalizeVoice(raw) {
    var s = String(raw || '').trim();
    if (!s) return '';
    // Spoken IPv4 dot & CIDR slash ("10 punto 0 punto 0 punto 0 barra 22" -> "10.0.0.0/22")
    s = s.replace(/(\d+)\s+(?:punto|dot)\s+(?=\d)/gi, '$1.');
    s = s.replace(/(\d+)\s+(?:punto|dot)\s+(?=\d)/gi, '$1.');
    s = s.replace(/(\d+)\s+(?:punto|dot)\s+(?=\d)/gi, '$1.');
    s = s.replace(/(\d)\s+(?:barra|slash)\s+(\d{1,2})\b/gi, '$1/$2');
    for (var i = 0; i < TECH_FIXES.length; i++) {
      s = s.replace(TECH_FIXES[i][0], TECH_FIXES[i][1]);
    }
    return s.replace(/\s+/g, ' ').trim();
  }

  function clean(raw) {
    var s = String(raw || '').trim();
    if (!s) return '';
    if (isForeignScript(s) || isHallucination(s)) return '';
    return normalizeVoice(s);
  }

  function isSupported() {
    if (typeof window === 'undefined') return false;
    return !!(window.SpeechRecognition || window.webkitSpeechRecognition);
  }

  function attach(cfg) {
    if (!cfg || !cfg.button || !cfg.input || !isSupported()) return null;
    var btn = cfg.button;
    var inp = cfg.input;
    var onSubmit = cfg.onSubmit || function () {};
    var getLang = cfg.getLang || function () { return 'it'; };
    var SR = window.SpeechRecognition || window.webkitSpeechRecognition;

    btn.hidden = false;
    var rec = null;
    var active = false;
    var cancelled = false;
    var latestTranscript = '';

    function setListening(on) {
      active = on;
      btn.classList.toggle('is-listening', on);
      btn.setAttribute('aria-pressed', on ? 'true' : 'false');
      var isEn = getLang() === 'en';
      btn.setAttribute('title', on
        ? (isEn ? 'Listening... click or press Esc to cancel' : 'In ascolto... clicca o premi Esc per annullare')
        : (isEn ? 'Voice input: transcribed by your browser, which may send the audio to its vendor. FabGPT-FAQ receives nothing.' : 'Dettatura vocale: trascrive il browser, che in alcuni casi invia l\'audio al produttore. FabGPT-FAQ non riceve nulla.'));
    }

    function stop(cancel) {
      cancelled = !!cancel;
      if (rec) {
        try { if (cancel && rec.abort) rec.abort(); else rec.stop(); } catch (_) {}
      }
      setListening(false);
    }

    function start() {
      if (active) { stop(true); return; }
      cancelled = false;
      latestTranscript = '';
      rec = new SR();
      rec.lang = getLang() === 'en' ? 'en-US' : 'it-IT';
      rec.interimResults = true;
      rec.continuous = false;
      rec.maxAlternatives = 1;

      rec.onstart = function () { setListening(true); };
      rec.onerror = function () { setListening(false); };
      rec.onresult = function (ev) {
        if (cancelled || !ev || !ev.results) return;
        var interim = '';
        var finalText = '';
        for (var i = 0; i < ev.results.length; i++) {
          var r = ev.results[i];
          var txt = (r && r[0] && r[0].transcript) ? r[0].transcript : '';
          if (r.isFinal) finalText += txt + ' ';
          else interim += txt + ' ';
        }
        var raw = (finalText || interim).trim();
        var cleaned = clean(raw);
        if (cleaned) {
          latestTranscript = cleaned;
          inp.value = cleaned;
          inp.dispatchEvent(new Event('input', { bubbles: true }));
        }
        if (finalText.trim()) {
          var ready = clean(finalText.trim());
          setListening(false);
          if (ready && !cancelled) {
            latestTranscript = '';
            onSubmit(ready);
          }
        }
      };
      rec.onend = function () {
        var pending = (!cancelled && active && latestTranscript) ? latestTranscript : '';
        setListening(false);
        if (pending) {
          latestTranscript = '';
          onSubmit(pending);
        }
      };

      try { rec.start(); } catch (_) { setListening(false); }
    }

    btn.addEventListener('click', function () { start(); });
    document.addEventListener('keydown', function (e) {
      if (e.key === 'Escape' && active) {
        e.preventDefault();
        stop(true);
      }
    });
    setListening(false);
    return { start: start, stop: stop, isListening: function () { return active; } };
  }

  return {
    isHallucination: isHallucination,
    isForeignScript: isForeignScript,
    normalizeVoice: normalizeVoice,
    clean: clean,
    isSupported: isSupported,
    attach: attach
  };
});

/* @fabgpt-provenance-end | file:voice.js | fp:cd668d0027950fdc | https://chat.fabriziosalmi.com/ */
