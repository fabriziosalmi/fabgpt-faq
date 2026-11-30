/* FabGPT-FAQ - Deterministic Install Recipe Resolver (tools_src/50-install.js).
 * Zero external dependencies, 100% offline, zero SEO doorway pages:
 *  - Curated CLI & infrastructure packages (apt, brew, apk, official + verify)
 *  - Fabrizio Salmi OSS apps (verified Homebrew taps, Docker, xcaddy, uv)
 */
(function (root) {
  'use strict';
  var FT = (typeof module === 'object' && module.exports) ? module.exports : root.FabTools;
  if (!FT || typeof FT.register !== 'function') return;

  var INSTALL_RECIPES = {
    mysql: {
      name: 'MySQL / MariaDB',
      aliases: ['mariadb'],
      apt: 'sudo apt update && sudo apt install -y mariadb-server',
      brew: 'brew install mysql',
      apk: 'apk add mariadb mariadb-client',
      verify: 'mariadb --version || mysql --version',
      note_it: 'Su Debian 12+ il pacchetto standard nei repo ufficiali e MariaDB (`mariadb-server`). Per Oracle MySQL usa il repo APT ufficiale MySQL o Docker (`mysql:8.4`).',
      note_en: 'On Debian 12+, the default distribution package is MariaDB (`mariadb-server`). For Oracle MySQL, use the official MySQL APT repo or Docker (`mysql:8.4`).',
      suggest: ['mysql-innodb-buffer-pool-redo-log-tuning', 'backup-consistenti-di-database']
    },
    postgres: {
      name: 'PostgreSQL',
      aliases: ['postgresql', 'pg'],
      apt: 'sudo apt update && sudo apt install -y postgresql postgresql-client',
      brew: 'brew install postgresql@17',
      apk: 'apk add postgresql17 postgresql17-client',
      verify: 'psql --version && pg_isready',
      note_it: 'Su Linux il servizio `postgresql` parte subito dopo `apt install`. Accedi con `sudo -u postgres psql`.',
      note_en: 'On Linux, `postgresql` starts right after `apt install`. Connect with `sudo -u postgres psql`.',
      suggest: ['postgresql-vs-mysql-mariadb', 'postgresql-tuning-shared-buffers-work-mem']
    },
    docker: {
      name: 'Docker Engine + Compose v2',
      aliases: ['docker-compose', 'dockerd'],
      apt: 'sudo apt update && sudo apt install -y ca-certificates curl && curl -fsSL https://get.docker.com | sh',
      brew: 'brew install --cask orbstack  # o docker-desktop',
      apk: 'apk add docker docker-cli-compose && rc-update add docker default',
      verify: 'docker --version && docker compose version',
      note_it: 'Per usare `docker` senza `sudo`: `sudo usermod -aG docker $USER` e riapri la sessione.',
      note_en: 'To run `docker` without `sudo`: `sudo usermod -aG docker $USER` and re-login.',
      suggest: ['cos-e-docker', 'cos-e-docker-compose']
    },
    podman: {
      name: 'Podman (rootless OCI)',
      apt: 'sudo apt update && sudo apt install -y podman',
      brew: 'brew install podman && podman machine init && podman machine start',
      apk: 'apk add podman',
      verify: 'podman --version && podman info --format "{{.Host.Security.Rootless}}"',
      suggest: ['podman-vs-docker-rootless', 'podman-quadlet-systemd-container-nativi']
    },
    k3s: {
      name: 'k3s (Lightweight Kubernetes)',
      official: 'curl -sfL https://get.k3s.io | sh -',
      verify: 'sudo k3s kubectl get nodes',
      note_it: 'In produzione scarica e ispeziona lo script prima di eseguirlo (`curl -sfLo install.sh https://get.k3s.io`). Kubeconfig in `/etc/rancher/k3s/k3s.yaml`.',
      note_en: 'In production, download and inspect the installer before piping (`curl -sfLo install.sh https://get.k3s.io`). Kubeconfig lives at `/etc/rancher/k3s/k3s.yaml`.',
      suggest: ['cos-e-k3s', 'k3s-vs-microk8s-kubernetes-leggero']
    },
    aws: {
      name: 'AWS CLI v2',
      aliases: ['awscli', 'aws-cli'],
      brew: 'brew install awscli',
      official: 'curl -fsSL "https://awscli.amazonaws.com/awscli-exe-linux-x86_64.zip" -o awscliv2.zip && unzip -q awscliv2.zip && sudo ./aws/install',
      verify: 'aws --version',
      note_it: 'Su ARM64 Linux sostituisci `x86_64` con `aarch64`. Configura con `aws configure sso` o `aws configure`.',
      note_en: 'On Linux ARM64 replace `x86_64` with `aarch64`. Configure with `aws configure sso` or `aws configure`.',
      suggest: ['aws-o-azure-quale-imparare-prima', 'github-actions-oidc-keyless-aws-gcp']
    },
    cloudflared: {
      name: 'cloudflared (Cloudflare Tunnel)',
      aliases: ['cloudflare-tunnel', 'cf-tunnel'],
      brew: 'brew install cloudflared',
      official: 'curl -fsSL https://github.com/cloudflare/cloudflared/releases/latest/download/cloudflared-linux-amd64.deb -o cloudflared.deb && sudo dpkg -i cloudflared.deb',
      verify: 'cloudflared --version',
      note_it: 'Su ARM64 usa `cloudflared-linux-arm64.deb`. Collega il tunnel con `sudo cloudflared service install <TOKEN>`.',
      note_en: 'On ARM64 use `cloudflared-linux-arm64.deb`. Register the service with `sudo cloudflared service install <TOKEN>`.',
      suggest: ['cos-e-cloudflare-tunnel', 'esporre-servizi-senza-aprire-porte']
    },
    apt: {
      name: 'APT (Debian / Ubuntu)',
      apt: '# Gia preinstallato su Debian e Ubuntu. Aggiorna indici:\nsudo apt update && sudo apt upgrade -y',
      verify: 'apt --version && dpkg --version',
      suggest: ['apt-dnf-pacman-package-manager', 'apt-bloccato-e-aggiornamenti-automatici']
    },
    ffmpeg: {
      name: 'FFmpeg',
      apt: 'sudo apt update && sudo apt install -y ffmpeg',
      brew: 'brew install ffmpeg',
      apk: 'apk add ffmpeg',
      verify: 'ffmpeg -version',
      suggest: ['b2v-eternal-stream-rust-reed-solomon-ffmpeg-limiti']
    },
    curl: {
      name: 'cURL',
      apt: 'sudo apt update && sudo apt install -y curl ca-certificates',
      brew: 'brew install curl',
      apk: 'apk add curl ca-certificates',
      verify: 'curl --version',
      suggest: ['dns-non-risolve-triage']
    },
    nmap: {
      name: 'Nmap',
      apt: 'sudo apt update && sudo apt install -y nmap',
      brew: 'brew install nmap',
      apk: 'apk add nmap',
      verify: 'nmap --version',
      note_it: 'Alcune scansioni (`-sS`, `-O`) richiedono privilegi root (`sudo nmap`). Usa solo su reti autorizzate.',
      note_en: 'SYN/OS scans (`-sS`, `-O`) require root privileges (`sudo nmap`). Run only against authorized targets.',
      suggest: ['hardening-server-linux']
    },
    caddy: {
      name: 'Caddy Web Server',
      apt: 'sudo apt install -y debian-keyring debian-archive-keyring apt-transport-https curl && curl -1sLf "https://dl.cloudsmith.io/public/caddy/stable/gpg.key" | sudo gpg --dearmor -o /usr/share/keyrings/caddy-stable-archive-keyring.gpg && curl -1sLf "https://dl.cloudsmith.io/public/caddy/stable/debian.deb.txt" | sudo tee /etc/apt/sources.list.d/caddy-stable.list && sudo apt update && sudo apt install -y caddy',
      brew: 'brew install caddy',
      apk: 'apk add caddy',
      verify: 'caddy version',
      suggest: ['cos-e-caddy', 'caddyfile-minimo-per-servizi-docker']
    },
    nginx: {
      name: 'Nginx',
      apt: 'sudo apt update && sudo apt install -y nginx',
      brew: 'brew install nginx',
      apk: 'apk add nginx',
      verify: 'nginx -v && sudo nginx -t',
      suggest: ['cos-e-nginx']
    },
    wireguard: {
      name: 'WireGuard',
      aliases: ['wg'],
      apt: 'sudo apt update && sudo apt install -y wireguard wireguard-tools',
      brew: 'brew install wireguard-tools',
      apk: 'apk add wireguard-tools',
      verify: 'wg --version',
      suggest: ['wireguard-e-mesh-vpn', 'wireguard-o-openvpn']
    },
    tailscale: {
      name: 'Tailscale',
      brew: 'brew install --cask tailscale',
      official: 'curl -fsSL https://tailscale.com/install.sh | sh',
      verify: 'tailscale version && tailscale status',
      suggest: ['wireguard-e-mesh-vpn']
    },
    restic: {
      name: 'restic',
      apt: 'sudo apt update && sudo apt install -y restic',
      brew: 'brew install restic',
      apk: 'apk add restic',
      verify: 'restic version',
      suggest: ['backup-cifrati-restic-borg', 'backup-3-2-1']
    },
    rclone: {
      name: 'rclone',
      apt: 'sudo apt update && sudo apt install -y rclone',
      brew: 'brew install rclone',
      apk: 'apk add rclone',
      verify: 'rclone version',
      suggest: ['backup-su-nas-basta-o-serve-il-cloud']
    },
    jq: {
      name: 'jq',
      apt: 'sudo apt update && sudo apt install -y jq',
      brew: 'brew install jq',
      apk: 'apk add jq',
      verify: 'jq --version'
    },
    helm: {
      name: 'Helm',
      brew: 'brew install helm',
      official: 'curl -fsSL https://raw.githubusercontent.com/helm/helm/main/scripts/get-helm-3 | bash',
      apk: 'apk add helm',
      verify: 'helm version',
      suggest: ['cos-e-k3s']
    },
    kubectl: {
      name: 'kubectl',
      brew: 'brew install kubectl',
      official: 'curl -LO "https://dl.k8s.io/release/$(curl -Ls https://dl.k8s.io/release/stable.txt)/bin/linux/amd64/kubectl" && sudo install -o root -g root -m 0755 kubectl /usr/local/bin/kubectl',
      apk: 'apk add kubectl',
      verify: 'kubectl version --client',
      suggest: ['cos-e-k3s']
    },
    uv: {
      name: 'uv (Python package & env manager)',
      brew: 'brew install uv',
      official: 'curl -LsSf https://astral.sh/uv/install.sh | sh',
      verify: 'uv --version'
    },
    certbot: {
      name: 'Certbot (ACME client)',
      apt: 'sudo apt update && sudo apt install -y certbot',
      brew: 'brew install certbot',
      verify: 'certbot --version',
      suggest: ['come-funziona-lets-encrypt-acme', 'cos-e-certmate-gestione-certificati-tls']
    },
    openssl: {
      name: 'OpenSSL',
      apt: 'sudo apt update && sudo apt install -y openssl',
      brew: 'brew install openssl@3',
      apk: 'apk add openssl',
      verify: 'openssl version',
      suggest: ['certificato-tls-scaduto-cosa-fare']
    },
    ripgrep: {
      name: 'ripgrep (rg)',
      aliases: ['rg'],
      apt: 'sudo apt update && sudo apt install -y ripgrep',
      brew: 'brew install ripgrep',
      apk: 'apk add ripgrep',
      verify: 'rg --version'
    },
    mtr: {
      name: 'mtr',
      apt: 'sudo apt update && sudo apt install -y mtr-tiny',
      brew: 'brew install mtr',
      apk: 'apk add mtr',
      verify: 'mtr --version',
      suggest: ['dns-non-risolve-triage']
    },
    tcpdump: {
      name: 'tcpdump',
      apt: 'sudo apt update && sudo apt install -y tcpdump',
      apk: 'apk add tcpdump',
      verify: 'tcpdump --version'
    },
    sqlite: {
      name: 'SQLite 3',
      aliases: ['sqlite3'],
      apt: 'sudo apt update && sudo apt install -y sqlite3',
      brew: 'brew install sqlite',
      apk: 'apk add sqlite',
      verify: 'sqlite3 --version'
    },
    redis: {
      name: 'Redis',
      apt: 'sudo apt update && sudo apt install -y redis-server',
      brew: 'brew install redis',
      apk: 'apk add redis',
      verify: 'redis-server --version && redis-cli ping'
    },
    /* --- Fabrizio Salmi OSS Apps (Homebrew taps / Docker / xcaddy / uv) --- */
    certmate: {
      name: 'CertMate (fabriziosalmi/certmate)',
      aliases: ['certmate-cli'],
      brew: 'brew install fabriziosalmi/certmate/certmate-cli',
      official: 'git clone https://github.com/fabriziosalmi/certmate.git && cd certmate && docker compose up -d',
      verify: 'curl -fsS http://localhost:8000/health',
      suggest: ['certmate-avvio-rapido-docker', 'cos-e-certmate-gestione-certificati-tls']
    },
    proxxx: {
      name: 'proxxx (fabriziosalmi/proxxx)',
      brew: 'brew install fabriziosalmi/proxxx/proxxx',
      official: 'cargo install --git https://github.com/fabriziosalmi/proxxx',
      verify: 'proxxx --version',
      suggest: ['guida-usare-proxxx', 'proxxx-cockpit-proxmox-quickstart']
    },
    flareover: {
      name: 'flareover (fabriziosalmi/flareover)',
      brew: 'brew install fabriziosalmi/flareover/flareover',
      official: 'git clone https://github.com/fabriziosalmi/flareover.git && cd flareover && uv sync',
      verify: 'flareover --help',
      suggest: ['migrare-da-cloudflare-self-hosted-eu']
    },
    'l0-git': {
      name: 'l0-git (fabriziosalmi/l0-git)',
      aliases: ['l0git'],
      brew: 'brew install fabriziosalmi/l0-git/l0-git',
      verify: 'l0-git --help',
      suggest: ['l0-git-quality-gates']
    },
    proxymate: {
      name: 'ProxyMate (fabriziosalmi/proxymate)',
      brew: 'brew install --cask fabriziosalmi/proxymate/proxymate',
      verify: 'ls -la /Applications/ProxyMate.app',
      suggest: ['proxy-waf-per-macos']
    },
    'caddy-waf': {
      name: 'caddy-waf (fabriziosalmi/caddy-waf)',
      aliases: ['caddywaf'],
      official: 'xcaddy build --with github.com/fabriziosalmi/caddy-waf',
      verify: './caddy list-modules | grep waf',
      suggest: ['caddy-waf-installazione-xcaddy-o-docker', 'come-aggiungere-un-waf-a-caddy']
    },
    'caddy-mib': {
      name: 'caddy-mib (fabriziosalmi/caddy-mib)',
      official: 'xcaddy build --with github.com/fabriziosalmi/caddy-mib',
      verify: './caddy list-modules | grep mib',
      suggest: ['bannare-ip-brute-force-caddy']
    },
    wildbox: {
      name: 'Wildbox (fabriziosalmi/wildbox)',
      official: 'git clone https://github.com/fabriziosalmi/wildbox.git && cd wildbox && docker compose up -d',
      verify: 'docker compose ps',
      suggest: ['wildbox-deploy-docker-backup-restore', 'cos-e-wildbox-siem-soar-open-source']
    },
    patterns: {
      name: 'patterns (fabriziosalmi/patterns)',
      official: 'git clone https://github.com/fabriziosalmi/patterns.git && ls patterns/',
      verify: 'ls -la patterns/',
      suggest: ['bloccare-bad-bot-nginx-apache-traefik-haproxy']
    },
    lws: {
      name: 'lws (fabriziosalmi/lws)',
      official: 'git clone https://github.com/fabriziosalmi/lws.git && cd lws && uv tool install .',
      verify: 'lws --help',
      suggest: ['lws-cli-unificata-proxmox-lxc-docker']
    },
    'l0-memory': {
      name: 'l0-memory (fabriziosalmi/l0-memory)',
      official: 'git clone https://github.com/fabriziosalmi/l0-memory.git && cd l0-memory && go build -o l0-memory .',
      verify: './l0-memory --help',
      suggest: ['memoria-persistente-assistenti-ai']
    },
    'l0-compressor': {
      name: 'l0-compressor (fabriziosalmi/l0-compressor)',
      official: 'git clone https://github.com/fabriziosalmi/l0-compressor.git && cd l0-compressor && uv tool install .',
      verify: 'l0-compressor --help',
      suggest: ['ridurre-token-agenti-ai']
    },
    uglyfeed: {
      name: 'UglyFeed (fabriziosalmi/UglyFeed)',
      official: 'git clone https://github.com/fabriziosalmi/UglyFeed.git && cd UglyFeed && docker compose up -d',
      verify: 'docker compose ps',
      suggest: ['riscrivere-feed-rss-con-llm']
    },
    blacklists: {
      name: 'blacklists (fabriziosalmi/blacklists)',
      official: 'curl -fsSLO https://raw.githubusercontent.com/fabriziosalmi/blacklists/main/domains.txt',
      verify: 'wc -l domains.txt',
      suggest: ['cosa-sono-le-blacklists-threat-intelligence']
    },
    'cf-box': {
      name: 'cf-box (fabriziosalmi/cf-box)',
      official: 'git clone https://github.com/fabriziosalmi/cf-box.git && cd cf-box && uv sync',
      verify: 'uv run cf-box --help',
      suggest: ['cos-e-cf-box-automazione-cloudflare']
    },
    zonecontrol: {
      name: 'zonecontrol (fabriziosalmi/zonecontrol)',
      official: 'git clone https://github.com/fabriziosalmi/zonecontrol.git && cd zonecontrol && uv sync',
      verify: 'uv run zonecontrol --help',
      suggest: ['zonecontrol-yaml-multi-dominio-cloudflare']
    },
    rainlogs: {
      name: 'rainlogs (fabriziosalmi/rainlogs)',
      official: 'git clone https://github.com/fabriziosalmi/rainlogs.git && cd rainlogs && uv sync',
      verify: 'uv run rainlogs --help',
      suggest: ['conservare-log-cloudflare-nis2-gdpr']
    },
    agssh: {
      name: 'agssh (fabriziosalmi/agssh)',
      official: 'git clone https://github.com/fabriziosalmi/agssh.git && cd agssh && uv sync',
      verify: 'uv run agssh --help',
      suggest: ['cos-e-agssh-hardening-siti-statici']
    },
    'git-flare': {
      name: 'git-flare (fabriziosalmi/git-flare)',
      official: 'git clone https://github.com/fabriziosalmi/git-flare.git && cd git-flare && uv sync',
      verify: 'uv run git-flare --help',
      suggest: ['git-flare-coordinamento-agenti-coding-merge-queue']
    },
    'proxmox-vm-autoscale': {
      name: 'proxmox-vm-autoscale (fabriziosalmi/proxmox-vm-autoscale)',
      official: 'git clone https://github.com/fabriziosalmi/proxmox-vm-autoscale.git && cd proxmox-vm-autoscale && uv sync',
      verify: 'python3 -m py_compile *.py',
      suggest: ['autoscaling-vm-proxmox', 'guida-installare-vm-autoscale']
    },
    'proxmox-lxc-autoscale': {
      name: 'proxmox-lxc-autoscale (fabriziosalmi/proxmox-lxc-autoscale)',
      official: 'git clone https://github.com/fabriziosalmi/proxmox-lxc-autoscale.git && cd proxmox-lxc-autoscale && uv sync',
      verify: 'python3 -m py_compile *.py',
      suggest: ['autoscaling-container-lxc-proxmox', 'guida-installare-lxc-autoscale']
    },
    'proxmox-cluster-balancer': {
      name: 'proxmox-cluster-balancer (fabriziosalmi/proxmox-cluster-balancer)',
      official: 'git clone https://github.com/fabriziosalmi/proxmox-cluster-balancer.git && cd proxmox-cluster-balancer && uv sync',
      verify: 'python3 -m py_compile *.py',
      suggest: ['cos-e-proxmox-cluster-balancer-drs']
    },
    slopless: {
      name: 'slopless (fabriziosalmi/slopless)',
      official: 'git clone https://github.com/fabriziosalmi/slopless.git && cd slopless && uv tool install .',
      verify: 'slopless --help',
      suggest: ['slopless-analisi-statica-vibecoding']
    },
    aidlp: {
      name: 'aidlp (fabriziosalmi/aidlp)',
      official: 'git clone https://github.com/fabriziosalmi/aidlp.git && cd aidlp && uv sync',
      verify: 'uv run aidlp --help',
      suggest: ['cos-e-aidlp-data-loss-prevention-llm']
    },
    llmproxy: {
      name: 'llmproxy (fabriziosalmi/llmproxy)',
      official: 'git clone https://github.com/fabriziosalmi/llmproxy.git && cd llmproxy && docker compose up -d',
      verify: 'docker compose ps',
      suggest: ['llmproxy-audit-chain-hmac-e-tool-policy']
    },
    lmget: {
      name: 'lmget (fabriziosalmi/lmget)',
      official: 'uv tool install lmget  # oppure: pipx install lmget / docker run --rm ghcr.io/fabriziosalmi/lmget --help',
      verify: 'lmget --help',
      suggest: ['lmget-download-modelli-verificati-content-checks-lockfile']
    }
  };

  var INSTALL_INDEX = Object.create(null);
  Object.keys(INSTALL_RECIPES).forEach(function (k) {
    var rec = INSTALL_RECIPES[k];
    INSTALL_INDEX[k] = rec;
    if (Array.isArray(rec.aliases)) {
      rec.aliases.forEach(function (al) { INSTALL_INDEX[String(al).toLowerCase()] = rec; });
    }
  });

  function resolveInstall(target) {
    var key = String(target || '').trim().toLowerCase()
      .replace(/^(?:come\s+(?:si\s+)?install[ao]|come\s+installare|installa(?:re)?|how\s+(?:do\s+i|to)\s+install|install)\s+/i, '')
      .replace(/[?!.]+$/, '').trim();
    return INSTALL_INDEX[key] || null;
  }

  function formatInstallMd(rec, lang) {
    var isEn = lang === 'en';
    var md = '**' + (isEn ? 'Install: ' : 'Installazione: ') + rec.name + '**\n\n';
    if (rec.apt) md += '**Debian / Ubuntu (APT)**\n```bash\n' + rec.apt + '\n```\n';
    if (rec.brew) md += '**macOS (Homebrew)**\n```bash\n' + rec.brew + '\n```\n';
    if (rec.apk) md += '**Alpine Linux (APK)**\n```bash\n' + rec.apk + '\n```\n';
    if (rec.official) md += '**' + (isEn ? 'Official / Docker / Source' : 'Ufficiale / Docker / Sorgente') + '**\n```bash\n' + rec.official + '\n```\n';
    if (rec.verify) md += '**' + (isEn ? 'Verify' : 'Verifica') + '**\n```bash\n' + rec.verify + '\n```\n';
    var note = isEn ? rec.note_en : rec.note_it;
    if (note) md += '\n- **' + (isEn ? 'Note' : 'Nota') + ':** ' + note + '\n';
    return md;
  }

  FT.register({
    id: 'install_recipe',
    name: 'Install Recipe Resolver',
    category: 'infra',
    mode: 'airgap',
    priority: 66,
    examples: ['come si installa postgres', 'installa certmate', 'how to install k3s'],
    detect: function (t, opts) {
      var m = String(t || '').trim().match(/^(?:come\s+(?:si\s+)?install[ao]|come\s+installare|installa(?:re)?|how\s+(?:do\s+i|to)\s+install|install)\s+([a-z0-9][a-z0-9._-]{0,40})\s*\??$/i);
      if (!m) return null;
      var rec = resolveInstall(m[1]);
      if (!rec) return null;
      var lang = (opts && opts.lang) || (/^(?:how|install\b)/i.test(t) ? 'en' : 'it');
      return {
        kind: 'install_recipe',
        lang: lang,
        answer: formatInstallMd(rec, lang),
        suggest: rec.suggest ? rec.suggest.slice() : [],
        label: (lang === 'en' ? 'Install: ' : 'Installa: ') + rec.name
      };
    }
  });

  FT.resolveInstall = resolveInstall;
})(typeof self !== 'undefined' ? self : this);
