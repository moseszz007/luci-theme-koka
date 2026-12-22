'use strict';
'require view';
'require poll';
'require rpc';
'require fs';
'require dom';
'require ui';
'require uci';

const callBoard = rpc.declare({ object: 'system', method: 'board' });
const callInfo = rpc.declare({ object: 'system', method: 'info' });
const callHostHints = rpc.declare({ object: 'luci-rpc', method: 'getHostHints', expect: { '': {} } });
const callLeases = rpc.declare({ object: 'luci-rpc', method: 'getDHCPLeases', expect: { '': {} } });
const callInet = rpc.declare({ object: 'luci.internet-detector', method: 'InetStatus', expect: { '': {} } });
const callRcInit = rpc.declare({ object: 'rc', method: 'init', params: [ 'name', 'action' ], expect: { '': {} } });

const PROC_SCRIPT = 'awk \'FNR==1{pid=FILENAME;sub("/proc/","",pid);sub("/stat","",pid);line=$0;p=index(line,"(");q=index(line,")");comm=substr(line,p+1,q-p-1);rest=substr(line,q+2);n=split(rest,a," ");printf "%s\\t%s\\t%s\\t%s\\t%s\\n",pid,a[2],comm,a[12]+a[13],a[22]*4}\' /proc/[0-9]*/stat';

/* Счётчики трафика всех интерфейсов разом: LuCI кэширует network.interface dump,
 * поэтому getRXBytes() у PPPoE не растёт, и карточка «Интернет» показывала 0 B/s. */
const NET_STATS_SCRIPT = 'for d in /sys/class/net/*; do n=${d##*/}; [ -r "$d/statistics/rx_bytes" ] && echo "$n $(cat $d/statistics/rx_bytes) $(cat $d/statistics/tx_bytes)"; done';

/* Температура и частота CPU: на разных платах датчики лежат в разных местах
 * (thermal_zone0/1, hwmon, mtk_thermal и т.п.), поэтому ищем первый живой. */
const SYS_PROBE_SCRIPT = 'T=""; for f in /sys/class/thermal/thermal_zone*/temp /sys/class/hwmon/hwmon*/temp*_input; do [ -r "$f" ] || continue; v=$(cat "$f" 2>/dev/null); case "$v" in ""|*[!0-9-]*) continue;; esac; [ "$v" -gt 0 ] 2>/dev/null || continue; if [ -z "$T" ] || [ "$v" -gt "$T" ]; then T="$v"; fi; done; F=""; for f in /sys/devices/system/cpu/cpu0/cpufreq/cpuinfo_max_freq /sys/devices/system/cpu/cpu0/cpufreq/scaling_max_freq; do [ -r "$f" ] && { F=$(cat "$f"); break; }; done; echo "T $T"; echo "F $F"';

/* Какие службы вообще есть на этой сборке (иначе карточка пишет «остановлен»
 * про то, что никогда не было установлено). */
const INIT_PROBE_SCRIPT = 'for s in dnsproxy dnsmasq zapret zapret2 steer forkop zerotier dropbear uhttpd rpcd; do [ -x /etc/init.d/$s ] && printf "%s " $s; done';

function contentIfChanged(el, content) {
	const nodes = Array.isArray(content) ? content : [ content ];
	let html = '';

	for (const n of nodes)
		html += (n && n.nodeType === 1 ? n.outerHTML : String(n)) + '\u0001';

	if (el.__kokaHtml === html)
		return;

	el.__kokaHtml = html;
	dom.content(el, content);
}

const state = {
	cpu: null,
	cpuTotal: 0,
	net: { wan: null, lan: null },
	samples: { wan: { rx: [], tx: [] }, lan: { rx: [], tx: [] } },
	zm: { prevTicks: {}, history: { cpu: [], ram: [], temp: [] } }
};

function noBatch() {
	if (rpc.__kokaNoBatch)
		return;

	const original = rpc.call;

	rpc.call = function(request, callback) {
		return original.call(this, request, callback, true);
	};

	rpc.__kokaNoBatch = true;
}

function withTimeout(promise, timeout, fallback) {
	return Promise.race([
		Promise.resolve(promise),
		new Promise(function(resolve) {
			window.setTimeout(function() {
				resolve(fallback);
			}, timeout);
		})
	]);
}

function glassPref() {
	try {
		return localStorage.getItem('koka-glass') !== 'off';
	} catch (e) {
		return true;
	}
}

function ensureAurora() {
	let aurora = document.querySelector('.koka-aurora');

	if (!aurora) {
		aurora = E('div', { 'class': 'koka-aurora', 'aria-hidden': 'true' }, [
			E('i'), E('i'), E('i')
		]);
		(document.getElementById('maincontent') || document.body).appendChild(aurora);
	}

	document.documentElement.classList.toggle('koka-glass', glassPref());
}

function readFile(path) {
	return L.resolveDefault(withTimeout(fs.read(path), 4000, ''), '');
}

function pct(value, total) {
	return total > 0 ? Math.max(0, Math.min(100, 100 * value / total)) : 0;
}

/* Безопасное чтение чисел: пусто, «—», «N/A», NaN → null (показываем «—»). */
function numVal(value) {
	if (value == null || value === '')
		return null;

	if (typeof value === 'string') {
		value = value.trim().replace(',', '.');
		if (!value || /^(n\/?a|nan|—|-|null|undefined)$/i.test(value))
			return null;
	}

	const n = Number(value);
	return isFinite(n) ? n : null;
}

function pctOrNull(value, total) {
	const v = numVal(value), t = numVal(total);
	return (v != null && t != null && t > 0)
		? Math.max(0, Math.min(100, 100 * v / t))
		: null;
}

function fmtPct(value) {
	const n = numVal(value);
	return n == null ? '—' : Math.round(n) + '%';
}

function fmtTempC(value) {
	const n = numVal(value);
	return n == null ? '—' : n.toFixed(1) + ' °C';
}

function numText(value, digits) {
	const n = numVal(value);
	if (n == null)
		return '—';
	return digits != null ? n.toFixed(digits) : String(n);
}

function cleanHostName(name) {
	let s = String(name == null ? '' : name).trim();
	if (!s || s === '*')
		return '';
	s = s.replace(/\.(lan|local)\.?$/i, '');
	return s;
}

function macName(name) {
	return /^([0-9a-f]{2}:){5}[0-9a-f]{2}$/i.test(String(name || '').trim());
}

function fmtBytes(value) {
	const n = numVal(value);
	if (n == null)
		return '—';

	const units = [ 'B', 'KiB', 'MiB', 'GiB', 'TiB' ];
	let number = Math.max(0, n);
	let unit = 0;

	while (number >= 1024 && unit < units.length - 1) {
		number /= 1024;
		unit++;
	}

	return (unit === 0 ? Math.round(number) : number.toFixed(number >= 10 ? 1 : 2)) + ' ' + units[unit];
}

function fmtRate(value) {
	const n = numVal(value);
	return n == null ? '—' : fmtBytes(n) + '/s';
}

function fmtDuration(value) {
	if (value == null || value < 0)
		return '—';

	return '%t'.format(value);
}

function fmtSpeed(value) {
	const n = numVal(value);
	return n == null || n <= 0 ? '—' : Math.round(n) + ' Mb/s';
}

/* «19д 15ч», «7ч 20м», «12м» — по-русски и коротко. */
function fmtUptime(value) {
	const n = numVal(value);
	if (n == null)
		return '—';

	const sec = Math.max(0, Math.floor(n));
	const d = Math.floor(sec / 86400);
	const h = Math.floor((sec % 86400) / 3600);
	const m = Math.floor((sec % 3600) / 60);

	if (d > 0)
		return d + 'д ' + h + 'ч';

	if (h > 0)
		return h + 'ч ' + m + 'м';

	return m + 'м';
}

/* Перезапуск сервиса из карточки «Статусы сервисов». */
function restartService(s, btn) {
	ui.showModal('Перезапустить ' + s.name + '?', [
		E('p', {}, 'Сервис будет остановлен и запущен заново. Активные соединения могут прерваться на несколько секунд.'),
		E('div', { 'class': 'right' }, [
			E('button', { 'class': 'btn cbi-button-negative', 'type': 'button', 'click': ui.hideModal }, 'Отмена'),
			' ',
			E('button', {
				'class': 'btn cbi-button-apply',
				'type': 'button',
				'click': function(ev) {
					ev.preventDefault();
					ui.hideModal();

					btn.disabled = true;
					btn.classList.add('busy');

					callRcInit(s.restart, 'restart').then(function() {
						ui.addNotification(null, E('p', {}, s.name + ': перезапущен'), 'info');
					}, function(e) {
						ui.addNotification(null, E('p', {}, s.name + ': ' + (e.message || e)), 'error');
					}).then(function() {
						btn.disabled = false;
						btn.classList.remove('busy');
					});
				}
			}, 'Перезапустить')
		])
	]);
}

/* Постоянная аренда для устройства: создаём секцию host в /etc/config/dhcp
 * и перезапускаем dnsmasq, чтобы адрес закрепился сразу. */
function staticLease(client) {
	uci.load('dhcp').then(function() {
		const mac = String(client.mac || '').toUpperCase();
		const hosts = uci.sections('dhcp', 'host') || [];
		const existing = hosts.filter(function(h) {
			const list = Array.isArray(h.mac) ? h.mac : (h.mac ? [ h.mac ] : []);

			return list.map(function(m) { return String(m).toUpperCase(); }).indexOf(mac) >= 0;
		})[0];

		if (existing) {
			ui.addNotification(null, E('p', {},
				client.name + ': постоянная аренда уже есть — ' + (existing.ip || 'без IP')), 'info');
			return;
		}

		const ipIn = E('input', {
			'class': 'cbi-input-text', 'type': 'text', 'inputmode': 'decimal',
			'value': client.ip || '', 'placeholder': '192.168.1.50'
		});
		const nameIn = E('input', {
			'class': 'cbi-input-text', 'type': 'text',
			'value': /^([0-9A-F]{2}:){5}[0-9A-F]{2}$/i.test(client.name) ? '' : client.name,
			'placeholder': 'Имя устройства'
		});

		const label = /^([0-9A-F]{2}:){5}[0-9A-F]{2}$/i.test(client.name)
			? mac
			: client.name + ' · ' + mac;

		ui.showModal('Постоянная аренда', [
			E('p', { 'class': 'cbi-value-description' },
				label + ' — этот адрес будет закреплён за устройством навсегда.'),
			E('div', { 'class': 'koka-lease' }, [
				E('label', {}, [ E('span', {}, 'IP-адрес'), ipIn ]),
				E('label', {}, [ E('span', {}, 'Имя'), nameIn ])
			]),
			E('div', { 'class': 'right' }, [
				E('button', { 'class': 'btn cbi-button-negative', 'type': 'button', 'click': ui.hideModal }, 'Отмена'),
				' ',
				E('button', {
					'class': 'btn cbi-button-apply',
					'type': 'button',
					'click': function(ev) {
						ev.preventDefault();

						try {
						const ip = ipIn.value.trim().replace(/\s+/g, '');
						const name = nameIn.value.trim();

						if (!/^(\d{1,3}\.){3}\d{1,3}$/.test(ip) || ip.split('.').some(function(o) { return Number(o) > 255; }))
							return ui.addNotification(null, E('p', {}, 'Некорректный IP-адрес'), 'error');

						const clash = hosts.filter(function(h) { return h.ip === ip; })[0];

						if (clash)
							return ui.addNotification(null, E('p', {}, 'Адрес ' + ip + ' уже занят другой арендой'), 'error');

						const sid = uci.add('dhcp', 'host');

						uci.set('dhcp', sid, 'mac', [ mac ]);
						uci.set('dhcp', sid, 'ip', ip);
						uci.set('dhcp', sid, 'dns', '1');

						if (name)
							uci.set('dhcp', sid, 'name', name);

						ui.hideModal();

						uci.save();

						uci.apply(10).then(function() {
							ui.addNotification(null, E('p', {},
								mac + ' → ' + ip + ': постоянная аренда создана'), 'info');
						}, function(e) {
							ui.addNotification(null, E('p', {},
								'Не удалось сохранить: ' + (e.message || e)), 'error');
						});
						}
						catch (e) {
							ui.addNotification(null, E('p', {},
								'Ошибка аренды: ' + (e.message || e)), 'error');
						}
					}
				}, 'Сохранить')
			])
		]);
	}).catch(function(e) {
		ui.addNotification(null, E('p', {},
			'Не удалось открыть настройки DHCP: ' + (e.message || e)), 'error');
	});
}

function cpuUsage(text) {
	const line = (text || '').split('\n')[0];
	const parts = line.trim().split(/\s+/).slice(1).map(Number);

	if (parts.length < 4 || parts.some(isNaN))
		return null;

	const idle = parts[3] + (parts[4] || 0);
	const total = parts.reduce(function(a, b) { return a + b; }, 0);
	let usage = null;

	if (state.cpu && total > state.cpu.total) {
		const dt = total - state.cpu.total;
		const di = idle - state.cpu.idle;

		usage = Math.max(0, Math.min(100, 100 * (1 - di / dt)));
	}

	state.cpu = { total: total, idle: idle };

	return usage;
}

function cpuTotals(text) {
	const lines = (text || '').split('\n');
	const parts = lines[0].trim().split(/\s+/).slice(1).map(Number);
	let cores = 0;

	lines.forEach(function(line) {
		if (/^cpu\d+\s/.test(line))
			cores++;
	});

	return {
		total: parts.length ? parts.reduce(function(a, b) { return a + (b || 0); }, 0) : 0,
		cores: cores || 1
	};
}

function netRate(dev, key) {
	if (!dev)
		return null;

	const now = Date.now();
	const rx = dev.getRXBytes() || 0;
	const tx = dev.getTXBytes() || 0;
	const prev = state.net[key];

	state.net[key] = { rx: rx, tx: tx, time: now };

	if (!prev || now <= prev.time)
		return null;

	const dt = Math.max(1, (now - prev.time) / 1000);

	return {
		rx: Math.max(0, (rx - prev.rx) / dt),
		tx: Math.max(0, (tx - prev.tx) / dt)
	};
}

function netRateValues(key, rx, tx) {
	if (rx == null || tx == null)
		return null;

	const now = Date.now();
	const prev = state.net[key];

	state.net[key] = { rx: rx, tx: tx, time: now };

	if (!prev || now <= prev.time)
		return null;

	const dt = Math.max(1, (now - prev.time) / 1000);

	return {
		rx: Math.max(0, (rx - prev.rx) / dt),
		tx: Math.max(0, (tx - prev.tx) / dt)
	};
}

function parseNetStats(text) {
	const out = {};

	(text || '').split('\n').forEach(function(line) {
		const p = line.trim().split(/\s+/);

		if (p.length >= 3)
			out[p[0]] = { rx: parseInt(p[1]) || 0, tx: parseInt(p[2]) || 0 };
	});

	return out;
}

function parseSysProbe(text) {
	const out = { temp: null, freq: null };

	(text || '').split('\n').forEach(function(line) {
		const p = line.trim().split(/\s+/);

		if (p[0] === 'T' && p[1])
			out.temp = parseInt(p[1]);

		if (p[0] === 'F' && p[1])
			out.freq = parseInt(p[1]);
	});

	return out;
}

function addSample(key, rate) {
	if (!rate)
		return;

	const samples = state.samples[key];

	samples.rx.push(rate.rx);
	samples.tx.push(rate.tx);

	if (samples.rx.length > 24) {
		samples.rx.shift();
		samples.tx.shift();
	}
}

/* Zapret Manager groups processes into services; keep the same idea, but with
 * the Koka palette and only the groups this router can actually run. */
const ZM_COMPS = [
	{ id: 'zapret2', name: 'Zapret2', color: '#a78bfa', rx: /\/opt\/zapret2\/|nfqws2/ },
	{ id: 'zapret', name: 'Zapret', color: '#7c9cff', rx: /\/opt\/zapret\/|(^|\/)nfqws( |$)|tpws/ },
	{ id: 'forkozz', name: 'Forkozz', color: '#60a5fa', rx: /sing-box|netshift/ },
	{ id: 'steer', name: 'Steer', color: '#38bdf8', rx: /(^|\/)steer/ },
	{ id: 'mixomo', name: 'Mixomo', color: '#2dd4bf', rx: /mihomo|magitrickle|hev-socks5-tunnel/ },
	{ id: 'bytetube', name: 'ByeTube', color: '#f87171', rx: /ciadpi|byedpi|bytetube/ },
	{ id: 'tg', name: 'TG WS Proxy', color: '#fb923c', rx: /tg-ws-proxy|(^|\/)s?tgws/ },
	{ id: 'ts', name: 'Tailscale', color: '#a3e635', rx: /(^|\/)tailscaled?( |$)/ },
	{ id: 'doh', name: 'DNS over HTTPS', color: '#22d3ee', rx: /https-dns-proxy/ },
	{ id: 'dnsproxy', name: 'DNS Proxy', color: '#2dd4bf', rx: /dnsproxy/ },
	{ id: 'zerotier', name: 'ZeroTier', color: '#84cc16', rx: /zerotier/ },
	{ id: 'awg', name: 'AmneziaWG', color: '#a78bfa', rx: /amnezia|awg|wireguard/ },
	{ id: 'dns', name: 'DNS (dnsmasq)', color: '#06b6d4', rx: /(^|\/)dnsmasq/ },
	{ id: 'term', name: 'Терминал', color: '#f59e0b', rx: /(^|\/)ttyd|(^|\/)htop/ },
	{ id: 'panel', name: 'Панель и LuCI', color: '#c084fc', rx: /uhttpd|(^|\/)rpcd|zapret-manager|backend\.sh/ },
	{ id: 'wifi', name: 'Wi-Fi', color: '#f472b6', rx: /hostapd|wpa_supplicant/ },
	{ id: 'kernel', name: 'Ядро Linux', color: '#64748b', rx: null },
	{ id: 'system', name: 'Система', color: '#94a3b8', rx: null }
];

