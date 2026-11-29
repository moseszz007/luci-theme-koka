/* Тема Koka: общий слой удобств поверх LuCI.
 *
 * Здесь всё, что не относится к конкретной странице:
 *  - тихий индикатор опроса (вместо вечной плашки «Обновляется»);
 *  - фильтр по строкам для длинных таблиц;
 *  - выравнивание числовых колонок;
 *  - плавающая панель «есть несохранённые изменения»;
 *  - aria-current у активного пункта меню;
 *  - компактный режим дашборда.
 *
 * Скрипт идемпотентен: повторный вызов ничего не дублирует, поэтому его можно
 * звать после каждой перерисовки вида (тема ходит по страницам без перезагрузки).
 */
(function () {
	'use strict';

	var MIN_ROWS_FOR_FILTER = 12;

	function $(sel, root) {
		return (root || document).querySelector(sel);
	}

	function $$(sel, root) {
		return [].slice.call((root || document).querySelectorAll(sel));
	}

	/* ---------- меню: aria-current ---------- */

	function markCurrent() {
		var path = (location.pathname || '').replace(/\/+$/, '');

		if (!path)
			return;

		$$('.fs-sidebar a[href], .fs-bar a[href], #topmenu a[href]').forEach(function (a) {
			if (a.classList.contains('fs-brand'))
				return;

			var href = (a.getAttribute('href') || '').split('?')[0].replace(/\/+$/, '');

			if (href && href === path)
				a.setAttribute('aria-current', 'page');
			else
				a.removeAttribute('aria-current');
		});
	}

	/* ---------- тихий индикатор опроса ---------- */

	function quietPoll() {
		var bar = $('.fs-sidebar') || $('.fs-bar');

		if (!bar || bar.__kokaPoll)
			return;

		bar.__kokaPoll = true;

		function scan() {
			$$('button, span', bar).forEach(function (el) {
				if (el.children.length)
					return;

				var txt = (el.textContent || '').trim();

				if (/^(Обновляется|Refreshing|Paused|Пауза)$/i.test(txt))
					el.classList.add('koka-poll');
				else
					el.classList.remove('koka-poll');
			});
		}

		new MutationObserver(scan).observe(bar, { childList: true, subtree: true, characterData: true });
		scan();
	}

	/* ---------- таблицы: фильтр и числовые колонки ---------- */

	function decorateTable(tbl) {
		var rows = $$('.tr:not(.table-titles)', tbl);

		if (!rows.length)
			return;

		numericColumns(rows);

		if (rows.length < MIN_ROWS_FOR_FILTER || tbl.__kokaFilter)
			return;

		tbl.__kokaFilter = true;

		var box = document.createElement('div');
		box.className = 'koka-filter';

		var input = document.createElement('input');
		input.type = 'search';
		input.className = 'cbi-input-text koka-filter-input';
		input.placeholder = 'Фильтр по строкам…';
		input.setAttribute('aria-label', 'Фильтр по строкам');

		var count = document.createElement('span');
		count.className = 'koka-filter-count';

		box.appendChild(input);
		box.appendChild(count);

		if (tbl.parentNode)
			tbl.parentNode.insertBefore(box, tbl);

		function apply() {
			var q = input.value.trim().toLowerCase();
			var shown = 0;

			rows.forEach(function (r) {
				var ok = !q || (r.textContent || '').toLowerCase().indexOf(q) >= 0;

				if (ok)
					shown++;
				else
					r.hidden = true;

				if (ok)
					r.hidden = false;
			});

			count.textContent = q ? (shown + ' из ' + rows.length) : '';
		}

		input.addEventListener('input', apply);
	}

	function numericColumns(rows) {
		var first = rows[0];

		if (!first || !first.children.length)
			return;

		for (var i = 0; i < first.children.length; i++) {
			var measure = false;

			var all = rows.every(function (r) {
				var td = r.children[i];
				var t = td ? (td.textContent || '').trim() : '';

				if (!(t !== '' && /^[\d\s.,:+\-–—/]+$/.test(t) && /\d/.test(t)))
					return false;

				/* По правому краю выравниваем только измерения (12.4 ГБ, 36 мс, 5 %),
				 * а не идентификаторы вроде приоритета «00» или адреса 192.168.1.1. */
				var isAddr = /^\d{1,3}(\.\d{1,3}){3}(:\d+)?$/.test(t) || /^([0-9a-f]{2}:){5}/i.test(t);

				if (!isAddr && /[.,]\d|%|\d\s*(КБ|МБ|ГБ|ТБ|Б|мс|с|мин|ч)/i.test(t))
					measure = true;

				return true;
			});

			if (all && measure)
				rows.forEach(function (r) {
					if (r.children[i])
						r.children[i].classList.add('koka-num');
				});
		}
	}

	function decorateTables() {
		$$('#view .table.fs-dt, #view .cbi-section-table').forEach(decorateTable);
	}

	/* ---------- несохранённые изменения ---------- */

	function dirtyBar() {
		if (dirtyBar.__init)
			return;

		dirtyBar.__init = true;

		var bar = null;
		var path = location.pathname;

		function actions() {
			return $('#view .cbi-page-actions');
		}

		function ensure() {
			var act = actions();

			if (!act) {
				if (bar && bar.parentNode)
					bar.parentNode.removeChild(bar);

				bar = null;
				return null;
			}

			if (bar)
				return bar;

			bar = document.createElement('div');
			bar.className = 'koka-dirtybar';
			bar.hidden = true;

			var text = document.createElement('span');
			text.className = 'koka-dirtybar-text';
			text.textContent = 'Есть несохранённые изменения';

			var apply = document.createElement('button');
			apply.type = 'button';
			apply.className = 'btn cbi-button-apply';
			apply.textContent = 'Применить';

			var reset = document.createElement('button');
			reset.type = 'button';
			reset.className = 'btn cbi-button-reset';
			reset.textContent = 'Сбросить';

			apply.addEventListener('click', function () {
				var target = act.querySelector('.cbi-button-apply, .cbi-button-save, .btn.primary, .btn');

				if (target)
					target.click();

				hide();
			});

			reset.addEventListener('click', function () {
				var target = act.querySelector('.cbi-button-reset, .cbi-button-neutral');

				if (target) {
					target.click();
					hide();
				}
				else {
					location.reload();
				}
			});

			bar.appendChild(text);
			bar.appendChild(apply);
			bar.appendChild(reset);
			document.body.appendChild(bar);

			return bar;
		}

		function show() {
			var b = ensure();

			if (b)
				b.hidden = false;
		}

		function hide() {
			if (bar)
				bar.hidden = true;
		}

		document.addEventListener('input', function (e) {
			var t = e.target;

			if (!t || !t.closest || !t.closest('#view'))
				return;

			if (/^(INPUT|SELECT|TEXTAREA)$/.test(t.tagName))
				show();
		}, true);

		document.addEventListener('change', function (e) {
			var t = e.target;

			if (t && t.closest && t.closest('#view'))
				show();
		}, true);

		/* ушли со страницы — панель убираем */
		window.setInterval(function () {
			if (location.pathname !== path) {
				path = location.pathname;
				hide();

				if (bar && bar.parentNode)
					bar.parentNode.removeChild(bar);

				bar = null;
			}
		}, 1000);
	}

	/* ---------- компактный режим дашборда ---------- */

	var COMPACT_KEY = 'koka-compact';

	function compactState() {
		try { return localStorage.getItem(COMPACT_KEY) === '1'; }
		catch (e) { return false; }
	}

	function applyCompact(on) {
		document.documentElement.setAttribute('data-koka-compact', on ? '1' : '0');

		var btn = $('.koka-compact-toggle');

		if (btn) {
			btn.setAttribute('aria-pressed', on ? 'true' : 'false');
			btn.title = on ? 'Обычный вид' : 'Компактный вид';
		}
	}

	function compactToggle() {
		var host = $('.koka-dash');

		if (!host || $('.koka-compact-toggle'))
			return;

		var actions = $('.koka-hero-actions');

		if (!actions)
			return;

		var btn = document.createElement('button');
		btn.type = 'button';
		btn.className = 'koka-toolbtn koka-compact-toggle';
		btn.setAttribute('aria-pressed', compactState() ? 'true' : 'false');
		btn.title = compactState() ? 'Обычный вид' : 'Компактный вид';
		btn.setAttribute('aria-label', 'Компактный вид');

		var ico = document.createElement('span');
		ico.className = 'koka-ico koka-ico-rows';
		btn.appendChild(ico);

		btn.addEventListener('click', function () {
			var next = !compactState();

			try { localStorage.setItem(COMPACT_KEY, next ? '1' : '0'); }
			catch (e) {}

			applyCompact(next);
		});

		actions.appendChild(btn);
		applyCompact(compactState());
	}

	/* ---------- запуск ---------- */

	/* LuCI собирает вызовы ubus в пакеты. Если один пакет завис (например, он
	 * ушёл до входа в сессию), следующий за ним встаёт навсегда — страница
	 * висит на «Загрузка страницы…». Дашборд темы уже отключал пакеты у себя;
	 * теперь это делаем для всех страниц. */
	function noBatch() {
		L.require('rpc').then(function (rpc) {
			if (!rpc || rpc.__kokaNoBatch)
				return;

			var orig = rpc.call;

			rpc.call = function (req, cb) {
				return orig.call(this, req, cb, true);
			};

			rpc.__kokaNoBatch = true;
		}).catch(function () {});
	}

	var pending = null;

	function polish() {
		if (!$('#view'))
			return;

		markCurrent();
		quietPoll();
		decorateTables();
		dirtyBar();
		compactToggle();
	}

	function schedule() {
		if (pending)
			return;

		pending = window.setTimeout(function () {
			pending = null;
			polish();
		}, 250);
	}

	function boot() {
		noBatch();
		polish();

		var view = $('#view');

		if (view && window.MutationObserver)
			new MutationObserver(schedule).observe(view, { childList: true, subtree: true });
	}

	if (document.readyState === 'loading')
		document.addEventListener('DOMContentLoaded', boot);
	else
		boot();
})();
