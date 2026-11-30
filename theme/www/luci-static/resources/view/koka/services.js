'use strict';
'require view';
'require rpc';
'require ui';

/*
 * Koka: обзор служб. Карточки со статусом procd, PID, автозапуском
 * и быстрыми действиями. Данные — ubus service list + luci getInitList.
 */

var callServiceList = rpc.declare({
	object: 'service',
	method: 'list',
	expect: { '': {} }
});

var callInit = rpc.declare({
	object: 'luci',
	method: 'getInitList',
	params: [ 'name' ],
	expect: { '': {} }
});

var callInitAction = rpc.declare({
	object: 'luci',
	method: 'setInitAction',
	params: [ 'name', 'action' ],
	expect: { result: false }
});

var SERVICES = [
	{ key: 'network', title: 'Сеть', desc: 'Интерфейсы, мосты, VLAN и маршруты.', page: 'admin/network/network', critical: true },
	{ key: 'firewall', title: 'Межсетевой экран', desc: 'Правила nftables и зоны.', page: 'admin/network/firewall', critical: true },
	{ key: 'dnsmasq', title: 'DNS и DHCP', desc: 'Локальный DNS и DHCP для клиентов.', page: 'admin/network/dhcp', critical: true },
	{ key: 'odhcpd', title: 'DHCPv6 / RA', desc: 'IPv6-адреса и анонсы маршрутизатора.' },
	{ key: 'rpcd', title: 'RPC-демон', desc: 'Ubus-доступ для LuCI и приложений.', critical: true },
	{ key: 'uhttpd', title: 'Веб-сервер LuCI', desc: 'Веб-интерфейс роутера.', critical: true },
	{ key: 'dropbear', title: 'SSH-сервер', desc: 'Удалённый доступ по SSH.', page: 'admin/system/admin' },
	{ key: 'cron', title: 'Планировщик', desc: 'Задачи по расписанию.', page: 'admin/system/crontab' },
	{ key: 'sysntpd', title: 'Синхронизация времени', desc: 'NTP-клиент и системные часы.', page: 'admin/system/system' },
	{ key: 'log', title: 'Системный журнал', desc: 'logd и кольцевой буфер сообщений.' },
	{ key: 'system', title: 'Системные настройки', desc: 'Применяет системные параметры при загрузке.', page: 'admin/system/system' },
	{ key: 'gpio_switch', title: 'GPIO-переключатели', desc: 'Состояние GPIO-переключателей.' },
	{ key: 'packet_steering', title: 'Packet Steering', desc: 'Распределение сетевых прерываний по ядрам.' },
	{ key: 'ubus', title: 'Шина ubus', desc: 'Межпроцессная шина OpenWrt для служб и LuCI.', critical: true },
	{ key: 'ucitrack', title: 'Отслеживание UCI', desc: 'Реагирует на изменения конфигурации UCI.', critical: true },
	{ key: 'urngd', title: 'Источник энтропии', desc: 'Наполняет /dev/random при загрузке.', critical: true },
	{ key: 'urandom_seed', title: 'Seed энтропии', desc: 'Сохраняет и восстанавливает seed случайных чисел.' },
	{ key: 'splify2-events', title: 'Splify2: события', desc: 'Обработчик событий Splify2.', page: 'admin/services/splify2' },
	{ key: 'steer', title: 'Steer', desc: 'Маршрутизация трафика Steer.' },
	{ key: 'dnsproxy', title: 'DNS-прокси', desc: 'DNS-прокси с DoH/DoT, списками и кэшем.', page: 'admin/services/dnsproxy' },
	{ key: 'internet-detector', title: 'Internet Detector', desc: 'Проверка доступности интернета и восстановление.', page: 'admin/services/internet-detector' },
	{ key: 'zerotier', title: 'ZeroTier', desc: 'VPN-сеть для доступа к роутеру.', page: 'admin/vpn/zerotier/overview' },
	{ key: 'zapret', title: 'Zapret', desc: 'Обход блокировок и DPI.', page: 'admin/services/zapret' },
	{ key: 'splify2', title: 'Splify2', desc: 'Маршрутизация трафика.', page: 'admin/services/splify2' },
	{ key: 'ttyd', title: 'Веб-терминал', desc: 'Терминал в браузере.', page: 'admin/services/ttyd' },
	{ key: 'filebrowser', title: 'FileBrowser', desc: 'Веб-файловый менеджер.', page: 'admin/system/filebrowser' },
	{ key: 'adguardhome', title: 'AdGuard Home', desc: 'DNS-фильтрация и статистика.', page: 'admin/services/adguardhome' },
	{ key: 'sqm', title: 'SQM', desc: 'Шейпинг и управление очередями.', page: 'admin/network/sqm' },
	{ key: 'mwan3', title: 'MWAN3', desc: 'Мультиван-маршрутизация.', page: 'admin/network/mwan3' },
	{ key: 'https-dns-proxy', title: 'DNS-over-HTTPS', desc: 'Прокси DoH для dnsmasq.', page: 'admin/services/https-dns-proxy' },
	{ key: 'amneziawg', title: 'AmneziaWG', desc: 'VPN AmneziaWG.', page: 'admin/network/amneziawg' },
	{ key: 'podkop', title: 'Podkop', desc: 'Маршрутизация через VPN.', page: 'admin/services/podkop' },
	{ key: 'tailscale', title: 'Tailscale', desc: 'VPN-сеть Tailscale.', page: 'admin/services/tailscale' },
	{ key: 'openvpn', title: 'OpenVPN', desc: 'VPN OpenVPN.', page: 'admin/services/openvpn' },
	{ key: 'smartdns', title: 'SmartDNS', desc: 'Кэширующий DNS-сервер.', page: 'admin/services/smartdns' },
	{ key: 'koka-update', title: 'Обновление Koka', desc: 'Автопроверка обновлений темы.' }
];