const ZM_BY_ID = {};

ZM_COMPS.forEach(function(c) { ZM_BY_ID[c.id] = c; });

const KOKA_SERVICES = [
	{ id: 'dnsproxy', name: 'DNS Proxy', rx: /^dnsproxy$/, href: 'admin/services/dnsproxy', restart: 'dnsproxy', init: 'dnsproxy' },
	{ id: 'dnsmasq', name: 'DNS (dnsmasq)', rx: /^dnsmasq$/, href: 'admin/network/dhcp', restart: 'dnsmasq', init: 'dnsmasq' },
	{ id: 'zapret', name: 'Zapret', rx: /^nfqws$|^tpws$/, href: 'admin/services/zapret-manager/strategy', restart: 'zapret', init: 'zapret' },
	{ id: 'zapret2', name: 'Zapret2', rx: /^nfqws2$/, href: 'admin/services/zapret-manager/strategy', restart: 'zapret2', init: 'zapret2' },
	{ id: 'steer', name: 'Steer', rx: /^steer/, href: 'admin/services/zapret-manager/steer', restart: 'steer', init: 'steer' },
	{ id: 'forkop', name: 'Forkop', rx: /^forkop$/, href: 'admin/services/forkop', restart: 'forkop', init: 'forkop' },
	{ id: 'zerotier', name: 'ZeroTier', rx: /^zerotier/, href: 'admin/network/network', restart: 'zerotier', init: 'zerotier' },
	{ id: 'ssh', name: 'SSH', rx: /^dropbear$/, href: 'admin/system/admin', init: 'dropbear' },
	{ id: 'luci', name: 'LuCI', rx: /^uhttpd$|^rpcd$/, href: 'admin/status/overview', init: 'uhttpd' }
];

var SVC_CACHE = 'koka-svc-cache';
var svcTimer = null;

function parseSvcProcs(text) {
	var out = [];

	(text || '').split('\n').forEach(function(line) {
		var f = line.split('\t');

		if (f.length >= 3 && f[2])
			out.push({ pid: f[0], name: f[2] });
	});

	return out;
}

function svcCacheRead() {
	try {
		var d = JSON.parse(localStorage.getItem(SVC_CACHE) || 'null');
		return (d && d.procs && d.procs.length) ? d : null;
	}
	catch (e) { return null; }
}

function svcCacheWrite(procs, installed) {
	try {
		localStorage.setItem(SVC_CACHE, JSON.stringify({ procs: procs, installed: installed }));
	}
	catch (e) {}
}

function buildServiceRows(procs, installed) {
	return KOKA_SERVICES.map(function(s) {
		const matches = procs.filter(function(p) { return s.rx.test(p.name); });
		const pid = matches.length ? matches[0].pid : null;
		const present = !s.init || installed.indexOf(s.init) >= 0;

		const link = E('a', {
			'class': 'koka-service-link' + (present ? '' : ' koka-service-absent'),
			'href': L.url(s.href),
			'title': s.name
		}, [
			E('span', { 'class': 'koka-dot' + (pid ? ' on' : '') }),
			E('span', { 'class': 'koka-service-name' }, s.name),
			E('span', { 'class': 'koka-service-meta' }, !present
				? 'не установлен'
				: (pid ? (matches.length > 1 ? matches.length + ' проц.' : 'PID ' + pid) : 'остановлен'))
		]);

		const btn = present && s.restart ? E('button', {
			'class': 'koka-service-restart',
			'type': 'button',
			'title': 'Перезапустить ' + s.name,
			'aria-label': 'Перезапустить ' + s.name
		}, E('span', { 'class': 'koka-ico koka-ico-reboot' })) : E('span', { 'class': 'koka-service-restart-slot' });

		if (present && s.restart) {
			btn.addEventListener('click', function(ev) {
				ev.preventDefault();
				ev.stopPropagation();
				restartService(s, btn);
			});
		}

		return E('div', { 'class': 'koka-service' }, [ link, btn ]);
	});
}

/* Статусы служб тянем отдельно от тяжёлого fetchAll: быстро и без гонок. */
function fetchServices(refs) {
	return L.require('fs').then(function(fs) {
		return Promise.all([
			L.resolveDefault(withTimeout(fs.exec_direct('/bin/sh', [ '-c', PROC_SCRIPT ]), 6000, ''), ''),
			L.resolveDefault(withTimeout(fs.exec_direct('/bin/sh', [ '-c', INIT_PROBE_SCRIPT ]), 4000, ''), '')
		]);
	}).then(function(res) {
		var procs = parseSvcProcs(res[0] || '');
		var installed = String(res[1] || '').trim().split(/\s+/).filter(Boolean);
		var complete = procs.some(function(p) { return p.name === 'procd'; }) &&
			procs.some(function(p) { return p.name === 'ubusd'; });

		if (!complete || !refs.services)
			return;

		svcCacheWrite(procs, installed);
		contentIfChanged(refs.services, buildServiceRows(procs, installed));
	}).catch(function() {});
}

function zmCompOf(name, ppid) {
	if (ppid === 2 || /^(kworker|ksoftirqd|kthreadd|migration|rcu_|irq\/|watchdog|cpuhp)/.test(name))
		return ZM_BY_ID.kernel;

	for (let i = 0; i < ZM_COMPS.length; i++) {
		if (ZM_COMPS[i].rx && ZM_COMPS[i].rx.test(name))
			return ZM_COMPS[i];
	}

	return ZM_BY_ID.system;
}

function pushHistory(list, value) {
	list.push(value == null ? null : value);

	if (list.length > 60)
		list.shift();
}

function resourceStats(procText, cpuDelta, cpu, ramPct, temp, info, ncpu, fmax) {
	const hist = state.zm.history;

	pushHistory(hist.cpu, cpu);
	pushHistory(hist.ram, ramPct);
	pushHistory(hist.temp, temp);

	const mem = info.memory || {};
	const memTotal = mem.total || 0;
	const memUsed = mem.total ? Math.max(0, mem.total - (mem.available != null ? mem.available : mem.free || 0)) : 0;

	const root = info.root || {};
	const flashTotal = (root.total || 0) * 1024;
	const flashUsed = (root.used || 0) * 1024;

	const components = {};
	const ticks = {};
	const procRows = [];
	const procByPid = {};

	(procText || '').split('\n').forEach(function(line) {
		if (!line)
			return;

		const f = line.split('\t');

		if (f.length < 5)
			return;

		const pid = f[0];
		const ppid = parseInt(f[1]) || 0;
		const name = f[2] || '?';
		const tk = parseInt(f[3]) || 0;
		const rss = parseInt(f[4]) || 0;
		const comp = zmCompOf(name, ppid);

		ticks[pid] = tk;

		if (!components[comp.id])
			components[comp.id] = { id: comp.id, name: comp.name, color: comp.color, cpu: 0, mem: 0, pids: 0 };

		components[comp.id].mem += rss * 1024;
		components[comp.id].pids++;

		const item = {
			pid: pid,
			name: name,
			comp: comp,
			mem: rss * 1024,
			cpu: 0
		};

		procRows.push(item);
		procByPid[pid] = item;
	});

	if (cpuDelta > 0) {
		Object.keys(components).forEach(function(id) {
			components[id].cpu = 0;
		});

		Object.keys(ticks).forEach(function(pid) {
			const prev = state.zm.prevTicks[pid];
			const item = procByPid[pid];

			if (prev != null && ticks[pid] > prev && item) {
				const value = (ticks[pid] - prev) / cpuDelta * 100;

				item.cpu = value;
				components[item.comp.id].cpu += value;
			}
		});
	}

	state.zm.prevTicks = ticks;

	const list = Object.keys(components).map(function(id) { return components[id]; })
		.filter(function(c) { return c.mem > 0 || c.cpu > 0.05; })
		.sort(function(a, b) { return b.mem - a.mem; });

	const top = list.slice(0, 4);
	const rest = list.slice(4);
	const other = rest.reduce(function(acc, c) {
		acc.mem += c.mem;
		acc.cpu += c.cpu;
		return acc;
	}, { id: 'other', name: 'Другое', color: '#475569', mem: 0, cpu: 0 });

	const procMem = list.reduce(function(acc, c) { return acc + c.mem; }, 0);

	const stack = list.map(function(c) {
		return { color: c.color, pct: procMem ? Math.max(c.mem / procMem * 100, 0.4) : 0 };
	});

	procRows.sort(function(a, b) {
		return b.mem - a.mem || b.cpu - a.cpu;
	});

	return {
		available: procRows.length > 0,
		memTotal: memTotal,
		memUsed: memUsed,
		procMem: procMem,
		flashTotal: flashTotal,
		flashUsed: flashUsed,
		temp: temp,
		cpu: cpu,
		ramPct: ramPct,
		ncpu: ncpu || 0,
		fmax: fmax || 0,
		components: top,
		other: other.mem > 0 || other.cpu > 0 ? other : null,
		stack: stack,
		processes: procRows,
		history: hist
	};
}

function parseArp(text) {
	const arp = {};

	(text || '').split('\n').slice(1).forEach(function(line) {
		const parts = line.trim().split(/\s+/);

		if (parts.length >= 4 && parts[3] !== '0x0')
			arp[parts[0]] = parts[3].toUpperCase();
	});

	return arp;
}

/* Статические аренды dhcp: alias/имя важнее MAC в списке клиентов. */
function fetchDhcpHosts() {
	return L.require('uci').then(function(uci) {
		return L.resolveDefault(uci.load('dhcp'), null).then(function() {
			return uci.sections('dhcp', 'host') || [];
		});
	}).catch(function() { return []; });
}

/* MAC беспроводных клиентов через штатные ubus/iwinfo (как в остальной теме). */
function fetchWifiClients() {
	return L.require('fs').then(function(fs) {
		return fs.exec('/bin/ubus', [ 'call', 'network.wireless', 'status' ]).then(function(res) {
			let data = {};

			try { data = JSON.parse((res && res.stdout) || '{}'); }
			catch (e) { data = {}; }

			const ifaces = [];

			Object.keys(data || {}).forEach(function(k) {
				const r = data[k] || {};

				(r.interfaces || []).forEach(function(i) {
					if (i && i.ifname)
						ifaces.push(String(i.ifname));
				});
			});

			if (!ifaces.length)
				return [];

			return Promise.all(ifaces.map(function(ifname) {
				return L.resolveDefault(fs.exec('/usr/bin/iwinfo', [ ifname, 'assoclist' ]), null).catch(function() {
					return L.resolveDefault(fs.exec('/usr/sbin/iwinfo', [ ifname, 'assoclist' ]), null);
				}).catch(function() { return null; }).then(function(r) { return r || { stdout: '' }; });
			})).then(function(outs) {
				const macs = {};

				outs.forEach(function(o) {
					String((o && o.stdout) || '').split('\n').forEach(function(line) {
						const m = line.trim().match(/^([0-9a-f]{2}(?::[0-9a-f]{2}){5})/i);

						if (m)
							macs[m[1].toUpperCase()] = true;
					});
				});

				return Object.keys(macs);
			});
		}).catch(function() { return []; });
	}).catch(function() { return []; });
}

function fetchAll() {
	return L.require('network').then(function(network) {
		return Promise.all([
		L.resolveDefault(withTimeout(callBoard(), 4000, {}), {}),
		L.resolveDefault(withTimeout(callInfo(), 4000, {}), {}),
		L.resolveDefault(withTimeout(network.getWANNetworks(), 4000, []), []),
		L.resolveDefault(withTimeout(network.getNetworks(), 4000, []), []),
		L.resolveDefault(withTimeout(network.getDevices(), 4000, []), []),
		L.resolveDefault(withTimeout(callHostHints(), 4000, {}), {}),
		L.resolveDefault(withTimeout(callLeases(), 4000, { dhcp_leases: [] }), { dhcp_leases: [] }),
		L.resolveDefault(withTimeout(callInet(), 4000, { instances: [] }), { instances: [] }),
		readFile('/proc/stat'),
		readFile('/proc/net/arp'),
		readFile('/proc/sys/net/netfilter/nf_conntrack_count'),
		readFile('/proc/sys/net/netfilter/nf_conntrack_max'),
		L.resolveDefault(withTimeout(fs.exec_direct('/bin/sh', [ '-c', SYS_PROBE_SCRIPT ]), 4000, ''), ''),
		L.resolveDefault(withTimeout(fs.exec_direct('/bin/sh', [ '-c', PROC_SCRIPT ]), 6000, ''), ''),
		'',
		L.resolveDefault(withTimeout(fs.exec_direct('/bin/sh', [ '-c', NET_STATS_SCRIPT ]), 4000, ''), ''),
		L.resolveDefault(withTimeout(fs.exec_direct('/bin/sh', [ '-c', INIT_PROBE_SCRIPT ]), 4000, ''), ''),
		L.resolveDefault(withTimeout(fetchWifiClients(), 4000, []), []),
		L.resolveDefault(withTimeout(fetchDhcpHosts(), 3000, []), [])
	]);
	}).then(function(res) {
		const board = res[0] || {};
		const info = res[1] || {};
		const wans = res[2] || [];
		const nets = res[3] || [];
		const devs = res[4] || [];
		const hints = res[5] || {};
		const leases = (res[6] && res[6].dhcp_leases) || [];
		const detector = (res[7] && res[7].instances) || [];
		const cpuText = res[8] || '';
		const arp = parseArp(res[9] || '');
		const ctCount = parseInt(res[10]) || 0;
		const ctMax = parseInt(res[11]) || 0;
		const sysProbe = parseSysProbe(res[12] || '');
		const temp = sysProbe.temp != null ? sysProbe.temp / 1000 : null;
		const procText = res[13] || '';
		const fmaxRaw = parseInt(sysProbe.freq);
		const fmax = isNaN(fmaxRaw) ? 0 : Math.round(fmaxRaw / 1000);
		const netStats = parseNetStats(res[15] || '');
		const installed = (res[16] || '').split(/\s+/).filter(Boolean);
		const wifiMacs = {};
		const dhcpHostByMac = {};

		(Array.isArray(res[17]) ? res[17] : []).forEach(function(mac) {
			if (mac)
				wifiMacs[String(mac).toUpperCase()] = true;
		});

		(Array.isArray(res[18]) ? res[18] : []).forEach(function(h) {
			if (!h || typeof h !== 'object')
				return;

			const macs = Array.isArray(h.mac) ? h.mac : (h.mac ? [ h.mac ] : []);
			const alias = cleanHostName(h.name);

			macs.forEach(function(m) {
				const key = String(m || '').toUpperCase();

				if (key && (alias || !dhcpHostByMac[key]))
					dhcpHostByMac[key] = { name: alias, ip: h.ip || '' };
			});
		});

		const wan = wans.find(function(n) { return n.getName() === 'wan'; })
			|| wans.find(function(n) { return /^(wan|wwan|modem|lte)/.test(n.getName()); })
			|| wans[0] || null;

		const lan = nets.find(function(n) { return n.getName() === 'lan'; })
			|| nets.find(function(n) {
				const d = n.getL3Device ? n.getL3Device() : null;
				return d && /^br-lan/.test(d.getName());
			})
			|| nets.find(function(n) {
				const d = n.getL3Device ? n.getL3Device() : null;
				return d && /^br-/.test(d.getName()) && n !== wan;
			})
			|| null;
		const wanDev = wan && wan.getL3Device ? wan.getL3Device() : null;
		const lanDev = lan && lan.getL3Device ? lan.getL3Device() : null;

		const hintsU = {};
		Object.keys(hints).forEach(function(mac) {
			hintsU[mac.toUpperCase()] = hints[mac];
		});

		function clientRecord(mac, ip, online, leaseHost) {
			const key = String(mac || '').toUpperCase();
			const hint = hintsU[key] || {};
			const host = dhcpHostByMac[key] || {};
			const alias = cleanHostName(host.name || hint.name || '');
			const leaseName = cleanHostName(leaseHost || '');
			const display = alias || leaseName || key || '?';

			return {
				name: display,
				alias: alias,
				hostname: leaseName || hint.name || '',
				ip: ip || (Array.isArray(hint.ipaddrs) && hint.ipaddrs[0]) || '—',
				mac: key,
				online: !!online,
				type: wifiMacs[key] ? 'wifi' : 'wired'
			};
		}

		let clients = leases.map(function(lease) {
			return clientRecord(lease.macaddr, lease.ipaddr, !!arp[lease.ipaddr], lease.hostname);
		}).sort(function(a, b) {
			if (a.online !== b.online)
				return a.online ? -1 : 1;

			return a.name.localeCompare(b.name);
		});

		/* Режим точки доступа: DHCP-сервера нет, аренд нет — показываем
		 * соседей из ARP, иначе карточка «Клиенты» пустая. */
		if (!clients.length) {
			clients = Object.keys(arp).map(function(ip) {
				return clientRecord(arp[ip], ip, true, '');
			}).sort(function(a, b) {
				return a.name.localeCompare(b.name);
			});
		}

		const vpns = nets.filter(function(n) {
			const proto = (n.getProtocol() || '').toLowerCase();
			const dev = n.getL3Device ? n.getL3Device() : null;
			return n.isUp() && dev && (!dev.isUp || dev.isUp()) && n.getName() !== 'lan' && n.getName() !== 'wan'
				&& /amnezia|wireguard|openvpn|zerotier|vpn/.test(proto);
		}).map(function(n) {
			const addr = n.getIPAddr ? n.getIPAddr() : null;
			return { name: n.getName(), ip: addr, proto: n.getI18n() };
		});

		/* На DSA-платах (MTK/Qualcomm) физические порты называются lan1..lan4
		 * и wan, а eth0 — это лишь «мастер»-интерфейс коммутатора: его
		 * в списке портов показывать нельзя. */
		const dsa = devs.some(function(d) { return /^(lan\d+|wan\d*)$/.test(d.getName()); });

		const ports = devs.filter(function(d) {
			const n = d.getName();

			return dsa ? /^(lan\d+|wan\d*)$/.test(n) : /^eth\d+$/.test(n);
		}).map(function(d) {
			return {
				name: d.getName(),
				speed: d.getSpeed ? d.getSpeed() : null,
				carrier: d.getCarrier ? d.getCarrier() : null,
				rx: d.getRXBytes ? d.getRXBytes() : 0,
				tx: d.getTXBytes ? d.getTXBytes() : 0
			};
		});

		const cpu = cpuUsage(cpuText);
		const wanStat = wanDev ? netStats[wanDev.getName()] : null;
		const lanStat = lanDev ? netStats[lanDev.getName()] : null;
		const wanRate = wanStat ? netRateValues('wan', wanStat.rx, wanStat.tx) : netRate(wanDev, 'wan');
		const lanRate = lanStat ? netRateValues('lan', lanStat.rx, lanStat.tx) : netRate(lanDev, 'lan');

		addSample('wan', wanRate);
		addSample('lan', lanRate);

		const memInfo = info.memory || {};
		const memTotalNum = numVal(memInfo.total);
		const memAvailNum = numVal(memInfo.available);
		const memUsedNum = memTotalNum ? Math.max(0, memTotalNum - (memAvailNum != null ? memAvailNum : (numVal(memInfo.free) || 0))) : null;
		const memPctValue = memUsedNum != null ? pctOrNull(memUsedNum, memTotalNum) : null;
		const cpuNow = cpuTotals(cpuText);
		const cpuDelta = state.cpuTotal > 0 ? Math.max(0, cpuNow.total - state.cpuTotal) : 0;

		state.cpuTotal = cpuNow.total;

		const resources = resourceStats(procText, cpuDelta, cpu, memPctValue, temp, info, cpuNow.cores, fmax);

		const mainDetector = detector.find(function(i) { return i.instance === 'internet'; }) || null;

		/* Цвет фона привязан к реальному WAN, а не к случайному экземпляру
		 * детектора (раньше первый попавшийся туннель мог красить фон в красный). */
		const wanUp = !!((wan && wan.isUp && wan.isUp()) ||
			(wans || []).some(function(n) { return n.isUp && n.isUp(); }));

		let status = wanUp ? 'ok' : 'bad';

		if (mainDetector && mainDetector.inet == -1 && wanUp)
			status = 'warn';

		return {
			board: board,
			info: info,
			wan: wan,
			lan: lan,
			wanDev: wanDev,
			lanDev: lanDev,
			wans: wans,
			vpns: vpns,
			ports: ports,
			clients: clients,
			detector: detector,
			status: status,
			cpu: cpu,
			wanRate: wanRate,
			lanRate: lanRate,
			ctCount: ctCount,
			ctMax: ctMax,
			temp: temp,
			arp: arp,
			installed: installed,
			resources: resources,
			samples: state.samples
		};
	});
}

