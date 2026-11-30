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
		return Array.prototype.slice.call(document.querySelectorAll('tr[id^="cbi-network-"]'));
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
		if (row.dataset.kokaRadarDone)
			return;

		if (row.querySelector('.' + BTN_CLASS))
			return;

		var rowName = row.id.replace(/^cbi-network-/, '');
		var cardExists = false;

		[].slice.call(document.querySelectorAll('.koka-iface-card')).some(function (c) {
			if (c.getAttribute('data-name') === rowName.toLowerCase()) {
				cardExists = !!c.querySelector('.' + BTN_CLASS);
				return true;
			}
			return false;
		});

		if (cardExists)
			return;

		var name = ifaceOf(row);
		var actions = row.querySelector('.cbi-section-actions');
		if (!name || !actions)
			return;

		var on = isOn(name);
		var label = on ? 'Открыть в Интернет-детекторе' : 'Добавить в Интернет-детектор';

		var btn = E('button', {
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

		/* Кнопки строки LuCI держит во вложенном div — встаём в одну группу с ними. */
		var group = actions.querySelector('div') || actions;
		group.insertBefore(btn, group.firstChild);
		refreshState(btn, name);
	}

	function scan() {
		if (!isInterfacesPage() || !detectorHref)
			return;

		interfaceRows().forEach(inject);
	}

	function schedule() {
		if (scanTimer)
			return;
		scanTimer = window.setTimeout(function () {
			scanTimer = null;
			scan();
		}, 150);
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

	function start() {
		/* Сначала показываем радары (это быстро), затем уточняем состояние
		   по устройствам. Если network.getNetworks() зависнет, кнопки всё
		   равно появятся — просто без зелёной подсветки. */
		loadMonitored().then(function () {
			scan();

			var root = document.getElementById('view') || document.body;
			if (root) {
				new MutationObserver(schedule).observe(root, { childList: true, subtree: true });
			}

			var tries = 0;
			var timer = window.setInterval(function () {
				scan();
				refreshStates();
				if (interfaceRows().length || ++tries > 40)
					window.clearInterval(timer);
			}, 250);

			loadDevices().then(refreshStates);
			window.setTimeout(refreshStates, 2600);
		});
	}

	function boot() {
		if (!isInterfacesPage())
			return;

		var tries = 0;

		(function waitForMenu() {
			detectorHref = findDetectorLink();
			if (detectorHref) {
				start();
				return;
			}
			if (++tries > 40)
				return;
			window.setTimeout(waitForMenu, 250);
		})();
	}

	if (document.readyState === 'loading')
		document.addEventListener('DOMContentLoaded', boot);
	else
		boot();
})();
