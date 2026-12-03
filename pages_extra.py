"""Extra static surfaces for FabGPT-FAQ:
- /diagnostica/ : 5 interactive client-side troubleshooting decision trees
- /widget/      : self-service Shadow DOM embeddable widget builder
- /feed.xml     : RSS 2.0 feed for readers and social automation
"""
import html
import json
from email.utils import format_datetime
from datetime import datetime, timezone
from pathlib import Path

ROOT = Path(__file__).parent


def build_diagnostics(site: str, path_head, close_page) -> list:
    out_dir = ROOT / "diagnostica"
    out_dir.mkdir(exist_ok=True)
    title = "Diagnostica guidata interattiva"
    desc = (
        "5 alberi decisionali cliccabili per isolare in pochi secondi 502 Bad Gateway, "
        "VM Proxmox che non parte, email in spam, certificati TLS invalidi e container OOMKilled."
    )
    jsonld = [
        {"@context": "https://schema.org", "@type": "WebApplication", "name": title,
         "url": f"{site}/diagnostica/", "applicationCategory": "DeveloperApplication",
         "operatingSystem": "Any (browser)", "description": desc},
        {"@context": "https://schema.org", "@type": "BreadcrumbList", "itemListElement": [
            {"@type": "ListItem", "position": 1, "name": "FabGPT-FAQ", "item": f"{site}/"},
            {"@type": "ListItem", "position": 2, "name": "Diagnostica", "item": f"{site}/diagnostica/"},
        ]},
    ]
    page = path_head(
        title=html.escape(title),
        description=html.escape(desc),
        canonical=f"{site}/diagnostica/",
        site=site,
        base="../",
        jsonld=json.dumps(jsonld, ensure_ascii=False),
    )
    page += """<nav class="crumbs" aria-label="Percorso"><a href="../">FabGPT-FAQ</a> › <span>Diagnostica</span></nav>
<h1>Diagnostica guidata interattiva</h1>
<p class="intro">Scegli il sintomo e rispondi a 2 o 3 domande binarie: ottieni la causa probabile, il comando di verifica e il runbook completo. Tutto gira in locale nel browser.</p>
<div class="tool-ex" id="diag-tabs" role="tablist" style="margin-bottom:14px">
  <button type="button" class="ex" data-tree="502">502 Bad Gateway</button>
  <button type="button" class="ex" data-tree="pve">VM Proxmox non parte</button>
  <button type="button" class="ex" data-tree="mail">Email finisce in spam</button>
  <button type="button" class="ex" data-tree="tls">Certificato TLS invalido</button>
  <button type="button" class="ex" data-tree="oom">Container OOMKilled</button>
</div>
<div id="diag-box" class="tool-box" aria-live="polite"></div>
<script>
(function () {
  var TREES = {
    "502": {
      title: "502 Bad Gateway",
      start: "q1",
      nodes: {
        q1: { q: "Il servizio backend risponde direttamente in locale sull'host (curl localhost)?", yes: "q2", no: "r_down" },
        q2: { q: "Nei log del reverse proxy (Nginx/Caddy/Cloudflare) vedi errori TLS o handshake verso l'upstream?", yes: "r_tls", no: "r_timeout" },
        r_down: { cause: "Il processo backend e fermo, crashato o ascolta su un'altra porta/socket.", cmd: "systemctl status <servizio> && ss -tlnp", link: "../q/errore-502-bad-gateway/", label: "Runbook 502 Bad Gateway" },
        r_tls: { cause: "Mismatch TLS tra reverse proxy e origin (es. Cloudflare Full Strict con certificato scaduto o self-signed).", cmd: "openssl s_client -connect <origin>:443 -servername <dominio>", link: "../q/errore-502-bad-gateway/", label: "Runbook 502 e SSL origin" },
        r_timeout: { cause: "Il backend e vivo ma saturo o lento (upstream timeout, pool connessioni DB esaurito o backlog pieno).", cmd: "journalctl -u nginx -n 50 && ss -s", link: "../q/kernel-sysctl-somaxconn-backlog/", label: "Tuning backlog e timeout" }
      }
    },
    "pve": {
      title: "VM Proxmox non parte",
      start: "q1",
      nodes: {
        q1: { q: "Il cluster ha il quorum attivo (pvecm status mostra Quorate: Yes)?", yes: "q2", no: "r_quorum" },
        q2: { q: "Lo storage del disco VM ha spazio libero e il dataset ZFS/LVM e montato?", yes: "r_cfg", no: "r_disk" },
        r_quorum: { cause: "Quorum perso nel cluster Proxmox: il nodo blocca l'avvio VM per evitare split-brain.", cmd: "pvecm status", link: "../q/nodo-proxmox-quorum-perso/", label: "Ripristinare il quorum" },
        r_disk: { cause: "Storage pieno al 100% o volume non raggiungibile: QEMU fallisce l'apertura del disco.", cmd: "pvesm status && zpool list && df -h", link: "../q/storage-pieno-proxmox/", label: "Liberare spazio senza disastri" },
        r_cfg: { cause: "Errore di configurazione hardware (ISO montata inesistente, PCI passthrough occupato o RAM insufficiente).", cmd: "qm start <VMID> && journalctl -u pvedaemon -n 30", link: "../q/vm-non-parte-proxmox/", label: "Checklist VM non parte" }
      }
    },
    "mail": {
      title: "Email finisce in spam",
      start: "q1",
      nodes: {
        q1: { q: "I record SPF, DKIM e DMARC risultano tutti PASS negli header del messaggio ricevuto?", yes: "q2", no: "r_auth" },
        q2: { q: "L'IP del server mail ha un reverse DNS (PTR) coerente con l'hostname HELO?", yes: "r_rep", no: "r_ptr" },
        r_auth: { cause: "Autenticazione email incompleta o disallineata (SPF con troppi lookup >10, chiave DKIM spezzata o DMARC assente).", cmd: "dig TXT <dominio> +short && dig TXT _dmarc.<dominio> +short", link: "../q/dmarc-senza-rompere-la-posta/", label: "Guida SPF, DKIM e DMARC" },
        r_ptr: { cause: "Manca il Forward-Confirmed reverse DNS (PTR): Gmail e Outlook penalizzano subito l'IP.", cmd: "dig -x <IP_MAIL> +short", link: "../q/ptr-rdns-configurazione-mail/", label: "Configurare reverse DNS (PTR)" },
        r_rep: { cause: "IP in blocklist RBL o scarsa reputazione/warm-up del dominio mittente.", cmd: "dig +short <IP_INVERTITO>.zen.spamhaus.org", link: "../q/email-finiscono-in-spam/", label: "Checklist deliverability email" }
      }
    },
    "tls": {
      title: "Certificato TLS invalido",
      start: "q1",
      nodes: {
        q1: { q: "Il certificato servito dal server e scaduto (notAfter passato)?", yes: "r_exp", no: "q2" },
        q2: { q: "Il dominio richiesto coincide con i SAN del certificato e la catena intermedia e completa?", yes: "r_time", no: "r_chain" },
        r_exp: { cause: "Rinnovo ACME fallito (porta 80/DNS-01 bloccata o reload del proxy non eseguito dopo il rinnovo).", cmd: "echo | openssl s_client -connect <host>:443 -servername <host> 2>/dev/null | openssl x509 -noout -dates -subject", link: "../q/certificato-tls-scaduto-cosa-fare/", label: "Certificato scaduto: cosa fare" },
        r_chain: { cause: "Hostname mancante nei SAN oppure manca il certificato intermedio (fullchain.pem non usato).", cmd: "openssl s_client -connect <host>:443 -servername <host> -showcerts", link: "../q/errore-cert-authority-invalid/", label: "Risolvere ERR_CERT_AUTHORITY_INVALID" },
        r_time: { cause: "Orologio di sistema disallineato (NTP fermo) o intercettazione proxy aziendale con CA non fidata.", cmd: "timedatectl status", link: "../q/cos-e-certmate-gestione-certificati-tls/", label: "Gestione TLS con CertMate" }
      }
    },
    "oom": {
      title: "Container OOMKilled (Exit 137)",
      start: "q1",
      nodes: {
        q1: { q: "Il container gira con un limite memoria esplicito (limits.memory / mem_limit) troppo basso rispetto al picco reale?", yes: "r_limit", no: "r_host" },
        r_limit: { cause: "Il cgroup ha terminato il processo al superamento di limits.memory (Exit Code 137).", cmd: "docker inspect <ctr> --format '{{.State.OOMKilled}} {{.State.ExitCode}}' || kubectl describe pod <pod>", link: "../q/kubernetes-debug-crashloopbackoff-oomkilled-imagepull/", label: "Debug OOMKilled e CrashLoopBackOff" },
        r_host: { cause: "Pressione memoria globale sull'host Linux: l'OOM killer del kernel ha abbattuto il processo piu pesante.", cmd: "dmesg -T | grep -i -E 'oom|killed process' | tail -n 15", link: "../q/oom-killer-ha-ucciso-un-processo/", label: "Perché scatta l'OOM killer" }
      }
    }
  };
  var box = document.getElementById('diag-box');
  var tabs = document.getElementById('diag-tabs');
  var curTree = '502';
  var curNode = 'q1';
  var hist = [];

  function esc(s) { return String(s).replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;'); }

  function render() {
    var t = TREES[curTree];
    var nd = t.nodes[curNode];
    tabs.querySelectorAll('button').forEach(function (b) {
      b.style.borderColor = b.getAttribute('data-tree') === curTree ? 'var(--accent)' : '';
      b.style.color = b.getAttribute('data-tree') === curTree ? 'var(--accent)' : '';
    });
    if (nd.q) {
      box.innerHTML =
        '<p style="font-size:12px;text-transform:uppercase;letter-spacing:.05em;color:var(--accent);font-weight:700;margin:0 0 6px">' + esc(t.title) + ' · Step ' + (hist.length + 1) + '</p>' +
        '<p style="font-size:16px;font-weight:600;margin:0 0 14px">' + esc(nd.q) + '</p>' +
        '<div style="display:flex;gap:8px;flex-wrap:wrap">' +
        '<button type="button" class="ask" style="margin:0" id="dg-yes">Si</button>' +
        '<button type="button" class="copy-qa-btn" id="dg-no">No</button>' +
        (hist.length ? '<button type="button" class="copy-qa-btn" id="dg-back">← Indietro</button>' : '') +
        '</div>';
      document.getElementById('dg-yes').onclick = function () { hist.push(curNode); curNode = nd.yes; render(); };
      document.getElementById('dg-no').onclick = function () { hist.push(curNode); curNode = nd.no; render(); };
      var bk = document.getElementById('dg-back');
      if (bk) bk.onclick = function () { curNode = hist.pop(); render(); };
    } else {
      box.innerHTML =
        '<p style="font-size:12px;text-transform:uppercase;letter-spacing:.05em;color:var(--accent);font-weight:700;margin:0 0 6px">Diagnosi probabile · ' + esc(t.title) + '</p>' +
        '<p style="font-size:15px;margin:0 0 12px">' + esc(nd.cause) + '</p>' +
        '<p style="font-size:12.5px;color:var(--text-dim);margin:0 0 4px">Comando di verifica immediata:</p>' +
        '<pre><code>' + esc(nd.cmd) + '</code></pre>' +
        '<div style="display:flex;gap:10px;flex-wrap:wrap;align-items:center;margin-top:14px">' +
        '<a class="ask" style="margin:0" href="' + esc(nd.link) + '">' + esc(nd.label) + ' →</a>' +
        '<button type="button" class="copy-qa-btn" id="dg-reset">Ricomincia</button>' +
        '</div>';
      document.getElementById('dg-reset').onclick = function () { hist = []; curNode = t.start; render(); };
    }
  }

  tabs.addEventListener('click', function (e) {
    var b = e.target.closest('button[data-tree]');
    if (!b) return;
    curTree = b.getAttribute('data-tree');
    curNode = TREES[curTree].start;
    hist = [];
    render();
  });
  render();
})();
</script>
"""
    page += close_page("../")
    (out_dir / "index.html").write_text(page, encoding="utf-8")
    return [f"{site}/diagnostica/"]