function makeSpark() {
	return E('<svg class="koka-spark" viewBox="0 0 100 30" preserveAspectRatio="none">'
		+ '<polyline class="rx" fill="none" stroke-width="1.6" points=""></polyline>'
		+ '<polyline class="tx" fill="none" stroke-width="1.6" points=""></polyline>'
		+ '</svg>');
}

function updateSpark(svg, data) {
	if (!svg || !data)
		return;

	const rx = data.rx.slice();
	const tx = data.tx.slice();
	const pad = 24 - rx.length;

	while (rx.length < 24)
		rx.unshift(0);
	while (tx.length < 24)
		tx.unshift(0);

	const max = Math.max(1, Math.max.apply(null, rx.concat(tx)));
	const points = function(values) {
		return values.map(function(value, index) {
			return (index / 23 * 100).toFixed(2) + ',' + (28 - value / max * 26).toFixed(2);
		}).join(' ');
	};

	const rxLine = svg.querySelector('.rx');
	const txLine = svg.querySelector('.tx');

	if (rxLine)
		rxLine.setAttribute('points', points(rx));
	if (txLine)
		txLine.setAttribute('points', points(tx));
}

function updateResChart(svg, hist) {
	if (!svg || !hist)
		return;

	const W = 100, H = 34;

	const pad = function(values) {
		const clean = (values || []).slice(-60).map(function(v) {
			return v == null ? null : Math.max(0, Math.min(100, v));
		});
		let fill = 0;

		for (let i = 0; i < clean.length; i++) {
			if (clean[i] != null) {
				fill = clean[i];
				break;
			}
		}

		const out = clean.map(function(v) { return v == null ? fill : v; });

		while (out.length < 60)
			out.unshift(fill);

		return out;
	};

	const points = function(values, top) {
		return values.map(function(value, index) {
			return (index / 59 * W).toFixed(2) + ',' + (H - 1 - value / top * (H - 2)).toFixed(2);
		}).join(' ');
	};

	const cpuArr = pad(hist.cpu);
	const ramArr = pad(hist.ram);
	const top = Math.max(10, Math.ceil(Math.max.apply(null, cpuArr.concat(ramArr)) / 10) * 10);
	const cpu = points(cpuArr, top);
	const ram = points(ramArr, top);
	const area = svg.querySelector('.area');
	const cpuLine = svg.querySelector('.cpu');
	const ramLine = svg.querySelector('.ram');

	if (cpuLine)
		cpuLine.setAttribute('points', cpu);
	if (ramLine)
		ramLine.setAttribute('points', ram);
	if (area)
		area.setAttribute('d', 'M0,' + (H - 1) + ' L' + cpu.replace(/ /g, ' L') + ' L' + W + ',' + (H - 1) + ' Z');

	return top;
}

function pill(text, loading) {
	return E('span', { 'class': 'koka-pill' + (loading ? ' is-loading' : '') }, [
		E('i'),
		E('span', {}, text || '—')
	]);
}

function row(label, value) {
	return E('div', { 'class': 'koka-row' }, [
		E('span', { 'class': 'koka-label' }, label),
		value
	]);
}

function card(icon, title, extra) {
	const section = E('section', { 'class': 'koka-card' }, [
		E('header', { 'class': 'koka-card-head' }, [
			E('span', { 'class': 'koka-card-ico koka-ico ' + icon }),
			E('span', { 'class': 'koka-card-title' }, title),
			extra || ''
		]),
		E('div', { 'class': 'koka-card-body' })
	]);

	return { el: section, body: section.lastElementChild };
}

function action(href, icon, label) {
	return E('a', { 'class': 'koka-action', 'href': href }, [
		E('span', { 'class': 'koka-ico ' + icon }),
		E('span', {}, label)
	]);
}

