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

	/* ---------- логотип и «Обзор»: всегда ведут на дашборд ---------- */

	function dashboardUrl() {
		var path = location.pathname || '';
		var idx = path.indexOf('/admin/');

		return (idx >= 0 ? path.slice(0, idx) : path.replace(/\/+$/, '')) + '/admin/status/koka';
	}

	function fixBrand() {
		var brand = $('a.fs-brand');

		if (!brand)
			return;

		var href = brand.getAttribute('href') || '';

		if (href.indexOf('/admin/') < 0 && href.indexOf('admin/') < 0)
			brand.setAttribute('href', dashboardUrl());
	}

	/* Клик по логотипу — это всегда «домой на дашборд». Ведём обычной
	 * загрузкой: внутренний SPA-роутер мог запомнить старое дерево меню
	 * (например, в давно открытой вкладке) и увести на «Обзор». */
	function wireBrand() {
		document.addEventListener('click', function (ev) {
			var brand = ev.target && ev.target.closest ? ev.target.closest('a.fs-brand') : null;

			if (!brand)
				return;

			if (ev.defaultPrevented || ev.button !== 0 || ev.metaKey || ev.ctrlKey || ev.shiftKey || ev.altKey)
				return;

			ev.preventDefault();
			ev.stopPropagation();

			var target = dashboardUrl();

			try {
				if (new URL(target, location.origin).pathname === location.pathname.replace(/\/+$/, ''))
					return;
			}
			catch (e) {}

			window.location.assign(target);
		}, true);
	}

	/* Старый «Обзор» (шаблон admin_status/index) заменён дашбордом:
	 * если страница всё-таки открылась, молча уводим на новый вид. */
	function offLegacyOverview() {
		if (document.body && document.body.getAttribute('data-page') === 'admin-status-overview')
			window.location.replace(dashboardUrl());
	}

	/* Меню больше не показывает «Обзор», но старые закладки на него ведут
	 * на дашборд через alias — поправим адрес в строке браузера. */
	function canonicalDashboardUrl() {
		if (!document.body || document.body.getAttribute('data-page') !== 'admin-status-koka')
			return;

		if (!/\/admin\/status\/overview\/?$/.test(location.pathname || ''))
			return;

		try {
			history.replaceState(history.state, '', dashboardUrl() + location.search + location.hash);
		}
		catch (e) {}
	}

	/* ------------------------------------------------ */
	/* Пустые пункты меню (служебный «Обзор» с title="")
	 * не должны выглядеть пустой плашкой. */
	function hideEmptyMenu() {
		$$('#topmenu li, #modemenu li, .fs-sidebar ul li').forEach(function (li) {
			var a = li.querySelector(':scope > a');

			if (a && !a.classList.contains('fs-brand') && !(a.textContent || '').trim())
				li.style.display = 'none';
		});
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

		/* Кнопка нужна как обработчик для меню «⋯», сама в ряду не показывается. */
		btn.style.display = 'none';
		actions.appendChild(btn);

		window.kokaCompact = {
			isOn: compactState,
			toggle: function () { btn.click(); }
		};

		applyCompact(compactState());
	}

	/* ---------- LED-ряд в шапке ---------- */

	var LED_IFACE = /^(wg|awg|tun|tap|zt|warp|ch|tailscale)/i;

	/* ubus через exec: сессии LuCI rpcd может ответить Access denied на
	 * network status, а /bin/ubus у темы разрешён. */
	function wirelessStatus() {
		return L.require('fs').then(function (fs) {
			return fs.exec('/bin/ubus', [ 'call', 'network.wireless', 'status' ]).then(function (r) {
				try {
					return JSON.parse((r && r.stdout) || '{}');
				}
				catch (e) {
					return null;
				}
			});
		}).catch(function () { return null; });
	}

	/* Маленькие иконки как индикаторы на корпусе роутера. */
	var LED_ICONS = {
		net: '<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="8.2"/><path d="M3.8 12h16.4M12 3.8a13 13 0 0 1 0 16.4M12 3.8a13 13 0 0 0 0 16.4"/></svg>',
		plug: '<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="3.5" y="9" width="17" height="9.5" rx="2"/><path d="M7.5 9V6.5h9V9M7.5 13h2M11 13h2M14.5 13h2"/></svg>',
		wifi: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M3.5 9.2a14 14 0 0 1 17 0M6.5 12.6a9.5 9.5 0 0 1 11 0M9.5 16a5 5 0 0 1 5 0"/><circle cx="12" cy="19.2" r="1.1"/></svg>',
		shield: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 3.2l7 2.8v6c0 3.9-2.9 6.9-7 8.8-4.1-1.9-7-4.9-7-8.8v-6z"/></svg>'
	};

	function ledButton(label, state, title, href, icon, tag) {
		var b = document.createElement('button');
		b.type = 'button';
		b.className = 'koka-led';
		b.setAttribute('data-state', state);
		b.title = title;
		b.setAttribute('aria-label', label + ': ' + title);

		var ico = document.createElement('span');
		ico.className = 'koka-led-ico';
		ico.innerHTML = LED_ICONS[icon] || LED_ICONS.net;

		var text = document.createElement('span');
		text.className = 'koka-led-text';
		text.textContent = label;

		b.appendChild(ico);

		if (tag) {
			var t = document.createElement('b');
			t.className = 'koka-led-tag';
			t.textContent = tag;
			b.appendChild(t);
		}

		b.appendChild(text);

		if (href)
			b.addEventListener('click', function () {
				location.href = href;
			});

		return b;
	}

	function refreshLeds(box) {
		L.require('fs').then(function (fs) {
			Promise.all([
				fs.exec('/bin/ping', [ '-c', '1', '-W', '2', '1.1.1.1' ]).catch(function () { return null; }),
				fs.exec('/sbin/ip', [ '-4', 'route', 'show', 'default' ]).catch(function () { return null; }),
				fs.exec('/sbin/ip', [ '-o', 'link', 'show' ]).catch(function () { return null; }),
				wirelessStatus().catch(function () { return null; })
			]).then(function (res) {
					var ping = res[0], route = res[1], links = res[2], wifi = res[3] || {};
					var items = [];

					var ms = ping && ping.stdout ? (ping.stdout.match(/time[=<]\s*([\d.]+)/) || [])[1] : null;
					var online = !!(ping && ping.code === 0);

					items.push(ledButton('Интернет', online ? 'ok' : 'bad',
						online ? ('есть' + (ms ? ', ' + Math.round(ms) + ' мс' : '')) : 'нет ответа от 1.1.1.1',
						'/cgi-bin/luci/admin/network/network', 'net'));

					var wan = route && route.stdout ? (route.stdout.match(/dev\s+(\S+)/) || [])[1] : null;

					items.push(ledButton('WAN', wan ? 'ok' : 'off',
						wan ? ('маршрут через ' + wan) : 'нет маршрута по умолчанию',
						'/cgi-bin/luci/admin/network/network', 'plug'));

					var bands = { '2g': false, '5g': false };

					Object.keys(wifi).forEach(function (k) {
						var r = wifi[k];

						if (!r || typeof r !== 'object')
							return;

						var conf = r.config || {};
						var band = conf.band || (conf.channel && Number(conf.channel) > 14 ? '5g' : '2g');

						if (band === '5g' && r.up)
							bands['5g'] = true;
						else if (band !== '5g' && r.up)
							bands['2g'] = true;
					});

					items.push(ledButton('2.4', bands['2g'] ? 'ok' : 'off',
						bands['2g'] ? 'радио 2.4 ГГц включено' : 'радио 2.4 ГГц выключено',
						'/cgi-bin/luci/admin/network/wireless', 'wifi', '2.4'));

					items.push(ledButton('5', bands['5g'] ? 'ok' : 'off',
						bands['5g'] ? 'радио 5 ГГц включено' : 'радио 5 ГГц выключено',
						'/cgi-bin/luci/admin/network/wireless', 'wifi', '5'));

					var vpns = [];

					if (links && links.stdout) {
						links.stdout.split('\n').forEach(function (line) {
							var m = line.match(/^\d+:\s+([^:@]+)[^>]*<([^>]*)>/);

							if (m && /\bUP\b/.test(m[2]) && LED_IFACE.test(m[1]))
								vpns.push(m[1]);
						});
					}

					items.push(ledButton('VPN', vpns.length ? 'ok' : 'off',
						vpns.length ? vpns.join(', ') : 'поднятых туннелей нет',
						'/cgi-bin/luci/admin/network/network', 'shield'));

					var sig = items.map(function (b) { return b.getAttribute('data-state') + b.title; }).join('|');

					if (box.__kokaSig === sig)
						return;

					box.__kokaSig = sig;
					box.replaceChildren.apply(box, items);
				}).catch(function () {});
			}).catch(function () {});
	}

	function leds() {
		var host = document.getElementById('indicators');

		if (!host || host.__kokaLeds)
			return;

		host.__kokaLeds = true;

		var box = document.createElement('div');
		box.className = 'koka-leds';
		box.setAttribute('role', 'group');
		box.setAttribute('aria-label', 'Состояние сети');
		host.appendChild(box);

		refreshLeds(box);

		(function tick() {
			window.setTimeout(function () {
				refreshLeds(box);
				tick();
			}, 15000);
		})();
	}

	/* ---------- меню «⋯» в строках таблиц ---------- */

	var openMenu = null;

	function closeMenus() {
		if (!openMenu)
			return;

		openMenu.pop.hidden = true;
		openMenu.btn.setAttribute('aria-expanded', 'false');
		openMenu = null;
	}

	function menuCells() {
		/* Меню, оставшиеся от прошлой страницы, убираем: их ячейки уже мертвы. */
		$$('body > .koka-menu').forEach(function (m) {
			if (m.__kokaCell && !m.__kokaCell.isConnected)
				m.remove();
		});

		/* На странице интерфейсов все действия показываем иконками прямо в строке. */
		var cellPage = document.body.getAttribute('data-page');
		if (cellPage === 'admin-network-network' || cellPage === 'admin-system-startup')
			return;

		$$('#view .table.fs-dt .tr:not(.table-titles) > .td:last-child, #view .cbi-section-table .tr > .td:last-child')
			.forEach(function (cell) {
				if (cell.__kokaMenu)
					return;

				var wrap = cell.firstElementChild && cell.firstElementChild.classList.contains('btn') ? cell : cell.firstElementChild;

				if (!wrap)
					return;

				var btns = [].slice.call(wrap.children).filter(function (n) {
					return n.classList && (n.classList.contains('btn') || n.classList.contains('cbi-button'));
				});

				if (btns.length < 4)
					return;

				cell.__kokaMenu = true;
				cell.classList.add('koka-td-menu');

				var pop = document.createElement('div');
				pop.className = 'koka-menu';
				pop.hidden = true;
				pop.setAttribute('role', 'menu');
				pop.__kokaCell = cell;

				btns.slice(2).forEach(function (b) {
					b.setAttribute('role', 'menuitem');
					pop.appendChild(b);
				});

				var btn = document.createElement('button');
				btn.type = 'button';
				btn.className = 'btn koka-menu-btn';
				btn.textContent = '⋯';
				btn.title = 'Ещё действия';
				btn.setAttribute('aria-haspopup', 'true');
				btn.setAttribute('aria-expanded', 'false');

				btn.addEventListener('click', function (e) {
					e.preventDefault();
					e.stopPropagation();

					var wasOpen = openMenu && openMenu.pop === pop;

					closeMenus();

					if (wasOpen)
						return;

					/* Меню живёт в body: иначе его обрезает карточка с overflow. */
					if (pop.parentNode !== document.body)
						document.body.appendChild(pop);

					pop.hidden = false;
					btn.setAttribute('aria-expanded', 'true');

					var r = btn.getBoundingClientRect();
					var pw = pop.offsetWidth || 200;
					var ph = pop.offsetHeight || 120;
					var left = Math.max(8, Math.min(window.innerWidth - pw - 8, r.right - pw));
					var top = r.bottom + 6;

					if (top + ph > window.innerHeight - 8)
						top = Math.max(8, r.top - ph - 6);

					pop.style.left = left + 'px';
					pop.style.top = top + 'px';

					openMenu = { pop: pop, btn: btn };
				});

				pop.addEventListener('click', function (e) {
					if (e.target.closest && e.target.closest('.btn, .cbi-button'))
						window.setTimeout(closeMenus, 60);
				});

				cell.appendChild(btn);
				cell.appendChild(pop);
			});
	}

	document.addEventListener('click', function (e) {
		if (openMenu && !openMenu.pop.contains(e.target) && e.target !== openMenu.btn)
			closeMenus();
	});

	document.addEventListener('keydown', function (e) {
		if (e.key === 'Escape')
			closeMenus();
	});

	window.addEventListener('scroll', closeMenus, { passive: true });
	window.addEventListener('resize', closeMenus);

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

	function startupButtons() {
		if (!document.body || document.body.getAttribute('data-page') !== 'admin-system-startup')
			return;

		$$('#view .cbi-section-actions button').forEach(function (btn) {
			var text = (btn.textContent || '').trim();
			if (!text)
				return;

			var act = '';

			if (/^(Включено|Включить|Enable)/.test(text))
				act = 'power';
			else if (/^(Отключено|Отключить|Выключить|Disable)/.test(text))
				act = 'power-off';
			else if (/^(Запустить|Start)/.test(text))
				act = 'play';
			else if (/^(Перезапустить|Restart)/.test(text))
				act = 'restart';
			else if (/^(Перезапуск|Reload)/.test(text))
				act = 'reload';
			else if (/^(Остановить|Stop)/.test(text))
				act = 'stop';

			if (!act)
				return;

			btn.classList.add('koka-svc-btn');
			btn.setAttribute('data-koka-act', act);
			if (!btn.getAttribute('title'))
				btn.setAttribute('title', text);
			btn.setAttribute('aria-label', text);
		});
	}

	function polish() {
		if (!$('#view'))
			return;

		offLegacyOverview();
		fixBrand();
		canonicalDashboardUrl();
		markCurrent();
		hideEmptyMenu();
		quietPoll();
		leds();
		decorateTables();
		startupButtons();
		menuCells();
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

	/* ---------- установка недостающих приложений ---------- */

	var KOKA_APPS = {
		'admin/services/dnsproxy': {
			pkg: 'luci-app-dnsproxy',
			title: 'DNS Proxy',
			desc: 'Кэширующий DNS-прокси с DoH/DoT, своими списками upstream-серверов и быстрым переключением.'
		},
		'admin/services/internet-detector': {
			pkg: 'luci-app-internet-detector',
			title: 'Internet Detector',
			desc: 'Проверяет доступность интернета через несколько сайтов и показывает задержку до них.'
		},
		'admin/vpn/zerotier': {
			pkg: 'luci-app-zerotier',
			title: 'ZeroTier',
			desc: 'Виртуальная сеть ZeroTier: состояние узла, сети, пиры и маршруты.'
		}
	};

	function kokaRpc(method, args) {
		return L.require('rpc').then(function (rpc) {
			var opts = { object: 'luci.koka', method: method, expect: { '': {} } };

			if (method === 'pkg_install')
				opts.params = [ 'repo' ];

			var call = rpc.declare(opts);

			return call.apply(null, args || []);
		});
	}

	function installApp(app, btn, log) {
		if (btn.disabled)
			return;

		btn.disabled = true;
		btn.textContent = 'Устанавливаю…';
		log.classList.add('on');
		log.textContent = 'Запускаю установку…\n';

		kokaRpc('pkg_install', [ app.pkg ]).then(function (res) {
			if (!res || res.ok !== true)
				throw new Error('роутер отклонил установку');

			var timer = window.setInterval(function () {
				kokaRpc('pkg_log').then(function (st) {
					if (!st)
						return;

					log.textContent = st.log || '';
					log.scrollTop = log.scrollHeight;

					if (!st.done)
						return;

					window.clearInterval(timer);

					if (st.ok) {
						btn.textContent = 'Готово, открываю…';
						btn.classList.remove('cbi-button-apply');
						btn.classList.add('cbi-button-positive');
						window.setTimeout(function () {
							window.location.href = window.location.pathname;
						}, 1200);
					}
					else {
						btn.disabled = false;
						btn.textContent = 'Повторить';

						try {
							ui.addNotification(null, E('p', {}, 'Установка не удалась — смотри лог ниже.'), 'error');
						}
						catch (e) {}
					}
				}).catch(function () {});
			}, 1000);
		}).catch(function (e) {
			log.textContent += '\nОшибка: ' + (e.message || e);
			btn.disabled = false;
			btn.textContent = 'Повторить';
		});
	}

	/* LuCI показывает «No page is registered», если пакет приложения не стоит.
	 * Вместо сухой ошибки предлагаем поставить его с GitHub. */
	function missingApp() {
		if (!document.body)
			return;

		var text = document.body.innerText || '';
		var head = document.querySelector('#view h2');
		var is404 = (head && /404|not found|не найдено/i.test(head.textContent))
			|| text.indexOf('No page is registered at') >= 0
			|| /Страница не зарегистрирована/i.test(text);

		if (!is404)
			return;

		var path = (location.pathname || '')
			.replace(/^\/cgi-bin\/luci\//, '')
			.replace(/^\/+|\/+$/g, '');

		var app = KOKA_APPS[path];
		var view = document.getElementById('view')
			|| document.querySelector('.fs-content')
			|| document.getElementById('maincontent');

		if (!app || !view || view.__kokaMissing)
			return;

		view.__kokaMissing = true;

		var log = E('pre', { 'class': 'koka-install-log' }, '');
		var btn = E('button', {
			'class': 'btn cbi-button cbi-button-apply koka-install-btn',
			'type': 'button'
		}, 'Установить');

		btn.addEventListener('click', function (ev) {
			ev.preventDefault();
			installApp(app, btn, log);
		});

		view.replaceChildren(E('div', { 'class': 'koka-install' }, [
			E('div', { 'class': 'koka-install-head' }, [
				E('h2', {}, app.title),
				E('span', { 'class': 'koka-install-badge' }, 'не установлен')
			]),
			E('p', { 'class': 'koka-install-desc' }, app.desc),
			E('div', { 'class': 'koka-install-actions' }, [ btn ]),
			E('p', { 'class': 'koka-install-note' },
				'Пакет скачается с GitHub (' + app.pkg + ') и установится на роутер. Нужен доступ в интернет.'),
			log
		]));
	}

	/* ---------- свежесть вкладки после обновления темы ---------- */
	var kokaVersionCall = null;

	function freshCheck() {
		if (!window.L || !L.require)
			return;

		Promise.all([ L.require('rpc'), L.require('koka-fs-version') ]).then(function(mods) {
			var ver = mods[1];

			if (!kokaVersionCall)
				kokaVersionCall = mods[0].declare({ object: 'luci.koka', method: 'version', expect: { '': {} } });

			return kokaVersionCall().then(function(res) {
				if (res && res.version && ver.version && res.version !== ver.version)
					window.location.reload();
			});
		}).catch(function() {});
	}

	function boot() {
		noBatch();
		fixBrand();
		wireBrand();
		polish();
		missingApp();

		/* Мобильные браузеры держат вкладку в bfcache/снимке сутками:
		 * при возврате проверяем, не обновилась ли тема, и перезагружаем. */
		document.addEventListener('visibilitychange', function() {
			if (document.visibilityState === 'visible')
				freshCheck();
		});
		window.addEventListener('pageshow', function(ev) {
			if (ev.persisted)
				freshCheck();
		});
		window.setInterval(freshCheck, 10 * 60 * 1000);

		var view = $('#view');

		if (view && window.MutationObserver)
			new MutationObserver(schedule).observe(view, { childList: true, subtree: true });

		var menu = $('#topmenu');

		if (menu && window.MutationObserver)
			new MutationObserver(hideEmptyMenu).observe(menu, { childList: true, subtree: true });
	}

	if (document.readyState === 'loading')
		document.addEventListener('DOMContentLoaded', boot);
	else
		boot();
})();
