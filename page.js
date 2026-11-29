/* @fabgpt-provenance | Fabrizio Salmi | https://chat.fabriziosalmi.com/ | https://github.com/fabriziosalmi/fabgpt-faq | file:page.js | fp:c41306de35c10993 */
/* FabGPT-FAQ: shared interaction handlers for static /q/ pages (copy code, Q&A, SVG). */
(() => {
  'use strict';

  document.addEventListener('click', (e) => {
    const expBtn = e.target.closest('.code-expand-btn');
    if (expBtn) {
      const block = expBtn.closest('.code-block');
      if (block) {
        const clamped = block.classList.toggle('is-clamped');
        const extra = expBtn.getAttribute('data-extra') || '';
        expBtn.setAttribute('aria-expanded', clamped ? 'false' : 'true');
        expBtn.textContent = clamped ? 'Espandi (+' + extra + ' righe)' : 'Comprimi';
      }
      return;
    }

    const copyCodeBtn = e.target.closest('.copy-code-btn');
    if (copyCodeBtn) {
      const block = copyCodeBtn.closest('.code-block');
      const code = block && block.querySelector('code') ? block.querySelector('code').textContent : '';
      if (code && navigator.clipboard) {
        navigator.clipboard.writeText(code).then(() => {
          if (navigator.vibrate) navigator.vibrate(12);
          const isEnUi = (document.documentElement.dataset.lang || document.documentElement.lang || '').startsWith('en');
          copyCodeBtn.classList.add('copied');
          copyCodeBtn.setAttribute('data-tip', isEnUi ? 'Copied!' : 'Copiato!');
          setTimeout(() => {
            copyCodeBtn.classList.remove('copied');
            copyCodeBtn.setAttribute('data-tip', isEnUi ? 'Copy code to clipboard' : 'Copia codice');
          }, 1500);
        });
      }
      return;
    }

    const copyDiagBtn = e.target.closest('.copy-diagram-btn');
    if (copyDiagBtn) {
      e.stopPropagation();
      const fig = copyDiagBtn.closest('.diagram');
      const svg = fig ? fig.querySelector('svg:not(.copy-diagram-btn svg)') : null;
      if (svg && navigator.clipboard) {
        navigator.clipboard.writeText(svg.outerHTML).then(() => {
          copyDiagBtn.classList.add('copied');
          const sp = copyDiagBtn.querySelector('span');
          if (sp) sp.textContent = 'Copiato!';
          setTimeout(() => {
            copyDiagBtn.classList.remove('copied');
            if (sp) sp.textContent = 'SVG';
          }, 1500);
        });
      }
      return;
    }

    const c = e.target.closest('code:not(pre code)');
    if (c && navigator.clipboard) {
      navigator.clipboard.writeText(c.textContent).then(() => {
        c.classList.add('copied');
        setTimeout(() => c.classList.remove('copied'), 900);
      });
    }
  });

  const copyPageBtn = document.getElementById('copy-page-btn');
  if (copyPageBtn) {
    copyPageBtn.addEventListener('click', () => {
      const q = (document.getElementById('page-question')?.innerText || '').trim();
      const a = (document.getElementById('page-answer')?.innerText || '').trim();
      const formatted = 'Q: ' + q + '\n\nA:\n' + a;
      if (navigator.clipboard) {
        navigator.clipboard.writeText(formatted).then(() => {
          copyPageBtn.classList.add('copied');
          const sp = copyPageBtn.querySelector('span');
          if (sp) sp.textContent = 'Copiato!';
          setTimeout(() => {
            copyPageBtn.classList.remove('copied');
            if (sp) sp.textContent = 'Copia Q&A';
          }, 1500);
        });
      }
    });
  }
  const copyLinkBtn = document.getElementById('copy-link-btn');
  if (copyLinkBtn) {
    copyLinkBtn.addEventListener('click', () => {
      const url = document.querySelector('link[rel="canonical"]')?.href || window.location.href;
      if (navigator.clipboard) {
        navigator.clipboard.writeText(url).then(() => {
          copyLinkBtn.classList.add('copied');
          const sp = copyLinkBtn.querySelector('span');
          if (sp) sp.textContent = 'Link copiato!';
          setTimeout(() => {
            copyLinkBtn.classList.remove('copied');
            if (sp) sp.textContent = 'Copia link';
          }, 1500);
        });
      }
    });
  }
})();

/* @fabgpt-provenance-end | file:page.js | fp:c41306de35c10993 | https://chat.fabriziosalmi.com/ */