function ensureStyles() {
	if (document.getElementById('koka-dash-style'))
		return;

	document.head.appendChild(E('style', { 'id': 'koka-dash-style' }, `
:root{
--kd-router:url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 24 24' fill='none' stroke='black' stroke-width='2' stroke-linecap='round' stroke-linejoin='round'%3E%3Crect width='20' height='8' x='2' y='14' rx='2'/%3E%3Cpath d='M6.01 18H6'/%3E%3Cpath d='M10.01 18H10'/%3E%3Cpath d='M15 10v4'/%3E%3Cpath d='M17.84 7.17a4 4 0 0 0-5.66 0'/%3E%3Cpath d='M20.66 4.34a8 8 0 0 0-11.31 0'/%3E%3C/svg%3E");
--kd-globe:url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 24 24' fill='none' stroke='black' stroke-width='2' stroke-linecap='round' stroke-linejoin='round'%3E%3Ccircle cx='12' cy='12' r='10'/%3E%3Cpath d='M2 12h20'/%3E%3Cpath d='M12 2a15.3 15.3 0 0 1 0 20a15.3 15.3 0 0 1 0-20'/%3E%3C/svg%3E");
--kd-cpu:url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 24 24' fill='none' stroke='black' stroke-width='2' stroke-linecap='round' stroke-linejoin='round'%3E%3Crect x='4' y='4' width='16' height='16' rx='2'/%3E%3Crect x='9' y='9' width='6' height='6' rx='1'/%3E%3Cpath d='M9 1v3M15 1v3M9 20v3M15 20v3M1 9h3M1 15h3M20 9h3M20 15h3'/%3E%3C/svg%3E");
--kd-users:url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 24 24' fill='none' stroke='black' stroke-width='2' stroke-linecap='round' stroke-linejoin='round'%3E%3Cpath d='M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2'/%3E%3Ccircle cx='9' cy='7' r='4'/%3E%3Cpath d='M22 21v-2a4 4 0 0 0-3-3.87'/%3E%3Cpath d='M16 3.13a4 4 0 0 1 0 7.75'/%3E%3C/svg%3E");
--kd-link:url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 24 24' fill='none' stroke='black' stroke-width='2' stroke-linecap='round' stroke-linejoin='round'%3E%3Cpath d='M10 13a5 5 0 0 0 7.54.54l3-3a5 5 0 0 0-7.07-7.07l-1.72 1.71'/%3E%3Cpath d='M14 11a5 5 0 0 0-7.54-.54l-3 3a5 5 0 0 0 7.07 7.07l1.71-1.71'/%3E%3C/svg%3E");
--kd-plug:url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 24 24' fill='none' stroke='black' stroke-width='2' stroke-linecap='round' stroke-linejoin='round'%3E%3Crect x='2' y='14' width='20' height='6' rx='1'/%3E%3Cpath d='M6 18h.01M10 18h.01M14 18h.01M18 18h.01'/%3E%3Cpath d='M12 10V4'/%3E%3C/svg%3E");
--kd-bolt:url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 24 24' fill='none' stroke='black' stroke-width='2' stroke-linecap='round' stroke-linejoin='round'%3E%3Cpath d='M13 2 3 14h9l-1 8 10-12h-9l1-8Z'/%3E%3C/svg%3E");
--kd-net:url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 24 24' fill='none' stroke='black' stroke-width='2' stroke-linecap='round' stroke-linejoin='round'%3E%3Crect x='2' y='2' width='6' height='6' rx='1'/%3E%3Crect x='16' y='2' width='6' height='6' rx='1'/%3E%3Crect x='9' y='16' width='6' height='6' rx='1'/%3E%3Cpath d='M5 8v4h14V8M12 12v4'/%3E%3C/svg%3E");
--kd-shield:url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 24 24' fill='none' stroke='black' stroke-width='2' stroke-linecap='round' stroke-linejoin='round'%3E%3Cpath d='M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10Z'/%3E%3C/svg%3E");
--kd-dns:url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 24 24' fill='none' stroke='black' stroke-width='2' stroke-linecap='round' stroke-linejoin='round'%3E%3Crect x='2' y='3' width='20' height='7' rx='2'/%3E%3Crect x='2' y='14' width='20' height='7' rx='2'/%3E%3Cpath d='M6 6.5h.01M6 17.5h.01'/%3E%3C/svg%3E");
--kd-dhcp:url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 24 24' fill='none' stroke='black' stroke-width='2' stroke-linecap='round' stroke-linejoin='round'%3E%3Cpath d='M8 6h13M8 12h13M8 18h13'/%3E%3Cpath d='M3 6h.01M3 12h.01M3 18h.01'/%3E%3C/svg%3E");
--kd-reboot:url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 24 24' fill='none' stroke='black' stroke-width='2' stroke-linecap='round' stroke-linejoin='round'%3E%3Cpath d='M18.36 6.64a9 9 0 1 1-12.73 0'/%3E%3Cpath d='M12 2v10'/%3E%3C/svg%3E");
--kd-pulse:url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 24 24' fill='none' stroke='black' stroke-width='2' stroke-linecap='round' stroke-linejoin='round'%3E%3Cpath d='M22 12h-4l-3 9L9 3l-3 9H2'/%3E%3C/svg%3E");
--kd-sliders:url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 24 24' fill='none' stroke='black' stroke-width='2' stroke-linecap='round' stroke-linejoin='round'%3E%3Cpath d='M21 4h-7M10 4H3M21 12h-9M8 12H3M21 20h-5M12 20H3'/%3E%3Cpath d='M14 2v4M8 10v4M16 18v4'/%3E%3C/svg%3E");
--kd-services:url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 24 24' fill='none' stroke='black' stroke-width='2' stroke-linecap='round' stroke-linejoin='round'%3E%3Crect x='2' y='3' width='20' height='8' rx='2'/%3E%3Crect x='2' y='13' width='20' height='8' rx='2'/%3E%3Cpath d='M6 7h.01M6 17h.01'/%3E%3C/svg%3E");
}
[data-page="admin-status-overview"] h2[name="content"]{position:absolute;width:1px;height:1px;padding:0;margin:-1px;overflow:hidden;clip:rect(0,0,0,0);white-space:nowrap;border:0}
.koka-aurora{position:fixed;inset:0;z-index:-1;display:none;overflow:hidden;pointer-events:none}
.koka-aurora::before{content:"";position:absolute;inset:0;background:linear-gradient(150deg,color-mix(in srgb,var(--koka-glow-b,#8ab4ff) 8%,transparent),transparent 45%,color-mix(in srgb,var(--koka-glow-c,#2dd4bf) 10%,transparent))}
.koka-glass .koka-aurora{display:block}
body[data-page="admin-status-koka"] .fs-main{background:transparent;position:relative;z-index:0;isolation:isolate}
body[data-page="admin-status-koka"] .fs-footer{background:transparent}
.koka-aurora i{position:absolute;width:85vmax;height:85vmax;border-radius:50%;opacity:.26;background:radial-gradient(circle at 50% 50%,var(--koka-glow-a,#7aa2ff) 0%,transparent 68%)}
.koka-aurora i:nth-child(1){top:-22%;left:-12%;animation:koka-drift-a 32s ease-in-out infinite alternate}
.koka-aurora i:nth-child(2){top:-18%;right:-16%;background:radial-gradient(circle at 50% 50%,var(--koka-glow-b,#8b5cf6) 0%,transparent 68%);animation:koka-drift-b 38s ease-in-out infinite alternate}
.koka-aurora i:nth-child(3){bottom:-22%;left:22%;background:radial-gradient(circle at 50% 50%,var(--koka-glow-c,#2dd4bf) 0%,transparent 68%);animation:koka-drift-c 44s ease-in-out infinite alternate}
@keyframes koka-drift-a{from{transform:translate3d(0,0,0) scale(1)}to{transform:translate3d(6vw,7vh,0) scale(1.12)}}
@keyframes koka-drift-b{from{transform:translate3d(0,0,0) scale(1.05)}to{transform:translate3d(-7vw,5vh,0) scale(.95)}}
@keyframes koka-drift-c{from{transform:translate3d(0,0,0) scale(.95)}to{transform:translate3d(4vw,-6vh,0) scale(1.1)}}
.koka-glass .koka-card{background:linear-gradient(160deg,color-mix(in srgb,var(--an) 60%,transparent),color-mix(in srgb,var(--an) 38%,transparent));border-color:rgba(255,255,255,.1);box-shadow:0 22px 48px rgba(2,8,23,.28),inset 0 1px 0 rgba(255,255,255,.08);-webkit-backdrop-filter:blur(18px) saturate(1.3);backdrop-filter:blur(18px) saturate(1.3)}
.koka-glass .koka-hero{background:linear-gradient(130deg,color-mix(in srgb,var(--a) 20%,transparent),color-mix(in srgb,var(--an) 50%,transparent));border-color:rgba(255,255,255,.12);-webkit-backdrop-filter:blur(20px) saturate(1.35);backdrop-filter:blur(20px) saturate(1.35)}
#view .koka-dash{display:flex;flex-direction:column;gap:16px;color:var(--d)}
.koka-hero{position:relative;overflow:hidden;display:grid;grid-template-columns:minmax(0,1fr) auto;gap:18px;padding:22px;border:1px solid color-mix(in srgb,var(--S) 70%,transparent);border-radius:18px;background:linear-gradient(120deg,color-mix(in srgb,var(--a) 14%,var(--an)),var(--an) 55%);box-shadow:0 14px 40px rgba(2,8,23,.16),inset 0 1px 0 rgba(255,255,255,.05)}
.koka-hero::after{content:"";position:absolute;right:-120px;top:-150px;width:380px;height:380px;border-radius:50%;background:radial-gradient(circle,color-mix(in srgb,var(--a) 28%,transparent),transparent 70%);pointer-events:none}
.koka-hero-main{display:flex;align-items:center;gap:16px;min-width:0;position:relative;z-index:1}
.koka-hero-ico{width:54px;height:54px;border-radius:16px;display:grid;place-items:center;background:color-mix(in srgb,var(--a) 16%,var(--V));border:1px solid color-mix(in srgb,var(--a) 35%,transparent);color:var(--a);flex:0 0 auto}
.koka-hero-ico .koka-ico{width:28px;height:28px}
.koka-kicker{font-size:.68rem;font-weight:700;letter-spacing:.14em;text-transform:uppercase;color:var(--a);margin-bottom:2px}
.koka-hero-name{margin:0;font-size:1.5rem;line-height:1.15;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.koka-hero-sub{font-size:.8rem;color:var(--c);margin-top:3px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.koka-hero-status{position:relative;z-index:1;align-self:start}
.koka-hero-metrics{grid-column:1/-1;display:grid;grid-template-columns:repeat(5,minmax(0,1fr));gap:10px;position:relative;z-index:1}
.koka-metric{padding:10px 12px;border-radius:12px;background:color-mix(in srgb,var(--V) 55%,transparent);border:1px solid color-mix(in srgb,var(--S) 45%,transparent);min-width:0}
.koka-metric-label{display:block;font-size:.68rem;font-weight:600;letter-spacing:.06em;text-transform:uppercase;color:var(--c);margin-bottom:3px}
.koka-metric b{display:block;font-size:1.02rem;font-weight:700;line-height:1.2;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.koka-hero-actions{grid-column:1/-1;display:flex;gap:8px;flex-wrap:wrap;position:relative;z-index:1}
.koka-hero-actions .koka-action{flex:0 0 auto}
.koka-grid{display:grid;grid-template-columns:repeat(12,minmax(0,1fr));gap:16px}
.koka-card{grid-column:span 6;display:flex;flex-direction:column;border:1px solid color-mix(in srgb,var(--S) 70%,transparent);border-radius:16px;background:linear-gradient(180deg,color-mix(in srgb,var(--an) 94%,#fff 6%),var(--an));box-shadow:0 10px 30px rgba(2,8,23,.13),inset 0 1px 0 rgba(255,255,255,.04);overflow:hidden}
.koka-card.span7{grid-column:span 7}
.koka-card.span5{grid-column:span 5}
.koka-card.span12{grid-column:span 12}
button.koka-action{font:inherit;cursor:pointer}
.koka-edit-btn.active{background:color-mix(in srgb,var(--a) 18%,var(--V));border-color:color-mix(in srgb,var(--a) 45%,transparent)}
.koka-editing .koka-card{outline:1px dashed color-mix(in srgb,var(--a) 45%,transparent);outline-offset:2px}
.koka-card.koka-dragging{opacity:.5}
.koka-grip{cursor:grab;color:var(--c);font-size:.8rem;line-height:1;letter-spacing:-2px;flex:0 0 auto;user-select:none}
.koka-hide,.koka-move{display:inline-flex;align-items:center;justify-content:center;width:22px;height:22px;padding:0;border-radius:8px;border:1px solid color-mix(in srgb,var(--S) 60%,transparent);background:color-mix(in srgb,var(--V) 60%,transparent);color:var(--c);font:inherit;font-size:.8rem;line-height:1;cursor:pointer;flex:0 0 auto}
.koka-hide:hover{border-color:#fb7185;color:#fb7185}
.koka-move:hover{border-color:var(--a);color:var(--d)}
.koka-tray{display:none}
.koka-editing .koka-tray{display:flex;flex-wrap:wrap;align-items:center;gap:8px;padding:12px 14px;border:1px dashed color-mix(in srgb,var(--a) 35%,transparent);border-radius:14px;background:color-mix(in srgb,var(--V) 40%,transparent)}
.koka-tray-label{font-size:.72rem;color:var(--c);font-weight:600}
.koka-tray-chip,.koka-tray-reset,.koka-tray-toggle{font:inherit;font-size:.72rem;padding:5px 10px;border-radius:8px;border:1px solid color-mix(in srgb,var(--S) 60%,transparent);background:color-mix(in srgb,var(--V) 60%,transparent);color:var(--d);cursor:pointer}
.koka-tray-chip span{color:var(--a);font-weight:700}
.koka-tray-reset{margin-inline-start:auto;color:var(--c)}
.koka-tray-chip:hover,.koka-tray-reset:hover{border-color:var(--a)}
.koka-card-head{display:flex;align-items:center;gap:10px;padding:14px 16px;border-bottom:1px solid color-mix(in srgb,var(--S) 45%,transparent)}
#view .koka-card-head{position:static;z-index:auto}
.koka-card-ico{width:34px;height:34px;border-radius:10px;display:grid;place-items:center;background:color-mix(in srgb,var(--a) 13%,var(--V));color:var(--a);flex:0 0 auto}
.koka-card-ico .koka-ico,.koka-card-ico.koka-ico{width:19px;height:19px}
.koka-card-title{font-weight:700;font-size:.95rem;flex:1 1 auto;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.koka-card-body{padding:14px 16px;display:flex;flex-direction:column;gap:10px;flex:1 1 auto;min-width:0}
.koka-row{display:flex;align-items:baseline;justify-content:space-between;gap:12px;min-width:0}
.koka-label{color:var(--c);font-size:.8rem;white-space:nowrap}
.koka-value{font-size:.86rem;font-weight:600;text-align:right;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.koka-value.mono{font-family:var(--M);font-size:.82rem}
.koka-pill{display:inline-flex;align-items:center;gap:.4em;padding:.28em .62em;border-radius:999px;border:1px solid transparent;font-size:.74rem;font-weight:700;line-height:1.3;white-space:nowrap}
.koka-pill i{width:.5em;height:.5em;border-radius:50%;background:currentColor;flex:0 0 auto}
.koka-pill.ok{color:var(--O);background:color-mix(in srgb,var(--O) 14%,var(--an));border-color:color-mix(in srgb,var(--O) 35%,transparent)}
.koka-pill.bad{color:var(--K);background:color-mix(in srgb,var(--K) 14%,var(--an));border-color:color-mix(in srgb,var(--K) 35%,transparent)}
.koka-pill.warn{color:var(--R);background:color-mix(in srgb,var(--R) 14%,var(--an));border-color:color-mix(in srgb,var(--R) 35%,transparent)}
.koka-pill.muted{color:var(--c);background:color-mix(in srgb,var(--c) 10%,var(--an));border-color:color-mix(in srgb,var(--S) 55%,transparent)}
.koka-spark{width:100%;height:44px;display:block;margin-top:2px;opacity:.95}
.koka-spark .rx{stroke:var(--a)}
.koka-spark .tx{stroke:var(--O)}
.koka-sparkwrap{margin-top:8px}
.koka-sparkhead{display:flex;align-items:center;gap:10px;font-size:.66rem;color:var(--c);margin-bottom:2px}
.koka-sparktitle{font-weight:600;letter-spacing:.04em;text-transform:uppercase;color:var(--c)}
.koka-sparklegend{display:inline-flex;align-items:center;gap:5px}
.koka-sparklegend i{width:8px;height:8px;border-radius:50%;display:inline-block}
.koka-sparklegend i.rx{background:var(--a)}
.koka-sparklegend i.tx{background:var(--O)}
.koka-spark-note{margin-inline-start:auto;font-variant-numeric:tabular-nums;opacity:.9}
.koka-sparkwrap.idle .koka-spark{opacity:.45}
.koka-sys-top{display:flex;align-items:center;gap:16px;flex-wrap:wrap}
.koka-ring{--p:0;position:relative;width:94px;height:94px;border-radius:50%;background:conic-gradient(var(--a) calc(var(--p)*1%),var(--E) 0);display:grid;place-items:center;flex:0 0 auto}
.koka-ring::before{content:"";position:absolute;inset:7px;border-radius:50%;background:var(--an)}
.koka-ring-val{position:relative;z-index:1;text-align:center;line-height:1.05}
.koka-ring-val b{display:block;font-size:1.05rem}
.koka-ring-val small{display:block;font-size:.58rem;text-transform:uppercase;letter-spacing:.08em;color:var(--c);margin-top:2px}
.koka-bars{flex:1 1 180px;display:flex;flex-direction:column;gap:9px;min-width:0}
.koka-bar-head{display:flex;justify-content:space-between;gap:8px;font-size:.72rem;color:var(--c);margin-bottom:4px}
.koka-bar-head b{color:var(--d);font-weight:600}
.koka-bar{height:7px;border-radius:999px;background:var(--E);overflow:hidden}
.koka-bar i{display:block;height:100%;width:0;border-radius:999px;background:linear-gradient(90deg,var(--a),#a78bfa);transition:width .4s ease}
.koka-bar.good i{background:linear-gradient(90deg,var(--O),#14b8a6)}
.koka-bar.warn i{background:linear-gradient(90deg,var(--R),#f97316)}
.koka-services{display:flex;flex-direction:column;gap:0;min-width:0}
.koka-service{display:flex;align-items:center;gap:6px;border-bottom:1px solid color-mix(in srgb,var(--S) 35%,transparent);min-width:0}
.koka-service:last-child{border-bottom:0}
.koka-service:hover{background:color-mix(in srgb,var(--a) 8%,transparent);border-radius:8px}
.koka-service-link{display:flex;align-items:center;gap:10px;flex:1 1 auto;min-width:0;padding:7px 4px;text-decoration:none;color:var(--d)}
.koka-service-restart{width:28px;height:28px;flex:0 0 auto;padding:0;display:grid;place-items:center;border:1px solid color-mix(in srgb,var(--S) 55%,transparent);border-radius:8px;background:transparent;color:var(--c);cursor:pointer;opacity:.7;transition:color .12s ease,border-color .12s ease,opacity .12s ease}
.koka-service-restart:hover{color:var(--a);border-color:color-mix(in srgb,var(--a) 45%,transparent);opacity:1}
.koka-service-restart .koka-ico{width:14px;height:14px}
.koka-service-restart.busy .koka-ico{animation:koka-svc-spin .8s linear infinite}
.koka-service-restart[disabled]{opacity:.35;cursor:default}
.koka-service-restart-slot{width:28px;flex:0 0 auto}
@keyframes koka-svc-spin{to{transform:rotate(360deg)}}
.koka-service-name{flex:1 1 auto;font-size:.8rem;font-weight:600;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;min-width:0}
.koka-service-meta{font-size:.66rem;color:var(--c);font-variant-numeric:tabular-nums;white-space:nowrap}
.koka-service-absent .koka-service-name,.koka-service-absent .koka-service-meta{opacity:.5}
.koka-clients{display:flex;flex-direction:column;gap:2px}
.koka-client{display:flex;align-items:center;gap:9px;padding:6px 0;border-bottom:1px solid color-mix(in srgb,var(--S) 35%,transparent);min-width:0}
.koka-client:last-child{border-bottom:0}
.koka-dot{width:8px;height:8px;border-radius:50%;background:var(--c);flex:0 0 auto;box-shadow:0 0 0 3px color-mix(in srgb,var(--c) 12%,transparent)}
.koka-dot.on{background:var(--O);box-shadow:0 0 0 3px color-mix(in srgb,var(--O) 15%,transparent)}
.koka-client-main{flex:1 1 auto;min-width:0}
.koka-client-name{display:block;font-size:.83rem;font-weight:600;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.koka-client-ip{display:block;font-family:var(--M);font-size:.68rem;color:var(--c);overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.koka-client-badge{width:28px;height:28px;flex:0 0 auto;border-radius:50%;display:grid;place-items:center;font-size:.72rem;font-weight:800;text-transform:uppercase;background:hsl(var(--h,220) 55% 50% / .18);color:hsl(var(--h,220) 80% 72%);border:1px solid hsl(var(--h,220) 60% 55% / .28)}
.koka-client-badge.on{box-shadow:0 0 0 2px color-mix(in srgb,var(--O) 22%,transparent)}
.koka-client-state{font-size:.64rem;color:var(--c);white-space:nowrap;flex:0 0 auto}
.koka-client-state.on{color:var(--O)}
.koka-client-state.off{color:#fff}
.koka-client.off{opacity:.55}
.koka-client-link{width:26px;height:26px;flex:0 0 auto;padding:0;display:grid;place-items:center;border:1px solid transparent;border-radius:8px;background:transparent;color:var(--c);cursor:pointer;opacity:.55;transition:opacity .12s ease,color .12s ease,border-color .12s ease,background .12s ease}
.koka-client:hover .koka-client-link{opacity:.85}
.koka-client-link:hover{opacity:1;color:var(--a);border-color:color-mix(in srgb,var(--a) 42%,transparent);background:color-mix(in srgb,var(--a) 9%,transparent)}
.koka-client-link .koka-ico{width:15px;height:15px}
.koka-lease{display:flex;flex-direction:column;gap:10px;margin:10px 0 16px}
.koka-lease label{display:flex;flex-direction:column;gap:4px}
.koka-lease label>span{font-size:.64rem;font-weight:600;letter-spacing:.05em;text-transform:uppercase;color:var(--c)}
.koka-note{margin-top:10px;font-size:.66rem;color:var(--c);display:flex;justify-content:space-between;gap:8px;font-variant-numeric:tabular-nums}
.koka-ports{display:flex;flex-direction:column;gap:4px}
.koka-port{display:flex;align-items:center;gap:10px;padding:8px 0;border-bottom:1px solid color-mix(in srgb,var(--S) 35%,transparent);min-width:0}
.koka-port:last-child{border-bottom:0}
.koka-port-name{font-family:var(--M);font-size:.8rem;font-weight:600;flex:0 0 auto}
.koka-role{font-size:.6rem;font-weight:700;letter-spacing:.08em;padding:.12em .4em;border-radius:6px;background:color-mix(in srgb,var(--a) 12%,var(--V));color:var(--a);flex:0 0 auto}
.koka-port-main{flex:1 1 auto;min-width:0}
.koka-port-speed{display:block;font-size:.72rem;color:var(--c)}
.koka-port-bytes{display:block;font-size:.68rem;color:var(--c);font-family:var(--M);overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.koka-port-chip{display:inline-block;padding:1px 7px;border-radius:999px;border:1px solid color-mix(in srgb,var(--S) 55%,transparent);font-size:.64rem;font-variant-numeric:tabular-nums}
.koka-actions{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:8px}
.koka-action{display:flex;align-items:center;gap:9px;padding:10px;border-radius:12px;border:1px solid color-mix(in srgb,var(--S) 50%,transparent);background:color-mix(in srgb,var(--V) 45%,transparent);color:var(--d);text-decoration:none;font-size:.8rem;font-weight:600;min-width:0;transition:background .15s,border-color .15s,transform .15s}
.koka-action:hover{background:color-mix(in srgb,var(--a) 10%,var(--V));border-color:color-mix(in srgb,var(--a) 35%,transparent);transform:translateY(-1px)}
.koka-action .koka-ico{width:17px;height:17px;color:var(--a);flex:0 0 auto}
.koka-hero-list .koka-action{border-color:color-mix(in srgb,var(--qa,var(--a)) 26%,transparent);background:color-mix(in srgb,var(--qa,var(--a)) 6%,color-mix(in srgb,var(--V) 45%,transparent))}
.koka-hero-list .koka-action:hover{background:color-mix(in srgb,var(--qa,var(--a)) 13%,var(--V));border-color:color-mix(in srgb,var(--qa,var(--a)) 45%,transparent)}
.koka-hero-list .koka-action .koka-ico{color:var(--qa,var(--a))}
.koka-action span:last-child{overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.koka-res{display:flex;flex-direction:column;gap:14px}
.koka-gauges{display:grid;grid-template-columns:repeat(4,minmax(0,1fr));gap:0;padding:0;border:0;border-radius:0;background:none}
.koka-gauge{display:flex;align-items:center;gap:12px;padding:8px 18px;border:0;background:none;border-radius:0;min-width:0}
.koka-gauge + .koka-gauge{border-inline-start:1px solid color-mix(in srgb,var(--S) 25%,transparent)}
.koka-gauge .koka-gauge-ring{width:76px;height:76px;flex:0 0 auto;background:conic-gradient(var(--g,var(--a)) calc(var(--p)*1%),var(--E) 0)}
.koka-gauge .koka-gauge-ring::before{inset:6px}
.koka-gauge-ring .koka-ring-val b{font-size:.95rem}
.koka-gauge-ring .koka-ring-val small{display:none}
.koka-gauge-info{display:flex;flex-direction:column;gap:2px;min-width:0}
.koka-gauge-label{font-size:.6rem;font-weight:700;letter-spacing:.08em;text-transform:uppercase;color:var(--c)}
.koka-gauge-sub{font-size:.66rem;color:var(--c);line-height:1.3;display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical;overflow:hidden}
.koka-res-mid{display:grid;grid-template-columns:minmax(0,1.35fr) minmax(0,1fr);gap:18px;align-items:start}
.koka-res-main{min-width:0}
.koka-res-head{display:flex;justify-content:space-between;align-items:center;gap:10px;font-size:.7rem;color:var(--c);margin-bottom:6px}
.koka-res-legend{display:inline-flex;align-items:center;gap:6px}
.koka-res-legend i{width:8px;height:8px;border-radius:3px;display:inline-block}
.koka-res-legend i.cpu{background:var(--a)}
.koka-res-legend i.ram{background:var(--O);margin-inline-start:4px}
.koka-res-scale{font-size:.62rem;color:var(--c);opacity:.75;margin-inline-start:6px;font-variant-numeric:tabular-nums}
.koka-res-chart{width:100%;height:100px;display:block;border:1px solid color-mix(in srgb,var(--S) 22%,transparent);border-radius:10px;background:color-mix(in srgb,var(--an) 20%,transparent)}
.koka-res-chart .area{fill:var(--a);opacity:.24}
.koka-res-chart .cpu{stroke:var(--a);fill:none;stroke-width:1.4;vector-effect:non-scaling-stroke}
.koka-res-chart .ram{stroke:var(--O);fill:none;stroke-width:1.4;vector-effect:non-scaling-stroke}
.koka-res-side{display:flex;flex-direction:column;gap:9px;min-width:0}
.koka-res-stack{display:flex;height:10px;border-radius:6px;overflow:hidden;background:var(--E);gap:2px}
.koka-res-stack i{display:block;height:100%;min-width:2px}
.koka-res-list{display:flex;flex-direction:column;gap:4px;min-width:0}
.koka-res-row{display:flex;align-items:center;gap:8px;font-size:.78rem;min-width:0}
.koka-res-row i{width:8px;height:8px;border-radius:50%;flex:0 0 auto}
.koka-res-row span{flex:1 1 auto;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;color:var(--c)}
.koka-res-row b{font-weight:600;font-variant-numeric:tabular-nums;white-space:nowrap}
.koka-res-row em{font-style:normal;font-size:.68rem;color:var(--c);min-width:3.7em;text-align:right;font-variant-numeric:tabular-nums}
.koka-res-note{font-size:.68rem;color:var(--c);min-height:1em}
.koka-proc{border-top:1px solid color-mix(in srgb,var(--S) 40%,transparent);padding-top:10px;min-width:0}
.koka-proc .koka-res-head{margin-bottom:4px}
.koka-proc-sort{display:inline-flex;gap:4px;margin-inline-start:auto;margin-inline-end:8px}
.koka-sort-btn{font:inherit;font-size:.64rem;font-weight:600;padding:3px 9px;border-radius:999px;border:1px solid color-mix(in srgb,var(--S) 50%,transparent);background:transparent;color:var(--c);cursor:pointer}
.koka-sort-btn.active{background:color-mix(in srgb,var(--a) 16%,transparent);border-color:color-mix(in srgb,var(--a) 45%,transparent);color:var(--d)}
.koka-proc-row{display:grid;grid-template-columns:minmax(0,1.5fr) minmax(0,1fr) 54px 78px;gap:8px;align-items:center;padding:5px 0;border-top:1px solid color-mix(in srgb,var(--S) 30%,transparent);font-size:.74rem;min-width:0}
.koka-proc-head{border-top:0;padding:0 0 2px;font-size:.58rem;letter-spacing:.07em;text-transform:uppercase;color:var(--c)}
.koka-proc-row .r{text-align:right}
.koka-proc-name{overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font-weight:600;color:var(--d)}
.koka-proc-comp{display:flex;align-items:center;gap:6px;min-width:0;color:var(--c);font-size:.7rem}
.koka-proc-comp i{width:7px;height:7px;border-radius:50%;flex:0 0 auto}
.koka-proc-comp span{overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.koka-proc-cpu,.koka-proc-mem{text-align:right;font-variant-numeric:tabular-nums;white-space:nowrap}
.koka-proc-cpu{color:var(--c)}
.koka-empty{color:var(--c);font-size:.8rem;font-style:italic}
.koka-vpns{display:flex;flex-wrap:wrap;gap:6px;margin-top:2px}
.koka-vpn{font-size:.7rem;padding:.2em .55em;border-radius:999px;background:color-mix(in srgb,var(--V) 60%,transparent);border:1px solid color-mix(in srgb,var(--S) 45%,transparent);color:var(--c);font-family:var(--M)}
.koka-ico{display:inline-block;background:currentColor;-webkit-mask-position:center;-webkit-mask-size:contain;-webkit-mask-repeat:no-repeat;mask-position:center;mask-size:contain;mask-repeat:no-repeat}
.koka-ico-router{-webkit-mask-image:var(--kd-router);mask-image:var(--kd-router);width:28px;height:28px}
.koka-ico-net{-webkit-mask-image:var(--kd-globe);mask-image:var(--kd-globe)}
.koka-ico-sys{-webkit-mask-image:var(--kd-cpu);mask-image:var(--kd-cpu)}
.koka-ico-users{-webkit-mask-image:var(--kd-users);mask-image:var(--kd-users)}
.koka-ico-link{-webkit-mask-image:var(--kd-link);mask-image:var(--kd-link)}
.koka-ico-plug{-webkit-mask-image:var(--kd-plug);mask-image:var(--kd-plug)}
.koka-ico-bolt{-webkit-mask-image:var(--kd-bolt);mask-image:var(--kd-bolt)}
.koka-ico-refresh{-webkit-mask-image:var(--koka-ico-reset);mask-image:var(--koka-ico-reset)}
.koka-ico-net2{-webkit-mask-image:var(--kd-net);mask-image:var(--kd-net)}
.koka-ico-shield{-webkit-mask-image:var(--kd-shield);mask-image:var(--kd-shield)}
.koka-ico-dns{-webkit-mask-image:var(--kd-dns);mask-image:var(--kd-dns)}
.koka-ico-dhcp{-webkit-mask-image:var(--kd-dhcp);mask-image:var(--kd-dhcp)}
.koka-ico-reboot{-webkit-mask-image:var(--kd-reboot);mask-image:var(--kd-reboot)}
.koka-ico-pulse{-webkit-mask-image:var(--kd-pulse);mask-image:var(--kd-pulse)}
.koka-ico-sliders{-webkit-mask-image:var(--kd-sliders);mask-image:var(--kd-sliders)}
.koka-ico-services{-webkit-mask-image:var(--kd-services);mask-image:var(--kd-services)}
@media (max-width:1100px){.koka-card.span7,.koka-card.span5{grid-column:span 6}.koka-hero-metrics{grid-template-columns:repeat(3,minmax(0,1fr))}.koka-gauges{grid-template-columns:repeat(2,minmax(0,1fr))}.koka-gauge:nth-child(3){border-inline-start:0;border-top:1px solid color-mix(in srgb,var(--S) 25%,transparent)}.koka-gauge:nth-child(4){border-top:1px solid color-mix(in srgb,var(--S) 25%,transparent)}}
@media (max-width:760px){.koka-card,.koka-card.span7,.koka-card.span5{grid-column:span 12}.koka-hero{grid-template-columns:1fr;padding:16px}.koka-hero-metrics{grid-template-columns:repeat(2,minmax(0,1fr))}.koka-grid{gap:12px}.koka-card{border-radius:14px}.koka-actions{grid-template-columns:1fr}.koka-hero-name{font-size:1.3rem}.koka-hero-actions .koka-action{flex:1 1 auto;justify-content:center}.koka-sys-top .koka-ring{width:84px;height:84px}.koka-gauges{grid-template-columns:repeat(2,minmax(0,1fr))}.koka-res-mid{grid-template-columns:1fr}.koka-res-chart{height:96px}.koka-proc-row{grid-template-columns:minmax(0,1fr) 50px 72px}.koka-proc-comp,.koka-proc-head span:nth-child(2){display:none}}
@media (prefers-reduced-motion:reduce){.koka-action,.koka-bar i{transition:none}.koka-aurora i{animation:none}}
@media (max-width:1023px),(pointer:coarse){.koka-aurora i{animation:none!important;will-change:auto!important}.koka-glass .koka-card,.koka-glass .koka-hero{-webkit-backdrop-filter:none!important;backdrop-filter:none!important}.koka-glass .koka-card{background:color-mix(in srgb,var(--an) 92%,transparent)!important}.koka-glass .koka-hero{background:linear-gradient(130deg,color-mix(in srgb,var(--a) 22%,var(--an)),var(--an))!important}}
/* ==== Редизайн главной: hero, топология, действия, клиенты, трафик ==== */
.koka-topo-node, .koka-topo-router-link { cursor: pointer; -webkit-tap-highlight-color: transparent; }
.koka-topo-router-link { display: flex; flex-direction: column; align-items: center; gap: 2px; flex: 0 0 auto; color: var(--fs-text); text-decoration: none; border-radius: 16px; transition: background .16s ease; }
.koka-topo-router-link:hover { background: color-mix(in srgb, var(--a) 6%, transparent); }
.koka-topo-router-link .koka-topo-svg { transition: transform .16s ease, filter .3s ease; }
.koka-topo-router-link:hover .koka-topo-svg { transform: translateY(-2px); }
.koka-topo-node:focus-visible, .koka-topo-router-link:focus-visible { outline: 2px solid color-mix(in srgb, var(--a) 70%, transparent); outline-offset: 3px; border-radius: 12px; }
.koka-topo-node:hover .koka-topo-label { color: var(--a); }
.koka-topo-node .koka-topo-label::after { content: "›"; opacity: 0; margin-left: 3px; transition: opacity .15s; }
.koka-topo-node:hover .koka-topo-label::after, .koka-topo-node:focus-visible .koka-topo-label::after { opacity: .6; }

.koka-dash a.koka-action { position: relative; }
.koka-dash a.koka-action .koka-act-dot { margin-inline-start: auto; width: 8px; height: 8px; border-radius: 50%; flex: 0 0 auto; background: color-mix(in srgb, var(--c) 34%, transparent); box-shadow: 0 0 0 3px color-mix(in srgb, var(--c) 8%, transparent); transition: background .2s, box-shadow .2s; }
.koka-dash a.koka-action .koka-act-dot.on { background: #34d399; box-shadow: 0 0 0 3px color-mix(in srgb, #34d399 20%, transparent); }
.koka-dash a.koka-action .koka-act-dot.off { background: color-mix(in srgb, var(--c) 38%, transparent); }
.koka-dash a.koka-action.is-danger { color: #fb7185 !important; border-color: color-mix(in srgb, #fb7185 34%, transparent) !important; background: color-mix(in srgb, #fb7185 8%, color-mix(in srgb, var(--V) 45%, transparent)) !important; }
.koka-dash a.koka-action.is-danger .koka-ico { color: #fb7185; }
.koka-dash a.koka-action.is-danger:hover { background: color-mix(in srgb, #fb7185 15%, var(--V)) !important; border-color: color-mix(in srgb, #fb7185 58%, transparent) !important; }
.koka-dash a.koka-action.is-danger::after { content: "!"; display: inline-flex; align-items: center; justify-content: center; width: 15px; height: 15px; margin-inline-start: auto; border-radius: 50%; background: color-mix(in srgb, #fb7185 22%, transparent); color: #fb7185; font-size: .64rem; font-weight: 800; line-height: 1; flex: 0 0 auto; }

.koka-vital[data-state="off"] .koka-vital-ring .v { stroke: transparent; }
.koka-vital[data-state="off"] .koka-vital-txt b { color: color-mix(in srgb, var(--fs-text) 42%, transparent); }
.koka-vital-temp[data-state="off"] { color: color-mix(in srgb, var(--fs-text) 55%, transparent); background: color-mix(in srgb, var(--fs-text) 6%, transparent); }

#view .koka-net-extra { margin: 0 0 4px; padding: 0; border: 0; display: grid; grid-template-columns: repeat(auto-fit, minmax(150px, 1fr)); gap: 8px; align-items: stretch; }
#view .koka-net-extra > .koka-det-empty { grid-column: 1 / -1; padding: 10px 12px; border: 1px dashed color-mix(in srgb, var(--S) 60%, transparent); border-radius: 12px; color: color-mix(in srgb, var(--c) 66%, transparent); font-size: .78rem; background: color-mix(in srgb, var(--an) 40%, transparent); }
.koka-det { display: flex; flex-direction: column; gap: 6px; min-width: 0; padding: 9px 10px; border: 1px solid color-mix(in srgb, var(--S) 52%, transparent); border-radius: 12px; background: linear-gradient(150deg, color-mix(in srgb, var(--a) 6%, color-mix(in srgb, var(--V) 36%, transparent)), color-mix(in srgb, var(--V) 28%, transparent)); transition: border-color .15s ease, background .15s ease; }
.koka-det:hover { border-color: color-mix(in srgb, var(--a) 38%, transparent); background: color-mix(in srgb, var(--a) 8%, color-mix(in srgb, var(--V) 30%, transparent)); }
.koka-det-head { display: flex; align-items: center; gap: 7px; min-width: 0; }
.koka-det-ico { width: 17px; height: 17px; flex: 0 0 auto; opacity: .92; }
.koka-det-name { flex: 1 1 auto; min-width: 0; font-weight: 650; font-size: .86rem; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.koka-det-meta { display: flex; align-items: center; gap: 7px; min-width: 0; padding-inline-start: 24px; }
.koka-det-params { padding: 0 !important; flex: 1 1 auto; min-width: 0; font-size: .7rem; line-height: 1.35; color: color-mix(in srgb, var(--c) 72%, transparent); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.koka-det .koka-net-pill { flex: 0 0 auto; display: inline-flex; align-items: center; gap: .35em; padding: 1px 8px; font-size: .68rem; line-height: 1.65; white-space: nowrap; }
.koka-net-pill.muted { background: color-mix(in srgb, var(--c) 12%, transparent); color: color-mix(in srgb, var(--c) 68%, transparent); }
.koka-net-pill.error { background: color-mix(in srgb, var(--K, #f87171) 15%, transparent); color: var(--K, #f87171); }
.koka-net-pill.error::before { content: "!"; font-weight: 800; }
.koka-net-switch { position: relative; flex: 0 0 auto; width: 32px; height: 18px; padding: 0; border: 1px solid color-mix(in srgb, var(--S) 66%, transparent); border-radius: 999px; background: color-mix(in srgb, var(--c) 12%, transparent); cursor: pointer; transition: background .18s ease, border-color .18s ease, opacity .15s; }
.koka-net-switch i { position: absolute; top: 50%; left: 2px; width: 13px; height: 13px; margin-top: -6.5px; border-radius: 50%; background: color-mix(in srgb, var(--c) 78%, transparent); box-shadow: 0 1px 3px rgba(0, 0, 0, .28); transition: transform .18s ease, background .18s ease; }
.koka-net-switch.on { background: color-mix(in srgb, var(--O, #34d399) 36%, transparent); border-color: color-mix(in srgb, var(--O, #34d399) 58%, transparent); }
.koka-net-switch.on i { transform: translateX(14px); background: #34d399; }
.koka-net-switch:hover { border-color: color-mix(in srgb, var(--a) 60%, transparent); }
.koka-net-switch:focus-visible { outline: 2px solid color-mix(in srgb, var(--a) 65%, transparent); outline-offset: 2px; }
.koka-net-switch.is-busy { opacity: .55; cursor: wait; }
.koka-det.is-off { opacity: .72; }
.koka-det.is-off .koka-det-name { color: color-mix(in srgb, var(--c) 76%, transparent); }
.koka-det.is-off .koka-det-params { color: color-mix(in srgb, var(--c) 50%, transparent); }

.koka-traffic { margin-top: 2px; padding: 10px 12px 8px; border: 1px solid color-mix(in srgb, var(--S) 46%, transparent); border-radius: 12px; background: color-mix(in srgb, var(--an) 40%, transparent); }
.koka-traffic-head { display: flex; align-items: center; gap: 8px 10px; flex-wrap: wrap; font-size: .66rem; color: var(--c); margin-bottom: 7px; }
.koka-traffic-vals { display: flex; flex-wrap: wrap; gap: 6px; margin-bottom: 6px; }
.koka-tv { display: inline-flex; align-items: center; gap: 5px; height: 23px; padding: 0 8px; border-radius: 999px; border: 1px solid color-mix(in srgb, var(--S) 48%, transparent); background: color-mix(in srgb, var(--V) 42%, transparent); font-size: .68rem; color: color-mix(in srgb, var(--c) 68%, transparent); white-space: nowrap; }
.koka-tv i { font-style: normal; font-size: .8rem; font-weight: 700; line-height: 1; }
.koka-tv b { font-size: .7rem; font-weight: 700; color: var(--d); font-variant-numeric: tabular-nums; }
.koka-tv.rx { border-color: color-mix(in srgb, var(--a) 24%, transparent); }
.koka-tv.rx i, .koka-tv.rx b { color: var(--a); }
.koka-tv.tx { border-color: color-mix(in srgb, var(--O) 24%, transparent); }
.koka-tv.tx i, .koka-tv.tx b { color: var(--O); }
.koka-traffic .koka-spark { height: 54px; margin-top: 0; opacity: .97; }
.koka-traffic.idle .koka-spark { opacity: .5; }
.koka-traffic .koka-spark .rx { stroke: var(--a); }
.koka-traffic .koka-spark .tx { stroke: var(--O); }

.koka-hbars { display: flex; flex-direction: column; gap: 11px; }
.koka-hbar-head { display: flex; align-items: center; justify-content: space-between; gap: 10px; margin-bottom: 5px; font-size: .74rem; color: var(--c); }
.koka-hbar-label { min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.koka-hbar-val { flex: 0 0 auto; color: var(--d); font-weight: 650; font-variant-numeric: tabular-nums; white-space: nowrap; }
.koka-hbar .koka-bar { height: 8px; }
.koka-hbar .koka-bar i { background: linear-gradient(90deg, #a78bfa, #7c9cff); }
.koka-hbar:nth-child(2) .koka-bar i { background: linear-gradient(90deg, #38bdf8, #2dd4bf); }
.koka-hbar.is-warn .koka-bar i { background: linear-gradient(90deg, #fbbf24, #fb923c); }
.koka-hbar.is-bad .koka-bar i { background: linear-gradient(90deg, #fb7185, #f43f5e); }
.koka-hbar.is-na { opacity: .65; }
.koka-hbar.is-na .koka-bar i { width: 0 !important; }
.koka-sys-rows { display: flex; flex-direction: column; gap: 7px; margin-top: 2px; }
.koka-sys-rows .koka-row { padding-top: 7px; border-top: 1px solid color-mix(in srgb, var(--S) 30%, transparent); }
.koka-sys-rows .koka-value { white-space: nowrap; overflow: hidden; text-overflow: ellipsis; max-width: 62%; }

.koka-ports-koka { display: flex; flex-direction: column; gap: 6px; }
.koka-ports-koka .koka-port-main { display: contents; }
.koka-ports-koka .koka-port { display: grid; grid-template-columns: 8px 20px minmax(52px, .75fr) auto 74px minmax(112px, 1.25fr) minmax(0, 1fr) 86px; align-items: center; gap: 8px; min-width: 0; padding: 8px 10px; border: 1px solid color-mix(in srgb, var(--S) 42%, transparent); border-radius: 10px; background: color-mix(in srgb, var(--an) 42%, transparent); }
.koka-ports-koka .koka-port:last-child { border-bottom: 1px solid color-mix(in srgb, var(--S) 42%, transparent); }
.koka-ports-koka .koka-port .koka-dot { box-shadow: none; }
.koka-ports-koka .koka-port.off { opacity: .55; }
.koka-ports-koka .koka-port-name { font-family: var(--M, ui-monospace); font-size: .78rem; font-weight: 650; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.koka-ports-koka .koka-role { padding: 2px 5px; font-size: .58rem; text-align: center; white-space: nowrap; }
.koka-ports-koka .koka-role.wan { color: #7db8ff; background: color-mix(in srgb, #7db8ff 14%, var(--V)); }
.koka-ports-koka .koka-port-speed { justify-self: start; padding: 2px 7px; font-size: .64rem; font-weight: 650; white-space: nowrap; }
.koka-ports-koka .koka-port-rates { font-size: .7rem; font-weight: 600; color: var(--d); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; font-variant-numeric: tabular-nums; }
.koka-ports-koka .koka-port-bytes { font-family: var(--M, ui-monospace); font-size: .66rem; color: color-mix(in srgb, var(--c) 76%, transparent); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; text-align: right; }
.koka-ports-koka .koka-port-spark { width: 86px; height: 24px; opacity: .9; }
.koka-ports-koka .koka-port-spark svg { width: 100%; height: 100%; display: block; overflow: visible; }

.koka-clients-tools { display: flex; flex-direction: column; gap: 7px; }
.koka-clients-searchwrap { position: relative; display: flex; align-items: center; }
.koka-clients-searchwrap::before { content: ""; position: absolute; left: 10px; top: 50%; width: 14px; height: 14px; margin-top: -7px; background: color-mix(in srgb, var(--c) 62%, transparent); -webkit-mask: url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 24 24' fill='none' stroke='black' stroke-width='2' stroke-linecap='round'%3E%3Ccircle cx='11' cy='11' r='7'/%3E%3Cpath d='m16.5 16.5 4.5 4.5'/%3E%3C/svg%3E") center / contain no-repeat; mask: url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 24 24' fill='none' stroke='black' stroke-width='2' stroke-linecap='round'%3E%3Ccircle cx='11' cy='11' r='7'/%3E%3Cpath d='m16.5 16.5 4.5 4.5'/%3E%3C/svg%3E") center / contain no-repeat; pointer-events: none; }
.koka-clients-search { width: 100%; height: 32px; padding: 0 10px 0 30px !important; border: 1px solid color-mix(in srgb, var(--S) 55%, transparent) !important; border-radius: 9px !important; background: color-mix(in srgb, var(--an) 42%, transparent) !important; color: var(--d) !important; font: inherit; font-size: .78rem; box-shadow: none !important; outline: none; }
.koka-clients-search:focus { border-color: color-mix(in srgb, var(--a) 58%, transparent) !important; box-shadow: 0 0 0 2px color-mix(in srgb, var(--a) 16%, transparent) !important; }
.koka-clients-search::placeholder { color: color-mix(in srgb, var(--c) 52%, transparent); }
.koka-clients-filters { display: flex; flex-wrap: wrap; gap: 4px; }
.koka-cfilter { display: inline-flex; align-items: center; gap: 5px; height: 26px; padding: 0 9px; border: 1px solid color-mix(in srgb, var(--S) 50%, transparent); border-radius: 999px; background: transparent; color: color-mix(in srgb, var(--c) 72%, transparent); font: inherit; font-size: .68rem; font-weight: 600; cursor: pointer; white-space: nowrap; transition: border-color .14s, background .14s, color .14s; }
.koka-cfilter:hover { color: var(--d); border-color: color-mix(in srgb, var(--a) 36%, transparent); }
.koka-cfilter.is-active { color: var(--d); background: color-mix(in srgb, var(--a) 15%, transparent); border-color: color-mix(in srgb, var(--a) 52%, transparent); }
.koka-cfilter b { font-weight: 700; opacity: .72; font-variant-numeric: tabular-nums; }
.koka-clients { max-height: 312px; overflow-y: auto; overscroll-behavior: contain; scrollbar-width: thin; padding-right: 2px; }
.koka-clients .koka-empty { padding: 20px 12px; }
.koka-client { gap: 9px; padding: 7px 2px; border-bottom: 1px solid color-mix(in srgb, var(--S) 32%, transparent); }
.koka-client:last-child { border-bottom: 0; }
.koka-client:hover { background: color-mix(in srgb, var(--a) 5%, transparent); border-radius: 8px; }
.koka-client-badge { width: 30px; height: 30px; font-size: .74rem; }
.koka-client-main { flex: 1 1 auto; }
.koka-client-name { font-size: .86rem; }
.koka-client-name.is-mac { font-family: var(--M, ui-monospace); font-size: .76rem; font-weight: 600; letter-spacing: .01em; }
.koka-client-ip { font-family: inherit; font-size: .68rem; color: color-mix(in srgb, var(--c) 68%, transparent); }
.koka-client-state { font-size: .62rem; color: color-mix(in srgb, var(--c) 58%, transparent); }
.koka-client-link { width: 28px; height: 28px; opacity: .7; border-color: color-mix(in srgb, var(--S) 42%, transparent); background: color-mix(in srgb, var(--V) 28%, transparent); }
.koka-client-link:hover { opacity: 1; }
.koka-clients-all { margin-top: 2px; }

@media (max-width: 1500px) {
	.koka-ports-koka .koka-port { grid-template-columns: 8px 20px minmax(52px, .8fr) auto 72px minmax(105px, 1.2fr) minmax(0, .95fr); }
	.koka-ports-koka .koka-port-spark { display: none; }
}
@media (max-width: 1280px) {
	.koka-ports-koka .koka-port { gap: 7px; padding: 8px 8px; }
	.koka-ports-koka .koka-port-bytes { font-size: .62rem; }
}
@media (max-width: 1100px) {
	.koka-ports-koka .koka-port { grid-template-columns: 8px 20px minmax(48px, .85fr) auto 68px minmax(96px, 1.3fr); }
	.koka-ports-koka .koka-port-bytes { display: none; }
	#view .koka-net-extra { grid-template-columns: repeat(auto-fit, minmax(142px, 1fr)); }
}
@media (max-width: 760px) {
	.koka-hero { padding: 14px !important; gap: 12px; }
	.koka-hero-main { gap: 11px; align-items: flex-start; }
	.koka-hero-ico { width: 44px; height: 44px; border-radius: 13px; }
	.koka-hero-ico .koka-ico { width: 23px; height: 23px; }
	.koka-hero-name { font-size: 1.25rem; }
	.koka-hero-sub { white-space: normal; overflow: visible; }
	.koka-topo { gap: 4px; padding: 8px 0 2px; }
	.koka-topo-node { width: 84px; }
	.koka-topo-circle { width: 46px; height: 46px; }
	.koka-topo-circle .koka-ico { width: 21px; height: 21px; }
	.koka-topo-link { width: 22px; }
	.koka-topo-svg { width: 100px; height: 82px; }
	.koka-topo-label { font-size: .66rem; }
	.koka-topo-sub { font-size: .6rem; max-width: 100%; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
	.koka-topo-age { font-size: .58rem; }
	.koka-topo-live { font-size: .6rem; gap: 4px; }
	.koka-topo-node .koka-hero-spark { width: 30px; height: 9px; }
	.koka-hero-actions { gap: 6px; }
	.koka-hero-list { gap: 6px; }
	.koka-hero-actions .koka-action { font-size: .74rem; padding: 8px 9px; gap: 6px; min-height: 34px; }
	.koka-hero-actions .koka-action .koka-ico { width: 15px; height: 15px; }
	.koka-tools { margin-inline-start: 0; width: 100%; justify-content: flex-end; }
	.koka-hero-actions .koka-toolbtn { width: 32px; height: 32px; min-width: 32px; }
	.koka-vitals { width: 100%; justify-content: flex-start; gap: 12px; }
	#view .koka-net-extra { grid-template-columns: 1fr 1fr; }
	.koka-det { padding: 8px 9px; }
	.koka-det-meta { padding-inline-start: 0; }
	.koka-clients { max-height: none; overflow: visible; }
	.koka-clients-tools { gap: 6px; }
	.koka-cfilter { height: 25px; padding: 0 8px; font-size: .64rem; }
	.koka-ports-koka .koka-port { grid-template-columns: 8px 20px minmax(0, 1fr) auto auto; row-gap: 3px; gap: 6px 7px; padding: 8px 9px; }
	.koka-ports-koka .koka-port-rates { grid-column: 3 / -1; grid-row: 2; }
	.koka-ports-koka .koka-port-bytes, .koka-ports-koka .koka-port-spark { display: none; }
	.koka-sys-rows .koka-value { max-width: 68%; }
}
@media (max-width: 420px) {
	#view .koka-net-extra { grid-template-columns: 1fr; }
	.koka-hero-name { font-size: 1.12rem; }
	.koka-hero-actions .koka-action { flex: 1 1 auto; justify-content: center; }
	.koka-topo { gap: 2px; }
	.koka-topo-node { width: 88px; }
	.koka-topo-link { width: 14px; }
	.koka-topo-svg { width: 86px; height: 74px; }
	.koka-cfilter { padding: 0 7px; }
}

.koka-cmodal { position: fixed; inset: 0; z-index: 10000; display: flex; align-items: center; justify-content: center; padding: 18px; background: rgba(4, 8, 16, .64); -webkit-backdrop-filter: blur(4px); backdrop-filter: blur(4px); }
.koka-cmodal-box { width: min(430px, 100%); max-height: 90vh; overflow-y: auto; border-radius: 16px; padding: 18px 18px 16px; background: var(--an, #101724); border: 1px solid color-mix(in srgb, #fb7185 40%, var(--S, #263247)); box-shadow: 0 24px 60px rgba(0, 0, 0, .5); color: var(--d, #eef2f8); display: flex; flex-direction: column; gap: 11px; }
.koka-cmodal-ico { width: 42px; height: 42px; border-radius: 12px; display: inline-flex; align-items: center; justify-content: center; background: color-mix(in srgb, #fb7185 16%, transparent); color: #fb7185; }
.koka-cmodal-ico .koka-ico { width: 22px; height: 22px; }
.koka-cmodal-title { margin: 0; font-size: 1.05rem; font-weight: 750; line-height: 1.25; color: var(--d, #eef2f8); }
.koka-cmodal-text { margin: 0; font-size: .82rem; line-height: 1.5; color: color-mix(in srgb, var(--d, #eef2f8) 78%, transparent); }
.koka-cmodal-warn { padding: 8px 10px; border-radius: 9px; font-size: .74rem; line-height: 1.45; background: color-mix(in srgb, #fbbf24 12%, transparent); border: 1px solid color-mix(in srgb, #fbbf24 32%, transparent); color: #fcd34d; }
.koka-cmodal-msg { font-size: .78rem; line-height: 1.4; min-height: 1.1em; color: color-mix(in srgb, var(--d, #eef2f8) 72%, transparent); }
.koka-cmodal-msg:empty { display: none; }
.koka-cmodal-msg.err { color: #fb7185; }
.koka-cmodal-msg.ok { color: #34d399; }
.koka-cmodal-btns { display: flex; justify-content: flex-end; gap: 8px; margin-top: 2px; flex-wrap: wrap; }
.koka-cbtn { height: 36px; padding: 0 14px; border-radius: 10px; border: 1px solid color-mix(in srgb, var(--S, #263247) 70%, transparent); background: color-mix(in srgb, var(--an, #101724) 60%, transparent); color: var(--d, #eef2f8); font: inherit; font-size: .8rem; font-weight: 650; cursor: pointer; white-space: nowrap; transition: background .15s, border-color .15s, opacity .15s; }
.koka-cbtn:hover { border-color: color-mix(in srgb, var(--a) 45%, transparent); }
.koka-cbtn:focus-visible { outline: 2px solid color-mix(in srgb, var(--a) 70%, transparent); outline-offset: 2px; }
.koka-cbtn.danger { background: #e14b62; border-color: #f06478; color: #fff; }
.koka-cbtn.danger:hover { background: #f05a70; }
.koka-cbtn[disabled] { opacity: .55; cursor: wait; }

	`));
}

