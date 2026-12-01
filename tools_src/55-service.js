/* FabGPT-FAQ - Deterministic Service Operation Resolver (tools_src/55-service.js).
 * One table (service x operation) instead of hundreds of near-identical entries.
 *
 * Unit names and reload support were read from the packages of Debian 13 and
 * AlmaLinux 9 (ExecReload in the unit file). Words around the operation are
 * tolerated ("in modo pulito", "dopo una modifica al vhost") unless one of them
 * changes the subject ("certificato", "lento", "downtime", "password"): then the
 * question goes to the knowledge base, which is the layer for explanations.
 */
(function (root) {
  'use strict';
  var FT = (typeof module === 'object' && module.exports) ? module.exports : root.FabTools;
  if (!FT || typeof FT.register !== 'function') return;

  // skip: operations that have a better curated card.
  // deb / rhel: unit name. reload: the unit has an ExecReload. test: config check.
  var SERVICES = {
    nginx: { name: 'Nginx', deb: 'nginx', reload: 1, test: 'sudo nginx -t', log: '/var/log/nginx/error.log', suggest: ['cos-e-nginx'] },
    apache: { name: 'Apache', aliases: ['apache2', 'httpd'], deb: 'apache2', rhel: 'httpd', reload: 1, test: 'sudo apachectl configtest', log: '/var/log/apache2/error.log', logRhel: '/var/log/httpd/error_log' },
    caddy: { name: 'Caddy', deb: 'caddy', reload: 1, test: 'caddy validate --config /etc/caddy/Caddyfile', suggest: ['cos-e-caddy'] },
    haproxy: { name: 'HAProxy', deb: 'haproxy', reload: 1, test: 'sudo haproxy -c -f /etc/haproxy/haproxy.cfg' },
    squid: { name: 'Squid', deb: 'squid', reload: 1, test: 'sudo squid -k parse', log: '/var/log/squid/cache.log' },
    varnish: { name: 'Varnish', deb: 'varnish', reload: 1, test: 'sudo varnishd -C -f /etc/varnish/default.vcl' },
    docker: {
      name: 'Docker', aliases: ['dockerd'], deb: 'docker', reload: 1, test: 'sudo dockerd --validate', noContainer: 1,
      warn: {
        restart: 'Riavviare il daemon **ferma i container**, e ripartono solo quelli con una restart policy (salvo `live-restore` attivo). Per un container solo: `docker restart NOME`.',
        stop: 'Fermare il daemon ferma i container, salvo `live-restore`. Con `docker.socket` attivo il primo comando `docker` lo fa ripartire: ferma anche il socket (`sudo systemctl stop docker.socket docker`).'
      },
      warnEn: {
        restart: 'Restarting the daemon **stops the containers**; only those with a restart policy come back (unless `live-restore` is on). For a single container: `docker restart NAME`.',
        stop: 'Stopping the daemon stops the containers, unless `live-restore` is on. With `docker.socket` active the next `docker` command starts it again: stop the socket too (`sudo systemctl stop docker.socket docker`).'
      },
      suggest: ['cos-e-docker']
    },
    containerd: { name: 'containerd', deb: 'containerd', noContainer: 1 },
    k3s: { name: 'k3s', deb: 'k3s', noContainer: 1 },
    postgresql: {
      name: 'PostgreSQL', aliases: ['postgres', 'postgre', 'psql', 'pg'], deb: 'postgresql', reload: 1, standaloneTest: 1,
      test: 'sudo -u postgres psql -c "SELECT name, error FROM pg_file_settings WHERE error IS NOT NULL"',
      log: '/var/log/postgresql/', logRhel: '/var/lib/pgsql/data/log/',
      warn: { restart: 'Il riavvio chiude le connessioni aperte. Per sapere se serve davvero guarda `pending_restart` in `pg_settings`. Su Debian e Ubuntu `postgresql` comanda tutti i cluster; il singolo è del tipo `postgresql@17-main`.' },
      warnEn: { restart: 'A restart drops the open connections. To know whether it is needed check `pending_restart` in `pg_settings`. On Debian and Ubuntu `postgresql` drives every cluster; a single one looks like `postgresql@17-main`.' },
      suggest: ['postgresql-vs-mysql-mariadb']
    },
    mariadb: {
      name: 'MariaDB', deb: 'mariadb',
      warn: { restart: 'Il riavvio chiude le connessioni aperte.' }, warnEn: { restart: 'A restart drops the open connections.' },
      suggest: ['postgresql-vs-mysql-mariadb']
    },
    mysql: {
      name: 'MySQL', aliases: ['mysqld'], deb: 'mysql', rhel: 'mysqld',
      warn: { restart: 'Il riavvio chiude le connessioni aperte. Su Debian il pacchetto predefinito è MariaDB, che fornisce anche il nome `mysql`.' },
      warnEn: { restart: 'A restart drops the open connections. On Debian the default package is MariaDB, which also provides the name `mysql`.' },
      suggest: ['postgresql-vs-mysql-mariadb']
    },
    redis: { name: 'Redis', deb: 'redis-server', rhel: 'redis' },
    valkey: { name: 'Valkey', deb: 'valkey-server', rhel: 'valkey' },
    mongodb: { name: 'MongoDB', aliases: ['mongo', 'mongod'], deb: 'mongod', log: '/var/log/mongodb/mongod.log' },
    memcached: { name: 'Memcached', deb: 'memcached' },
    rabbitmq: { name: 'RabbitMQ', aliases: ['rabbit'], deb: 'rabbitmq-server' },
    ssh: {
      name: 'SSH', aliases: ['sshd', 'openssh'], deb: 'ssh', rhel: 'sshd', reload: 1, test: 'sudo sshd -t', noContainer: 1,
      warn: {
        restart: 'Le sessioni aperte restano in piedi, ma **tieni aperta quella attuale** e prova il login da un secondo terminale prima di chiuderla.',
        reload: 'Tieni aperta la sessione attuale e prova il login da un secondo terminale.',
        stop: 'Se sei collegato via SSH non potrai rientrare: serve la console.',
        disable: 'Non entrerai più via SSH: serve la console.'
      },
      warnEn: {
        restart: 'Open sessions survive, but **keep the current one open** and test a login from a second terminal before closing it.',
        reload: 'Keep the current session open and test a login from a second terminal.',
        stop: 'If you are connected over SSH you will not be able to log in again: you need the console.',
        disable: 'SSH logins will stop working: you need the console.'
      }
    },
    fail2ban: { skip: ['status'], name: 'Fail2ban', deb: 'fail2ban', reload: 1, test: 'sudo fail2ban-client -t', log: '/var/log/fail2ban.log' },
    crowdsec: { name: 'CrowdSec', deb: 'crowdsec', reload: 1, log: '/var/log/crowdsec.log' },
    suricata: { name: 'Suricata', deb: 'suricata', reload: 1, test: 'sudo suricata -T -c /etc/suricata/suricata.yaml', log: '/var/log/suricata/suricata.log' },
    firewalld: { name: 'firewalld', deb: 'firewalld', reload: 1, test: 'sudo firewall-offline-cmd --check-config', noContainer: 1 },
    nftables: {
      skip: ['test'], name: 'nftables', aliases: ['nft'], deb: 'nftables', reload: 1, test: 'sudo nft -c -f /etc/nftables.conf', testRhel: 'sudo nft -c -f /etc/sysconfig/nftables.conf', noContainer: 1,
      warn: { stop: 'Fermare il servizio **svuota le regole**: il server resta senza firewall.', disable: 'Con `--now` le regole vengono svuotate subito, e al prossimo riavvio non vengono caricate.' },
      warnEn: { stop: 'Stopping the service **flushes the rules**: the server is left without a firewall.', disable: 'With `--now` the rules are flushed right away, and they are not loaded at the next boot.' }
    },
    cron: {
      skip: ['fail', 'log'], name: 'cron', aliases: ['crond', 'cronie'], deb: 'cron', rhel: 'crond', noContainer: 1,
      warn: { restart: 'Dopo `crontab -e` non serve: cron rilegge i crontab da solo.' },
      warnEn: { restart: 'Not needed after `crontab -e`: cron reads the crontabs again by itself.' }
    },
    named: { name: 'BIND', aliases: ['bind', 'bind9'], deb: 'named', reload: 1, test: 'sudo named-checkconf -z' },
    unbound: { name: 'Unbound', deb: 'unbound', reload: 1, test: 'sudo unbound-checkconf' },
    dnsmasq: { name: 'dnsmasq', deb: 'dnsmasq', test: 'sudo dnsmasq --test' },
    pihole: { name: 'Pi-hole', aliases: ['pi-hole', 'pihole-ftl', 'ftl'], deb: 'pihole-FTL', log: '/var/log/pihole/pihole.log' },
    resolved: { name: 'systemd-resolved', aliases: ['systemd-resolved'], deb: 'systemd-resolved', noContainer: 1 },
    networkmanager: { name: 'NetworkManager', aliases: ['network-manager'], deb: 'NetworkManager', reload: 1, noContainer: 1 },
    php: {
      name: 'PHP-FPM', aliases: ['php-fpm', 'phpfpm', 'fpm'], deb: 'php8.4-fpm', rhel: 'php-fpm', reload: 1, test: 'sudo php-fpm8.4 -t', testRhel: 'sudo php-fpm -t',
      note: 'Su Debian e Ubuntu il numero è la versione di PHP (8.4 su Debian 13): trova la tua con `systemctl list-units "php*-fpm*"`.',
      noteEn: 'On Debian and Ubuntu the number is the PHP version (8.4 on Debian 13): find yours with `systemctl list-units "php*-fpm*"`.'
    },
    postfix: { name: 'Postfix', deb: 'postfix', reload: 1, test: 'sudo postfix check', log: '/var/log/mail.log', logRhel: '/var/log/maillog' },
    dovecot: { name: 'Dovecot', deb: 'dovecot', reload: 1, test: 'sudo doveconf -n' },
    samba: { name: 'Samba', aliases: ['smb', 'smbd'], deb: 'smbd', rhel: 'smb', reload: 1, test: 'testparm -s', log: '/var/log/samba/' },
    nfs: { name: 'NFS server', aliases: ['nfs-server', 'nfs-kernel-server'], deb: 'nfs-server', reload: 1, noContainer: 1 },
    prometheus: { name: 'Prometheus', deb: 'prometheus', reload: 1, test: 'promtool check config /etc/prometheus/prometheus.yml' },
    grafana: { name: 'Grafana', aliases: ['grafana-server'], deb: 'grafana-server', log: '/var/log/grafana/grafana.log' },
    zabbix: { name: 'Zabbix server', aliases: ['zabbix-server'], deb: 'zabbix-server', log: '/var/log/zabbix/zabbix_server.log' },
    mosquitto: { name: 'Mosquitto', aliases: ['mqtt'], deb: 'mosquitto', reload: 1 },
    wireguard: {
      skip: ['enable', 'start'], name: 'WireGuard', aliases: ['wg', 'wg0', 'wg-quick'], deb: 'wg-quick@wg0', reload: 1, noContainer: 1,
      note: '`wg0` è il nome dell\'interfaccia, cioè del file in `/etc/wireguard/`.',
      noteEn: '`wg0` is the interface, that is the file name in `/etc/wireguard/`.',
      suggest: ['wireguard-e-mesh-vpn']
    },
    openvpn: {
      name: 'OpenVPN server', deb: 'openvpn-server@server', noContainer: 1,
      note: '`server` è il nome del file in `/etc/openvpn/server/` senza `.conf`.',
      noteEn: '`server` is the name of the file in `/etc/openvpn/server/` without `.conf`.'
    },
    tailscale: {
      name: 'Tailscale', aliases: ['tailscaled'], deb: 'tailscaled', noContainer: 1,
      warn: { restart: 'Se sei collegato attraverso Tailscale la sessione può cadere.', stop: 'Se sei collegato attraverso Tailscale perdi l\'accesso.' },
      warnEn: { restart: 'If you are connected through Tailscale the session may drop.', stop: 'If you are connected through Tailscale you lose access.' }
    },
    cloudflared: { name: 'cloudflared', deb: 'cloudflared', suggest: ['cos-e-cloudflare-tunnel'] },
    ollama: { name: 'Ollama', deb: 'ollama' },
    jellyfin: { name: 'Jellyfin', deb: 'jellyfin', log: '/var/log/jellyfin/' },
    plex: { name: 'Plex', aliases: ['plexmediaserver'], deb: 'plexmediaserver' },
    libvirt: { name: 'libvirt', aliases: ['libvirtd'], deb: 'libvirtd', reload: 1, noContainer: 1 },
    chrony: { name: 'chrony', aliases: ['chronyd'], deb: 'chrony', rhel: 'chronyd', noContainer: 1 },
    rsyslog: { name: 'rsyslog', deb: 'rsyslog', test: 'sudo rsyslogd -N1', noContainer: 1 },
    'qemu-guest-agent': { name: 'QEMU guest agent', aliases: ['qemu-ga', 'guest-agent'], deb: 'qemu-guest-agent', noContainer: 1 },
    pveproxy: {
      name: 'Proxmox VE web UI', deb: 'pveproxy', reload: 1, noContainer: 1, only: 'Proxmox VE',
      warn: { restart: 'VM e container **non si fermano**: riavvii solo interfaccia web e API.' },
      warnEn: { restart: 'VMs and containers **keep running**: this only restarts the web UI and the API.' }
    },
    pvedaemon: {
      name: 'Proxmox VE API daemon', deb: 'pvedaemon', reload: 1, noContainer: 1, only: 'Proxmox VE',
      warn: { restart: 'VM e container **non si fermano**.' }, warnEn: { restart: 'VMs and containers **keep running**.' }
    },
    'proxmox-backup-proxy': { name: 'Proxmox Backup Server', aliases: ['pbs-proxy', 'proxmox-backup'], deb: 'proxmox-backup-proxy', noContainer: 1, only: 'PBS' },
    pvestatd: {
      name: 'Proxmox VE status daemon', deb: 'pvestatd', reload: 1, noContainer: 1, only: 'Proxmox VE',
      warn: { restart: 'VM e container **non si fermano**.' }, warnEn: { restart: 'VMs and containers **keep running**.' }
    }
  };

  var INDEX = Object.create(null);
  Object.keys(SERVICES).forEach(function (k) {
    INDEX[k] = SERVICES[k];
    (SERVICES[k].aliases || []).forEach(function (a) { INDEX[a] = SERVICES[k]; });
  });

  // First match wins: the specific operations come before the generic ones.
  var BOOT = /\b(?:al boot|all ?avvio|ad ogni (?:avvio|riavvio|boot)|automaticamente|in automatico|at boot|on boot|at startup|automatically)\b/;
  var OPS = [
    ['disable', /\b(?:disabilit\w+|disattiv\w+|disable)\b/],
    ['enable', /\b(?:abilit\w+|attivare|enable)\b/],
    ['log', /\b(?:log|logs)\b/],
    ['reload', /\b(?:ricaric\w+|rilegg\w+|reload)\b(?!.*\btest\w*\b)(?<!\btest\w*\b.*)/],
    ['test', /\b(?:test|testo|testare|provo|valid\w+|verific\w+|controll\w+|check)\b.*\b(?:config\w*|sintassi|syntax|conf)\b/],
    ['fail', /\b(?:non (?:parte|si avvia|riparte|va su)|won t start|not starting|not running|fails to start)\b/],
    ['restart', /\b(?:riavvi\w*|restart\w*|riparti\w*|far ripartire)\b/],
    ['reload', /\b(?:ricaric\w+|rilegg\w+|reload)\b(?!.*\btest\w*\b)(?<!\btest\w*\b.*)/],
    ['stop', /\b(?:ferm(?:o|a|are|i)|stopp\w+|stop|spegn\w+|spengo|arrest(?:o|a|are))\b/],
    ['status', /\b(?:stato|status|gira|giri|girando|attivo|acceso|running|e su|sia su)\b/],
    ['start', /\b(?:avvi(?:o|a|are)|start|parti(?:re)?|lanci(?:o|are)|accend\w+)\b/]
  ];

  // Every other word of the question must be one of these.
  var KNOWN = new Set(('come si puo posso devo faccio fare a al il lo la l un i gli le del dello della di da in su per con se mi me e ' +
    'servizio service daemon demone server web comando command vedo vedere leggo leggere guardo guardare trovo mostra mostrami dove sono sta stanno ' +
    'far faccia vuole ora adesso mio questo linux debian ubuntu rocky alma almalinux rhel fedora centos systemd systemctl ' +
    'how do i to the my is on see view show where are can what for in of qual quale ultimi errori errors').split(' '));

  // Words that turn the question into another one, and how many words may be ignored.
  var SUBJECT = new RegExp('^(?:' + ('certificat\\w*|tls|ssl|https?|downtime|interruzion\\w*|lent\\w*|veloc\\w*|password|utent\\w*|permess\\w*|backup|dump|restor\\w*|ripristin\\w*|cluster|replica\\w*|' +
    'aggiorn\\w*|upgrade|update|install\\w*|migr\\w*|spost\\w*|copia\\w*|container\\w*|compose|pod|kubernetes|vm|immagin\\w*|volum\\w*|port[ae]|ip|dns|rete|domini\\w*|rout\\w*|' +
    'perche|quando|quanto|quanti|differenz\\w*|meglio|convien\\w*|oppure|vs|o|serve|servono|obbligator\\w*|bisogno|necessari\\w*|cosa|cos|significa|' +
    'memoria|ram|cpu|disco|spazio|crash\\w*|timeout|[45]\\d\\d|rifiutat\\w*|connession\\w*|collega\\w*|connett\\w*|rotazion\\w*|ruot\\w*|logrotate|cifra\\w*|' +
    'why|when|difference|better|need|mandatory|slow|password|backup|upgrade|update|install|container|cluster|certificate|error|bann\\w*|jail\\w*|peer|client\\w*|tunnel|timer|zona|zone|' +
    'senza|chiud\\w*|refused|connection|script|coda|regol\\w*|ruleset|setacl|feed\\w*|without') + ')$');
  var GENTLE = /^(?:senza|without|connession\w*|downtime|interruzion\w*)$/;   // what a reload is for
  var SPARE_WORDS = 5;

  function norm(s) {
    return String(s || '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '')
      .replace(/['’]/g, ' ').replace(/[^a-z0-9_\s-]/g, ' ').replace(/\s+/g, ' ').trim();
  }

  function parse(text) {
    var t = norm(text);
    if (!t || t.length > 120) return null;
    var words = t.split(' '), svc = null, key = null, i;
    for (i = 0; i < words.length; i++) {
      var s = INDEX[words[i]];
      if (!s) continue;
      if (svc && svc !== s) return null;   // two services: a comparison, not an operation
      if (/^(?:con|in|dentro|via|tramite|dalla|dal|dopo|with|inside)$/.test(words[i - 1] || '')) return null;   // the means, not the object
      svc = s;
      key = words[i];
    }
    if (!svc) return null;
    var left = words.filter(function (w) { return INDEX[w] !== svc; }).join(' ');
    var boot = BOOT.test(left), op = null;
    if (boot) left = left.replace(BOOT, ' ');
    for (i = 0; i < OPS.length && !op; i++) {
      if (OPS[i][1].test(left)) { op = OPS[i][0]; left = left.replace(OPS[i][1], ' '); }
    }
    if (boot) {
      if (!op || op === 'start' || op === 'enable') op = 'enable';
      else if (op !== 'disable') return null;
      left = left.replace(OPS[OPS.length - 1][1], ' ');
    }
    if (!op || (svc.skip || []).indexOf(op) !== -1) return null;
    if (svc === SERVICES.docker && /^docker (?:start|stop|restart|logs?)\b/.test(t)) return null;   // the docker CLI, not the daemon
    var spare = left.split(' ').filter(function (w) { return w && !KNOWN.has(w); });
    if (spare.length > SPARE_WORDS || spare.some(function (w) { return SUBJECT.test(w) && !(op === 'reload' && GENTLE.test(w)); })) return null;
    return { key: key, svc: svc, op: op };
  }

  var TITLE_IT = { restart: 'riavvio', reload: 'ricaricare la configurazione', stop: 'fermare il servizio', start: 'avviare il servizio', enable: 'avvio automatico', disable: 'togliere l\'avvio automatico', status: 'stato del servizio', log: 'leggere i log', test: 'verificare la configurazione', fail: 'il servizio non parte' };
  var TITLE_EN = { restart: 'restart', reload: 'reload the configuration', stop: 'stop the service', start: 'start the service', enable: 'start at boot', disable: 'do not start at boot', status: 'service status', log: 'read the logs', test: 'check the configuration', fail: 'the service does not start' };

  function block(label, cmd) { return (label ? '**' + label + '**\n\n' : '') + '```bash\n' + cmd + '\n```\n'; }

  function commands(svc, op, rhel) {
    var unit = (rhel && svc.rhel) || svc.deb;
    var test = (rhel && svc.testRhel) || svc.test;
    var log = (rhel && svc.logRhel) || svc.log;
    var guard = test && !svc.standaloneTest ? test + ' && ' : '';
    switch (op) {
      case 'restart': return guard + 'sudo systemctl restart ' + unit + '\nsystemctl is-active ' + unit;
      case 'reload': return svc.reload ? guard + 'sudo systemctl reload ' + unit : guard + 'sudo systemctl restart ' + unit;
      case 'stop': return 'sudo systemctl stop ' + unit;
      case 'start': return 'sudo systemctl start ' + unit + '\nsystemctl is-active ' + unit;
      case 'enable': return 'sudo systemctl enable --now ' + unit + '\nsystemctl is-enabled ' + unit;
      case 'disable': return 'sudo systemctl disable --now ' + unit;
      case 'status': return 'systemctl status ' + unit + ' --no-pager';
      case 'log': return 'sudo journalctl -u ' + unit + ' -n 100 --no-pager' + (log ? (/\/$/.test(log) ? '\nsudo ls -lt ' + log : '\nsudo tail -n 50 ' + log) : '');
      case 'test': return test || null;
      case 'fail': return 'systemctl status ' + unit + ' --no-pager -l\nsudo journalctl -xeu ' + unit + ' -n 50 --no-pager' + (test && !svc.standaloneTest ? '\n' + test : '');
    }
    return null;
  }

  var IN_DOCKER = { restart: 'docker restart ', stop: 'docker stop ', start: 'docker start ', log: 'docker logs --tail 100 ', status: 'docker ps -a --filter name=', fail: 'docker logs --tail 100 ' };

  function format(hit, lang) {
    var en = lang === 'en', s = hit.svc, op = hit.op;
    var deb = commands(s, op, false);
    if (!deb) return null;
    var rhel = commands(s, op, true);
    var md = '**' + s.name + '**: ' + (en ? TITLE_EN : TITLE_IT)[op] + '\n\n';
    if (s.only) md += block(s.only, deb);
    else if (rhel !== deb) md += block('Debian / Ubuntu', deb) + '\n' + block('RHEL / Rocky / Alma / Fedora', rhel);
    else md += block('', deb);
    var notes = [], warn = (en ? s.warnEn : s.warn) || {};
    if (op === 'reload' && !s.reload) notes.push(en ? 'This unit has no reload: the configuration is read again on restart.' : 'Questa unit non prevede il reload: la configurazione si rilegge al riavvio.');
    if (op === 'restart' && s.reload && s.deb !== 'docker') notes.push(en ? 'Only changed the configuration? Use `reload` instead of `restart`: it does not stop the service.' : 'Hai cambiato solo la configurazione? Usa `reload` al posto di `restart`: non ferma il servizio.');
    if (op === 'enable') notes.push(en ? '`--now` also starts it right away.' : '`--now` lo avvia anche subito.');
    if (op === 'disable') notes.push(en ? '`--now` also stops it. Without it the service runs until the next reboot.' : '`--now` lo ferma anche subito: senza, resta attivo fino al prossimo riavvio.');
    if (op === 'fail') notes.push(en ? 'Start from the first error in the journal: the ones after it are often consequences. Port already taken? `sudo ss -ltnp`.' : 'Parti dal primo errore nel journal: quelli dopo sono spesso conseguenze. Porta già occupata? `sudo ss -ltnp`.');
    if (warn[op]) notes.push(warn[op]);
    if (en ? s.noteEn : s.note) notes.push(en ? s.noteEn : s.note);
    if (!s.noContainer && IN_DOCKER[op]) {
      notes.push((en ? 'In a container systemd does not know it: ' : 'Se gira in un container systemd non lo conosce: ') + '`' + IN_DOCKER[op] + (en ? 'NAME' : 'NOME') + '`.');
    }
    return md + (notes.length ? '\n' + notes.map(function (n) { return '- ' + n; }).join('\n') + '\n' : '');
  }

  function resolveService(text, lang) {
    var hit = parse(text);
    if (!hit) return null;
    var answer = format(hit, lang);
    return answer ? { service: hit.key, op: hit.op, name: hit.svc.name, answer: answer, suggest: hit.svc.suggest || [] } : null;
  }

  // "e apache?" after an answer about nginx, "e i log?" after one about restarting:
  // the whole question it stands for, or null. last = { service, op }.
  var PHRASE = { restart: 'come riavvio', reload: 'come ricarico', stop: 'come fermo', start: 'come avvio', enable: 'come abilito', disable: 'come disabilito', status: 'stato di', log: 'log di', test: 'verifico la config di', fail: 'non parte' };

  function serviceFollowUp(text, last) {
    if (!last || !last.service || !last.op) return null;
    var t = norm(text);
    if (!/^(?:e|and|ed|invece|allora)\b/.test(t) || t.split(' ').length > 6) return null;
    var words = t.split(' ').slice(1).filter(function (w) { return w !== 'per' && w !== 'invece'; });
    var named = words.filter(function (w) { return INDEX[w]; });
    var rest = words.filter(function (w) { return !INDEX[w]; });
    if (named.length === 1 && rest.every(function (w) { return KNOWN.has(w); })) return PHRASE[last.op] + ' ' + named[0];
    if (!named.length) {
      var q = rest.join(' ') + ' ' + last.service;
      return parse(q) ? q : null;
    }
    return null;
  }

  FT.register({
    id: 'service_op',
    name: 'Service Operation Resolver',
    category: 'infra',
    mode: 'airgap',
    priority: 65,
    examples: ['come riavvio apache2', 'nginx non parte', 'where are the postgres logs'],
    detect: function (t, opts) {
      var lang = (opts && opts.lang) || (/\b(?:how|where|what|my|the|won'?t)\b/i.test(t) ? 'en' : 'it');
      var r = resolveService(t, lang);
      if (!r) return null;
      return {
        kind: 'service_op', lang: lang, answer: r.answer, service: r.service, op: r.op,
        suggest: r.suggest.concat(['gestire-servizi-linux-con-systemctl']),
        label: (lang === 'en' ? 'Service: ' : 'Servizio: ') + r.name
      };
    }
  });

  FT.resolveService = resolveService;
  FT.serviceFollowUp = serviceFollowUp;
  FT.SERVICE_NAMES = Object.keys(INDEX);
})(typeof self !== 'undefined' ? self : this);
