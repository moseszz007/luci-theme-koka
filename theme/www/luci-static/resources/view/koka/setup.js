'use strict';
'require view';
'require uci';
'require ui';
'require fs';
'require rpc';

/*
 * Мастер быстрой настройки Koka: имя роутера, часовой пояс, Wi-Fi,
 * интернет-детектор и IPv6. Пишет только нужные uci-опции и применяет
 * конфиг без экрана rollback.
 */
return view.extend({
	callApplySafe: rpc.declare({
		object: 'uci',
		method: 'apply',
		params: [ 'rollback', 'timeout' ],
		expect: {}
	}),

	callSetup: rpc.declare({
		object: 'luci.koka',
		method: 'run_setup',
		params: [ 'task', 'netid', 'autostart', 'luci' ],
		expect: {}
	}),

	callPkgLog: rpc.declare({
		object: 'luci.koka',
		method: 'pkg_log',
		expect: {}
	}),

	load() {
		return Promise.all([
			uci.load('system').catch(() => {}),
			uci.load('wireless').catch(() => {}),
			uci.load('network').catch(() => {}),
			uci.load('dhcp').catch(() => {}),
			uci.load('internet-detector').catch(() => {}),
			uci.load('zerotier').catch(() => {})
		]);
	},

	systemSection() {
		return uci.sections('system', 'system')[0] || null;
	},

	ntpSection() {
		return uci.sections('system', 'ntp')[0] || null;
	},

	radios() {
		return uci.sections('wireless', 'wifi-device');
	},

	apForRadio(radio) {
		return uci.sections('wireless', 'wifi-iface')
			.filter(s => s.mode === 'ap' && s.device === radio['.name'])[0] || null;
	},

	radioLabel(radio) {
		const band = (radio.band || '').replace(/^2g$/, '2.4 ГГц').replace(/^5g$/, '5 ГГц');
		return (band || radio['.name']) + (radio.channel && radio.channel !== 'auto' ? ', канал ' + radio.channel : '');
	},

	defaultSsid(radio) {
		const band = radio.band === '5g' ? '5G' : '2.4G';
		return 'KokaWRT-' + band;
	},

	zoneSelect(value, onchange) {
		return E('select', { 'class': 'cbi-input-select', 'change': ev => onchange(ev.target.value) }, [
			E('option', { 'value': 'Europe/Moscow', 'selected': value === 'Europe/Moscow' ? '' : null }, 'Москва (UTC+3)'),
			E('option', { 'value': 'Europe/Kaliningrad', 'selected': value === 'Europe/Kaliningrad' ? '' : null }, 'Калининград (UTC+2)'),
			E('option', { 'value': 'Europe/Samara', 'selected': value === 'Europe/Samara' ? '' : null }, 'Самара (UTC+4)'),
			E('option', { 'value': 'Asia/Yekaterinburg', 'selected': value === 'Asia/Yekaterinburg' ? '' : null }, 'Екатеринбург (UTC+5)'),
			E('option', { 'value': 'Asia/Omsk', 'selected': value === 'Asia/Omsk' ? '' : null }, 'Омск (UTC+6)'),
			E('option', { 'value': 'Asia/Novosibirsk', 'selected': value === 'Asia/Novosibirsk' ? '' : null }, 'Новосибирск (UTC+7)'),
			E('option', { 'value': 'Asia/Krasnoyarsk', 'selected': value === 'Asia/Krasnoyarsk' ? '' : null }, 'Красноярск (UTC+7)'),
			E('option', { 'value': 'Asia/Irkutsk', 'selected': value === 'Asia/Irkutsk' ? '' : null }, 'Иркутск (UTC+8)'),
			E('option', { 'value': 'Asia/Yakutsk', 'selected': value === 'Asia/Yakutsk' ? '' : null }, 'Якутск (UTC+9)'),
			E('option', { 'value': 'Asia/Vladivostok', 'selected': value === 'Asia/Vladivostok' ? '' : null }, 'Владивосток (UTC+10)'),
			E('option', { 'value': 'Asia/Magadan', 'selected': value === 'Asia/Magadan' ? '' : null }, 'Магадан (UTC+11)'),
			E('option', { 'value': 'Asia/Kamchatka', 'selected': value === 'Asia/Kamchatka' ? '' : null }, 'Камчатка (UTC+12)'),
			E('option', { 'value': 'UTC', 'selected': value === 'UTC' ? '' : null }, 'UTC')
		]);
	},

	tzString(name) {
		const map = {
			'Europe/Moscow': 'MSK-3',
			'Europe/Kaliningrad': 'EET-2',
			'Europe/Samara': '<+04>-4',
			'Asia/Yekaterinburg': '<+05>-5',
			'Asia/Omsk': '<+06>-6',
			'Asia/Novosibirsk': '<+07>-7',
			'Asia/Krasnoyarsk': '<+07>-7',
			'Asia/Irkutsk': '<+08>-8',
			'Asia/Yakutsk': '<+09>-9',
			'Asia/Vladivostok': '<+10>-10',
			'Asia/Magadan': '<+11>-11',
			'Asia/Kamchatka': '<+12>-12',
			'UTC': 'UTC0'
		};
		return map[name] || 'UTC0';
	},

	switchEl(checked, onchange) {
		const input = E('input', { 'type': 'checkbox', 'class': 'koka-switch-input' });
		input.checked = !!checked;
		input.addEventListener('change', () => onchange(input.checked));
		return E('label', { 'class': 'koka-switch' }, [ input, E('span', { 'class': 'koka-switch-track' }) ]);
	},

	render() {
		const self = this;
		const sys = this.systemSection();
		const ntp = this.ntpSection();
		const radios = this.radios();
		const state = {
			hostname: (sys && sys.hostname) || 'OpenWrt',
			zone: (sys && sys.zonename) || 'Europe/Moscow',
			ntp: !ntp || ntp.enabled !== '0',
			wifi: {},
			detectorMode: uci.get('internet-detector', 'config', 'mode') || '0',
			ipv6Off: uci.get('network', 'lan', 'ipv6') === '0'
		};

		radios.forEach(r => {
			const ap = self.apForRadio(r);
			state.wifi[r['.name']] = {
				enabled: r.disabled !== '1',
				ssid: ap ? ap.ssid : self.defaultSsid(r),
				key: ap ? (ap.key || '') : '',
				encryption: ap ? (ap.encryption || 'psk2') : 'psk2',
				ap: ap
			};
		});

		const hostnameInput = E('input', { 'class': 'cbi-input-text', 'value': state.hostname });
		hostnameInput.addEventListener('input', () => { state.hostname = hostnameInput.value.trim(); });

		const zoneSel = this.zoneSelect(state.zone, v => { state.zone = v; });

		const wifiRows = radios.map(r => {
			const st = state.wifi[r['.name']];
			const ssidInput = E('input', { 'class': 'cbi-input-text', 'value': st.ssid });
			const keyInput = E('input', { 'class': 'cbi-input-text', 'type': 'password', 'value': st.key, 'placeholder': 'Пароль Wi-Fi' });
			const encSel = E('select', { 'class': 'cbi-input-select', 'change': ev => { st.encryption = ev.target.value; } }, [
				E('option', { 'value': 'psk2', 'selected': st.encryption === 'psk2' ? '' : null }, 'WPA2-PSK'),
				E('option', { 'value': 'psk-mixed', 'selected': st.encryption === 'psk-mixed' ? '' : null }, 'WPA/WPA2'),
				E('option', { 'value': 'sae-mixed', 'selected': st.encryption === 'sae-mixed' ? '' : null }, 'WPA2/WPA3'),
				E('option', { 'value': 'none', 'selected': st.encryption === 'none' ? '' : null }, 'Без пароля')
			]);
			ssidInput.addEventListener('input', () => { st.ssid = ssidInput.value.trim(); });
			keyInput.addEventListener('input', () => { st.key = keyInput.value; });

			return E('div', { 'class': 'koka-wiz-wifi' }, [
				E('div', { 'class': 'koka-wiz-wifi-head' }, [
					E('div', {}, [
						E('strong', {}, 'Wi-Fi ' + self.radioLabel(r)),
						E('div', { 'class': 'koka-wiz-note' }, st.ap ? 'Сеть «' + st.ssid + '»' : 'Сеть будет создана при применении')
					]),
					self.switchEl(st.enabled, v => { st.enabled = v; })
				]),
				E('div', { 'class': 'koka-wiz-grid' }, [
					E('label', { 'class': 'koka-wiz-field' }, [ E('span', {}, 'Имя сети (SSID)'), ssidInput ]),
					E('label', { 'class': 'koka-wiz-field' }, [ E('span', {}, 'Пароль'), keyInput ]),
					E('label', { 'class': 'koka-wiz-field' }, [ E('span', {}, 'Шифрование'), encSel ])
				])
			]);
		});

		const detectorSel = E('select', { 'class': 'cbi-input-select', 'change': ev => { state.detectorMode = ev.target.value; } }, [
			E('option', { 'value': '1', 'selected': state.detectorMode === '1' ? '' : null }, 'Включён — служба'),
			E('option', { 'value': '0', 'selected': state.detectorMode !== '1' ? '' : null }, 'Выключен')
		]);

		const hero = E('div', { 'class': 'koka-wiz-hero' }, [
			E('h2', {}, 'Мастер настройки'),
			E('p', {}, 'Быстрая настройка нового роутера: имя, время, Wi-Fi, детектор и IPv6. ' +
				'Остальные параметры — в обычных разделах LuCI.')
		]);

		const routerCard = E('section', { 'class': 'koka-wiz-card' }, [
			E('h3', {}, 'Роутер'),
			E('div', { 'class': 'koka-wiz-row' }, [ E('span', {}, 'Имя роутера'), hostnameInput ]),
			E('div', { 'class': 'koka-wiz-row' }, [ E('span', {}, 'Часовой пояс'), zoneSel ]),
			E('div', { 'class': 'koka-wiz-row' }, [ E('span', {}, 'Синхронизация времени (NTP)'),
				this.switchEl(state.ntp, v => { state.ntp = v; }) ])
		]);

		const wifiCard = E('section', { 'class': 'koka-wiz-card' }, [
			E('h3', {}, 'Wi-Fi'),
			wifiRows.length ? wifiRows :
				E('p', { 'class': 'koka-wiz-note' }, 'Wi-Fi-радио не найдено. Проверьте драйвер и антенны.')
		]);

		const detectorCard = E('section', { 'class': 'koka-wiz-card' }, [
			E('h3', {}, 'Интернет-детектор'),
			E('div', { 'class': 'koka-wiz-row' }, [ E('span', {}, 'Состояние'), detectorSel ]),
			E('p', { 'class': 'koka-wiz-note' }, 'Следит за доступностью интернета и показывает статус на дашборде. ' +
				'Экземпляры добавляются в «Сеть → Интерфейсы» кнопкой-радаром.'),
			E('p', {}, [ E('a', { 'class': 'btn', 'href': L.url('admin/services/internet-detector') }, 'Открыть настройки детектора') ])
		]);

		const ipv6Card = E('section', { 'class': 'koka-wiz-card' }, [
			E('h3', {}, 'IPv6'),
			E('div', { 'class': 'koka-wiz-row' }, [ E('span', {}, 'Отключить IPv6 полностью'),
				this.switchEl(state.ipv6Off, v => { state.ipv6Off = v; }) ]),
			E('p', { 'class': 'koka-wiz-note' }, 'Помогает, если провайдер отдаёт IPv6, но маршрут через него не работает.')
		]);

		/* ---- компоненты установщика (перенос из Start_setup) ---- */
		const ztNet = (uci.sections('zerotier', 'network')[0] || {}).id || '';
		const zt = { netid: ztNet, auto: true, luci: true };

		const COMPONENTS = [
			{ id: 'base', title: 'Базовый набор', desc: 'nano, unzip, ttyd + LuCI, файловый менеджер, русификация', on: true },
			{ id: 'dnsproxy', title: 'DNS-прокси', desc: 'Демон dnsproxy и мой LuCI-интерфейс', on: true },
			{ id: 'dnsproxy-config', title: 'Готовый конфиг DNS-прокси', desc: 'Upstream-списки и dnsmasq на 127.0.0.1:5353', on: true },
			{ id: 'zapret', title: 'Zapret Manager', desc: 'Обход блокировок', on: false },
			{ id: 'splify', title: 'Splify2', desc: 'Маршрутизация трафика', on: false },
			{ id: 'zerotier', title: 'ZeroTier', desc: 'VPN-сеть и доступ к роутеру', on: false },
			{ id: 'fix-apk', title: 'Фикс APK в LuCI', desc: 'Разрешить локальные пакеты (OpenWrt 25.12)', on: false }
		];

		const ztNetInput = E('input', { 'class': 'cbi-input-text', 'value': zt.netid, 'placeholder': '16 hex-символов' });
		ztNetInput.addEventListener('input', () => { zt.netid = ztNetInput.value.trim(); });
		const ztBox = E('div', { 'class': 'koka-wiz-sub', 'hidden': '' }, [
			E('label', { 'class': 'koka-wiz-field' }, [ E('span', {}, 'Network ID'), ztNetInput ]),
			E('div', { 'class': 'koka-wiz-row2' }, [
				E('span', {}, 'Автозапуск'), self.switchEl(zt.auto, v => { zt.auto = v; }),
				E('span', {}, 'Открыть LuCI через ZeroTier'), self.switchEl(zt.luci, v => { zt.luci = v; })
			])
		]);

		const checks = COMPONENTS.map(c => {
			const input = E('input', { 'type': 'checkbox' });
			input.checked = c.on;
			input.addEventListener('change', () => {
				c.on = input.checked;
				if (c.id === 'zerotier') ztBox.hidden = !input.checked;
			});
			return E('label', { 'class': 'koka-wiz-check' }, [
				input,
				E('span', {}, [ E('b', {}, c.title), E('span', {}, c.desc) ])
			]);
		});

		const runBtn = E('button', { 'class': 'btn cbi-button cbi-button-action' }, 'Установить выбранные');
		const runState = E('div', { 'class': 'koka-wiz-note', 'hidden': '' });
		const logEl = E('pre', { 'class': 'koka-wiz-log', 'hidden': '' });

		runBtn.addEventListener('click', () => {
			const tasks = COMPONENTS.filter(c => c.on).map(c => c.id);
			if (!tasks.length) {
				ui.addNotification(null, E('p', 'Отметьте хотя бы один компонент.'), 'warning');
				return;
			}
			if (COMPONENTS.find(c => c.id === 'zerotier' && c.on) && zt.netid && !/^[0-9a-fA-F]{16}$/.test(zt.netid)) {
				ui.addNotification(null, E('p', 'Network ID ZeroTier — ровно 16 hex-символов.'), 'warning');
				return;
			}

			runBtn.disabled = true;
			runBtn.textContent = 'Устанавливаю…';
			runState.hidden = false;
			logEl.hidden = false;
			logEl.textContent = '';
			let idx = 0;

			const pollTask = () => new Promise((resolve, reject) => {
				const timer = window.setInterval(() => {
					self.callPkgLog().then(st => {
						if (!st) return;
						logEl.textContent = st.log || '';
						logEl.scrollTop = logEl.scrollHeight;
						if (!st.done) return;
						window.clearInterval(timer);
						st.ok ? resolve() : reject(new Error('задача завершилась с ошибкой'));
					}).catch(e => { window.clearInterval(timer); reject(e); });
				}, 1200);
			});

			const runNext = () => {
				if (idx >= tasks.length) {
					runBtn.disabled = false;
					runBtn.textContent = 'Установить выбранные';
					runState.textContent = 'Готово. Обновите страницу, чтобы увидеть новые пункты меню.';
					ui.addNotification(null, E('p', 'Выбранные компоненты установлены.'), 'info');
					return;
				}
				const task = tasks[idx++];
				runState.textContent = 'Задача ' + idx + ' из ' + tasks.length + ': ' + task;
				self.callSetup(task,
					task === 'zerotier' ? zt.netid || '' : '',
					task === 'zerotier' && zt.auto ? '1' : '0',
					task === 'zerotier' && zt.luci ? '1' : '0'
				).then(res => {
					if (!res || res.ok !== true)
						throw new Error('роутер отклонил задачу ' + task);
					return pollTask();
				}).then(runNext).catch(e => {
					runState.textContent = 'Ошибка: ' + (e && e.message || e);
					runBtn.disabled = false;
					runBtn.textContent = 'Установить выбранные';
					ui.addNotification(null, E('p', 'Установка прервана: %s'.format(e && e.message || e)), 'warning');
				});
			};

			runNext();
		});

		const componentsCard = E('section', { 'class': 'koka-wiz-card' }, [
			E('h3', {}, 'Компоненты установщика'),
			E('p', { 'class': 'koka-wiz-note' }, 'То же, что в Start_setup: отметьте нужное и установите одним нажатием. ' +
				'Уже установленные пакеты обновятся или останутся без изменений.'),
			E('div', { 'class': 'koka-wiz-checks' }, checks),
			ztBox,
			E('div', { 'class': 'koka-wiz-runrow' }, [ runBtn ]),
			runState,
			logEl
		]);


		const applyBtn = E('button', { 'class': 'btn cbi-button cbi-button-apply' }, 'Применить');
		const actions = E('div', { 'class': 'koka-wiz-actions' }, [ applyBtn ]);

		applyBtn.addEventListener('click', () => {
			if (!/^[A-Za-z0-9][A-Za-z0-9-]{0,62}$/.test(state.hostname)) {
				ui.addNotification(null, E('p', 'Имя роутера: латиница, цифры и дефис, до 63 символов.'), 'warning');
				return;
			}
			for (const name in state.wifi) {
				const st = state.wifi[name];
				if (!st.enabled) continue;
				if (!st.ssid || st.ssid.length > 32) {
					ui.addNotification(null, E('p', 'SSID должен быть от 1 до 32 символов.'), 'warning');
					return;
				}
				if (st.encryption !== 'none' && st.key.length < 8) {
					ui.addNotification(null, E('p', 'Пароль Wi-Fi — не короче 8 символов.'), 'warning');
					return;
				}
			}

			applyBtn.disabled = true;
			applyBtn.textContent = 'Применяю…';
			let wifiChanged = false;

			const sysId = sys ? sys['.name'] : null;
			if (sysId) {
				uci.set('system', sysId, 'hostname', state.hostname);
				uci.set('system', sysId, 'zonename', state.zone);
				uci.set('system', sysId, 'timezone', self.tzString(state.zone));
			}
			const ntpId = ntp ? ntp['.name'] : null;
			if (ntpId)
				uci.set('system', ntpId, 'enabled', state.ntp ? '1' : '0');

			for (const name in state.wifi) {
				const st = state.wifi[name];
				uci.set('wireless', name, 'disabled', st.enabled ? '0' : '1');
				if (!st.enabled) { wifiChanged = true; continue; }
				if (!st.ap) {
					const sid = uci.add('wireless', 'wifi-iface');
					uci.set('wireless', sid, 'device', name);
					uci.set('wireless', sid, 'network', 'lan');
					uci.set('wireless', sid, 'mode', 'ap');
					uci.set('wireless', sid, 'disabled', '0');
					st.ap = { '.name': sid };
				}
				const apId = st.ap['.name'];
				uci.set('wireless', apId, 'ssid', st.ssid);
				uci.set('wireless', apId, 'encryption', st.encryption);
				if (st.encryption === 'none')
					uci.remove('wireless', apId, 'key');
				else
					uci.set('wireless', apId, 'key', st.key);
				wifiChanged = true;
			}

			const detCfg = uci.sections('internet-detector', 'main')[0];
			if (detCfg)
				uci.set('internet-detector', detCfg['.name'], 'mode', state.detectorMode);

			if (state.ipv6Off) {
				uci.set('network', 'lan', 'ipv6', '0');
				uci.set('network', 'wan', 'ipv6', '0');
				uci.set('network', 'lan', 'delegate', '0');
				uci.remove('dhcp', 'lan', 'dhcpv6');
				uci.remove('dhcp', 'lan', 'ra');
				uci.remove('dhcp', 'lan', 'ra_slaac');
				const dnsmasq = uci.sections('dhcp', 'dnsmasq')[0];
				if (dnsmasq)
					uci.set('dhcp', dnsmasq['.name'], 'filter_aaaa', '1');
			}

			uci.save()
				.then(() => self.callApplySafe(false, 15))
				.then(() => wifiChanged ? fs.exec('/sbin/wifi', [ 'reload' ]) : null)
				.then(() => {
					ui.addNotification(null, E('p', 'Настройки применены.'), 'info');
					window.setTimeout(() => window.location.reload(), 900);
				})
				.catch(e => {
					applyBtn.disabled = false;
					applyBtn.textContent = 'Применить';
					ui.addNotification(null, E('p', 'Не удалось применить: %s'.format(e && e.message || e)), 'warning');
				});
		});

		return E('div', { 'class': 'koka-wiz' }, [ hero, routerCard, wifiCard, detectorCard, componentsCard, ipv6Card, actions ]);
	}
});
