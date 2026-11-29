/* Настройки темы Koka на роутере: один общий конфиг для всех устройств.
 *
 *  - при загрузке тянем JSON из /etc/koka/sync.json через rpcd (luci.koka);
 *  - если на сервере что-то отличается от localStorage — записываем и один раз
 *    перезагружаем страницу, чтобы тема применила настройки до отрисовки;
 *  - любые изменения в localStorage по нашим ключам отправляем обратно
 *    (с задержкой, чтобы не дёргать rpcd на каждый символ).
 *
 * Так кнопки, аватар и оформление, настроенные на ПК, появляются на телефоне.
 */
(function () {
	'use strict';

	var KEYS = [
		'koka-actions', 'koka-hero-actions', 'koka-avatar', 'koka-compact', 'koka-qa',
		'fs-layout', 'fs-darkmode', 'fs-palette', 'fs-rail', 'fs-density', 'fs-radius',
		'fs-tint', 'fs-accent', 'fs-good', 'fs-warn', 'fs-danger', 'fs-card', 'fs-control',
		'fs-bar', 'fs-line', 'fs-wallpaper', 'fs-pattern', 'fs-pattern-size',
		'fs-pattern-strength', 'fs-pattern-ink', 'fs-content-width', 'fs-tint-strength',
		'fs-photo-dim', 'fs-autocollapse', 'fs-fit', 'fs-anchor', 'fs-engine-anchor'
	];

	var RELOAD_FLAG = 'koka-sync-reloaded';
	var pushTimer = null;
	var pushing = false;
	var pullDone = false;

	window.__kokaSync = { loaded: true, pulled: false, error: null, keys: 0 };

	function managed(key) {
		/* Всё, что тема пишет в localStorage: кнопки, аватар и оформление.
		 * koka-build — служебная метка старой версии, на роутер её не шлём. */
		if (key === 'koka-build')
			return false;

		return key.indexOf('koka-') === 0 || key.indexOf('fs-') === 0;
	}

	function collect() {
		var out = {};

		try {
			for (var i = 0; i < localStorage.length; i++) {
				var k = localStorage.key(i);
				var v = k ? localStorage.getItem(k) : null;

				if (k && managed(k) && v !== null && v !== '')
					out[k] = v;
			}
		}
		catch (e) {}

		return out;
	}

	/* Перехватываем запись в localStorage: тема и её страницы пишут настройки
	 * именно туда, отдельно править каждый модуль не нужно. */
	var storageProto = window.Storage && window.Storage.prototype;

	if (storageProto && !storageProto.__kokaSyncPatched) {
		var origSet = storageProto.setItem;

		storageProto.setItem = function (key, value) {
			origSet.call(this, key, value);

			if (this === window.localStorage && managed(key) && pullDone)
				schedulePush();
		};

		storageProto.__kokaSyncPatched = true;
	}

	function rpcModule() {
		return L.require('rpc');
	}

	function pushNow() {
		if (pushing)
			return;

		pushing = true;

		rpcModule().then(function (rpc) {
			var call = rpc.declare({
				object: 'luci.koka',
				method: 'sync_set',
				params: [ 'json' ],
				expect: { '': {} }
			});

			return call(JSON.stringify(collect()));
		}).catch(function () {
			/* нет метода или сессии — просто живём на localStorage */
		}).then(function () {
			pushing = false;
		});
	}

	function schedulePush() {
		if (pushTimer)
			window.clearTimeout(pushTimer);

		pushTimer = window.setTimeout(function () {
			pushTimer = null;
			pushNow();
		}, 600);
	}

	function pull() {
		/* Резервный путь на случай, если сервер почему-то не отдал настройки
		 * в head (старая версия шаблона). Не блокирует работу. */
		if (window.__kokaSyncData)
			return;

		rpcModule().then(function (rpc) {
			var call = rpc.declare({
				object: 'luci.koka',
				method: 'sync_get',
				expect: { '': {} }
			});

			return call();
		}).then(function (data) {
			pullDone = true;
			window.__kokaSync.pulled = true;

			if (!data || typeof data !== 'object')
				return;

			window.__kokaSync.keys = Object.keys(data).length;

			var changed = false;

			Object.keys(data).forEach(function (k) {
				if (!managed(k))
					return;

				var v = (data[k] === null || data[k] === undefined) ? '' : String(data[k]);
				var cur = null;

				try { cur = localStorage.getItem(k); }
				catch (e) { cur = null; }

				if (cur !== v) {
					try { localStorage.setItem(k, v); }
					catch (e) {}

					changed = true;
				}
			});

			if (changed) {
				var done = false;

				try { done = sessionStorage.getItem(RELOAD_FLAG) === '1'; }
				catch (e) { done = false; }

				if (!done) {
					try { sessionStorage.setItem(RELOAD_FLAG, '1'); }
					catch (e) {}

					location.reload();
				}
			}
		}).catch(function (e) {
			pullDone = true;
			window.__kokaSync.error = String((e && e.message) || e);
		});
	}

	function boot() {
		/* Настройки уже в localStorage: их печатает сервер в head до отрисовки.
		 * Если шаблон старый и данных нет — добираем через rpcd. */
		if (window.__kokaSyncData) {
			pullDone = true;
			window.__kokaSync.pulled = true;
			window.__kokaSync.keys = Object.keys(window.__kokaSyncData).length;
		}
		else {
			pull();
		}
	}

	if (document.readyState === 'loading')
		document.addEventListener('DOMContentLoaded', boot);
	else
		boot();
})();