function fmtUptime(ms) {
	if (!ms || ms < 1000)
		return '';
	var s = Math.floor(ms / 1000);
	var d = Math.floor(s / 86400), h = Math.floor((s % 86400) / 3600), m = Math.floor((s % 3600) / 60);
	if (d)
		return d + 'д ' + h + 'ч';
	if (h)
		return h + 'ч ' + m + 'м';
	return m + 'м';
}

return view.extend({
	callInitAction: callInitAction,

	load() {
		return callServiceList().catch(function () { return {}; });
	},

	render(data) {
		var self = this;
		var list = data || {};
		var state = { text: '', filter: 'all' };

		var cards = [];
		var groups = { run: [], stop: [] };

		var known = SERVICES.slice();

		return Promise.all(known.map(function (s) {
			return callInit(s.key).then(function (res) {
				var row = res && res[s.key];
				s.installed = !!row;
				s.enabled = !!(row && row.enabled);
				s.index = row && row.index;
			}).catch(function () {
				s.installed = false;
			});
		})).then(function () {
			var procdNames = Object.keys(list);

			known.forEach(function (s) {
				if (!s.installed)
					return;
				var running = !!list[s.key];
				var inst = running && list[s.key].instances ? Object.keys(list[s.key].instances)[0] : null;
				var pid = inst ? list[s.key].instances[inst].pid : null;
				var uptime = inst ? list[s.key].instances[inst].uptime : null;
				cards.push(makeCard(s, running, pid, uptime));
			});

			procdNames.forEach(function (name) {
				if (known.some(function (s) { return s.key === name; }))
					return;
				var inst = list[name].instances ? Object.keys(list[name].instances)[0] : null;
				var pid = inst ? list[name].instances[inst].pid : null;
				var uptime = inst ? list[name].instances[inst].uptime : null;
				cards.push(makeCard({ key: name, title: name, desc: 'Служба procd.', installed: true, enabled: true }, true, pid, uptime));
			});

			cards.sort(function (a, b) {
				return a.name.toLowerCase() < b.name.toLowerCase() ? -1 : 1;
			});

			cards.forEach(function (c) {
				groups[c.on ? 'run' : 'stop'].push(c.el);
			});

			var chips = E('div', { 'class': 'koka-svc-chips' });
			var wrap = E('div', { 'class': 'koka-svc-groups' });

			function applyFilter() {
				var q = (state.text || '').trim().toLowerCase();
				cards.forEach(function (c) {
					var textOk = !q || c.name.toLowerCase().indexOf(q) >= 0 ||
						(c.desc || '').toLowerCase().indexOf(q) >= 0;
					var stateOk = state.filter === 'all' ||
						(state.filter === 'on' && c.on) ||
						(state.filter === 'off' && !c.on);
					c.el.hidden = !(textOk && stateOk);
				});
				[].slice.call(wrap.querySelectorAll('.koka-svc-group')).forEach(function (g) {
					g.hidden = !g.querySelector('.koka-svc-card:not([hidden])');
				});
			}

			function updateChips() {
				var on = cards.filter(function (c) { return c.on; }).length;
				chips.textContent = '';
				[
					[ 'all', 'Все', cards.length ],
					[ 'on', 'Работают', on ],
					[ 'off', 'Остановлены', cards.length - on ]
				].forEach(function (row) {
					chips.appendChild(E('button', {
						'type': 'button',
						'class': 'koka-svc-chip' + (state.filter === row[0] ? ' active' : ''),
						'click': function () {
							state.filter = row[0];
							updateChips();
							applyFilter();
						}
					}, [ row[1] + ' ', E('span', {}, String(row[2])) ]));
				});
			}

			[ [ 'run', 'Работают' ], [ 'stop', 'Остановлены' ] ].forEach(function (g) {
				if (!groups[g[0]].length)
					return;
				wrap.appendChild(E('section', { 'class': 'koka-svc-group' }, [
					E('h4', {}, [ E('span', {}, g[1]), E('span', { 'class': 'koka-svc-count' }, String(groups[g[0]].length)) ]),
					E('div', { 'class': 'koka-svc-grid' }, groups[g[0]])
				]));
			});

			var search = E('input', {
				'class': 'cbi-input-text koka-svc-search',
				'placeholder': 'Поиск службы…',
				'input': function (ev) { state.text = ev.target.value; applyFilter(); }
			});

			var hero = E('div', { 'class': 'koka-svc-hero' }, [
				E('div', {}, [
					E('h2', {}, 'Службы'),
					E('p', {}, 'Что работает на роутере, с автозапуском и быстрым управлением. ' +
						'Критические службы (сеть, фаервол, DNS, SSH) защищены от остановки.')
				]),
				E('button', {
					'class': 'btn koka-svc-refresh',
					'click': function () { window.location.reload(); }
				}, 'Обновить')
			]);

			var toolbar = E('div', { 'class': 'koka-svc-toolbar' }, [ search, chips ]);

			updateChips();
			applyFilter();

			return E('div', { 'class': 'koka-svc-page' }, [ hero, toolbar, wrap ]);
		});

		function makeCard(s, running, pid, uptime) {
			var on = !!running;
			var card = E('article', {
				'class': 'koka-svc-card' + (on ? '' : ' is-off'),
				'data-name': s.key
			});

			var icon = E('span', { 'class': 'koka-svc-icon' + (on ? ' on' : '') });

			card.appendChild(E('div', { 'class': 'koka-svc-head' }, [
				icon,
				E('strong', { 'class': 'koka-svc-name', 'title': s.key }, s.title || s.key),
				E('span', { 'class': 'koka-svc-pri', 'title': 'Приоритет запуска' },
					s.index != null ? String(s.index) : '—')
			]));

			var meta = [];
			meta.push(E('span', { 'class': 'koka-svc-state ' + (on ? 'on' : 'off') },
				on ? 'работает' : 'остановлена'));
			if (on && pid)
				meta.push(E('span', { 'class': 'koka-svc-meta' }, 'PID ' + pid));
			var up = fmtUptime(uptime);
			if (on && up)
				meta.push(E('span', { 'class': 'koka-svc-meta' }, up));
			if (s.enabled)
				meta.push(E('span', { 'class': 'koka-svc-meta koka-svc-auto' }, 'автозапуск'));

			card.appendChild(E('div', { 'class': 'koka-svc-statusrow' }, meta));
			card.appendChild(E('p', { 'class': 'koka-svc-desc' }, s.desc || 'Служба OpenWrt.'));

			var acts = E('div', { 'class': 'koka-svc-actions' });

			if (s.page) {
				acts.appendChild(E('a', {
					'class': 'btn koka-svc-act koka-svc-open',
					'href': L.url(s.page),
					'title': 'Открыть настройки',
					'aria-label': 'Открыть настройки'
				}, ''));
			}

			if (on) {
				acts.appendChild(actionBtn('restart', 'Перезапустить', function () {
					return self.doAction(s.key, 'restart');
				}));
				if (!s.critical)
					acts.appendChild(actionBtn('stop', 'Остановить', function () {
						return self.doAction(s.key, 'stop');
					}));
			}
			else {
				acts.appendChild(actionBtn('play', 'Запустить', function () {
					return self.doAction(s.key, 'start');
				}));
			}

			card.appendChild(E('div', { 'class': 'koka-svc-foot' }, [
				E('span', { 'class': 'koka-svc-key' }, s.key),
				acts
			]));

			return { el: card, name: s.title || s.key, desc: s.desc || '', on: on };
		}

		function actionBtn(kind, title, fn) {
			return E('button', {
				'type': 'button',
				'class': 'btn koka-svc-act',
				'data-act': kind,
				'title': title,
				'aria-label': title,
				'click': function (ev) {
					ev.preventDefault();
					ev.stopPropagation();
					fn();
				}
			}, '');
		}
	},

	doAction(name, action) {
		var verb = action === 'restart' ? 'Перезапускаю' : (action === 'stop' ? 'Останавливаю' : 'Запускаю');

		ui.addNotification(null, E('p', verb + ' ' + name + '…'), 'info');

		return this.callInitAction(name, action).then(function (ok) {
			if (!ok)
				throw new Error('роутер отклонил действие');

			ui.addNotification(null, E('p', 'Готово: ' + name + ' (' + action + ').'), 'info');
			window.setTimeout(function () { window.location.reload(); }, 700);
		}).catch(function (e) {
			ui.addNotification(null, E('p', 'Не удалось: ' + (e && e.message || e)), 'warning');
		});
	}
});