def build_widget_builder(site: str, path_head, close_page) -> list:
    import base64
    import hashlib
    out_dir = ROOT / "widget"
    out_dir.mkdir(exist_ok=True)

    def _sri(name: str) -> tuple[str, str]:
        raw = (ROOT / name).read_bytes()
        v = hashlib.sha256(raw).hexdigest()[:8]
        sri = base64.b64encode(hashlib.sha384(raw).digest()).decode("ascii")
        return v, sri

    v_tools, sri_tools = _sri("tools.js")
    v_engine, sri_engine = _sri("engine.js")
    v_widget, sri_widget = _sri("fabgpt-assistant.js")
    title = "Embed Widget Builder (Shadow DOM)"
    desc = (
        "Integra una FAQ deterministica, che non genera testo mentre leggi, in qualsiasi sito o SaaS "
        "con un singolo tag script isolato in Shadow DOM. Zero dipendenze, open source."
    )
    jsonld = [
        {"@context": "https://schema.org", "@type": "SoftwareApplication", "name": "FabGPT-FAQ Embed Widget",
         "url": f"{site}/widget/", "applicationCategory": "DeveloperApplication",
         "operatingSystem": "Any (browser)", "description": desc,
         "offers": {"@type": "Offer", "price": "0", "priceCurrency": "EUR"}},
        {"@context": "https://schema.org", "@type": "BreadcrumbList", "itemListElement": [
            {"@type": "ListItem", "position": 1, "name": "FabGPT-FAQ", "item": f"{site}/"},
            {"@type": "ListItem", "position": 2, "name": "Widget", "item": f"{site}/widget/"},
        ]},
    ]
    page = path_head(
        title=html.escape(title),
        description=html.escape(desc),
        canonical=f"{site}/widget/",
        site=site,
        base="../",
        jsonld=json.dumps(jsonld, ensure_ascii=False),
    )
    page += f"""<nav class="crumbs" aria-label="Percorso"><a href="../">FabGPT-FAQ</a> › <span>Widget Builder</span></nav>
<h1>Embed Widget Builder (Shadow DOM)</h1>
<p class="intro">Incorpora l'assistente deterministico e air-gapped di FabGPT-FAQ in qualsiasi app o documentazione con il Web Component Shadow DOM <code>&lt;fabgpt-assistant&gt;</code> (oppure via iframe su <a href="../embed/"><code>/embed/</code></a>). Zero dipendenze, zero conflitti CSS, zero chiamate LLM.</p>
<div style="margin:18px 0 22px">
  <fabgpt-assistant id="wb-live" base="../" skin="paper" lang="it" title="FabGPT · Live Shadow DOM SDK"></fabgpt-assistant>
</div>
<div class="tool-box">
  <div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(160px,1fr));gap:10px;margin-bottom:12px">
    <label style="font-size:12.5px;color:var(--text-dim)">Titolo<br><input id="wb-title" type="text" value="FabGPT Assistant" style="margin-top:4px"></label>
    <label style="font-size:12.5px;color:var(--text-dim)">Skin<br><select id="wb-skin" style="margin-top:4px;width:100%"><option value="paper" selected>paper</option><option value="obsidian">obsidian</option><option value="eink">eink</option></select></label>
    <label style="font-size:12.5px;color:var(--text-dim)">Lingua<br><select id="wb-lang" style="margin-top:4px;width:100%"><option value="it" selected>it</option><option value="en">en</option></select></label>
    <label style="font-size:12.5px;color:var(--text-dim)">Plugin<br><input id="wb-plugins" type="text" value="all" style="margin-top:4px"></label>
  </div>
  <pre><code id="wb-code"></code></pre>
  <div style="display:flex;gap:10px;flex-wrap:wrap;margin-top:10px">
    <button type="button" class="ask" style="margin:0" id="wb-copy">Copia snippet HTML</button>
    <a class="copy-qa-btn" href="../embed/">Apri /embed/ iframe ↗</a>
    <a class="copy-qa-btn" href="https://github.com/fabriziosalmi/fabgpt-faq" target="_blank" rel="noopener">GitHub ↗</a>
  </div>
</div>
<script src="../tools.js"></script>
<script src="../engine.js"></script>
<script src="../fabgpt-assistant.js"></script>
<script>
(function () {{
  var tEl = document.getElementById('wb-title');
  var sEl = document.getElementById('wb-skin');
  var lEl = document.getElementById('wb-lang');
  var pEl = document.getElementById('wb-plugins');
  var live = document.getElementById('wb-live');
  var codeEl = document.getElementById('wb-code');
  var copyBtn = document.getElementById('wb-copy');
  function escAttr(s) {{ return String(s).replace(/&/g,'&amp;').replace(/"/g,'&quot;').replace(/</g,'&lt;'); }}
  function update() {{
    var title = tEl.value.trim() || 'FabGPT';
    var skin = sEl.value;
    var lang = lEl.value;
    var plugins = pEl.value.trim() || 'all';
    if (live) {{
      live.setAttribute('title', title);
      live.setAttribute('skin', skin);
      live.setAttribute('lang', lang);
      live.setAttribute('plugins', plugins);
    }}
    var snippet =
      '<script src="{site}/tools.js?v={v_tools}" integrity="sha384-{sri_tools}" crossorigin="anonymous"><\\/script>\\n' +
      '<script src="{site}/engine.js?v={v_engine}" integrity="sha384-{sri_engine}" crossorigin="anonymous"><\\/script>\\n' +
      '<script src="{site}/fabgpt-assistant.js?v={v_widget}" integrity="sha384-{sri_widget}" crossorigin="anonymous"><\\/script>\\n' +
      '<fabgpt-assistant base="{site}/"\\n' +
      '  title="' + escAttr(title) + '"\\n' +
      '  skin="' + escAttr(skin) + '"\\n' +
      '  lang="' + escAttr(lang) + '"\\n' +
      '  plugins="' + escAttr(plugins) + '"></fabgpt-assistant>';
    codeEl.textContent = snippet;
  }}
  [tEl, sEl, lEl, pEl].forEach(function (el) {{ el.addEventListener('input', update); el.addEventListener('change', update); }});
  copyBtn.addEventListener('click', function () {{
    if (navigator.clipboard) {{
      navigator.clipboard.writeText(codeEl.textContent).then(function () {{
        copyBtn.textContent = 'Snippet copiato!';
        setTimeout(function () {{ copyBtn.textContent = 'Copia snippet HTML'; }}, 1500);
      }});
    }}
  }});
  update();
}})();
</script>
"""
    page += close_page("../")
    (out_dir / "index.html").write_text(page, encoding="utf-8")
    return [f"{site}/widget/"]


