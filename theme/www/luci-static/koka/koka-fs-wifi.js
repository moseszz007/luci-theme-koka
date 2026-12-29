/* Блок Wi-Fi на дашборде Koka.
 *
 * Данные: ubus network.wireless status + iwinfo (SSID, канал, диапазон,
 * клиенты). Быстрые действия: включить/выключить радио, перезапустить Wi-Fi.
 * Подключается как обычный скрипт (как koka-icon-bust.js) и работает только
 * на странице дашборда. */
(function () {
	'use strict';

	var UBUS = '/bin/ubus';
	var IWINFO = '/usr/bin/iwinfo';
	var UCI = '/sbin/uci';
	var WIFI = '/sbin/wifi';
	var PING = '/bin/ping';
	var IP = '/sbin/ip';
	var ZT = '/usr/bin/zerotier-cli';

	var mods = {};

	function need(name) {
		mods[name] = mods[name] || L.require(name);
		return mods[name];
	}

	function run(cmd, args) {
		return need('fs').then(function (fs) {
			return fs.exec(cmd, args || []);
		}).catch(function () {
			return { code: -1, stdout: '', stderr: '' };
		});
	}

	function notify(msg) {
		need('ui').then(function (ui) {
			ui.addNotification(null, E('p', {}, msg), 'info');
		});
	}

	function radios() {
		return run(UBUS, [ 'call', 'network.wireless', 'status' ]).then(function (res) {
			var data;

			try {
				data = JSON.parse(res.stdout || '{}');
			}
			catch (e) {
				return [];
			}

			var list = [];

			Object.keys(data).forEach(function (name) {
				var r = data[name] || {};
				var cfg = r.config || {};

				list.push({
					name: name,
					band: cfg.band || '',
					channel: cfg.channel || '',
					up: r.up !== false,
					ifaces: (r.interfaces || []).filter(function (i) { return i.ifname; })
				});
			});

			return Promise.all(list.map(function (r) {
				return Promise.all(r.ifaces.map(function (i) {
					return Promise.all([
						run(IWINFO, [ i.ifname, 'info' ]),
						run(IWINFO, [ i.ifname, 'assoclist' ])
					]).then(function (out) {
						var info = out[0].stdout || '';

						i.ssid = (info.match(/ESSID:\s*"([^"]*)"/) || [])[1] || i.ifname;
						i.channel = (info.match(/Channel:\s*(\d+)/) || [])[1] || '';
						i.clients = (out[1].stdout || '').split('\n').filter(function (l) {
							return l.trim() !== '';
						}).length;
					});
				})).then(function () { return r; });
			}));
		});
	}

	function setRadio(name, enable) {
		return run(UCI, [ 'set', 'wireless.' + name + '.disabled=' + (enable ? '0' : '1') ])
			.then(function () { return run(UCI, [ 'commit', 'wireless' ]); })
			.then(function () { return run(WIFI, [ 'reload' ]); });
	}

	var netTimer = null;
	var portsObs = null;
	var portsTimer = null;

	function internetCard() {
		var cards = [].slice.call(document.querySelectorAll('.koka-card'));

		for (var i = 0; i < cards.length; i++) {
			var title = cards[i].querySelector('.koka-card-title');

			if (title && title.textContent.trim() === 'Интернет')
				return cards[i];
		}

		return null;
	}

	function netPill(text, kind) {
		return E('span', { class: 'koka-net-pill ' + (kind || '') }, text);
	}

	function pingLatency(host, iface) {
		var args = [ '-c', '1', '-W', '2' ];

		if (iface)
			args = args.concat([ '-I', iface ]);

		args.push(host);

		return run(PING, args).then(function (res) {
			var out = (res.stdout || '') + (res.stderr || '');
			var m = out.match(/time[=<]\s*([0-9.]+)\s*ms/i);

			return { ok: res.code === 0, ms: m ? parseFloat(m[1]) : null };
		});
	}

	function parseInstances(text) {
		var list = [];
		var cur = null;

		(text || '').split('\n').forEach(function (line) {
			var sec = line.match(/^config\s+instance(?:\s+'([^']*)')?\s*$/);
			var opt = line.match(/^\s*(?:option|list)\s+(\w+)\s+(?:'([^']*)'(?:\s+'([^']*)')*|"([^"]*)"|(\S+))\s*$/);

			if (sec) {
				cur = { _id: sec[1] || ('instance' + list.length), _hosts: [] };
				list.push(cur);
				return;
			}

			if (!opt || !cur)
				return;

			if (opt[1] === 'hosts') {
				var hosts = line.match(/'([^']+)'/g) || [];

				cur._hosts = cur._hosts.concat(hosts.map(function (h) {
					return h.replace(/'/g, '');
				}));
			}
			else if (opt[1] === 'urls') {
				var urls = line.match(/'([^']+)'/g) || [];

				cur._hosts = cur._hosts.concat(urls.map(function (u) {
					return u.replace(/'/g, '');
				}));
			}
			else {
				cur[opt[1]] = opt[2] != null ? opt[2] : (opt[3] != null ? opt[3] : (opt[4] != null ? opt[4] : opt[5]));
			}
		});

		return list;
	}

	function detectorInstances() {
		return Promise.all([
			need('fs').then(function (fs) { return fs.read('/etc/config/internet-detector'); }),
			need('rpc').then(function (rpc) {
				var call = rpc.declare({ object: 'luci.internet-detector', method: 'InetStatus', expect: { '': {} } });
				return call().catch(function () { return { instances: [] }; });
			})
		]).then(function (res) {
			var cfg = parseInstances(res[0]);
			var status = {};

			((res[1] && res[1].instances) || []).forEach(function (i) {
				status[i.instance] = i.inet;
			});

			cfg.forEach(function (inst) {
				inst._inet = status[inst._id];
				inst._enabled = inst.enabled !== '0';
			});

			return cfg.length ? cfg : Object.keys(status).map(function (name) {
				return { _id: name, name: name, _inet: status[name], _hosts: [], _enabled: true };
			});
		}).catch(function () { return []; });
	}

	function typeOf(inst) {
		var text = (inst.type || '') + ' ' + (inst.description || '') + ' ' + inst._id;

		if (inst.type && /^(internet|vpn|dns|wifi)$/.test(inst.type))
			return inst.type;
		if (/vpn|впн|wireguard|amnezia|zerotier/i.test(text))
			return 'vpn';
		if (/dns/i.test(text))
			return 'dns';
		if (/wifi|wi-fi|вайфай/i.test(text))
			return 'wifi';

		return 'internet';
	}

	function linkStates() {
		return run(IP, [ '-o', 'link', 'show' ]).then(function (res) {
			return res.stdout || '';
		});
	}

	var INET_CACHE = 'koka-id-inet-cards';

	function readInetCache() {
		try {
			var d = JSON.parse(localStorage.getItem(INET_CACHE) || '[]');
			return Array.isArray(d) ? d : [];
		}
		catch (e) { return []; }
	}

	function writeInetCache(items) {
		try { localStorage.setItem(INET_CACHE, JSON.stringify(items)); }
		catch (e) {}
	}

	function withTimeoutShort(promise, ms, fallback) {
		return Promise.race([
			Promise.resolve(promise),
			new Promise(function (resolve) { window.setTimeout(function () { resolve(fallback); }, ms); })
		]);
	}

	function detHost(inst) {
		return (inst._hosts && inst._hosts[0]) || '1.1.1.1';
	}

	function setDetRowState(row, kind, text, note) {
		if (!row)
			return;

		if (row.__pill) {
			row.__pill.textContent = text || '';
			row.__pill.className = 'koka-net-pill ' + (kind || 'muted');
		}
		if (row.__note)
			row.__note.textContent = note || '';
		row.setAttribute('data-kind', kind || 'muted');
	}

	function applySwitch(sw, on, busy) {
		if (!sw)
			return;

		sw.classList.toggle('on', !!on);
		sw.classList.toggle('is-busy', !!busy);
		sw.setAttribute('aria-checked', on ? 'true' : 'false');
		sw.disabled = !!busy;
	}

	/* Унифицированный чип провайдера/туннеля: иконка, имя, переключатель
	 * проверки и строка статуса. Состояния: loading / good / warn / bad /
	 * error / muted — без зависания на «проверка…». */
	function detRow(inst, state) {
		var type = typeOf(inst);
		var name = inst.description || inst.name || inst._id;
		var host = detHost(inst);
		var enabled = inst._enabled !== false;
		var icons = {
			internet: 'koka-ico-net', vpn: 'koka-ico-shield',
			dns: 'koka-ico-dns', wifi: 'koka-ico-link'
		};
		var st = state || {};

		if (!enabled)
			st = { text: 'выключен', kind: 'muted', note: host };
		else if (!st.text && !st.kind)
			st = { text: 'проверка…', kind: 'loading', note: host + ' · проверяю…' };

		var pill = netPill(st.text || 'проверка…', st.kind || 'loading');
		var note = E('div', { class: 'koka-det-params' }, st.note || host || '');
		var sw = E('button', {
			class: 'koka-net-switch' + (enabled ? ' on' : ''),
			type: 'button',
			role: 'switch',
			'aria-checked': enabled ? 'true' : 'false',
			'aria-label': (enabled ? 'Выключить проверку ' : 'Включить проверку ') + name,
			title: (enabled ? 'Выключить' : 'Включить') + ' проверку «' + name + '» в Интернет-детекторе'
		}, E('i'));

		var row = E('div', {
			class: 'koka-det' + (enabled ? '' : ' is-off'),
			'data-id': inst._id,
			'data-kind': st.kind || 'loading',
			title: name + (host ? ' · ' + host : '')
		}, [
			E('div', { class: 'koka-det-head' }, [
				E('span', { class: 'koka-det-ico koka-ico ' + (icons[type] || 'koka-ico-net'), 'aria-hidden': 'true' }),
				E('span', { class: 'koka-det-name' }, name),
				sw
			]),
			E('div', { class: 'koka-det-meta' }, [ pill, note ])
		]);

		row.__pill = pill;
		row.__note = note;
		row.__sw = sw;
		row.__inst = inst;

		sw.addEventListener('click', function (ev) {
			ev.preventDefault();
			ev.stopPropagation();
			toggleDetector(row);
		});

		return row;
	}

	function scheduleInternetRefresh(box, delay) {
		if (!box)
			return;

		if (box.__inetT)
			window.clearTimeout(box.__inetT);

		box.__inetT = window.setTimeout(function () {
			box.__inetT = null;
			refreshInternet(box);
		}, delay || 500);
	}

	/* Переключение проверки экземпляра через штатный UCI + reload сервиса.
	 * При ошибке состояние возвращается, показывается error-чип. */
	function toggleDetector(row) {
		var inst = row && row.__inst;
		var sw = row && row.__sw;

		if (!inst || !sw || sw.dataset.busy === '1')
			return;

		var wasOn = inst._enabled !== false;
		var next = !wasOn;
		var label = inst.description || inst.name || inst._id;

		if (!next && inst.mod_network_restart_enabled === '1') {
			var ok = true;

			try {
				ok = window.confirm('Выключить проверку «' + label + '»?\n\nДля экземпляра включён перезапуск сети (mod_network_restart). Пока проверка выключена, сторож не сможет перезапустить интерфейс при обрыве.');
			}
			catch (e) { ok = true; }

			if (!ok)
				return;
		}

		sw.dataset.busy = '1';
		applySwitch(sw, wasOn, true);
		setDetRowState(row, 'loading', 'сохранение…', 'Применяю настройку…');

		run(UCI, [ 'set', 'internet-detector.' + inst._id + '.enabled=' + (next ? '1' : '0') ]).then(function (r) {
			if (r.code !== 0)
				throw new Error((r.stderr || r.stdout || 'uci set').trim());
			return run(UCI, [ 'commit', 'internet-detector' ]);
		}).then(function (r) {
			if (r.code !== 0)
				throw new Error((r.stderr || r.stdout || 'uci commit').trim());
			return run('/etc/init.d/internet-detector', [ 'reload' ]);
		}).then(function (r) {
			if (r.code !== 0)
				throw new Error((r.stderr || r.stdout || 'reload').trim());

			inst._enabled = next;
			sw.dataset.busy = '';
			applySwitch(sw, next, false);
			row.classList.toggle('is-off', !next);
			sw.title = (next ? 'Выключить' : 'Включить') + ' проверку «' + label + '» в Интернет-детекторе';
			sw.setAttribute('aria-label', (next ? 'Выключить проверку ' : 'Включить проверку ') + label);

			try {
				writeInetCache(readInetCache().filter(function (c) { return c && c.id !== inst._id; }));
			}
			catch (e) {}

			setDetRowState(row, next ? 'loading' : 'muted', next ? 'проверка…' : 'выключен',
				next ? detHost(inst) + ' · проверяю…' : detHost(inst));
			notify((next ? 'Проверка включена: ' : 'Проверка выключена: ') + label);

			if (next && row.parentNode)
				scheduleInternetRefresh(row.parentNode, 600);
		}).catch(function (e) {
			var msg = e && e.message ? e.message : String(e);

			sw.dataset.busy = '';
			applySwitch(sw, wasOn, false);
			setDetRowState(row, 'error', 'ошибка', 'Не удалось сохранить: ' + msg);
			notify('Не удалось изменить проверку: ' + msg);

			if (row.parentNode)
				scheduleInternetRefresh(row.parentNode, 3500);
		});
	}

	function refreshInternet(box) {
		var seq = (box.__inetSeq = (box.__inetSeq || 0) + 1);

		Promise.all([ detectorInstances(), linkStates() ]).then(function (res) {
			if (seq !== box.__inetSeq)
				return;

			var list = res[0];
			var links = res[1];

			if (!list.length) {
				if (box.__kokaSig !== 'empty') {
					box.__kokaSig = 'empty';
					box.replaceChildren(E('div', { class: 'koka-det-empty' },
						'Проверки не настроены — откройте Службы → Internet Detector → Экземпляры'));
				}
				return;
			}

			var cache = {};
			readInetCache().forEach(function (c) { if (c && c.id) cache[c.id] = c; });

			var sig = list.map(function (inst) {
				var c = cache[inst._id];
				return [ inst._id, inst.description, inst.enabled, inst.enabled !== '0', inst.iface,
					c ? (c.text || '') + '|' + (c.kind || '') + '|' + (c.note || '') : '' ].join(':');
			}).join('\u0001');

			var rows;
			if (box.__kokaSig !== sig) {
				box.__kokaSig = sig;
				rows = list.map(function (inst) {
					return detRow(inst, inst._enabled === false ? null : cache[inst._id]);
				});
				box.replaceChildren.apply(box, rows);
			}
			else {
				rows = [].slice.call(box.children);
			}

			return Promise.all(list.map(function (inst, idx) {
				var row = rows[idx];
				if (!row)
					return null;

				var type = typeOf(inst);
				var host = detHost(inst);
				var iface = inst.iface || inst._id;

				if (inst._enabled === false) {
					setDetRowState(row, 'muted', 'выключен', host);
					return null;
				}

				if (!cache[inst._id] && row.getAttribute('data-kind') === 'loading')
					setDetRowState(row, 'loading', 'проверка…', host + ' · проверяю…');

				var ping = (type === 'internet' || type === 'vpn')
					? withTimeoutShort(pingLatency(host, type === 'vpn' ? iface : null), 9000,
						{ ok: false, ms: null, error: true })
					: Promise.resolve(null);

				return ping.then(function (r) {
					var text, kind, note = '';

					if (r && r.error) {
						if (inst._inet === 0 || inst._inet === -1) {
							text = inst._inet === 0 ? 'онлайн' : 'неизвестно';
							kind = inst._inet === 0 ? 'good' : 'warn';
							note = host + ' · по детектору';
						}
						else {
							text = 'ошибка';
							kind = 'error';
							note = host + ' · проверка недоступна';
						}
					}
					else if (type === 'vpn') {
						var up = new RegExp(':\\s+' + iface + ':.*\\bUP\\b').test(links);

						if (!up) {
							text = 'офлайн';
							kind = 'bad';
							note = host + ' · интерфейс не поднят';
						}
						else if (r && r.ok) {
							text = 'онлайн';
							kind = 'good';
							note = host + (r.ms != null ? ' · ' + Math.round(r.ms) + ' мс' : '');
						}
						else if (r) {
							text = 'нет ответа';
							kind = 'warn';
							note = host + ' · интерфейс поднят, ping не прошёл';
						}
						else {
							text = 'ошибка';
							kind = 'error';
							note = host + ' · проверка недоступна';
						}
					}
					else if (type === 'internet') {
						if (r && r.ok) {
							text = 'онлайн';
							kind = 'good';
							note = host + (r.ms != null ? ' · ' + Math.round(r.ms) + ' мс' : '');
						}
						else if (r) {
							text = 'офлайн';
							kind = 'bad';
							note = host + (r.ms != null ? ' · ' + Math.round(r.ms) + ' мс' : '');
						}
						else {
							text = 'ошибка';
							kind = 'error';
							note = host + ' · проверка недоступна';
						}
					}
					else {
						var online = inst._inet == 0;
						text = online ? 'онлайн' : (inst._inet == -1 ? 'неизвестно' : 'офлайн');
						kind = online ? 'good' : (inst._inet == -1 ? 'warn' : 'bad');
						note = host;
					}

					if (!note && inst.interval_up)
						note = 'каждые ' + inst.interval_up + ' с';

					setDetRowState(row, kind, text, note);

					return {
						id: inst._id, name: inst.name || inst.description || inst._id,
						type: type, host: host, iface: iface,
						text: text, kind: kind, note: note, enabled: true, ts: Date.now()
					};
				}).catch(function () {
					setDetRowState(row, 'error', 'ошибка', host + ' · проверка недоступна');
					return null;
				});
			})).then(function (items) {
				if (seq !== box.__inetSeq)
					return;

				items = (items || []).filter(Boolean);
				writeInetCache(items);
			});
		}).catch(function () {
			if (seq !== box.__inetSeq)
				return;

			if (box.__kokaSig !== 'error') {
				box.__kokaSig = 'error';
				box.replaceChildren(E('div', { class: 'koka-det-empty' },
					'Не удалось прочитать настройки Интернет-детектора'));
			}
		});
	}

	function portsCard() {
		var cards = [].slice.call(document.querySelectorAll('.koka-card'));

		for (var i = 0; i < cards.length; i++) {
			var title = cards[i].querySelector('.koka-card-title');

			if (title && title.textContent.trim() === 'Порты')
				return cards[i];
		}

		return null;
	}

	function read(path) {
		return need('fs').then(function (fs) {
			return fs.read(path);
		}).catch(function () { return ''; });
	}

	function portInfo(name) {
		return Promise.all([
			read('/sys/class/net/' + name + '/carrier'),
			read('/sys/class/net/' + name + '/speed'),
			read('/sys/class/net/' + name + '/statistics/rx_bytes'),
			read('/sys/class/net/' + name + '/statistics/tx_bytes'),
			read('/sys/class/net/' + name + '/statistics/rx_errors'),
			read('/sys/class/net/' + name + '/statistics/tx_errors'),
			read('/sys/class/net/' + name + '/statistics/rx_dropped'),
			read('/sys/class/net/' + name + '/statistics/tx_dropped')
		]).then(function (res) {
			var speed = parseInt(res[1] || '', 10);
			var num = function (v) { return parseInt(v || '0', 10) || 0; };

			return {
				name: name,
				link: String(res[0] || '').trim() === '1',
				speed: speed > 0 ? speed : 0,
				rx: num(res[2]),
				tx: num(res[3]),
				errors: num(res[4]) + num(res[5]),
				drops: num(res[6]) + num(res[7])
			};
		});
	}

	function bytes(v) {
		if (v >= 1073741824) return (Math.round(v / 107374182.4) / 10) + ' GiB';
		if (v >= 1048576) return (Math.round(v / 104857.6) / 10) + ' MiB';
		if (v >= 1024) return Math.round(v / 1024) + ' KiB';
		return v + ' B';
	}

	function portsModel() {
		return Promise.all([
			run(UBUS, [ 'call', 'network.device', 'status', '{"name":"br-lan"}' ]),
			run(UBUS, [ 'call', 'network.interface', 'dump' ])
		]).then(function (res) {
			var members = [];
			var wanDev = null;

			try {
				members = JSON.parse(res[0].stdout || '{}')['bridge-members'] || [];
			}
			catch (e) {}

			/* В мосту кроме физических портов висят Wi-Fi-интерфейсы
			 * (phy0-ap0 и т.п.) — в карточке «Порты» они не нужны. */
			members = members.filter(function (m) {
				return !/^(phy|wlan|wl[0-9]|ra[0-9]|rai[0-9]|apcli)/i.test(m);
			});

			try {
				var dump = JSON.parse(res[1].stdout || '{}');

				((dump.interface) || []).forEach(function (i) {
					if (i.interface === 'wan')
						wanDev = i.l3_device || i.device;
				});
			}
			catch (e) {}

			return Promise.all(members.map(function (m) {
				return portInfo(m).then(function (p) { p.role = 'LAN'; return p; });
			})).then(function (lan) {
				if (!wanDev)
					return lan;

				return portInfo(wanDev).then(function (p) {
					p.role = 'WAN';
					return lan.concat([ p ]);
				});
			});
		}).catch(function () { return []; });
	}

	function decoratePorts() {
		var card = portsCard();

		if (!card || card.__kokaPorts)
			return false;

		var native = card.querySelector('.koka-ports');

		if (!native)
			return false;

		card.__kokaPorts = true;

		/* Собственный список портов рядом с «родным»: дашборд перерисовывает
		 * свой каждые несколько секунд (eth0/eth1), из-за чего раздел
		 * «прыгал». Наш контейнер живёт отдельно и обновляется только когда
		 * реально меняются данные. */
		var own = E('div', { class: 'koka-ports koka-ports-koka' });

		native.parentNode.insertBefore(own, native.nextSibling);
		native.style.display = 'none';

		var signature = '';
		var last = null;
		var hist = {};

		function rateStr(v) {
			v = Math.max(0, Number(v) || 0);

			if (v < 1024)
				return Math.round(v) + ' B/s';

			if (v < 1024 * 1024)
				return (v / 1024).toFixed(v < 10240 ? 1 : 0) + ' KB/s';

			return (v / 1048576).toFixed(v < 10485760 ? 1 : 0) + ' MB/s';
		}

		/* Мини-график скорости порта за последние ~2 минуты. */
		function spark(p, r) {
			var arr = (hist[p.name] = (hist[p.name] || []).concat([{ rx: r.rx, tx: r.tx }]).slice(-24));
			var W = 120, H = 30;
			var max = 1;

			arr.forEach(function (v) { max = Math.max(max, v.rx, v.tx); });

			function poly(key) {
				/* Отступ в 1px по краям: полутолщина обводки не вылезает за viewBox. */
				return arr.map(function (v, i) {
					return (1 + i / Math.max(1, arr.length - 1) * (W - 2)).toFixed(1) + ',' +
						(H - 1 - v[key] / max * (H - 2)).toFixed(1);
				}).join(' ');
			}

			var box = E('span', { class: 'koka-port-spark' });

			box.innerHTML = '<svg viewBox="0 0 ' + W + ' ' + H + '" preserveAspectRatio="none">' +
				'<polyline class="rx" fill="none" stroke-width="1.4" points="' + poly('rx') + '"/>' +
				'<polyline class="tx" fill="none" stroke-width="1.4" points="' + poly('tx') + '"/>' +
			'</svg>';

			return box;
		}

		function hideNative() {
			if (native.style.display !== 'none')
				native.style.display = 'none';
		}

		function render() {
			portsModel().then(function (ports) {
				if (!ports.length)
					return;

				var now = Date.now();
				var rates = {};

				if (last) {
					var dt = Math.max(1, (now - last.t) / 1000);

					ports.forEach(function (p) {
						rates[p.name] = {
							rx: Math.max(0, (p.rx - (last.rx[p.name] || p.rx)) / dt),
							tx: Math.max(0, (p.tx - (last.tx[p.name] || p.tx)) / dt)
						};
					});
				}

				last = { t: now, rx: {}, tx: {} };

				ports.forEach(function (p) {
					last.rx[p.name] = p.rx;
					last.tx[p.name] = p.tx;
				});

				var sig = JSON.stringify(ports.map(function (p) {
					return [ p.name, p.link, p.speed, p.rx, p.tx, p.role, p.errors, p.drops, rates[p.name] || 0 ];
				}));

				if (sig === signature)
					return;

				signature = sig;

				own.replaceChildren.apply(own, ports.map(function (p) {
					var r = rates[p.name] || { rx: 0, tx: 0 };
					var errs = (p.errors || p.drops)
						? ('ошибки ' + p.errors + ', дропы ' + p.drops)
						: 'ошибок нет';

					return E('div', {
						class: 'koka-port' + (p.link ? '' : ' off'),
						title: p.name + ' · ' + p.role + (p.link ? (p.speed ? ' · ' + p.speed + ' Mb/s' : '') : ' · нет линка') + ' · ' + errs
					}, [
						E('span', { class: 'koka-dot' + (p.link ? ' on' : '') }),
						E('span', { class: 'koka-ico koka-ico-rj45' + (p.role === 'WAN' ? ' wan' : '') }),
						E('span', { class: 'koka-port-name' }, p.name),
						E('span', { class: 'koka-role' + (p.role === 'WAN' ? ' wan' : '') }, p.role),
						E('div', { class: 'koka-port-main' }, [
							E('span', { class: 'koka-port-speed koka-port-chip' },
								p.link ? (p.speed ? p.speed + ' Mb/s' : 'линк') : 'нет линка'),
							E('span', { class: 'koka-port-rates' },
								p.link ? ('↓ ' + rateStr(r.rx) + '  ↑ ' + rateStr(r.tx)) : ''),
							E('span', { class: 'koka-port-bytes' },
								p.link ? ('↓ ' + bytes(p.rx) + '  ↑ ' + bytes(p.tx)) : '')
						]),
						p.link ? spark(p, r) : ''
					]);
				}));
			});
		}

		var pending = null;

		function schedule() {
			hideNative();

			if (pending)
				return;

			pending = window.setTimeout(function () {
				pending = null;
				render();
			}, 400);
		}

		render();

		if (portsObs)
			portsObs.disconnect();

		portsObs = new MutationObserver(schedule);
		portsObs.observe(card, { childList: true, subtree: true });

		if (portsTimer)
			window.clearInterval(portsTimer);

		portsTimer = window.setInterval(hideNative, 1000);

		return true;
	}

	function cleanPills(card) {
		/* Пилюли детектора («internet: Онлайн», «proton: Онлайн») больше не нужны:
		 * их заменяет наш блок с иконками и параметрами. Убираем любую пилюлю
		 * со статусом, даже если имя и двоеточие свёрстаны отдельными узлами. */
		[].slice.call(card.querySelectorAll('.koka-pill')).forEach(function (pill) {
			var t = (pill.textContent || '').replace(/\s+/g, ' ').trim();

			if (/^(.*:\s*)?(Онлайн|Офлайн|Неизвестно)$/i.test(t))
				pill.remove();
		});
	}

	function injectInternet() {
		var card = internetCard();

		if (!card)
			return false;

		cleanPills(card);

		if (!card.__kokaPillObserver) {
			card.__kokaPillObserver = new MutationObserver(function () {
				cleanPills(card);
			});

			card.__kokaPillObserver.observe(card, { childList: true, subtree: true });
		}

		if (card.querySelector('.koka-net-extra'))
			return true;

		var box = E('div', { class: 'koka-net-extra' });
		var host = card.querySelector('.koka-card-body') || card;

		var cached = readInetCache();

		if (cached.length) {
			box.replaceChildren.apply(box, cached.map(function (c) {
				return detRow({
					_id: c.id, name: c.name, type: c.type,
					_hosts: [ c.host ], iface: c.iface
				}, c);
			}));
		}
		else {
			box.appendChild(detRow({
				_id: 'loading', name: 'Проверка подключений…', type: 'internet', _hosts: []
			}, { text: 'проверка…', kind: 'loading', note: 'проверяю…' }));
		}

		host.insertBefore(box, host.firstChild);
		refreshInternet(box);

		if (netTimer)
			window.clearInterval(netTimer);

		netTimer = window.setInterval(function () { refreshInternet(box); }, 15000);

		return true;
	}

	var ACTION_ICONS = [
		'koka-ico-net', 'koka-ico-net2', 'koka-ico-router', 'koka-ico-sys', 'koka-ico-shield',
		'koka-ico-lock', 'koka-ico-dns', 'koka-ico-wifi', 'koka-ico-plug', 'koka-ico-bolt',
		'koka-ico-services', 'koka-ico-dhcp', 'koka-ico-reboot', 'koka-ico-pulse',
		'koka-ico-sliders', 'koka-ico-users', 'koka-ico-link', 'koka-ico-refresh',
		'koka-ico-check', 'koka-ico-edit', 'koka-ico-trash', 'koka-ico-reset', 'koka-ico-help'
	];

	var ICON_TITLES = {
		'koka-ico-net': 'Глобус', 'koka-ico-net2': 'Сеть', 'koka-ico-router': 'Роутер',
		'koka-ico-sys': 'Система', 'koka-ico-shield': 'Щит (VPN)', 'koka-ico-lock': 'Замок',
		'koka-ico-dns': 'DNS', 'koka-ico-wifi': 'Wi-Fi', 'koka-ico-plug': 'Порт',
		'koka-ico-bolt': 'Молния', 'koka-ico-services': 'Сервисы', 'koka-ico-dhcp': 'DHCP',
		'koka-ico-reboot': 'Перезагрузка', 'koka-ico-pulse': 'Мониторинг',
		'koka-ico-sliders': 'Настройки', 'koka-ico-users': 'Клиенты', 'koka-ico-link': 'Звено',
		'koka-ico-refresh': 'Обновить', 'koka-ico-check': 'Галочка', 'koka-ico-edit': 'Изменить',
		'koka-ico-trash': 'Удалить', 'koka-ico-reset': 'Сброс', 'koka-ico-help': 'Справка'
	};

	/* Цвет кнопок верхнего блока: один общий оттенок на все кнопки —
	 * так список выглядит собранно, а не как набор разноцветных плашек. */
	var QA_KEY = 'koka-qa';

	var QA_PRESETS = [
		{ id: 'accent', name: 'Как тема', color: 'var(--a)' },
		{ id: 'sky', name: 'Небо', color: '#5ea8ff' },
		{ id: 'mint', name: 'Мята', color: '#34d399' },
		{ id: 'amber', name: 'Янтарь', color: '#f0b429' },
		{ id: 'lilac', name: 'Лаванда', color: '#a78bfa' },
		{ id: 'mono', name: 'Графит', color: '#a8b3c4' }
	];

	function loadQa() {
		try {
			return localStorage.getItem(QA_KEY) || 'accent';
		}
		catch (e) { return 'accent'; }
	}

	function applyQa(id) {
		document.documentElement.setAttribute('data-koka-qa', id);

		try { localStorage.setItem(QA_KEY, id); } catch (e) {}
	}

	function loadActions() {
		try {
			var v = JSON.parse(localStorage.getItem('koka-actions') || 'null');
			return Array.isArray(v) ? v : null;
		}
		catch (e) { return null; }
	}

	function saveActions(list) {
		try { localStorage.setItem('koka-actions', JSON.stringify(list)); } catch (e) {}
	}

	function quickCard() {
		var cards = [].slice.call(document.querySelectorAll('.koka-card'));

		for (var i = 0; i < cards.length; i++) {
			var t2 = cards[i].querySelector('.koka-card-title');

			if (t2 && t2.textContent.trim() === 'Быстрые действия')
				return cards[i];
		}

		return null;
	}

	function renderActions() {
		var card = quickCard();

		if (!card)
			return false;

		var box = card.querySelector('.koka-actions');

		if (!box)
			return false;

		var list = loadActions();

		if (!list) {
			/* первый запуск: берём то, что нарисовал сам дашборд */
			list = [].slice.call(box.querySelectorAll('a.koka-action')).map(function (a) {
				var ico = a.querySelector('.koka-ico');
				var label = (a.querySelector('span:not(.koka-ico)') || {}).textContent || a.textContent.trim();

				return {
					label: label.trim(),
					url: a.getAttribute('href') || '',
					icon: ico ? ([].slice.call(ico.classList).filter(function (c) { return /^koka-ico-/.test(c); })[0] || 'koka-ico-net') : 'koka-ico-net'
				};
			});

			saveActions(list);
		}

		var sig = list.map(function (a) {
			return a.label + '\u0000' + a.url + '\u0000' + a.icon;
		}).join('\u0001');

		if (box.__kokaSig !== sig) {
			box.__kokaSig = sig;

			box.replaceChildren.apply(box, list.map(function (a) {
				return E('a', { class: 'koka-action', href: a.url, title: a.label }, [
					E('span', { class: 'koka-ico ' + a.icon }),
					E('span', {}, a.label)
				]);
			}));
		}

		/* шестерёнка в заголовке карточки */
		var head = card.querySelector('.koka-card-head');

		if (head && !head.querySelector('.koka-actions-edit')) {
			var gear = E('button', { class: 'koka-actions-edit', type: 'button', title: 'Настроить кнопки' }, '⚙');
			gear.addEventListener('click', function () { editActions(); });
			head.appendChild(gear);
		}

		return true;
	}

	function editActions() {
		return need('ui').then(function (ui) {
			return editActionsUi(ui);
		});
	}

	function editActionsUi(ui) {
		var list = (loadActions() || []).map(function (a) {
			return { label: a.label || '', url: a.url || '', icon: a.icon || 'koka-ico-net' };
		});

		function row(a, i) {
			var iconSel = E('select', { class: 'cbi-select' },
				ACTION_ICONS.map(function (c) { return E('option', { value: c }, c.replace('koka-ico-', '')); }));
			var labelInp = E('input', { class: 'cbi-input-text', type: 'text', value: a.label, placeholder: 'Название' });
			var urlInp = E('input', { class: 'cbi-input-text', type: 'text', value: a.url, placeholder: '/cgi-bin/luci/...' });

			iconSel.value = a.icon;

			return E('div', { class: 'koka-ae-row' }, [
				labelInp, urlInp, iconSel,
				E('button', {
					class: 'btn cbi-button-remove', type: 'button', click: function (ev) {
						ev.preventDefault();
						list.splice(i, 1);
						open();
					}
				}, '×')
			]);
		}

		function open() {
			var body = E('div', { class: 'koka-ae' }, [
				E('p', { class: 'cbi-value-description' },
					'Свои кнопки для блока «Быстрые действия». Иконку выбираешь из набора темы; адрес — любой путь LuCI (например /cgi-bin/luci/admin/network/firewall).'),
				E('div', {},
					list.length
						? list.map(row)
						: [ E('p', { class: 'koka-empty' }, 'Пока пусто — добавь первую кнопку.') ])
			]);

			ui.showModal('Кнопки быстрых действий', [
				body,
				E('div', { class: 'right' }, [
					E('button', {
						class: 'btn', type: 'button', click: function (ev) {
							ev.preventDefault();
							list.push({ label: '', url: '', icon: 'koka-ico-net' });
							ui.hideModal();
							editActions();
						}
					}, 'Добавить'),
					' ',
					E('button', { class: 'btn cbi-button-negative', type: 'button', click: ui.hideModal }, 'Отмена'),
					' ',
					E('button', {
						class: 'btn cbi-button-apply', type: 'button', click: function (ev) {
							ev.preventDefault();
							var rows = [].slice.call(body.querySelectorAll('.koka-ae-row'));
							var out = [];

							rows.forEach(function (r) {
								var f = r.querySelectorAll('input, select');
								var label = f[0].value.trim();
								var url = f[1].value.trim();

								if (label && url)
									out.push({ label: label, url: url, icon: f[2].value });
							});

							saveActions(out);
							ui.hideModal();
							renderActions();
						}
					}, 'Сохранить')
				])
			]);

			return body;
		}

		open();
		return true;
	}

	function setupHeroTools() {
		var anchors = [].slice.call(document.querySelectorAll('a.koka-action, button.koka-action'));
		var pick = function (re) {
			return anchors.filter(function (a) { return re.test(a.textContent.trim()); })[0];
		};

		var refresh = pick(/^Обновить$/);
		var tune = pick(/^Настроить$/);

		if (!refresh || !tune || refresh.__kokaTool)
			return false;

		refresh.__kokaTool = true;

		var host = refresh.parentNode;
		var wrap = E('div', { class: 'koka-tools' });

		/* Основная кнопка — только «Обновить». Всё остальное убираем в «⋯». */
		refresh.textContent = '';
		refresh.className = 'koka-action koka-toolbtn accent';
		refresh.setAttribute('title', 'Обновить');
		refresh.setAttribute('aria-label', 'Обновить');
		refresh.appendChild(E('span', { class: 'koka-ico koka-ico-refresh' }));
		wrap.appendChild(refresh);

		/* «Настроить» остаётся в DOM как обработчик перехода в настройки темы. */
		tune.style.display = 'none';

		var more = E('button', {
			class: 'koka-action koka-toolbtn koka-more',
			type: 'button',
			title: 'Ещё',
			'aria-haspopup': 'true',
			'aria-expanded': 'false',
			'aria-label': 'Ещё действия'
		}, E('span', { class: 'koka-ico koka-ico-more' }));

		var menu = null;

		function closeMenu() {
			if (menu && menu.parentNode)
				menu.parentNode.removeChild(menu);

			menu = null;
			more.setAttribute('aria-expanded', 'false');
		}

		function openMenu() {
			closeMenu();

			menu = E('div', { class: 'koka-hero-menu', role: 'menu' });

			function item(label, icon, fn) {
				var b = E('button', { class: 'koka-hero-menu-item', type: 'button', role: 'menuitem' }, [
					E('span', { class: 'koka-ico ' + icon }),
					E('span', {}, label)
				]);

				b.addEventListener('click', function (e) {
					e.preventDefault();
					e.stopPropagation();
					closeMenu();
					fn();
				});

				return b;
			}

			menu.appendChild(item('Настроить кнопки', 'koka-ico-edit', function () {
				var gear = document.querySelector('.koka-hero-edit');

				if (gear)
					gear.click();
			}));

			menu.appendChild(item('Компактный вид', 'koka-ico-rows', function () {
				if (window.kokaCompact)
					window.kokaCompact.toggle();
			}));

			menu.appendChild(item('Настройки темы', 'koka-ico-sliders', function () {
				location.href = '/cgi-bin/luci/admin/system/koka';
			}));

			document.body.appendChild(menu);

			var r = more.getBoundingClientRect();
			var mw = menu.offsetWidth || 220;
			var mh = menu.offsetHeight || 120;

			menu.style.left = Math.max(8, Math.min(window.innerWidth - mw - 8, r.right - mw)) + 'px';
			menu.style.top = Math.max(8, r.top - mh - 8) + 'px';

			more.setAttribute('aria-expanded', 'true');
		}

		more.addEventListener('click', function (e) {
			e.preventDefault();
			e.stopPropagation();

			if (menu)
				closeMenu();
			else
				openMenu();
		});

		document.addEventListener('click', function (e) {
			if (menu && !menu.contains(e.target) && e.target !== more)
				closeMenu();
		});

		document.addEventListener('keydown', function (e) {
			if (e.key === 'Escape')
				closeMenu();
		});

		window.addEventListener('scroll', closeMenu, { passive: true });

		wrap.appendChild(more);
		host.appendChild(wrap);

		return true;
	}

	var HERO_KEY = 'koka-hero-actions';

	function loadHero() {
		try {
			var v = JSON.parse(localStorage.getItem(HERO_KEY) || 'null');
			return Array.isArray(v) ? v : null;
		}
		catch (e) { return null; }
	}

	function saveHero(list) {
		try { localStorage.setItem(HERO_KEY, JSON.stringify(list)); } catch (e) {}
	}

	function actionMarkup(a) {
		return E('a', { class: 'koka-action', href: a.url, title: a.label }, [
			E('span', { class: 'koka-ico ' + a.icon }),
			E('span', {}, a.label)
		]);
	}

	function renderHeroActions() {
		var host = document.querySelector('.koka-hero-actions');

		if (!host)
			return false;

		var list = loadHero();

		if (!list) {
			list = [].slice.call(host.querySelectorAll('a.koka-action, button.koka-action'))
				.filter(function (a) { return !a.classList.contains('koka-toolbtn'); })
				.map(function (a) {
					var ico = a.querySelector('.koka-ico');
					var label = (a.querySelector('span:not(.koka-ico)') || {}).textContent || a.textContent.trim();

					return {
						label: label.trim(),
						url: a.getAttribute('href') || '#',
						icon: ico ? ([].slice.call(ico.classList).filter(function (c) { return /^koka-ico-/.test(c); })[0] || 'koka-ico-net') : 'koka-ico-net'
					};
				})
				.filter(function (a) { return a.label; });

			saveHero(list);
		}

		var wrap = host.querySelector('.koka-hero-list');

		if (!wrap) {
			wrap = E('div', { class: 'koka-hero-list' });
			host.insertBefore(wrap, host.firstChild);
		}

		var sig = list.map(function (a) {
			return a.label + '\u0000' + a.url + '\u0000' + a.icon;
		}).join('\u0001');

		if (wrap.__kokaSig !== sig) {
			wrap.__kokaSig = sig;
			wrap.replaceChildren.apply(wrap, list.map(actionMarkup));
		}

		/* прячем родные кнопки, чтобы не дублировались */
		[].slice.call(host.querySelectorAll('a.koka-action, button.koka-action')).forEach(function (a) {
			if (!a.closest('.koka-hero-list') && !a.classList.contains('koka-toolbtn') && a.style.display !== 'none')
				a.style.display = 'none';
		});

		var tools = host.querySelector('.koka-tools');

		if (!tools) {
			tools = E('div', { class: 'koka-tools' });
			host.appendChild(tools);
		}

		if (!tools.querySelector('.koka-hero-edit')) {
			var gear = E('button', { class: 'koka-actions-edit koka-hero-edit', type: 'button', title: 'Настроить кнопки' }, '⚙');

			gear.addEventListener('click', function () { editHero(); });
			tools.insertBefore(gear, tools.firstChild);
		}

		return true;
	}

	/* Каталог страниц для редактора: берём из настоящего меню LuCI, поэтому
	 * в списке есть и установленные приложения, а не только базовые разделы. */
	function menuCatalog() {
		var items = [];
		var seen = {};

		function push(group, a) {
			var href = a.getAttribute('href') || '';

			if (href.indexOf('/cgi-bin/luci') !== 0 || seen[href])
				return;

			seen[href] = 1;
			items.push({
				group: group || 'Ещё',
				label: (a.textContent || '').trim() || href,
				url: href
			});
		}

		var top = document.getElementById('topmenu');

		if (top) {
			[].slice.call(top.children).forEach(function (li) {
				var a = li.querySelector(':scope > a');
				var group = a ? (a.textContent || '').trim() : '';

				if (a)
					push(group, a);

				[].slice.call(li.querySelectorAll('ul a')).forEach(function (x) {
					push(group, x);
				});
			});
		}

		var mode = document.getElementById('modemenu');

		if (mode)
			[].slice.call(mode.querySelectorAll('a')).forEach(function (a) {
				push('Режим', a);
			});

		return items;
	}

	function editHero() {
		return need('ui').then(function (ui) {
			var list = (loadHero() || []).map(function (a) {
				return { label: a.label || '', url: a.url || '', icon: a.icon || 'koka-ico-net' };
			});

			var catalog = menuCatalog();
			var known = {};

			catalog.forEach(function (it) { known[it.url] = it; });

			var body = E('div', { class: 'koka-be' });

			/* Один оттенок на все кнопки: выбор из готовых, сочетаемых с темой. */
			var qaWas = loadQa();
			var qaName = E('span', { class: 'koka-be-tintname' });
			var swatches = QA_PRESETS.map(function (p) {
				var b = E('button', {
					class: 'koka-be-swatch' + (p.id === qaWas ? ' on' : ''),
					type: 'button',
					title: p.name,
					'aria-label': 'Цвет кнопок: ' + p.name,
					style: '--sw:' + p.color
				}, E('span', {}));

				b.setAttribute('data-qa', p.id);

				b.addEventListener('click', function (ev) {
					ev.preventDefault();
					applyQa(p.id);

					[].slice.call(swatches).forEach(function (x) {
						x.classList.toggle('on', x === b);
					});

					qaName.textContent = p.name;
				});

				return b;
			});

			qaName.textContent = (QA_PRESETS.filter(function (p) { return p.id === qaWas; })[0] || QA_PRESETS[0]).name;

			var tintRow = E('div', { class: 'koka-be-field koka-be-tint' }, [
				E('span', {}, 'Цвет кнопок'),
				E('div', { class: 'koka-be-swatches' }, swatches.concat([ qaName ]))
			]);

			function pageSelect(current) {
				var sel = E('select', { class: 'cbi-input-select koka-be-page' });
				var groups = {};
				var order = [];

				catalog.forEach(function (it) {
					if (!groups[it.group]) {
						groups[it.group] = [];
						order.push(it.group);
					}

					groups[it.group].push(it);
				});

				order.forEach(function (g) {
					sel.appendChild(E('optgroup', { label: g },
						groups[g].map(function (it) {
							return E('option', { value: it.url }, it.label);
						})));
				});

				sel.appendChild(E('option', { value: '__custom' }, 'Другая ссылка…'));
				sel.value = known[current] ? current : '__custom';

				return sel;
			}

			function draw() {
				var cards = list.map(function (a, i) {
					var preview = E('span', { class: 'koka-be-preview' }, E('span', { class: 'koka-ico ' + a.icon }));
					var label = E('input', {
						class: 'cbi-input-text koka-be-label',
						type: 'text',
						value: a.label,
						placeholder: 'Название кнопки'
					});
					var sel = pageSelect(a.url);
					var custom = E('input', {
						class: 'cbi-input-text koka-be-url',
						type: 'text',
						value: known[a.url] ? '' : a.url,
						placeholder: '/cgi-bin/luci/...'
					});

					custom.hidden = !!known[a.url];

					var icons = E('div', { class: 'koka-be-icons' },
						ACTION_ICONS.map(function (c) {
							var b = E('button', {
								class: 'koka-be-ico' + (c === a.icon ? ' on' : ''),
								type: 'button',
								title: ICON_TITLES[c] || c
							}, E('span', { class: 'koka-ico ' + c }));

							b.addEventListener('click', function (ev) {
								ev.preventDefault();
								a.icon = c;
								preview.firstChild.className = 'koka-ico ' + c;
								[].slice.call(icons.children).forEach(function (x) { x.classList.remove('on'); });
								b.classList.add('on');
							});

							return b;
						}));

					label.addEventListener('input', function () { a.label = label.value; });

					sel.addEventListener('change', function () {
						if (sel.value === '__custom') {
							custom.hidden = false;
							a.url = custom.value.trim();
							custom.focus();
							return;
						}

						var prev = known[a.url];
						var next = known[sel.value];

						custom.hidden = true;

						/* Если название не меняли вручную — подставляем название страницы. */
						if (next && (!label.value.trim() || (prev && label.value.trim() === prev.label))) {
							label.value = next.label;
							a.label = next.label;
						}

						a.url = sel.value;
					});

					custom.addEventListener('input', function () { a.url = custom.value.trim(); });

					var del = E('button', { class: 'koka-be-del', type: 'button', title: 'Удалить кнопку' }, '\u2715');

					del.addEventListener('click', function (ev) {
						ev.preventDefault();
						list.splice(i, 1);
						draw();
					});

					return E('div', { class: 'koka-be-card' }, [
						E('div', { class: 'koka-be-head' }, [ preview, label, del ]),
						E('label', { class: 'koka-be-field' }, [
							E('span', {}, 'Страница'), sel
						]),
						custom,
						E('div', { class: 'koka-be-field' }, [
							E('span', {}, 'Иконка'), icons
						])
					]);
				});

				var add = E('button', { class: 'koka-be-add', type: 'button' }, '+ Добавить кнопку');

				add.addEventListener('click', function (ev) {
					ev.preventDefault();

					var first = catalog[0];

					list.push({
						label: first ? first.label : '',
						url: first ? first.url : '',
						icon: 'koka-ico-net'
					});

					draw();
				});

				body.replaceChildren.apply(body, cards.concat([ add ]));
			}

			draw();

			ui.showModal('Кнопки верхнего блока', [
				E('p', { class: 'cbi-value-description' },
					'Выбери страницу из меню роутера и иконку — ссылку вручную вводить не нужно.'),
				tintRow,
				body,
				E('div', { class: 'right' }, [
					E('button', {
						class: 'btn cbi-button-negative', type: 'button', click: function (ev) {
							ev.preventDefault();
							applyQa(qaWas);
							ui.hideModal();
						}
					}, 'Отмена'),
					' ',
					E('button', {
						class: 'btn cbi-button-apply', type: 'button', click: function (ev) {
							ev.preventDefault();

							var out = [];

							list.forEach(function (a) {
								var url = (a.url || '').trim();
								var label = (a.label || '').trim();

								if (!url)
									return;

								if (!label)
									label = (known[url] && known[url].label) || url;

								out.push({ label: label, url: url, icon: a.icon || 'koka-ico-net' });
							});

							saveHero(out);
							ui.hideModal();
							renderHeroActions();
						}
					}, 'Сохранить')
				])
			]);
		});
	}

	function boot() {
		if (document.body.getAttribute('data-page') !== 'admin-status-koka')
			return;

		var box = E('div', { class: 'koka-wifi-box' }, E('div', { class: 'koka-empty' }, 'Читаю Wi-Fi…'));

		var card = E('section', { class: 'koka-card koka-wifi-card' }, [
			E('header', { class: 'koka-card-head' }, [
				E('span', { class: 'koka-card-ico koka-ico koka-ico-wifi' }),
				E('span', { class: 'koka-card-title' }, 'Wi-Fi')
			]),
			E('div', { class: 'koka-card-body' }, [ box ])
		]);

		function isDash() {
			return document.body.getAttribute('data-page') === 'admin-status-koka';
		}

		function host() {
			var dash = document.querySelector('.koka-dash');

			if (dash)
				return dash;

			/* запасной вариант — только на самом дашборде: на других страницах
			 * .cbi-map это обычная форма, туда карточку вставлять нельзя */
			return isDash() ? document.querySelector('#view .cbi-map') : null;
		}

		function attach() {
			var h = host();

			if (!h)
				return false;

			var quick = quickCard();
			var parent = quick ? quick.parentNode : null;

			if (parent) {
				/* занимаем место «Быстрых действий» и берём их раскладку,
				 * чтобы карточка вела себя как все остальные */
				var span = (quick.className || '').match(/\bspan\d+\b/);

				if (span && !card.classList.contains(span[0]))
					card.classList.add(span[0]);

				if (card.parentNode !== parent || card.nextElementSibling !== quick)
					parent.insertBefore(card, quick);
			}
			else if (card.parentNode !== h) {
				h.appendChild(card);
			}

			if (quick && quick.style.display !== 'none')
				quick.style.display = 'none';

			return true;
		}

		function wifiKeys() {
		return run(UCI, [ '-q', 'show', 'wireless' ]).then(function (res) {
			var secs = {};
			var map = {};

			(res.stdout || '').split('\n').forEach(function (line) {
				var m = line.match(/^wireless\.([^.=]+)\.(\w+)='([^']*)'$/);

				if (!m)
					return;

				secs[m[1]] = secs[m[1]] || {};
				secs[m[1]][m[2]] = m[3];
			});

			Object.keys(secs).forEach(function (k) {
				var c = secs[k];
				var key = c.key || c.sae_password || c.password || c.wpa_psk;

				if (c.ssid && key)
					map[c.ssid] = key;
			});

			return map;
		}).catch(function () { return {}; });
	}

	function decorateWifiKeys(box, keys) {
		[].slice.call(box.querySelectorAll('.koka-wifi-row')).forEach(function (row) {
			var ssidEl = row.querySelector('.koka-wifi-ssid');

			if (!ssidEl || row.querySelector('.koka-wifi-eye'))
				return;

			var ssid = ssidEl.textContent.trim();
			var key = keys[ssid];

			if (!key)
				return;

			var keyEl = E('span', { class: 'koka-wifi-key koka-hidden' }, key);
			var toggle = row.querySelector('.koka-wifi-toggle');

			if (!toggle)
				return;

			var eye = E('button', {
				class: 'koka-wifi-eye',
				type: 'button',
				title: 'Показать пароль'
			}, '\u{1F441}');

			eye.addEventListener('click', function (ev) {
				ev.preventDefault();
				keyEl.classList.toggle('koka-hidden');
				eye.classList.toggle('on');
				eye.title = keyEl.classList.contains('koka-hidden') ? 'Показать пароль' : 'Скрыть пароль';
			});

			/* QR для подключения телефона: WIFI:T:WPA;S:…;P:…;;
			 * Рисует LuCI-библиотека uqr — без интернета и внешних сервисов. */
			var qr = E('button', {
				class: 'koka-wifi-qrbtn',
				type: 'button',
				title: 'QR-код для подключения'
			}, 'QR');

			qr.addEventListener('click', function (ev) {
				ev.preventDefault();

				var next = row.nextElementSibling;

				if (next && next.classList.contains('koka-wifi-qr')) {
					next.parentNode.removeChild(next);
					qr.classList.remove('on');
					return;
				}

				var panel = E('div', { class: 'koka-wifi-qr' }, 'Готовлю QR…');

				row.parentNode.insertBefore(panel, row.nextSibling);
				qr.classList.add('on');

				L.require('uqr').then(function (uqr) {
					var esc = function (s) {
						return String(s).replace(/([\\;,:"])/g, '\\$1');
					};

					panel.innerHTML = uqr.renderSVG('WIFI:T:WPA;S:' + esc(ssid) + ';P:' + esc(key) + ';;',
						{ pixelSize: 4, whiteColor: '#ffffff', blackColor: '#0b1220' });
				}).catch(function () {
					panel.textContent = 'QR недоступен';
				});
			});

			row.insertBefore(qr, toggle);
			row.insertBefore(eye, toggle);
			row.insertBefore(keyEl, toggle);
		});
	}

	var TOPO_SVG = '<svg class="koka-topo-svg" viewBox="0 0 140 112" aria-hidden="true">' +
		'<ellipse class="halo" cx="70" cy="68" rx="48" ry="34"/>' +
		'<g class="ants">' +
			'<path class="ant" d="M40 60 L27 20"/><path class="ant" d="M54 56 L47 12"/>' +
			'<path class="ant" d="M86 56 L93 12"/><path class="ant" d="M100 60 L113 20"/>' +
			'<circle class="tip" cx="27" cy="20" r="2.6"/><circle class="tip" cx="47" cy="12" r="2.6"/>' +
			'<circle class="tip" cx="93" cy="12" r="2.6"/><circle class="tip" cx="113" cy="20" r="2.6"/>' +
		'</g>' +
		'<rect class="body" x="26" y="56" width="88" height="42" rx="12"/>' +
		'<rect class="trim" x="34" y="62" width="72" height="7" rx="3.5"/>' +
		'<g class="leds">' +
			'<circle cx="47" cy="87" r="2.4"/><circle cx="61" cy="87" r="2.4"/>' +
			'<circle cx="75" cy="87" r="2.4"/><circle cx="89" cy="87" r="2.4"/>' +
		'</g>' +
	'</svg>';

	function metricText(re) {
		var list = [].slice.call(document.querySelectorAll('.koka-hero-metrics .koka-metric'));

		for (var i = 0; i < list.length; i++) {
			var label = list[i].querySelector('.koka-metric-label');
			var value = list[i].querySelector('b');

			if (label && re.test((label.textContent || '').trim()))
				return value ? (value.textContent || '').trim() : '';
		}

		return '';
	}

	/* «16д 7ч», «7ч 20м», «12м» — коротко и по-человечески. */
	function fmtAge(sec) {
		sec = Math.max(0, Math.floor(Number(sec) || 0));

		var d = Math.floor(sec / 86400);
		var h = Math.floor((sec % 86400) / 3600);
		var m = Math.floor((sec % 3600) / 60);

		if (d > 0)
			return d + 'д ' + h + 'ч';

		if (h > 0)
			return h + 'ч ' + m + 'м';

		return m + 'м';
	}

	var topoRpc = null;

	function topoCalls() {
		return L.require('rpc').then(function (rpc) {
			if (!topoRpc)
				topoRpc = {
					info: rpc.declare({ object: 'system', method: 'info', expect: { '': {} } })
				};

			return topoRpc;
		});
	}

	/* ubus через exec: rpcd не даёт сессии LuCI звать network.interface/status
	 * напрямую (Access denied), а /bin/ubus у темы разрешён. */
	function wanStatus() {
		return L.require('fs').then(function (fs) {
			return fs.exec('/bin/ubus', [ 'call', 'network.interface.wan', 'status' ]).then(function (r) {
				try {
					return JSON.parse((r && r.stdout) || '{}');
				}
				catch (e) {
					return null;
				}
			});
		}).catch(function () { return null; });
	}

	/* Статус в схеме: применяем кэш/быстрый WAN сразу, пинг — для latency. */
	function setTopoStatus(topo, up, ms) {
		topo.classList.toggle('on', up);

		var status = topo.querySelector('.koka-topo-status');

		if (status) {
			status.textContent = up ? 'Онлайн' : 'Офлайн';
			status.setAttribute('data-state', up ? 'ok' : 'bad');
			status.title = up
				? (ms ? ('пинг ' + Math.round(ms) + ' мс') : 'интернет есть')
				: 'нет ответа от 1.1.1.1';
		}

		var links = topo.querySelectorAll('.koka-topo-link');

		if (links[0])
			links[0].setAttribute('data-state', up ? 'on' : 'off');

		/* Плашка в шапке героя: не ждём полного update() дашборда. */
		var heroPill = document.querySelector('.koka-hero-status .koka-pill');

		if (heroPill && heroPill.lastElementChild) {
			heroPill.className = 'koka-pill ' + (up ? 'ok' : 'bad');
			heroPill.lastElementChild.textContent = up ? 'Онлайн' : 'Офлайн';
		}
	}

	function refreshTopology(topo) {
		var cached = null;

		try { cached = JSON.parse(localStorage.getItem('koka-topo-status') || 'null'); }
		catch (e) { cached = null; }

		if (cached && (Date.now() - (cached.ts || 0)) < 600000) {
			setTopoStatus(topo, !!cached.ok, cached.ms);
		}
		else {
			var st = topo.querySelector('.koka-topo-status');

			if (st && st.getAttribute('data-state') !== 'ok' && st.getAttribute('data-state') !== 'bad') {
				st.textContent = 'Проверка…';
				st.setAttribute('data-state', 'warn');
				st.title = 'проверяю доступность интернета';
			}
		}

		/* WAN отвечает за десятки миллисекунд — красим зелёным не дожидаясь ping. */
		wanStatus().then(function (w) {
			if (w && w.up)
				setTopoStatus(topo, true, cached && cached.ok ? cached.ms : null);
		}).catch(function () {});

		pingLatency('1.1.1.1').then(function (r) {
			var up = !!(r && r.ok);

			setTopoStatus(topo, up, r && r.ms);

			try {
				localStorage.setItem('koka-topo-status',
					JSON.stringify({ ok: up, ms: r && r.ms, ts: Date.now() }));
			}
			catch (e) {}

			var wan = metricText(/^WAN IP$/i) || '—';
			var clientsRaw = metricText(/^Клиент/i) || '';
			var m = clientsRaw.match(/(\d+)\s*\/\s*(\d+)/);
			var online = m ? m[1] : (clientsRaw || '0').replace(/[^\d]/g, '');
			var total = m ? m[2] : online;

			var links = topo.querySelectorAll('.koka-topo-link');

			if (links[1])
				links[1].setAttribute('data-state', Number(online) > 0 ? 'on' : 'off');

			var badge = topo.querySelector('[data-topo="clients"]');

			if (badge && badge.textContent !== String(online || 0))
				badge.textContent = String(online || 0);

			var wanEl = topo.querySelector('[data-topo="wan"]');

			if (wanEl && wanEl.textContent !== wan)
				wanEl.textContent = wan;

			var sub = topo.querySelector('[data-topo="clients-sub"]');

			if (sub) {
				var text = total ? ('из ' + total) : (Number(online) ? 'подключены' : 'нет');
				if (sub.textContent !== text)
					sub.textContent = text;
			}

			/* Счётчики времени: сессия WAN и аптайм роутера. */
			topoCalls().then(function (c) {
				Promise.all([
					wanStatus().catch(function () { return null; }),
					c.info().catch(function () { return null; })
				]).then(function (res) {
					var wanUp = res[0] && Number(res[0].uptime || 0);
					var sysUp = res[1] && Number(res[1].uptime || 0);

					var sEl = topo.querySelector('[data-topo="session"]');

					if (sEl) {
						var sText = wanUp > 0 ? ('сессия ' + fmtAge(wanUp)) : '';
						if (sEl.textContent !== sText)
							sEl.textContent = sText;
						sEl.title = wanUp > 0 ? 'подключение активно ' + fmtAge(wanUp) : '';
					}

					var uEl = topo.querySelector('[data-topo="uptime"]');

					if (uEl) {
						var uText = sysUp > 0 ? fmtAge(sysUp) : '';
						if (uEl.textContent !== uText)
							uEl.textContent = uText;
						uEl.title = sysUp > 0 ? 'роутер работает ' + fmtAge(sysUp) : '';
					}
				}).catch(function () {});
			}).catch(function () {});
		}).catch(function () {});
	}

	function injectTopology() {
		var hero = document.querySelector('.koka-hero');

		if (!hero)
			return false;

		if (hero.querySelector('.koka-topo'))
			return true;

		var topo = E('div', {
			class: 'koka-topo',
			role: 'group',
			'aria-label': 'Схема сети: интернет — роутер — клиенты'
		});

		var inet = E('a', {
			class: 'koka-topo-node',
			href: '/cgi-bin/luci/admin/network/network',
			title: 'Интернет: состояние подключения'
		}, [
			E('span', { class: 'koka-topo-circle' }, E('span', { class: 'koka-ico koka-ico-net' })),
			E('span', { class: 'koka-topo-label' }, 'Интернет'),
			E('span', { class: 'koka-topo-sub', 'data-topo': 'wan' }, '—'),
			E('span', { class: 'koka-topo-age', 'data-topo': 'session' }, '')
		]);

		var link1 = E('span', { class: 'koka-topo-link', 'data-state': 'off' }, E('i'));
		var link2 = E('span', { class: 'koka-topo-link dashed', 'data-state': 'off' }, E('i'));

		var svgBox = E('div');
		svgBox.innerHTML = TOPO_SVG;

		var router = E('a', {
			class: 'koka-topo-router koka-topo-router-link',
			href: '/cgi-bin/luci/admin/status/overview',
			title: 'Роутер: обзор системы'
		}, [
			svgBox.firstElementChild,
			E('span', { class: 'koka-topo-status', 'data-state': 'warn' }, 'Проверка…'),
			E('span', { class: 'koka-topo-age', 'data-topo': 'uptime' }, '')
		]);

		var clients = E('a', {
			class: 'koka-topo-node',
			href: '/cgi-bin/luci/admin/network/dhcp',
			title: 'Клиенты: подключённые устройства'
		}, [
			E('span', { class: 'koka-topo-circle' }, [
				E('span', { class: 'koka-ico koka-ico-users' }),
				E('b', { class: 'koka-topo-badge', 'data-topo': 'clients' }, '0')
			]),
			E('span', { class: 'koka-topo-label' }, 'Клиенты'),
			E('span', { class: 'koka-topo-sub', 'data-topo': 'clients-sub' }, '—')
		]);

		topo.appendChild(inet);
		topo.appendChild(link1);
		topo.appendChild(router);
		topo.appendChild(link2);
		topo.appendChild(clients);

		var metrics = hero.querySelector('.koka-hero-metrics');
		hero.insertBefore(topo, metrics || null);

		refreshTopology(topo);

		/* Метрики шапки заполняются чуть позже — добираем их пару раз. */
		window.setTimeout(function () {
			if (topo.isConnected)
				refreshTopology(topo);
		}, 1500);

		window.setTimeout(function () {
			if (topo.isConnected)
				refreshTopology(topo);
		}, 4500);

		/* Как только шапка обновила метрики — сразу подтягиваем схему. */
		var metricsHost = hero.querySelector('.koka-hero-metrics');

		if (metricsHost && window.MutationObserver) {
			var last = 0;
			var pend = null;

			new MutationObserver(function () {
				if (pend)
					return;

				pend = window.setTimeout(function () {
					pend = null;

					var now = Date.now();

					if (!topo.isConnected || now - last < 3000)
						return;

					last = now;
					refreshTopology(topo);
				}, 300);
			}).observe(metricsHost, { childList: true, subtree: true, characterData: true });
		}

		(function tick() {
			window.setTimeout(function () {
				if (!topo.isConnected)
					return;

				refreshTopology(topo);
				tick();
			}, 10000);
		})();

		return true;
	}

	/* ---------- Компактные «кольца» здоровья в шапке ---------- */

	var RING_LEN = 94.25; /* 2πr, r = 15 */

	function vitalRing() {
		return '<svg viewBox="0 0 36 36" aria-hidden="true">' +
			'<circle class="t" cx="18" cy="18" r="15"/>' +
			'<circle class="v" cx="18" cy="18" r="15"/>' +
		'</svg>';
	}

	function readVitals() {
		var out = { cpu: '', ram: '', temp: '' };

		[].slice.call(document.querySelectorAll('.koka-hero-metrics .koka-metric')).forEach(function (m) {
			var label = ((m.querySelector('.koka-metric-label') || {}).textContent || '').trim();
			var val = ((m.querySelector('b') || {}).textContent || '').trim();

			if (/^CPU$/i.test(label))
				out.cpu = val;
			else if (/^(ОЗУ|RAM)/i.test(label))
				out.ram = val;
			else if (/^Темп/i.test(label))
				out.temp = val;
		});

		return out;
	}

	function refreshVitals(box) {
		var v = readVitals();

		function pct(text) {
			var m = String(text).match(/([\d.,]+)\s*%/);

			return m ? Math.max(0, Math.min(100, parseFloat(m[1].replace(',', '.')))) : 0;
		}

		var cells = [
			{ key: 'cpu', label: 'CPU', val: v.cpu, num: pct(v.cpu) },
			{ key: 'ram', label: 'ОЗУ', val: v.ram, num: pct(v.ram) }
		];

		cells.forEach(function (c) {
			var el = box.querySelector('[data-vital="' + c.key + '"]');
			var ring = el ? el.querySelector('.v') : null;
			var num = el ? el.querySelector('b') : null;

			if (ring)
				ring.style.strokeDashoffset = String(RING_LEN * (1 - c.num / 100));

			if (num && num.textContent !== c.val)
				num.textContent = c.val || '—';
		});

		var t = box.querySelector('[data-vital="temp"]');

		if (t) {
			var tb = t.querySelector('b');
			var n = parseFloat(String(v.temp).replace(',', '.'));

			if (tb && tb.textContent !== v.temp)
				tb.textContent = v.temp || '—';

			t.setAttribute('data-state', !isFinite(n) ? 'off' : (n >= 75 ? 'bad' : (n >= 60 ? 'warn' : 'ok')));
			t.title = v.temp ? ('температура ' + v.temp) : 'температура недоступна';
		}
	}

	function injectVitals() {
		var hero = document.querySelector('.koka-hero');

		if (!hero)
			return false;

		if (!hero.querySelector('.koka-vitals')) {
			var box = E('div', { class: 'koka-vitals', 'aria-label': 'Нагрузка роутера' });

			['cpu', 'ram'].forEach(function (key) {
				var cell = E('div', { class: 'koka-vital', 'data-vital': key }, [
					E('span', { class: 'koka-vital-ring' }),
					E('span', { class: 'koka-vital-txt' }, [
						E('b', {}, '—'),
						E('i', {}, key === 'cpu' ? 'CPU' : 'ОЗУ')
					])
				]);

				cell.querySelector('.koka-vital-ring').innerHTML = vitalRing();
				box.appendChild(cell);
			});

			var temp = E('div', { class: 'koka-vital koka-vital-temp', 'data-vital': 'temp' }, [
				E('span', { class: 'koka-vital-txt' }, [
					E('b', {}, '—'),
					E('i', {}, 'темп.')
				])
			]);

			box.appendChild(temp);

			var status = hero.querySelector('.koka-hero-status') || hero;
			status.appendChild(box);
		}

		/* Ряд плашек больше не нужен: WAN IP и клиенты есть в схеме,
		 * CPU/ОЗУ/температура — в кольцах справа. */
		hero.classList.add('koka-hero-noplates');

		var box2 = hero.querySelector('.koka-vitals');
		refreshVitals(box2);

		var metrics = hero.querySelector('.koka-hero-metrics');

		if (metrics && !metrics.__kokaVitals) {
			metrics.__kokaVitals = true;

			var pend = null;

			new MutationObserver(function () {
				if (pend)
					return;

				pend = window.setTimeout(function () {
					pend = null;

					if (box2.isConnected)
						refreshVitals(box2);
				}, 400);
			}).observe(metrics, { childList: true, subtree: true, characterData: true });
		}

		return true;
	}

	/* ---------- Аватар хозяина в шапке дашборда ---------- */

	var AVATAR_KEY = 'koka-avatar';

	var AVATARS = [
		{ e: '\u{1F98A}', h: 24 },   /* лиса */
		{ e: '\u{1F431}', h: 190 },  /* кот */
		{ e: '\u{1F43C}', h: 210 },  /* панда */
		{ e: '\u{1F989}', h: 38 },   /* сова */
		{ e: '\u{1F916}', h: 220 },  /* робот */
		{ e: '\u{1F680}', h: 250 },  /* ракета */
		{ e: '\u{1F33F}', h: 130 },  /* растение */
		{ e: '\u{1F419}', h: 350 },  /* осьминог */
		{ e: '\u{1F438}', h: 110 },  /* лягушка */
		{ e: '\u{1F427}', h: 195 }   /* пингвин */
	];

	function avatarLoad() {
		try { return JSON.parse(localStorage.getItem(AVATAR_KEY) || 'null'); }
		catch (e) { return null; }
	}

	function avatarSave(v) {
		try { localStorage.setItem(AVATAR_KEY, JSON.stringify(v)); }
		catch (e) { notify('Не удалось сохранить аватар: хранилище занято'); }
	}

	function avatarBg(h) {
		/* Непрозрачный градиент: полупрозрачный давал рваный край круга. */
		return 'linear-gradient(135deg, ' +
			'color-mix(in srgb, hsl(' + h + ' 68% 58%) 36%, var(--fs-panel)), ' +
			'color-mix(in srgb, hsl(' + ((h + 40) % 360) + ' 70% 48%) 18%, var(--fs-panel)))';
	}

	function avatarFace(node) {
		var v = avatarLoad();

		node.replaceChildren();

		var face = E('span', { class: 'koka-avatar-face' });

		if (v && v.t === 'img' && v.src) {
			face.appendChild(E('img', { src: v.src, alt: '' }));
		}
		else {
			var i = (v && v.t === 'preset' && Number(v.i) >= 0 && Number(v.i) < AVATARS.length) ? Number(v.i) : 0;
			var p = AVATARS[i] || AVATARS[0];

			face.textContent = p.e;
			face.style.background = avatarBg(p.h);
		}

		node.appendChild(face);
		node.appendChild(E('span', { class: 'koka-avatar-edit' }, '\u270E'));
	}

	function avatarPicker(host) {
		L.require('ui').then(function (ui) {
			var body = E('div', { class: 'koka-avatar-picker' });
			var grid = E('div', { class: 'koka-avatar-grid' });

			function mark() {
				var cur = avatarLoad();
				[].slice.call(grid.children).forEach(function (b, idx) {
					var on = cur ? (cur.t === 'preset' && Number(cur.i) === idx) : idx === 0;
					b.classList.toggle('on', on);
				});
			}

			AVATARS.forEach(function (p, idx) {
				var b = E('button', { class: 'koka-avatar-opt', type: 'button', title: 'Аватар ' + (idx + 1) }, p.e);
				b.style.background = avatarBg(p.h);

				b.addEventListener('click', function () {
					avatarSave({ t: 'preset', i: idx });
					avatarFace(host);
					mark();
				});

				grid.appendChild(b);
			});

			mark();

			var file = E('input', { type: 'file', accept: 'image/*', style: 'display:none' });

			file.addEventListener('change', function () {
				var f = file.files && file.files[0];

				if (!f)
					return;

				var img = new Image();
				var url = URL.createObjectURL(f);

				img.onload = function () {
					var s = Math.min(img.width, img.height);
					var c = document.createElement('canvas');
					var ctx;

					c.width = 128;
					c.height = 128;
					ctx = c.getContext('2d');
					ctx.drawImage(img, (img.width - s) / 2, (img.height - s) / 2, s, s, 0, 0, 128, 128);

					URL.revokeObjectURL(url);

					try {
						avatarSave({ t: 'img', src: c.toDataURL('image/jpeg', 0.85) });
					}
					catch (e) {
						notify('Фото слишком большое для хранилища браузера');
						return;
					}

					avatarFace(host);
					mark();
					ui.hideModal();
				};

				img.onerror = function () {
					URL.revokeObjectURL(url);
					notify('Не удалось прочитать изображение');
				};

				img.src = url;
			});

			body.appendChild(grid);
			body.appendChild(E('p', { class: 'cbi-value-description' },
				'Аватар виден только в этом браузере: он хранится в localStorage. Своё фото уменьшается до 128×128.'));
			body.appendChild(file);

			ui.showModal('Аватар хозяина', [
				body,
				E('div', { class: 'right' }, [
					E('button', {
						class: 'btn', type: 'button', click: function () { file.click(); }
					}, 'Загрузить фото'),
					' ',
					E('button', {
						class: 'btn cbi-button-neutral', type: 'button', click: function () {
							avatarSave({ t: 'preset', i: 0 });
							avatarFace(host);
							mark();
						}
					}, 'Сбросить'),
					' ',
					E('button', { class: 'btn cbi-button-negative', type: 'button', click: ui.hideModal }, 'Закрыть')
				])
			]);
		});
	}

	function applyAvatar() {
		var ico = document.querySelector('.koka-hero-ico');

		if (!ico || ico.querySelector('.koka-avatar'))
			return false;

		var inner = ico.querySelector('.koka-ico');

		if (inner)
			inner.style.display = 'none';

		ico.classList.add('koka-hero-avatar');

		var btn = E('button', {
			class: 'koka-avatar',
			type: 'button',
			title: 'Сменить аватар',
			'aria-label': 'Сменить аватар'
		});

		avatarFace(btn);

		btn.addEventListener('click', function () { avatarPicker(btn); });

		ico.appendChild(btn);

		return true;
	}

	function refresh() {
			radios().then(function (list) {
				if (!list.length) {
					card.classList.add('is-empty');
					box.replaceChildren(E('div', { class: 'koka-wifi-empty' }, [
						E('span', { class: 'koka-wifi-empty-title' }, 'Wi-Fi-радио не найдено'),
						E('span', { class: 'koka-wifi-empty-sub' }, 'В этом устройстве нет беспроводного модуля или он отключён.')
					]));
					return;
				}

				card.classList.remove('is-empty');
				var rows = [];

				list.forEach(function (r) {
					var label = (r.band === '2g' ? '2.4 ГГц' : (r.band === '5g' ? '5 ГГц' : r.name)) +
						(r.channel ? ' · кан. ' + r.channel : '');

					var ssid = r.ifaces.map(function (i) {
						return (i.ssid || i.ifname) + (i.clients ? ' · ' + i.clients + ' кл.' : '');
					}).join(', ') || '—';

					var toggle = E('button', {
						class: 'koka-wifi-toggle' + (r.up ? ' on' : ''),
						type: 'button',
						title: r.up ? 'Выключить радио' : 'Включить радио'
					}, r.up ? 'вкл' : 'выкл');

					toggle.addEventListener('click', function () {
						toggle.disabled = true;
						setRadio(r.name, !r.up).then(function () {
							notify('Wi-Fi: ' + (r.up ? 'выключаю' : 'включаю') + ' ' + label);
							setTimeout(refresh, 1500);
						}).catch(function () {
							toggle.disabled = false;
						});
					});

					rows.push(E('div', { class: 'koka-wifi-row' }, [
						E('span', { class: 'koka-dot' + (r.up ? ' on' : '') }),
						E('span', { class: 'koka-wifi-band' }, label),
						E('span', { class: 'koka-wifi-ssid' }, ssid),
						toggle
					]));
				});

				rows.push(E('div', { class: 'koka-wifi-actions' }, [
					E('button', {
						class: 'koka-action',
						type: 'button',
						click: function () {
							run(WIFI, [ 'reload' ]).then(function () {
								notify('Wi-Fi: применяю настройки');
								setTimeout(refresh, 1500);
							});
						}
					}, [ E('span', { class: 'koka-ico koka-ico-refresh' }), E('span', {}, 'Перезапустить Wi-Fi') ])
				]));

				box.replaceChildren.apply(box, rows);
				wifiKeys().then(function (keys) { decorateWifiKeys(box, keys); });
			});
		}

		/* ---------- Активность Zapret Manager / Splify2 и безопасная перезагрузка ---------- */

	var ACT_STATE = { zm: null, splify: null };
	var rebootBusy = false;
	var rebootDone = false;

	function ubusCall(obj, method, args) {
		return need('fs').then(function (fs) {
			var argv = [ 'call', obj, method ];

			if (args && args.length)
				argv = argv.concat(args);

			return fs.exec(UBUS, argv).then(function (r) {
				try {
					return JSON.parse((r && r.stdout) || '{}');
				}
				catch (e) {
					return null;
				}
			});
		}).catch(function () { return null; });
	}

	function ensureDot(a) {
		var dot = a.querySelector('.koka-act-dot');

		if (!dot) {
			dot = E('span', { class: 'koka-act-dot', 'aria-hidden': 'true' });
			a.appendChild(dot);
		}

		return dot;
	}

	function applyDot(a, state) {
		var dot = a && a.querySelector('.koka-act-dot');

		if (!dot)
			return;

		var on = state && state.on;
		dot.className = 'koka-act-dot' + (on === true ? ' on' : (on === false ? ' off' : ''));

		if (state && state.title) {
			a.title = state.title;
			a.setAttribute('aria-label', (a.textContent || '').replace(/\s+/g, ' ').trim() + ' — ' + state.title);
		}
		else {
			a.removeAttribute('aria-label');
		}
	}

	function heroKind(a) {
		var label = (a.textContent || '').replace(/\s+/g, ' ').trim().toLowerCase();
		var href = (a.getAttribute('href') || '').toLowerCase();

		if (/zapret/.test(label) || href.indexOf('zapret-manager') >= 0)
			return 'zm';
		if (/splify/.test(label) || href.indexOf('splify2') >= 0)
			return 'splify';
		if (href.indexOf('system/reboot') >= 0 || /^(перезагрузить|перезагрузка|reboot)$/i.test(label))
			return 'reboot';

		return '';
	}

	function applyHeroDots(kind, state) {
		[].slice.call(document.querySelectorAll('.koka-dash a.koka-action')).forEach(function (a) {
			if (a.style.display === 'none' || a.closest('.koka-tools'))
				return;

			if (heroKind(a) === kind)
				applyDot(a, state);
		});
	}

	function refreshHeroActivity(force) {
		var now = Date.now();

		if (!force && refreshHeroActivity.last && now - refreshHeroActivity.last < 12000)
			return;

		refreshHeroActivity.last = now;

		ubusCall('zapret-manager', 'health').then(function (h) {
			if (!h) {
				ACT_STATE.zm = { on: null, title: 'Zapret Manager: статус недоступен' };
			}
			else {
				var z2 = Number(h.zapret2 != null ? h.zapret2 : (h.dots && h.dots.zapret2)) === 1;
				var z1 = Number(h.zapret != null ? h.zapret : (h.dots && h.dots.zapret)) === 1;
				var names = [];

				if (z2) names.push('Zapret2');
				if (z1) names.push('Zapret');

				ACT_STATE.zm = (z2 || z1)
					? { on: true, title: 'Zapret Manager: активен (' + names.join(', ') + ')' }
					: { on: false, title: 'Zapret Manager: обход не запущен' };
			}

			applyHeroDots('zm', ACT_STATE.zm);
		});

		ubusCall('splify2', 'status').then(function (st) {
			if (!st || typeof st !== 'object' || !st.outputs) {
				ACT_STATE.splify = { on: null, title: 'Splify2: статус недоступен' };
			}
			else {
				var total = 0, up = 0;

				Object.keys(st.outputs).forEach(function (k) {
					var o = st.outputs[k];

					if (!o || o.kind === 'direct')
						return;

					total++;
					if (o.up)
						up++;
				});

				ACT_STATE.splify = up > 0
					? { on: true, title: 'Splify2: активен (' + up + ' из ' + total + ' выходов поднято)' }
					: { on: false, title: total ? 'Splify2: активных выходов нет' : 'Splify2: выходы не настроены' };
			}

			applyHeroDots('splify', ACT_STATE.splify);
		});
	}

	function closeRebootModal() {
		var m = document.getElementById('koka-reboot-modal');

		if (!m || rebootBusy)
			return;

		if (m.__onKey)
			document.removeEventListener('keydown', m.__onKey);

		m.remove();
	}

	function openRebootModal() {
		if (document.getElementById('koka-reboot-modal'))
			return;

		rebootBusy = false;
		rebootDone = false;

		var msg = E('div', { class: 'koka-cmodal-msg', 'aria-live': 'polite' }, '');
		var cancel = E('button', { class: 'koka-cbtn', type: 'button' }, 'Отмена');
		var go = E('button', { class: 'koka-cbtn danger', type: 'button' }, 'Перезагрузить');

		var box = E('div', {
			class: 'koka-cmodal-box', role: 'alertdialog', 'aria-modal': 'true',
			'aria-labelledby': 'koka-reboot-title', 'aria-describedby': 'koka-reboot-text'
		}, [
			E('span', { class: 'koka-cmodal-ico' }, E('span', { class: 'koka-ico koka-ico-reboot' })),
			E('h3', { class: 'koka-cmodal-title', id: 'koka-reboot-title' }, 'Перезагрузить роутер?'),
			E('p', { class: 'koka-cmodal-text', id: 'koka-reboot-text' },
				'Все подключения прервутся на 1–2 минуты: пропадёт интернет, VPN-туннели и панель управления.'),
			E('div', { class: 'koka-cmodal-warn' },
				'Туннели, Zapret2 и Splify2 поднимутся автоматически после запуска. Не выключайте питание во время перезагрузки.'),
			msg,
			E('div', { class: 'koka-cmodal-btns' }, [ cancel, go ])
		]);

		var overlay = E('div', { class: 'koka-cmodal', id: 'koka-reboot-modal' }, [ box ]);

		overlay.__onKey = function (ev) {
			if (ev.key === 'Escape') {
				ev.preventDefault();
				closeRebootModal();
			}
		};

		document.addEventListener('keydown', overlay.__onKey);

		cancel.addEventListener('click', function (ev) {
			ev.preventDefault();

			if (rebootDone)
				location.reload();
			else
				closeRebootModal();
		});

		overlay.addEventListener('click', function (ev) {
			if (ev.target === overlay)
				closeRebootModal();
		});

		go.addEventListener('click', function (ev) {
			ev.preventDefault();

			if (rebootBusy || rebootDone)
				return;

			rebootBusy = true;
			cancel.disabled = true;
			go.disabled = true;
			go.textContent = 'Перезагружаю…';
			msg.className = 'koka-cmodal-msg';
			msg.textContent = 'Отправляю команду перезагрузки…';

			L.require('rpc').then(function (rpc) {
				var callReboot = rpc.declare({ object: 'system', method: 'reboot', expect: { result: 0 } });
				return callReboot();
			}).then(function (res) {
				if (res != null && res !== 0)
					throw new Error('код ' + res);

				rebootBusy = false;
				rebootDone = true;
				cancel.disabled = false;
				cancel.textContent = 'Обновить страницу';
				go.disabled = true;
				go.textContent = 'Перезагрузка…';
				msg.className = 'koka-cmodal-msg ok';
				msg.textContent = 'Команда принята. Роутер перезагружается — панель снова откроется примерно через минуту.';
			}).catch(function (e) {
				rebootBusy = false;
				cancel.disabled = false;
				go.disabled = false;
				go.textContent = 'Повторить';
				msg.className = 'koka-cmodal-msg err';
				msg.textContent = 'Не удалось перезагрузить: ' + ((e && e.message) || 'ошибка RPC');
			});
		});

		document.body.appendChild(overlay);

		try { cancel.focus(); } catch (e) {}
	}

	function installRebootGuard() {
		if (document.__kokaRebootGuard)
			return;

		document.__kokaRebootGuard = true;

		document.addEventListener('click', function (ev) {
			var t = ev.target;
			var a = t && t.closest ? t.closest('.koka-dash a.koka-action') : null;

			if (!a || a.style.display === 'none' || a.closest('.koka-tools'))
				return;

			if (heroKind(a) !== 'reboot')
				return;

			ev.preventDefault();
			ev.stopPropagation();
			openRebootModal();
		}, true);
	}

	function enhanceHero() {
		installRebootGuard();

		if (!document.querySelector('.koka-dash'))
			return;

		[].slice.call(document.querySelectorAll('.koka-dash a.koka-action')).forEach(function (a) {
			if (a.style.display === 'none' || a.closest('.koka-tools'))
				return;

			var kind = heroKind(a);

			if (kind === 'reboot') {
				a.classList.add('is-danger');

				if (a.title.indexOf('подтверждением') < 0)
					a.title = 'Перезагрузить роутер (потребуется подтверждение)';
			}
			else if (kind === 'zm' || kind === 'splify') {
				ensureDot(a);

				var st = ACT_STATE[kind];
				applyDot(a, st || {
					on: null,
					title: (kind === 'zm' ? 'Zapret Manager' : 'Splify2') + ': проверяю статус…'
				});
			}
		});

		refreshHeroActivity(false);
	}

	/* Дашборд живёт в клиентском router'е темы (fs-router): переход по
		 * ссылке из шапки перерисовывает #view без перезагрузки страницы, и
		 * все наши вставки пропадают. Поэтому не один цикл «до победы», а
		 * постоянный наблюдатель: как только разметка сменилась — возвращаем
		 * Wi-Fi, индикаторы детектора, порты и кнопки. */
		function ensureAll() {
			var h = host();

			if (!h) {
				/* ушли с дашборда — карточка не должна висеть на чужой странице */
				if (card.parentNode)
					card.parentNode.removeChild(card);

				return false;
			}

			var hadWifi = !!document.querySelector('.koka-wifi-card');
			var attached = attach();

			/* Wi-Fi занимает место бывшей карточки «Быстрые действия» */
			var quick = quickCard();

			if (attached && quick && !quick.__kokaHidden) {
				quick.__kokaHidden = true;
				quick.style.display = 'none';
			}

			injectInternet();
			injectTopology();
			injectVitals();
			applyAvatar();
			decoratePorts();
			renderActions();
			setupHeroTools();
			renderHeroActions();
			enhanceHero();

			if (attached && !hadWifi)
				refresh();

			return true;
		}

		ensureAll();

		var observer = null;
		var observed = null;
		var pending = null;

		function watch() {
			if (!window.MutationObserver)
				return;

			var root = document.querySelector('.fs-content') || document.body;

			if (observed === root)
				return;

			if (observer)
				observer.disconnect();

			observed = root;
			observer = new MutationObserver(function () {
				if (pending)
					return;

				pending = window.setTimeout(function () {
					pending = null;
					watch();
					ensureAll();
				}, 250);
			});

			observer.observe(root, { childList: true, subtree: true });
		}

		watch();

		/* Страховка на случай, если наблюдатель отвалился вместе с оболочкой.
		 * Важно: не setInterval — роутер темы на каждом переходе (клик по логотипу
		 * ведёт на /cgi-bin/luci/) очищает все интервалы, зарегистрированные через
		 * его обёртку, и сторож умирал. Цепочка setTimeout живёт независимо. */
		(function tick() {
			window.setTimeout(function () {
				watch();
				ensureAll();
				tick();
			}, 1500);
		})();
	}

	if (document.readyState === 'loading')
		document.addEventListener('DOMContentLoaded', boot);
	else
		boot();
})();