return view.extend({
	load: function() {
		return null;
	},

	render: function() {
		noBatch();
		ensureStyles();
		ensureAurora();

		const refs = this.refs = {};

		const heroPill = pill('Проверка…', true);
		const heroName = E('h2', { 'class': 'koka-hero-name' }, '—');
		const heroModel = E('div', { 'class': 'koka-hero-sub' }, '—');
		const heroFw = E('div', { 'class': 'koka-hero-sub' }, '—');
		const hero = E('section', { 'class': 'koka-hero' }, [
			E('div', { 'class': 'koka-hero-main' }, [
				E('span', { 'class': 'koka-hero-ico' }, E('span', { 'class': 'koka-ico koka-ico-router' })),
				E('div', { style: 'min-width:0' }, [
					E('div', { 'class': 'koka-kicker' }, 'Роутер'),
					heroName,
					heroModel,
					heroFw
				])
			]),
			E('div', { 'class': 'koka-hero-status' }, heroPill),
			E('div', { 'class': 'koka-hero-metrics' })
		]);

		function metric(label) {
			const value = E('b', {}, '—');
			const metric = E('div', { 'class': 'koka-metric' }, [
				E('span', { 'class': 'koka-metric-label' }, label),
				value
			]);

			return { el: metric, value: value };
		}

		const mWan = metric(_('WAN IP'));
		const mClients = metric('Клиенты');
		const mCpu = metric(_('CPU'));
		const mRam = metric('ОЗУ');
		const mTemp = metric('Температура');

		[ mWan, mClients, mCpu, mRam, mTemp ].forEach(function(m) {
			hero.lastElementChild.appendChild(m.el);
		});

		const editBtn = E('button', {
			'class': 'koka-action koka-edit-btn',
			'type': 'button',
			'title': 'Настроить дашборд'
		}, [
			E('span', { 'class': 'koka-ico koka-ico-sliders' }),
			E('span', {}, 'Настроить')
		]);

		const actions = E('div', { 'class': 'koka-hero-actions' }, [
			E('button', {
				'class': 'koka-action',
				'type': 'button',
				'click': ui.createHandlerFn(this, function() {
					return fetchAll().then(L.bind(this.update, this));
				})
			}, [
				E('span', { 'class': 'koka-ico koka-ico-refresh' }),
				E('span', {}, 'Обновить')
			]),
			action(L.url('admin/network/network'), 'koka-ico-net2', _('Interfaces')),
			action(L.url('admin/services/dnsproxy'), 'koka-ico-dns', _('DNS Proxy')),
			action(L.url('admin/system/reboot'), 'koka-ico-reboot', _('Reboot')),
			editBtn
		]);

		hero.appendChild(actions);

		Object.assign(refs, {
			heroPill: heroPill,
			heroPillText: heroPill.lastElementChild,
			heroName: heroName,
			heroModel: heroModel,
			heroFw: heroFw,
			wanIp: mWan.value,
			clientsMetric: mClients.value,
			cpuMetric: mCpu.value,
			ramMetric: mRam.value,
			tempMetric: mTemp.value
		});

		const internet = card('koka-ico-net', 'Интернет');
		const internetPill = pill('Проверка…', true);
		internet.el.classList.add('span7');
		internet.el.firstElementChild.appendChild(internetPill);
		refs.netPill = internetPill;
		refs.netPillText = internetPill.lastElementChild;

		refs.wanProto = E('span', { 'class': 'koka-value' }, '—');
		refs.wanIpCard = E('span', { 'class': 'koka-value mono' }, '—');
		refs.wanGw = E('span', { 'class': 'koka-value mono' }, '—');
		refs.wanDns = E('span', { 'class': 'koka-value mono' }, '—');
		refs.wanUptime = E('span', { 'class': 'koka-value' }, '—');
		refs.wanRx = E('b', {}, '—');
		refs.wanTx = E('b', {}, '—');
		internet.body.appendChild(row('Подключение', refs.wanProto));
		internet.body.appendChild(row(_('WAN IP'), refs.wanIpCard));
		internet.body.appendChild(row('Шлюз', refs.wanGw));
		internet.body.appendChild(row('DNS', refs.wanDns));
		internet.body.appendChild(row('Время работы', refs.wanUptime));

		const spark = makeSpark();
		const sparkNote = E('span', { 'class': 'koka-spark-note' }, 'последние 2 мин');
		const sparkWrap = E('div', { 'class': 'koka-traffic koka-sparkwrap', 'aria-label': 'График трафика WAN' }, [
			E('div', { 'class': 'koka-traffic-head' }, [
				E('span', { 'class': 'koka-sparktitle' }, 'Трафик WAN'),
				E('span', { 'class': 'koka-sparklegend' }, [
					E('i', { 'class': 'rx' }), E('span', {}, 'вход'),
					E('i', { 'class': 'tx' }), E('span', {}, 'исход')
				]),
				sparkNote
			]),
			E('div', { 'class': 'koka-traffic-vals' }, [
				E('span', { 'class': 'koka-tv rx' }, [ E('i', {}, '↓'), E('span', { 'class': 'koka-tv-k' }, 'входящий'), refs.wanRx ]),
				E('span', { 'class': 'koka-tv tx' }, [ E('i', {}, '↑'), E('span', { 'class': 'koka-tv-k' }, 'исходящий'), refs.wanTx ])
			]),
			spark
		]);

		internet.body.appendChild(sparkWrap);
		refs.wanSpark = spark;
		refs.sparkWrap = sparkWrap;
		refs.sparkNote = sparkNote;

		const system = card('koka-ico-sys', 'Система');
		system.el.classList.add('span5');

		/* CPU/ОЗУ/температура живут в шапке (vitals), поэтому в «Системе»
		 * оставляем только то, чего там нет: накопители, нагрузку и аптайм. */
		function hbar(label, cls) {
			const value = E('b', { 'class': 'koka-hbar-val' }, '—');
			const fill = E('i');
			const barEl = E('div', { 'class': 'koka-bar ' + (cls || '') }, [ fill ]);
			const el = E('div', { 'class': 'koka-hbar' }, [
				E('div', { 'class': 'koka-hbar-head' }, [
					E('span', { 'class': 'koka-hbar-label' }, label),
					value
				]),
				barEl
			]);

			return { el: el, value: value, fill: fill, bar: barEl };
		}

		const rootBar = hbar('Флеш (rootfs)');
		const tmpBar = hbar('/tmp');
		refs.rootBar = rootBar;
		refs.tmpBar = tmpBar;
		refs.load = E('span', { 'class': 'koka-value' }, '—');
		refs.uptime = E('span', { 'class': 'koka-value' }, '—');
		system.body.appendChild(E('div', { 'class': 'koka-hbars' }, [ rootBar.el, tmpBar.el ]));
		system.body.appendChild(E('div', { 'class': 'koka-sys-rows' }, [
			row('Средняя нагрузка', refs.load),
			row('Аптайм', refs.uptime)
		]));

		const clients = card('koka-ico-users', 'Клиенты');
		clients.el.classList.add('span5');
		refs.clientsCount = E('span', { 'class': 'koka-pill muted' }, '—');
		clients.el.firstElementChild.appendChild(refs.clientsCount);

		refs.clientsAll = [];
		refs.clientsFilter = 'all';
		refs.clientsQuery = '';

		const clientsSearch = E('input', {
			'type': 'search', 'class': 'koka-clients-search',
			'placeholder': 'Поиск: имя, IP или MAC', 'aria-label': 'Поиск среди клиентов',
			'autocomplete': 'off', 'autocapitalize': 'off', 'spellcheck': 'false'
		});
		const clientsFilters = E('div', { 'class': 'koka-clients-filters', 'role': 'group', 'aria-label': 'Фильтр клиентов' });
		const clientsList = E('div', { 'class': 'koka-clients', 'aria-live': 'polite' });
		refs.clients = clientsList;
		refs.clientsNote = E('div', { 'class': 'koka-note' }, '—');

		const CLIENT_FILTERS = [
			[ 'all', 'Все' ],
			[ 'wifi', 'Беспроводные' ],
			[ 'wired', 'Проводные' ]
		];

		function renderClientFilters(all) {
			let wifi = 0, wired = 0;

			all.forEach(function(c) {
				if (c.type === 'wifi') wifi++; else wired++;
			});

			const counts = { all: all.length, wifi: wifi, wired: wired };

			clientsFilters.textContent = '';
			CLIENT_FILTERS.forEach(function(f) {
				clientsFilters.appendChild(E('button', {
					'type': 'button',
					'class': 'koka-cfilter' + (refs.clientsFilter === f[0] ? ' is-active' : ''),
					'data-filter': f[0],
					'aria-pressed': refs.clientsFilter === f[0] ? 'true' : 'false',
					'click': function() {
						if (refs.clientsFilter === f[0]) return;
						refs.clientsFilter = f[0];
						renderClients();
					}
				}, [ f[1], E('b', {}, String(counts[f[0]])) ]));
			});
		}

		function clientRow(client) {
			const display = String(client.name || client.mac || '?').trim() || '?';
			const macLike = macName(display);
			const initial = (display.replace(/[^0-9A-Za-zА-Яа-яЁё]/g, '').charAt(0) || '?').toUpperCase();
			let hue = 0;

			for (let i = 0; i < display.length; i++)
				hue = (hue * 31 + display.charCodeAt(i)) % 360;

			const typeLabel = client.type === 'wifi' ? 'Wi-Fi' : 'LAN';
			const sub = (client.ip || '—') + ' · ' + typeLabel;
			const lease = E('button', {
				'class': 'koka-client-link',
				'type': 'button',
				'title': 'Назначить постоянную аренду',
				'aria-label': 'Постоянная аренда для ' + display
			}, E('span', { 'class': 'koka-ico koka-ico-link' }));

			lease.addEventListener('click', function(ev) {
				ev.preventDefault();
				staticLease(client);
			});

			return E('div', {
				'class': 'koka-client' + (client.online ? '' : ' off'),
				'title': display + (client.mac ? ' · ' + client.mac : '') + (client.online ? ' · в сети' : ' · не в сети')
			}, [
				E('span', {
					'class': 'koka-client-badge' + (client.online ? ' on' : ''),
					'style': '--h:' + hue,
					'title': client.online ? 'в сети' : 'не в сети',
					'aria-hidden': 'true'
				}, initial),
				E('div', { 'class': 'koka-client-main' }, [
					E('span', { 'class': 'koka-client-name' + (macLike ? ' is-mac' : '') }, display),
					E('span', { 'class': 'koka-client-ip' }, sub)
				]),
				client.online ? '' : E('span', { 'class': 'koka-client-state off' }, 'офлайн'),
				lease
			]);
		}

		function renderClients() {
			const all = refs.clientsAll || [];
			renderClientFilters(all);

			const q = String(refs.clientsQuery || '').trim().toLowerCase();
			const toks = q ? q.split(/\s+/) : [];
			const list = all.filter(function(c) {
				if (refs.clientsFilter === 'wifi' && c.type !== 'wifi') return false;
				if (refs.clientsFilter === 'wired' && c.type !== 'wired') return false;
				if (!toks.length) return true;

				const hay = [ c.name, c.alias, c.hostname, c.ip, c.mac, c.type === 'wifi' ? 'wi-fi беспроводные wifi' : 'проводные lan' ]
					.join(' ').toLowerCase();

				return toks.every(function(t) { return hay.indexOf(t) >= 0; });
			}).sort(function(a, b) {
				if (a.online !== b.online) return a.online ? -1 : 1;
				return String(a.name || '').localeCompare(String(b.name || ''));
			});

			contentIfChanged(clientsList, list.length
				? list.slice(0, 50).map(clientRow)
				: E('div', { 'class': 'koka-empty koka-clients-empty' },
					all.length ? 'Ничего не найдено' : 'Нет DHCP-аренд'));

			refs.clientsShown = list.length;
		}

		refs.renderClients = renderClients;
		clientsSearch.addEventListener('input', function() {
			refs.clientsQuery = clientsSearch.value || '';
			renderClients();
		});

		clients.body.appendChild(E('div', { 'class': 'koka-clients-tools' }, [
			E('div', { 'class': 'koka-clients-searchwrap' }, clientsSearch),
			clientsFilters
		]));
		clients.body.appendChild(clientsList);
		clients.body.appendChild(refs.clientsNote);
		clients.body.appendChild(E('a', {
			'class': 'koka-action koka-clients-all',
			'href': L.url('admin/network/dhcp')
		}, [
			E('span', { 'class': 'koka-ico koka-ico-users' }),
			E('span', {}, 'Все адреса')
		]));

		const services = card('koka-ico-check', 'Статусы сервисов');
		services.el.classList.add('span5');
		refs.services = E('div', { 'class': 'koka-services' });
		services.body.appendChild(refs.services);

		var svcCache = svcCacheRead();

		if (svcCache)
			contentIfChanged(refs.services, buildServiceRows(svcCache.procs, svcCache.installed));
		else
			contentIfChanged(refs.services, E('div', { 'class': 'koka-empty' }, 'Проверяю службы…'));

		fetchServices(refs);

		if (svcTimer)
			window.clearInterval(svcTimer);

		svcTimer = window.setInterval(function() {
			if (refs.services)
				fetchServices(refs);
		}, 5000);

		const ports = card('koka-ico-plug', 'Порты');
		ports.el.classList.add('span7');
		refs.ports = E('div', { 'class': 'koka-ports' });
		refs.portsCount = E('span', { 'class': 'koka-pill muted' }, '—');
		refs.portsNote = E('div', { 'class': 'koka-note' }, '—');
		ports.el.firstElementChild.appendChild(refs.portsCount);
		ports.body.appendChild(refs.ports);
		ports.body.appendChild(refs.portsNote);

		const quick = card('koka-ico-bolt', 'Быстрые действия');
		quick.el.classList.add('span7');
		quick.body.appendChild(E('div', { 'class': 'koka-actions' }, [
			action(L.url('admin/network/network'), 'koka-ico-net2', _('Interfaces')),
			action(L.url('admin/network/dhcp'), 'koka-ico-dhcp', _('DHCP')),
			action(L.url('admin/network/firewall'), 'koka-ico-shield', _('Firewall')),
			action(L.url('admin/services/dnsproxy'), 'koka-ico-dns', _('DNS Proxy')),
			action(L.url('admin/services/internet-detector'), 'koka-ico-net', _('Internet Detector')),
			action(L.url('admin/system/reboot'), 'koka-ico-reboot', _('Reboot'))
		]));

		/* Resource monitor built from /proc, no Zapret Manager dependency. */
		const res = card('koka-ico-pulse', 'Ресурсы');
		res.el.classList.add('span12');

		function gauge(label) {
			const ring = E('div', { 'class': 'koka-ring koka-gauge-ring' }, [
				E('div', { 'class': 'koka-ring-val' }, [
					E('b', {}, '—'),
					E('small', {}, '')
				])
			]);
			const sub = E('span', { 'class': 'koka-gauge-sub' }, '—');
			const el = E('div', { 'class': 'koka-gauge' }, [
				ring,
				E('div', { 'class': 'koka-gauge-info' }, [
					E('span', { 'class': 'koka-gauge-label' }, label),
					sub
				])
			]);

			return { el: el, ring: ring, value: ring.querySelector('b'), sub: sub };
		}

		const gCpu = gauge('Процессор');
		const gTemp = gauge('Температура');
		const gRam = gauge('Память');
		const gFlash = gauge('Флеш');
		const gauges = E('div', { 'class': 'koka-gauges' }, [ gCpu.el, gTemp.el, gRam.el, gFlash.el ]);

		const resChart = E('<svg class="koka-res-chart" viewBox="0 0 100 34" preserveAspectRatio="none">'
			+ '<path class="area" d=""></path>'
			+ '<polyline class="cpu" points=""></polyline>'
			+ '<polyline class="ram" points=""></polyline>'
			+ '</svg>');

		const resStack = E('div', { 'class': 'koka-res-stack' });
		const resList = E('div', { 'class': 'koka-res-list' });
		const resNote = E('div', { 'class': 'koka-res-note' }, '—');

		const procSort = E('div', { 'class': 'koka-proc-sort' });
		const procBody = E('div', { 'class': 'koka-proc-body' });
		const procMore = E('button', {
			'type': 'button',
			'class': 'koka-sort-btn',
			'click': function() {
				refs.procExpanded = !refs.procExpanded;
				procMore.textContent = refs.procExpanded ? 'Свернуть' : 'Ещё';
				if (refs.procData)
					renderProcs(refs.procData);
			}
		}, 'Ещё');

		function renderProcSort() {
			procSort.innerHTML = '';

			[ [ 'mem', 'Память' ], [ 'cpu', 'CPU' ] ].forEach(function(pair) {
				procSort.appendChild(E('button', {
					'type': 'button',
					'class': 'koka-sort-btn' + (refs.procSortBy === pair[0] ? ' active' : ''),
					'click': function() {
						refs.procSortBy = pair[0];
						renderProcSort();
						if (refs.procData)
							renderProcs(refs.procData);
					}
				}, pair[1]));
			});
		}

		function renderProcs(resData) {
			refs.procData = resData;

			const all = (resData.processes || []).filter(function(p) {
				return p.mem > 0;
			}).sort(function(a, b) {
				if (refs.procSortBy === 'cpu')
					return b.cpu - a.cpu || b.mem - a.mem;
				return b.mem - a.mem || b.cpu - a.cpu;
			});

			const list = all.slice(0, refs.procExpanded ? 24 : 8);

			procMore.style.display = all.length > 8 ? '' : 'none';
			if (!refs.procExpanded)
				procMore.textContent = 'Ещё';

			contentIfChanged(procBody, list.length ? list.map(function(p) {
				return E('div', { 'class': 'koka-proc-row', 'title': p.cmd || p.name }, [
					E('span', { 'class': 'koka-proc-name' }, p.name),
					E('span', { 'class': 'koka-proc-comp' }, [
						E('i', { 'style': 'background:' + p.comp.color }),
						E('span', {}, p.comp.name)
					]),
					E('span', { 'class': 'koka-proc-cpu' }, p.cpu > 0.05 ? p.cpu.toFixed(1) + '%' : ''),
					E('span', { 'class': 'koka-proc-mem' }, fmtBytes(p.mem))
				]);
			}) : E('div', { 'class': 'koka-empty' }, 'Нет данных по процессам'));
		}

		refs.procSortBy = 'mem';
		refs.procExpanded = false;
		renderProcSort();

		const procBlock = E('div', { 'class': 'koka-proc' }, [
			E('div', { 'class': 'koka-res-head' }, [
				E('span', {}, 'Процессы'),
				procSort,
				procMore
			]),
			E('div', { 'class': 'koka-proc-row koka-proc-head' }, [
				E('span', {}, 'Процесс'),
				E('span', {}, 'Сервис'),
				E('span', { 'class': 'r' }, 'CPU'),
				E('span', { 'class': 'r' }, 'Память')
			]),
			procBody
		]);

		res.body.appendChild(E('div', { 'class': 'koka-res' }, [
			gauges,
			E('div', { 'class': 'koka-res-mid' }, [
				E('div', { 'class': 'koka-res-main' }, [
					E('div', { 'class': 'koka-res-head' }, [
						E('span', {}, 'Последние 5 минут'),
						E('span', { 'class': 'koka-res-legend' }, [
							E('i', { 'class': 'cpu' }), 'CPU',
							E('i', { 'class': 'ram' }), 'ОЗУ',
							E('span', { 'class': 'koka-res-scale' }, '0–100%')
						])
					]),
					resChart
				]),
				E('div', { 'class': 'koka-res-side' }, [
					resStack,
					resList,
					resNote
				])
			]),
			procBlock
		]));

		refs.resChart = resChart;
		refs.resCpuLine = resChart.querySelector('.cpu');
		refs.resRamLine = resChart.querySelector('.ram');
		refs.resScale = res.body.querySelector('.koka-res-scale');
		refs.gCpu = gCpu;
		refs.gTemp = gTemp;
		refs.gRam = gRam;
		refs.gFlash = gFlash;
		refs.resStack = resStack;
		refs.resList = resList;
		refs.resNote = resNote;
		refs.renderProcs = renderProcs;

		const cardEls = {
			internet: internet.el,
			system: system.el,
			clients: clients.el,
			services: services.el,
			ports: ports.el,
			quick: quick.el,
			resources: res.el
		};

		const CARD_TITLES = {
			internet: 'Интернет',
			system: 'Система',
			clients: 'Клиенты',
			services: 'Статусы сервисов',
			ports: 'Порты',
			quick: 'Быстрые действия',
			resources: 'Ресурсы'
		};

		const LAYOUT_KEY = 'koka-dashboard-layout-v3';
		const DEFAULT_ORDER = [ 'internet', 'clients', 'ports', 'system', 'quick', 'services', 'resources' ];
		let layout = loadLayout();
		let editing = false;
		let dragId = null;

		Object.keys(cardEls).forEach(function(id) {
			cardEls[id].setAttribute('data-card', id);
		});

		function loadLayout() {
			try {
				const raw = localStorage.getItem(LAYOUT_KEY);

				if (raw) {
					const saved = JSON.parse(raw);

					if (saved && Array.isArray(saved.order))
						return {
							order: saved.order.filter(function(id) { return !!cardEls[id]; }),
							hidden: (saved.hidden || []).filter(function(id) { return !!cardEls[id]; })
						};
				}
			} catch (e) {}

			return { order: DEFAULT_ORDER.slice(), hidden: [] };
		}

		function saveLayout() {
			try {
				localStorage.setItem(LAYOUT_KEY, JSON.stringify(layout));
			} catch (e) {}
		}

		function applyLayout() {
			const order = layout.order.filter(function(id) { return !!cardEls[id]; });

			DEFAULT_ORDER.forEach(function(id) {
				if (order.indexOf(id) < 0)
					order.push(id);
			});

			layout.order = order;

			order.forEach(function(id) {
				grid.appendChild(cardEls[id]);
				cardEls[id].style.display = layout.hidden.indexOf(id) >= 0 ? 'none' : '';
			});
		}

		function hideCard(id) {
			if (layout.hidden.indexOf(id) < 0)
				layout.hidden.push(id);

			applyLayout();
			saveLayout();
			renderTray();
		}

		function moveCard(id, delta) {
			const order = layout.order.slice();
			const from = order.indexOf(id);
			const to = from + delta;

			if (from < 0 || to < 0 || to >= order.length)
				return;

			order.splice(from, 1);
			order.splice(to, 0, id);
			layout.order = order;
			applyLayout();
			saveLayout();
		}

		function renderTray() {
			while (tray.firstChild)
				tray.removeChild(tray.firstChild);

			if (!editing)
				return;

			const hidden = layout.hidden.filter(function(id) { return !!cardEls[id]; });

			tray.appendChild(E('span', { 'class': 'koka-tray-label' }, hidden.length ? 'Скрытые плашки:' : 'Все плашки на месте'));

			hidden.forEach(function(id) {
				tray.appendChild(E('button', {
					'class': 'koka-tray-chip',
					'type': 'button',
					'click': function() {
						layout.hidden = layout.hidden.filter(function(x) { return x !== id; });
						applyLayout();
						saveLayout();
						renderTray();
					}
				}, [ CARD_TITLES[id] || id, E('span', {}, ' +') ]));
			});

			tray.appendChild(E('button', {
				'class': 'koka-tray-toggle',
				'type': 'button',
				'click': function() {
					const on = !document.documentElement.classList.contains('koka-glass');

					document.documentElement.classList.toggle('koka-glass', on);

					try {
						localStorage.setItem('koka-glass', on ? 'on' : 'off');
					} catch (e) {}

					renderTray();
				}
			}, 'Стекло: ' + (document.documentElement.classList.contains('koka-glass') ? 'вкл' : 'выкл')));

			tray.appendChild(E('button', {
				'class': 'koka-tray-reset',
				'type': 'button',
				'click': function() {
					try {
						localStorage.removeItem(LAYOUT_KEY);
					} catch (e) {}

					layout = { order: DEFAULT_ORDER.slice(), hidden: [] };
					applyLayout();
					renderTray();
				}
			}, 'Сбросить'));
		}

		function toggleEdit() {
			editing = !editing;
			dash.classList.toggle('koka-editing', editing);
			editBtn.classList.toggle('active', editing);
			editBtn.lastElementChild.textContent = editing ? 'Готово' : 'Настроить';

			Object.keys(cardEls).forEach(function(id) {
				const card = cardEls[id];
				const head = card.firstElementChild;
				let grip = head.querySelector('.koka-grip');
				let left = head.querySelector('.koka-move-l');
				let right = head.querySelector('.koka-move-r');
				let hide = head.querySelector('.koka-hide');

				if (editing) {
					card.setAttribute('draggable', 'true');

					if (!grip) {
						grip = E('span', { 'class': 'koka-grip', 'title': 'Перетащить', 'aria-hidden': 'true' }, '⋮⋮');
						head.insertBefore(grip, head.firstChild);
					}

					if (!left) {
						left = E('button', {
							'class': 'koka-move koka-move-l',
							'type': 'button',
							'title': 'Влево',
							'aria-label': 'Влево',
							'click': function() { moveCard(id, -1); }
						}, '‹');
						head.appendChild(left);
					}

					if (!right) {
						right = E('button', {
							'class': 'koka-move koka-move-r',
							'type': 'button',
							'title': 'Вправо',
							'aria-label': 'Вправо',
							'click': function() { moveCard(id, 1); }
						}, '›');
						head.appendChild(right);
					}

					if (!hide) {
						hide = E('button', {
							'class': 'koka-hide',
							'type': 'button',
							'title': 'Скрыть',
							'aria-label': 'Скрыть',
							'click': function() { hideCard(id); }
						}, '×');
						head.appendChild(hide);
					}
				}
				else {
					card.removeAttribute('draggable');
					[ grip, left, right, hide ].forEach(function(node) {
						if (node && node.parentNode)
							node.parentNode.removeChild(node);
					});
				}
			});

			renderTray();
		}

		const tray = E('div', { 'class': 'koka-tray' });
		const grid = E('div', { 'class': 'koka-grid' }, DEFAULT_ORDER.map(function(id) { return cardEls[id]; }));
		const dash = E('div', { 'class': 'koka-dash' }, [ hero, grid, tray ]);

		const coarsePointer = window.matchMedia && window.matchMedia('(pointer: coarse)').matches;

		Object.keys(cardEls).forEach(function(id) {
			const card = cardEls[id];

			if (coarsePointer)
				return;

			card.addEventListener('dragstart', function(ev) {
				if (!editing) {
					ev.preventDefault();
					return;
				}

				dragId = id;
				ev.dataTransfer.effectAllowed = 'move';

				try {
					ev.dataTransfer.setData('text/plain', id);
				} catch (e) {}

				card.classList.add('koka-dragging');
			});

			card.addEventListener('dragend', function() {
				card.classList.remove('koka-dragging');

				if (!dragId)
					return;

				dragId = null;
				layout.order = Array.prototype.map.call(grid.children, function(node) {
					return node.getAttribute('data-card');
				}).filter(Boolean);
				saveLayout();
			});

			card.addEventListener('dragover', function(ev) {
				if (!editing || !dragId || dragId === id)
					return;

				ev.preventDefault();

				const dragEl = cardEls[dragId];

				if (!dragEl)
					return;

				const rect = card.getBoundingClientRect();
				const before = (ev.clientY - rect.top) < rect.height / 2;

				grid.insertBefore(dragEl, before ? card : card.nextSibling);
			});
		});

		editBtn.addEventListener('click', toggleEdit);
		applyLayout();

		const self = this;

		withTimeout(fetchAll(), 12000, null).then(function(data) {
			if (data)
				self.update(data);
		}).catch(function() {});

		poll.add(L.bind(this.tick, this), 5);

		return dash;
	},

	tick: function() {
		return fetchAll().then(L.bind(this.update, this)).catch(function() {});
	},

	update: function(data) {
		const refs = this.refs;

		if (!refs)
			return;

		const status = data.status;
		const info = data.info || {};
		const board = data.board || {};
		const wan = data.wan;
		const clients = Array.isArray(data.clients) ? data.clients : [];
		const temp = numVal(data.temp);
		const cpuVal = numVal(data.cpu);

		const setText = function(el, value) {
			if (el)
				el.textContent = value;
		};

		const setPill = function(pill, state, text) {
			if (!pill)
				return;

			pill.className = 'koka-pill ' + state;
			pill.lastElementChild.textContent = text;
		};

		const statusText = status === 'ok' ? 'Онлайн' : (status === 'warn' ? 'Неизвестно' : 'Офлайн');
		const glowA = status === 'ok' ? '#34d399' : (status === 'warn' ? '#f59e0b' : '#fb7185');
		const glowB = status === 'ok' ? '#2dd4bf' : (status === 'warn' ? '#fbbf24' : '#f43f5e');
		const glowC = status === 'ok'
			? (getComputedStyle(document.documentElement).getPropertyValue('--a').trim() || '#8ab4ff')
			: glowA;

		document.body.style.setProperty('--koka-glow-a', glowA);
		document.body.style.setProperty('--koka-glow-b', glowB);
		document.body.style.setProperty('--koka-glow-c', glowC);

		setPill(refs.heroPill, status, statusText);
		setPill(refs.netPill, status, statusText);
		setText(refs.heroName, board.hostname || 'KokaWRT');
		setText(refs.heroModel, board.model || '—');
		setText(refs.heroFw, (board.release && board.release.description) || '—');

		const wanIp = (wan && wan.getIPAddr && wan.getIPAddr()) || '—';
		const onlineClients = clients.filter(function(c) { return c.online; }).length;
		const memInfo = info.memory || {};
		const memTotal = numVal(memInfo.total);
		const memAvail = numVal(memInfo.available);
		const memUsed = (memTotal != null && memTotal > 0)
			? Math.max(0, memTotal - (memAvail != null ? memAvail : (numVal(memInfo.free) || 0)))
			: null;
		const ramPctVal = memUsed != null ? pctOrNull(memUsed, memTotal) : null;

		setText(refs.wanIp, wanIp);
		setText(refs.clientsMetric, onlineClients + ' / ' + clients.length);
		setText(refs.cpuMetric, cpuVal == null ? '—' : Math.round(cpuVal) + '%');
		setText(refs.ramMetric, ramPctVal == null ? '—' : Math.round(ramPctVal) + '%');
		setText(refs.tempMetric, fmtTempC(temp));

		const wanProto = wan && wan.getI18n
			? [ wan.getI18n(), wan.getProtocol() ].filter(Boolean).join(' / ')
			: '';
		setText(refs.wanProto, wanProto || '—');
		setText(refs.wanIpCard, wanIp);
		setText(refs.wanGw, (wan && wan.getGatewayAddr && wan.getGatewayAddr()) || '—');
		const dnsAddrs = wan && wan.getDNSAddrs ? wan.getDNSAddrs() : [];
		setText(refs.wanDns, (dnsAddrs && dnsAddrs.length) ? dnsAddrs.join(', ') : 'Локальный');
		setText(refs.wanUptime, wan && wan.getUptime ? fmtUptime(wan.getUptime()) : '—');
		setText(refs.wanRx, data.wanRate ? fmtRate(data.wanRate.rx) : '—');
		setText(refs.wanTx, data.wanRate ? fmtRate(data.wanRate.tx) : '—');

		const wanSamples = (data.samples && data.samples.wan) || { rx: [], tx: [] };
		const rxSamples = Array.isArray(wanSamples.rx) ? wanSamples.rx : [];
		const txSamples = Array.isArray(wanSamples.tx) ? wanSamples.tx : [];
		updateSpark(refs.wanSpark, { rx: rxSamples, tx: txSamples });

		const sparkSum = rxSamples.concat(txSamples)
			.reduce(function (a, b) { return a + (numVal(b) || 0); }, 0);

		if (refs.sparkWrap)
			refs.sparkWrap.classList.toggle('idle', sparkSum <= 0);

		setText(refs.sparkNote, (rxSamples.length + txSamples.length) === 0
			? 'собираем данные…'
			: (sparkSum > 0 ? 'последние 2 мин' : 'трафика нет'));

		const resData = data.resources || {};
		const resHist = resData.history || { cpu: [], ram: [], temp: [] };

		const resTop = updateResChart(refs.resChart, resHist);

		setText(refs.resScale, '0–' + resTop + '%');

		const setGauge = function(g, value, text, color, sub) {
			if (!g)
				return;

			const v = value == null ? 0 : Math.max(0, Math.min(100, Number(value) || 0));

			g.ring.style.setProperty('--p', v);
			g.ring.style.setProperty('--g', color);
			g.value.textContent = text;
			g.sub.textContent = sub;
		};

		const loadAvgText = function(arr) {
			if (!Array.isArray(arr) || !arr.length)
				return '—';

			const vals = arr.slice(0, 3).map(function(v) {
				const n = numVal(v);
				return n == null ? null : n / 65535;
			});

			if (!vals.length || vals.every(function(v) { return v == null; }))
				return '—';

			return vals.map(function(v) { return v == null ? '—' : v.toFixed(2); }).join(' / ');
		};

		const loadText = loadAvgText(info.load);

		/* Горизонтальные прогресс-бары «Системы»: только накопители (без
		 * дублей CPU/ОЗУ/температуры, которые показаны в шапке). */
		const setBar = function(bar, used, total) {
			if (!bar)
				return;

			const p = pctOrNull(used, total);
			const na = p == null;

			bar.el.classList.toggle('is-na', na);
			bar.el.classList.toggle('is-warn', !na && p >= 70 && p < 85);
			bar.el.classList.toggle('is-bad', !na && p >= 85);
			bar.fill.style.width = na ? '0%' : Math.max(0, Math.min(100, p)).toFixed(1) + '%';
			bar.value.textContent = na ? '—' : (p > 0 && p < 1 ? p.toFixed(1) : Math.round(p)) + '%';
			bar.el.title = na ? 'Нет данных' : (fmtBytes(used) + ' из ' + fmtBytes(total) + ' · ' + (p > 0 && p < 1 ? p.toFixed(1) : Math.round(p)) + '%');
		};

		const rootInfo = info.root || {};
		const tmpInfo = info.tmp || {};
		const rootUsed = numVal(rootInfo.used), rootTotal = numVal(rootInfo.total);
		const tmpUsed = numVal(tmpInfo.used), tmpTotal = numVal(tmpInfo.total);

		/* system.info отдаёт размеры в KiB — переводим в байты для fmtBytes. */
		setBar(refs.rootBar, rootUsed != null ? rootUsed * 1024 : null, rootTotal != null ? rootTotal * 1024 : null);
		setBar(refs.tmpBar, tmpUsed != null ? tmpUsed * 1024 : null, tmpTotal != null ? tmpTotal * 1024 : null);
		setText(refs.load, loadText);
		setText(refs.uptime, info.uptime != null ? fmtUptime(info.uptime) : '—');

		const cpuSub = [
			resData.ncpu ? resData.ncpu + ' ' + (resData.ncpu === 1 ? 'ядро' : (resData.ncpu >= 2 && resData.ncpu <= 4 ? 'ядра' : 'ядер')) : '',
			resData.fmax ? (resData.fmax / 1000).toFixed(1) + ' ГГц' : '',
			loadText !== '—' ? 'нагрузка ' + loadText : ''
		].filter(Boolean).join(' · ') || 'нет данных';

		setGauge(refs.gCpu, cpuVal, cpuVal == null ? '—' : Math.round(cpuVal) + '%',
			cpuVal != null && cpuVal >= 90 ? '#fb7185' : 'var(--a)', cpuSub);

		const resTemp = numVal(resData.temp);
		setGauge(refs.gTemp, resTemp == null ? 0 : resTemp,
			resTemp == null ? '—' : resTemp.toFixed(1) + '°',
			resTemp != null && resTemp >= 80 ? '#fb7185' : '#fbbf24',
			resTemp == null ? 'нет данных' : (resTemp >= 85 ? 'выше нормы, проверьте охлаждение' : 'в норме до 85 °C'));

		const ramValue = resData.memTotal > 0 ? pctOrNull(resData.memUsed, resData.memTotal) : null;
		setGauge(refs.gRam, ramValue, ramValue == null ? '—' : Math.round(ramValue) + '%', '#34d399',
			ramValue == null ? 'нет данных' : (fmtBytes(resData.memUsed) + ' из ' + fmtBytes(resData.memTotal)));

		const flashValue = resData.flashTotal > 0 ? pctOrNull(resData.flashUsed, resData.flashTotal) : null;
		setGauge(refs.gFlash, flashValue, flashValue == null ? '—' : Math.round(flashValue) + '%', '#a78bfa',
			flashValue == null ? 'нет данных' : (fmtBytes(resData.flashUsed) + ' из ' + fmtBytes(resData.flashTotal)));

		dom.content(refs.resStack, resData.stack && resData.stack.length ? resData.stack.map(function(c) {
			return E('i', { 'style': 'width:' + c.pct.toFixed(2) + '%;background:' + c.color });
		}) : E('i', { 'style': 'width:100%;background:var(--E)' }));

		const resRows = (resData.components || []).slice();

		if (resData.other)
			resRows.push(resData.other);

		dom.content(refs.resList, resRows.length ? resRows.map(function(c) {
			return E('div', { 'class': 'koka-res-row' }, [
				E('i', { 'style': 'background:' + c.color }),
				E('span', {}, c.name),
				E('b', {}, c.mem ? fmtBytes(c.mem) : '—'),
				E('em', {}, c.cpu > 0.05 ? c.cpu.toFixed(1) + '%' : '')
			]);
		}) : E('div', { 'class': 'koka-empty' }, 'Нет данных по процессам'));

		refs.renderProcs(resData);

		setText(refs.resNote, resData.available
			? 'Память по сервисам · ' + fmtBytes(resData.procMem) + ' · обновление каждые 5 с'
			: 'Нет данных по процессам');

		setText(refs.clientsCount, onlineClients + ' / ' + clients.length);
		refs.clientsAll = clients;
		refs.renderClients();
		const shownClients = refs.clientsShown;
		setText(refs.clientsNote, onlineClients + ' из ' + clients.length + ' в сети · обновление каждые 5 с' +
			(shownClients != null && shownClients !== clients.length ? ' · показано ' + shownClients : ''));

		const portsData = Array.isArray(data.ports) ? data.ports : [];
		const activePorts = portsData.filter(function(p) { return p && p.carrier; }).length;
		setText(refs.portsCount, activePorts + ' из ' + portsData.length + ' активны');

		const portRx = portsData.reduce(function(a, p) { return a + (numVal(p && p.rx) || 0); }, 0);
		const portTx = portsData.reduce(function(a, p) { return a + (numVal(p && p.tx) || 0); }, 0);
		setText(refs.portsNote, 'Всего ↓ ' + fmtBytes(portRx) + '  ↑ ' + fmtBytes(portTx));

		contentIfChanged(refs.ports, portsData.length ? portsData.map(function(port) {
			const wanL2 = wan && wan.getL2Device ? wan.getL2Device() : null;
			const role = wanL2 && wanL2.getName() === port.name
				? 'WAN'
				: (/^(eth|lan)/.test(port.name) ? 'LAN' : '');
			return E('div', { 'class': 'koka-port' }, [
				E('span', { 'class': 'koka-dot' + (port.carrier ? ' on' : '') }),
				E('span', { 'class': 'koka-port-name' }, port.name),
				role ? E('span', { 'class': 'koka-role' }, role) : '',
				E('div', { 'class': 'koka-port-main' }, [
					E('span', { 'class': 'koka-port-speed koka-port-chip' }, fmtSpeed(port.speed)),
					E('span', { 'class': 'koka-port-bytes' }, '↓ ' + fmtBytes(port.rx) + '  ↑ ' + fmtBytes(port.tx))
				])
			]);
		}) : E('div', { 'class': 'koka-empty' }, 'Нет Ethernet-портов'));
	},

	handleSaveApply: null,
	handleSave: null,
	handleReset: null
});
