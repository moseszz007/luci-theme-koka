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

	function isOn(name) {
		if (monitored === null)
			return false;
		return Object.prototype.hasOwnProperty.call(monitored, name);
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
				window.location.href = detectorHref + '?add=' + encodeURIComponent(name);
			}
		});

		/* Кнопки строки LuCI держит во вложенном div — встаём в одну группу с ними. */
		var group = actions.querySelector('div') || actions;
		group.insertBefore(btn, group.firstChild);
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
					if (s.iface)
						monitored[s.iface] = s['.name'];
				});
			});
		}).catch(function () {
			monitored = {};
		});
	}

	function start() {
		loadMonitored().then(function () {
			scan();

			var root = document.getElementById('view') || document.body;
			if (root) {
				new MutationObserver(schedule).observe(root, { childList: true, subtree: true });
			}

			var tries = 0;
			var timer = window.setInterval(function () {
				scan();
				if (interfaceRows().length || ++tries > 40)
					window.clearInterval(timer);
			}, 250);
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
