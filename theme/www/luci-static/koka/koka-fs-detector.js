'use strict';
/*
 * Koka: кнопка «Добавить в Интернет-детектор» в списке интерфейсов.
 * Показывается только когда детектор установлен (есть пункт меню),
 * и подсвечивается, если интерфейс уже наблюдается.
 */
(function () {
	var BTN_CLASS = 'koka-detector-add';
	var detectorHref = null;
	var monitored = null;
	var devices = {};
	var scanTimer = null;

	function isInterfacesPage() {
		return document.body &&
			document.body.getAttribute('data-page') === 'admin-network-network';
	}

	function findDetectorLink() {
		var a = document.querySelector('#modemenu a[href*="internet-detector"]') ||
			document.querySelector('#topmenu a[href*="internet-detector"]');
		return a ? a.href : null;
	}

	function interfaceRows() {
		return Array.prototype.slice.call(document.querySelectorAll('tr[id^="cbi-network-"]'))
			.filter(function (row) {
				/* Только интерфейсы, не устройства и не служебные секции. */
				return !!row.querySelector('[data-name="_ifacestat"]');
			});
	}

	function ifaceOf(row) {
		return row.id.replace(/^cbi-network-/, '');
	}

	function hasKey(name) {
		if (monitored === null)
			return false;
		var key = String(name || '').toLowerCase();
		if (!key)
			return false;
		return Object.prototype.hasOwnProperty.call(monitored, key);
	}

	function deviceFor(name) {
		return devices[name] || name;
	}

	function isOn(name) {
		if (monitored === null)
			return false;

		/* Детектор хранит имя устройства (pppoe-wan, br-lan, ch),
		   а строки интерфейсов — имена секций UCI (wan, lan, ch). */
		return hasKey(name) || hasKey(deviceFor(name));
	}

	function refreshState(btn, name) {
		if (!btn || !name)
			return;

		var on = isOn(name);
		btn.classList.toggle('is-on', on);

		var label = on ? 'Открыть в Интернет-детекторе' : 'Добавить в Интернет-детектор';
		if (btn.title !== label)
			btn.title = label;
		btn.setAttribute('aria-label', label);
	}

	/** Пересчитать состояние уже вставленных кнопок (когда устройства догрузились позже). */
	function refreshStates() {
		[].slice.call(document.querySelectorAll('.' + BTN_CLASS)).forEach(function (btn) {
			var tr = btn.closest('tr');
			var card = btn.closest('.koka-iface-card');
			var name = tr ? ifaceOf(tr) : (card && card.getAttribute('data-name'));
			refreshState(btn, name);
		});
	}

	function inject(row) {
		var name = ifaceOf(row);
		var actions = row.querySelector('.cbi-section-actions');
		if (!name || !actions)
			return;

		var card = cardFor(name);
		var cardActions = card && card.querySelector('.koka-iface-actions');

		if (card) {
			if (card.querySelector('.' + BTN_CLASS))
				return;

			/* Кнопка могла быть вставлена в скрытую строку до появления
			 * карточки — переносим её, а не создаём вторую. */
			var existing = row.querySelector('.' + BTN_CLASS);
			if (existing && cardActions) {
				existing.classList.add('koka-iface-act');
				cardActions.insertBefore(existing, cardActions.firstChild);
				refreshState(existing, name);
				return;
			}
		}

		if (row.querySelector('.' + BTN_CLASS))
			return;

		var btn = makeButton(name);
		var group = cardActions || actions.querySelector('div') || actions;
		if (cardActions)
			btn.classList.add('koka-iface-act');
		group.insertBefore(btn, group.firstChild);
		refreshState(btn, name);
	}

	function cardFor(name) {
		var key = String(name || '').toLowerCase();
		if (!key)
			return null;

		return [].slice.call(document.querySelectorAll('.koka-iface-card')).filter(function (c) {
			return c.getAttribute('data-name') === key;
		})[0] || null;
	}

	function makeButton(name) {
		var on = isOn(name);
		var label = on ? 'Открыть в Интернет-детекторе' : 'Добавить в Интернет-детектор';

		return E('button', {
			'type': 'button',
			'class': 'cbi-button cbi-button-neutral ' + BTN_CLASS + (on ? ' is-on' : ''),
			'title': label,
			'aria-label': label,
			'click': function (ev) {
				ev.preventDefault();
				ev.stopPropagation();
				/* В детектор передаём устройство: для wan это pppoe-wan/eth0,
				   иначе быстрый сценарий создаст нерабочий экземпляр «wan». */
				window.location.href = detectorHref + '?add=' + encodeURIComponent(deviceFor(name));
			}
		});
	}

	function scan() {
		if (!isInterfacesPage())
			return;

		/* Меню могло ещё не отрисоваться на момент boot(), а после
		 * AJAX-перехода на «Интерфейсы» ссылка уже есть. */
		if (!detectorHref) {
			detectorHref = findDetectorLink();
			if (!detectorHref)
				return;
		}

		ensureData();
		interfaceRows().forEach(inject);
	}

	/* UCI и список сетей нужны только на странице интерфейсов: на других
	 * страницах не тратим лишние запросы. */
	var dataLoaded = false;

	function ensureData() {
		if (dataLoaded)
			return;
		dataLoaded = true;

		loadMonitored().then(refreshStates);
		loadDevices().then(refreshStates);
		window.setTimeout(refreshStates, 2600);
	}

	function schedule() {
		if (scanTimer)
			return;
		scanTimer = window.setTimeout(function () {
			scanTimer = null;
			scan();
			detectorPills();
			detectorBoot();
		}, 150);
	}

	/* На странице детектора плашки статусов рисуются только после ответа
	 * RPC (иногда несколько секунд). Пока ответа нет — показываем
	 * «Проверка статусов…», чтобы блок не выглядел пустым. */
	var pillsSig = '';
	var pillsAt = null;

	function detectorPills() {
		if (!document.body || document.body.getAttribute('data-page') !== 'admin-services-internet-detector')
			return;

		var area = document.getElementById('inetStatusArea');
		if (!area)
			return;

		area.setAttribute('aria-live', 'polite');

		var pills = area.querySelectorAll('.id-label-status');
		if (!pills.length) {
			if (!area.querySelector('.koka-id-wait')) {
				var wait = document.createElement('span');
				wait.className = 'id-label-status id-undefined spinning koka-id-wait';
				wait.textContent = 'Проверка статусов…';
				area.appendChild(wait);
			}
			return;
		}

		var sig = [].map.call(pills, function (p) { return p.textContent.trim(); }).join('|');
		if (sig !== pillsSig) {
			pillsSig = sig;
			pillsAt = new Date();

			/* Кэшируем и штатные плашки приложения: тогда при следующем
			 * открытии статусы видны сразу, даже если наш RPC не успел. */
			try {
				var items = [].map.call(pills, function (p) {
					var cls = p.classList.contains('id-connected') ? 'id-connected'
						: (p.classList.contains('id-undefined') ? 'id-undefined' : 'id-disconnected');
					return { cls: cls, text: p.textContent.trim() };
				});
				localStorage.setItem(BOOT_CACHE, JSON.stringify({ ts: Date.now(), items: items }));
			}
			catch (e) {}
		}

		if (pillsAt) {
			var stamp = pillsAt.toLocaleTimeString('ru-RU', { hour12: false });
			[].forEach.call(pills, function (p) {
				var t = 'Обновлено: ' + stamp;
				if (p.title !== t)
					p.title = t;
			});
		}
	}

	/* Пока приложение детектора ждёт load(), тема показывает свой быстрый
	 * блок статусов: он появляется сразу и сам запрашивает UIPoll. */
	var bootBox = null;
	var bootPills = null;
	var bootTimer = null;
	var BOOT_CACHE = 'koka-id-status';

	function cacheItems(items) {
		try {
			localStorage.setItem(BOOT_CACHE, JSON.stringify({ ts: Date.now(), items: items }));
		}
		catch (e) {}
	}

	function cachedAge() {
		try {
			var d = JSON.parse(localStorage.getItem(BOOT_CACHE) || 'null');
			if (d && d.items && d.items.length)
				return Date.now() - (d.ts || 0);
		}
		catch (e) {}

		return Infinity;
	}

	/* Прямой вызов ubus без загрузки модуля rpc: быстрее на слабых CPU. */
	function directUIPoll() {
		if (!window.L || !L.env || !L.url)
			return Promise.reject(new Error('no LuCI env'));

		var session = L.env.sessionid || '00000000000000000000000000000000';

		return fetch(L.url('admin/ubus'), {
			method: 'POST',
			headers: { 'Content-Type': 'application/json' },
			credentials: 'same-origin',
			body: JSON.stringify({
				jsonrpc: '2.0',
				id: 1,
				method: 'call',
				params: [ session, 'luci.internet-detector', 'UIPoll', {} ]
			})
		}).then(function (res) {
			return res.json();
		}).then(function (msg) {
			if (!msg || !msg.result || msg.result[0] !== 0)
				throw new Error('UIPoll failed');
			return msg.result[1];
		});
	}

	function statusItems(data) {
		var list = ((data && data.instances) || []).slice();

		list.sort(function (a, b) { return (a.num || 0) - (b.num || 0); });

		return list.map(function (i) {
			var ok = i.inet == 0, unk = i.inet == -1;
			return {
				cls: ok ? 'id-connected' : (unk ? 'id-undefined spinning' : 'id-disconnected'),
				text: (i.instance || '?') + ': ' +
					(ok ? 'Подключён' : (unk ? 'Неизвестно' : 'Отключен'))
			};
		});
	}

	/* Прогреваем кэш на любой странице, чтобы детектор открывался сразу со статусами. */
	function warmCache() {
		if (!document.body || document.body.getAttribute('data-page') === 'admin-services-internet-detector')
			return;

		if (cachedAge() < 60000)
			return;

		directUIPoll().then(function (data) {
			var items = statusItems(data);
			if (items.length)
				cacheItems(items);
		}).catch(function () {});
	}

	function renderBootPills(items, cached) {
		if (!bootPills || !bootPills.isConnected)
			return;

		bootPills.textContent = '';

		items.forEach(function (it) {
			var s = document.createElement('span');
			s.className = 'id-label-status ' + it.cls + (cached ? ' is-cached' : '');
			s.textContent = it.text;
			bootPills.appendChild(s);
		});

		var note = bootBox && bootBox.querySelector('.koka-id-boot-note');
		if (note)
			note.textContent = cached ? 'последние данные, обновляю…' : 'статусы обновляются автоматически';
	}

	function readBootCache() {
		try {
			var d = JSON.parse(localStorage.getItem(BOOT_CACHE) || 'null');
			if (d && d.items && d.items.length && Date.now() - (d.ts || 0) < 15 * 60 * 1000)
				return d.items;
		}
		catch (e) {}

		return null;
	}

	function pullBootPills() {
		if (!bootPills || !bootPills.isConnected)
			return;

		directUIPoll().then(function (data) {
			if (!bootPills || !bootPills.isConnected)
				return;

			var items = statusItems(data);
			if (!items.length)
				return;

			renderBootPills(items);
			cacheItems(items);
		}).catch(function () {});
	}

	function removeBoot() {
		if (bootBox && bootBox.parentNode)
			bootBox.parentNode.removeChild(bootBox);

		bootBox = null;
		bootPills = null;

		if (bootTimer) {
			window.clearInterval(bootTimer);
			bootTimer = null;
		}
	}

	function startBootTimer() {
		if (bootTimer)
			return;

		bootTimer = window.setInterval(function () {
			if (!bootBox || !bootBox.isConnected) {
				removeBoot();
				return;
			}

			if (document.getElementById('inetStatusArea') &&
				document.querySelector('#inetStatusArea .id-label-status')) {
				removeBoot();
				return;
			}

			pullBootPills();
		}, 4000);
	}

	function detectorBoot() {
		if (!document.body)
			return;

		if (document.body.getAttribute('data-page') !== 'admin-services-internet-detector') {
			document.body.classList.remove('koka-id-settings');
			var stale = document.getElementById('koka-id-boot-instant');
			if (stale && stale.parentNode)
				stale.parentNode.removeChild(stale);
			removeBoot();
			return;
		}

		var area = document.getElementById('inetStatusArea');

		/* Блок мог быть отрисован сразу в HTML (header.ut) — используем его. */
		if (!bootBox || !bootBox.isConnected) {
			var instant = document.getElementById('koka-id-boot-instant');
			if (instant)
				bootBox = instant;
		}

		if (bootBox && bootBox.isConnected) {
			bootPills = bootBox.querySelector('.koka-id-boot-pills');
			startBootTimer();
			pullBootPills();
			return;
		}

		var view = document.getElementById('view');
		if (!view)
			return;

		bootBox = document.createElement('div');
		bootBox.className = 'koka-id-boot';
		bootBox.innerHTML =
			'<div class="koka-id-boot-head">' +
				'<span class="koka-id-boot-ico" aria-hidden="true"></span>' +
				'<b>Интернет-детектор</b>' +
				'<span class="koka-id-boot-note">проверяю статусы…</span>' +
				'<button type="button" class="btn koka-id-settings-toggle">Настройки</button>' +
			'</div>' +
			'<div class="koka-id-boot-pills">' +
				'<span class="id-label-status id-undefined spinning">Проверка статусов…</span>' +
			'</div>' +
			'<div class="koka-id-boot-hint">Расширенные настройки — по кнопке «Настройки».</div>';

		view.insertBefore(bootBox, view.firstChild);
		bootPills = bootBox.querySelector('.koka-id-boot-pills');

		var cached = readBootCache();
		if (cached)
			renderBootPills(cached, true);

		startBootTimer();
		pullBootPills();
	}

	function loadMonitored() {
		if (typeof L === 'undefined' || !L.require)
			return Promise.resolve();

		return L.require('uci').then(function (uci) {
			return uci.load('internet-detector').then(function () {
				monitored = {};
				uci.sections('internet-detector', 'instance').forEach(function (s) {
					if (!s.iface)
						return;
					String(s.iface).split(/[\s,]+/).forEach(function (iface) {
						var key = iface.trim().toLowerCase();
						if (key)
							monitored[key] = s['.name'];
					});
				});
			});
		}).catch(function () {
			monitored = {};
		});
	}

	/** Разрешаем имя секции UCI (wan) в устройство (pppoe-wan), как его хранит детектор. */
	function loadDevices() {
		if (typeof L === 'undefined' || !L.require)
			return Promise.resolve();

		return L.require('network').then(function (network) {
			return network.getNetworks().then(function (nets) {
				(nets || []).forEach(function (net) {
					var l3 = net.getL3Device && net.getL3Device();
					var dev = l3 || (net.getDevice && net.getDevice());
					var devName = dev && dev.getName ? dev.getName() : null;
					var section = net.getName && net.getName();
					if (section && devName)
						devices[section] = devName;
				});
			});
		}).catch(function () {
			devices = {};
		});
	}

	var started = false;

	function start() {
		if (started)
			return;
		started = true;

		/* Кнопки нужны сразу, не дожидаясь UCI: зелёную подсветку
		   уточним, когда loadMonitored()/loadDevices() ответят. */
		scan();

		var root = document.getElementById('view') || document.body;
		if (root && window.MutationObserver)
			new MutationObserver(schedule).observe(root, { childList: true, subtree: true });

		/* После AJAX-перехода LuCI меняет data-page без перезагрузки.
		 * Раньше скрипт запускался только при полной загрузке страницы
		 * «Интерфейсы», поэтому кнопки-радары не появлялись вовсе. */
		if (window.MutationObserver && document.body)
			new MutationObserver(schedule).observe(document.body, {
				attributes: true,
				attributeFilter: [ 'data-page' ]
			});

		/* Страховка: даже если наблюдатели не сработали (пересоздан
		 * #view), раз в секунду проверяем разметку. */
		window.setInterval(function () {
			if (isInterfacesPage()) {
				scan();
				refreshStates();
			}
		}, 1000);

		window.addEventListener('koka-ifaces-ready', scan);
		window.addEventListener('pageshow', schedule);
	}

	function bindIdSettings() {
		if (document.__kokaIdToggleBound)
			return;

		document.__kokaIdToggleBound = true;

		document.addEventListener('click', function (ev) {
			var b = ev.target && ev.target.closest
				? ev.target.closest('.koka-id-settings-toggle') : null;
			if (!b)
				return;

			ev.preventDefault();
			var open = document.body.classList.toggle('koka-id-settings');
			b.textContent = open ? 'Скрыть настройки' : 'Настройки';

			if (open) {
				var map = document.querySelector('#view .cbi-map');
				if (map)
					map.scrollIntoView({ block: 'start' });
			}
		});
	}

	function boot() {
		var tries = 0;

		bindIdSettings();

		/* Быстрые плашки детектора не должны ждать, пока найдётся ссылка меню. */
		detectorBoot();
		window.setInterval(function () {
			detectorBoot();
			detectorPills();
		}, 600);

		/* На других страницах заранее обновляем кэш статусов. */
		window.setTimeout(warmCache, 1800);
		window.addEventListener('pageshow', function () {
			window.setTimeout(warmCache, 800);
		});

		(function waitForMenu() {
			detectorHref = findDetectorLink();
			if (detectorHref || ++tries > 120) {
				start();
				return;
			}
			window.setTimeout(waitForMenu, 250);
		})();
	}

	if (document.readyState === 'loading')
		document.addEventListener('DOMContentLoaded', boot);
	else
		boot();
})();