def build_feed(site: str, entries: list, md_to_plain) -> None:
    """Generate /feed.xml (RSS 2.0) with the latest 40 Q&A entries."""
    pub = format_datetime(datetime(2026, 11, 28, 12, 0, tzinfo=timezone.utc))
    recent = list(reversed(entries[-40:]))
    items = []
    for e in recent:
        link = f"{site}/q/{e['slug']}/"
        desc = html.escape(md_to_plain(e["answers"][0])[:320])
        items.append(
            "  <item>\n"
            f"    <title>{html.escape(e['question'])}</title>\n"
            f"    <link>{link}</link>\n"
            f"    <guid isPermaLink=\"true\">{link}</guid>\n"
            f"    <description>{desc}</description>\n"
            "  </item>"
        )
    xml = (
        '<?xml version="1.0" encoding="UTF-8"?>\n'
        '<rss version="2.0" xmlns:atom="http://www.w3.org/2005/Atom">\n'
        "<channel>\n"
        "  <title>FabGPT-FAQ (chat.fabriziosalmi.com)</title>\n"
        f"  <link>{site}/</link>\n"
        f"  <atom:link href=\"{site}/feed.xml\" rel=\"self\" type=\"application/rss+xml\"/>\n"
        "  <description>Risposte tecniche curate su Cybersecurity, AI, Proxmox, Cloudflare, PostgreSQL, Kubernetes e Observability. Nessun testo generato.</description>\n"
        "  <language>it-IT</language>\n"
        f"  <lastBuildDate>{pub}</lastBuildDate>\n"
        + "\n".join(items)
        + "\n</channel>\n</rss>\n"
    )
    (ROOT / "feed.xml").write_text(xml, encoding="utf-8")
