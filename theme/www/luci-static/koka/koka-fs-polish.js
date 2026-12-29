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

	/* Русские подписи для luci-app-dnsproxy: в пакете нет своего каталога
	 * переводов, поэтому добавляем строки в общий window.TR до отрисовки вида. */
	(function seedDnsproxyRu() {
		var TR = window.TR;

		if (!TR || typeof window.sfh !== 'function')
			return;

		var dict = {
			'%s domains': '%s доменов',
			'1 domain': '1 домен',
			'A domain-specific upstream looks like %s.': 'Апстрим для домена выглядит так: %s.',
			'A new profile has been created. Press Save & Apply to commit it.': 'Создан новый профиль. Нажмите «Сохранить и применить».',
			'Active': 'Активен',
			'Add at least one upstream server before saving a profile.': 'Добавьте хотя бы один апстрим-сервер перед сохранением профиля.',
			'Add DNS profile': 'Добавить DNS-профиль',
			'Allows the use of a specified upstream for specific domain. <a href="%s" target="_blank">Syntax reference</a>.': 'Позволяет задать отдельный апстрим для конкретного домена. <a href="%s" target="_blank">Синтаксис</a>.',
			'Apply': 'Применить',
			'Bootstrap DNS': 'Bootstrap DNS',
			'Bootstrap DNS Server': 'Bootstrap DNS-сервер',
			'Cache': 'Кэш',
			'Cache size (in bytes)': 'Размер кэша (в байтах)',
			'Cancel': 'Отмена',
			'Collecting data ...': 'Собираю данные…',
			'common servers': 'популярные серверы',
			'Convert matching single IP responses to NXDOMAIN': 'Превращать ответы с одним IP в NXDOMAIN',
			'Current: %s': 'Текущий: %s',
			'Current: custom configuration': 'Текущий: своя конфигурация',
			'Disable IPv6': 'Отключить IPv6',
			'Disable secure TLS cert validation': 'Отключить проверку TLS-сертификата',
			'Disable this entry without deleting it': 'Отключить запись, не удаляя её',
			'DNS profile "%s" has been loaded. Press Save & Apply to activate it.': 'Профиль «%s» загружен. Нажмите «Сохранить и применить».',
			'DNS profile templates': 'Шаблоны DNS-профилей',
			'DNS profiles': 'DNS-профили',
			'DNS Proxy': 'DNS-прокси',
			'DNS64 Prefix': 'Префикс DNS64',
			'Edit': 'Изменить',
			'Edit a profile in the modal, then press Apply in its row. The Active badge marks the profile matching the saved configuration.': 'Измените профиль в окне и нажмите «Применить» в его строке. Метка «Активен» отмечает профиль, совпадающий с сохранённой конфигурацией.',
			'Edit this rule': 'Изменить правило',
			'Edit upstream rule': 'Изменить правило апстрима',
			'EDNS Client Address': 'Адрес клиента EDNS',
			'Enable': 'Включить',
			'Enable Cache': 'Включить кэш',
			'Enable DNS64': 'Включить DNS64',
			'Enable EDNS': 'Включить EDNS',
			'Enable HTTP/3 for DoH': 'Включить HTTP/3 для DoH',
			'Entry disabled and applied.': 'Запись отключена и применена.',
			'Entry enabled and applied.': 'Запись включена и применена.',
			'Example: %s.': 'Пример: %s.',
			'Expecting: %s': 'Ожидается: %s',
			'Failed to apply DNS profile: %s': 'Не удалось применить DNS-профиль: %s',
			'Failed to apply the change: %s': 'Не удалось применить изменение: %s',
			'Failed to save the profile: %s': 'Не удалось сохранить профиль: %s',
			'Fallback DNS': 'Резервный DNS',
			'Fallback DNS Server': 'Резервный DNS-сервер',
			'Fastest address': 'Самый быстрый адрес',
			'Fastest address performs additional IP reachability tests and is a different, slower operation.': 'Режим «Самый быстрый адрес» дополнительно проверяет доступность IP и работает медленнее.',
			'first DNS response wins.': 'побеждает первый ответ DNS.',
			'For the lowest DNS response time choose Parallel.': 'Для минимального времени отклика выберите «Параллельно».',
			'Format: %s': 'Формат: %s',
			'Invalid DNS stamp': 'Неверный DNS stamp',
			'Invalid hostname or IP address': 'Неверное имя хоста или IP-адрес',
			'Invalid IPv6 address': 'Неверный IPv6-адрес',
			'Invalid port': 'Неверный порт',
			'Invalid server address': 'Неверный адрес сервера',
			'Invalid URL': 'Неверный URL',
			'Keep current mode': 'Оставить текущий режим',
			'Listen address': 'Адрес прослушивания',
			'Listen ports': 'Порты прослушивания',
			'Load balance': 'Балансировка',
			'Log file path': 'Путь к файлу лога',
			'Main': 'Основное',
			'Max TTL value for DNS entries, in seconds': 'Максимальный TTL записей DNS, секунды',
			'Min TTL value for DNS entries, in seconds': 'Минимальный TTL записей DNS, секунды',
			'non-empty value': 'непустое значение',
			'One server per entry. Examples: %s.': 'Один сервер на запись. Примеры: %s.',
			'one upstream per request.': 'один апстрим на запрос.',
			'Optimistic Cache': 'Оптимистичный кэш',
			'Parallel': 'Параллельно',
			'Plain DNS servers used to resolve the hostnames of DoH/DoT/DoQ upstreams.': 'Обычные DNS-серверы для разрешения имён DoH/DoT/DoQ-апстримов.',
			'Profile %s': 'Профиль %s',
			'Profile name': 'Название профиля',
			'Profiles are optional shortcuts. The lists above are the actual configuration; ': 'Профили — необязательные шаблоны. Реальная конфигурация — списки выше; ',
			'Ratelimit (requests per second)': 'Лимит запросов (в секунду)',
			'Refuse <code>ANY</code> requests': 'Отклонять запросы <code>ANY</code>',
			'Save': 'Сохранить',
			'Save current as profile': 'Сохранить текущее как профиль',
			'Select a profile first.': 'Сначала выберите профиль.',
			'SERVER NOT RUNNING': 'СЕРВЕР ОСТАНОВЛЕН',
			'SERVER RUNNING': 'СЕРВЕР РАБОТАЕТ',
			'Size of the UDP buffer in bytes. Set 0 use the system default': 'Размер UDP-буфера в байтах. 0 — системное значение',
			'tests returned IP addresses.': 'проверяет доступность полученных IP-адресов.',
			'The rule cannot be empty.': 'Правило не может быть пустым.',
			'The selected DNS profile has no upstream servers.': 'В выбранном DNS-профиле нет апстрим-серверов.',
			'The selected DNS profile no longer exists. Reload the page and try again.': 'Выбранный DNS-профиль больше не существует. Обновите страницу.',
			'This preset profile cannot be deleted. Rename or edit it instead.': 'Готовый профиль нельзя удалить. Переименуйте или измените его.',
			'Timeout for queries to remote upstream (default: 10s)': 'Таймаут запросов к апстриму (по умолчанию 10 с)',
			'Uncheck an entry to disable it without deleting. Click an entry to edit it. Drag to reorder, use ? to delete.': 'Снимите галочку, чтобы отключить запись без удаления. Нажмите на запись для редактирования. Перетаскивайте для порядка, «?» — удалить.',
			'unique value': 'уникальное значение',
			'unqualified names only': 'только неквалифицированные имена',
			'Unsupported protocol "%s"': 'Неподдерживаемый протокол «%s»',
			'Upstream DNS': 'Апстрим DNS',
			'Upstream DNS Server': 'Апстрим DNS-сервер',
			'Upstream selection mode': 'Режим выбора апстрима',
			'Upstreams': 'Апстримы',
			'Use HTTP/3 when it is faster. HTTPS fallback remains available.': 'Использовать HTTP/3, когда он быстрее. Запасной HTTPS остаётся доступен.',
			'Use selected profile': 'Использовать выбранный профиль',
			'Used only when all upstream servers fail.': 'Используется, только если все апстримы недоступны.',
			'Verbose': 'Подробный лог',
			'You can also edit the lists above without using profiles.': 'Списки выше можно редактировать и без профилей.'
		};

		Object.keys(dict).forEach(function (k) {
			try { TR[window.sfh(k)] = dict[k]; } catch (e) {}
		});
	})();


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
			/* Строки перезапрашиваем каждый раз: File Manager перерисовывает
			 * tbody при переходе в другой каталог, и старый список мёртв. */
			var live = $$('.tr:not(.table-titles)', tbl);
			var q = input.value.trim().toLowerCase();
			var shown = 0;

			live.forEach(function (r) {
				var ok = !q || (r.textContent || '').toLowerCase().indexOf(q) >= 0;

				if (ok)
					shown++;
				else
					r.hidden = true;

				if (ok)
					r.hidden = false;
			});

			count.textContent = q ? (shown + ' из ' + live.length) : '';
		}

		input.addEventListener('input', apply);

		/* Таблица перерисовалась (пагинация, обновление списка) — возвращаем
		 * фильтр к новым строкам, если запрос ещё введён. */
		if (window.MutationObserver) {
			var refilterTimer = null;

			new MutationObserver(function () {
				if (!input.value.trim() || refilterTimer)
					return;

				refilterTimer = window.setTimeout(function () {
					refilterTimer = null;
					if (document.body.contains(tbl))
						apply();
				}, 60);
			}).observe(tbl, { childList: true, subtree: true });
		}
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

		/* У File Manager нет своей формы сохранения: его поля (путь, фильтр,
		 * переименование) не должны поднимать плашку «есть несохранённые изменения». */
		function skipPage(t) {
			return !!(t && t.closest && (t.closest('#file-manager-container') ||
				(document.body && document.body.getAttribute('data-page') === 'admin-system-filemanager')));
		}

		document.addEventListener('input', function (e) {
			var t = e.target;

			if (!t || !t.closest || !t.closest('#view') || skipPage(t))
				return;

			if (/^(INPUT|SELECT|TEXTAREA)$/.test(t.tagName))
				show();
		}, true);

		document.addEventListener('change', function (e) {
			var t = e.target;

			if (t && t.closest && t.closest('#view') && !skipPage(t))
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
		b.setAttribute('data-icon', icon || 'net');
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

	/* Обновляем кнопки на месте. Прежний replaceChildren() раз в 15 секунд
	 * уничтожал и заново создавал иконки — в шапке это выглядело как
	 * «пульсация», особенно заметная при прокрутке. */
	function syncLeds(box, items) {
		if (box.children.length !== items.length) {
			box.replaceChildren.apply(box, items);
			return;
		}

		for (var i = 0; i < items.length; i++) {
			var old = box.children[i], neo = items[i];

			if (old.getAttribute('data-state') !== neo.getAttribute('data-state'))
				old.setAttribute('data-state', neo.getAttribute('data-state'));

			if (old.getAttribute('data-icon') !== neo.getAttribute('data-icon')) {
				old.setAttribute('data-icon', neo.getAttribute('data-icon'));
				old.querySelector('.koka-led-ico').innerHTML =
					neo.querySelector('.koka-led-ico').innerHTML;
			}

			if (old.title !== neo.title)
				old.title = neo.title;

			var aria = neo.getAttribute('aria-label');

			if (old.getAttribute('aria-label') !== aria)
				old.setAttribute('aria-label', aria);
		}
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
					syncLeds(box, items);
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

	/* Карточки служб с русскими описаниями, сгруппированные по назначению. */
	var SVC_DESC = {
		sysfixtime: 'Ставит системные часы по времени последнего изменения файла при загрузке.',
		umgd: 'Служебный скрипт ранней загрузки системы.',
		boot: 'Завершает загрузку и запускает остальные службы.',
		system: 'Применяет системные настройки: имя, часовой пояс, LEDs.',
		sysctl: 'Применяет параметры ядра из /etc/sysctl.conf.',
		fstab: 'Монтирует файловые системы и подключает swap.',
		log: 'Системный журнал (logd) и кольцевой буфер.',
		rpcd: 'RPC-демон: ubus-доступ для LuCI и приложений.',
		uhttpd: 'Веб-сервер LuCI.',
		dropbear: 'SSH-сервер для удалённого доступа.',
		dnsmasq: 'DHCP и DNS для локальной сети.',
		odhcpd: 'DHCPv6 и Router Advertisement для IPv6.',
		firewall: 'Межсетевой экран на nftables.',
		network: 'Сеть: интерфейсы, мосты, VLAN и маршруты.',
		zerotier: 'VPN-сеть ZeroTier.',
		dnsproxy: 'DNS-прокси с DoH/DoT и кэшем.',
		'internet-detector': 'Проверяет доступность интернета и восстанавливает соединение.',
		zapret: 'Обход блокировок (zapret).',
		splify2: 'Маршрутизация трафика Splify2.',
		'https-dns-proxy': 'DNS-over-HTTPS прокси.',
		amneziawg: 'VPN AmneziaWG.',
		warp: 'Cloudflare WARP.',
		steer: 'Маршрутизация трафика Steer.',
		sqm: 'Шейпинг и управление очередями.',
		mwan3: 'Мультиван-маршрутизация.',
		adguardhome: 'AdGuard Home: DNS-фильтрация.',
		smartdns: 'Кэширующий DNS-сервер SmartDNS.',
		ttyd: 'Веб-терминал.',
		filebrowser: 'Веб-файловый менеджер.',
		'koka-update': 'Автообновление темы Koka.',
		cron: 'Планировщик задач по расписанию.',
		sysntpd: 'Синхронизация времени по NTP.',
		led: 'Управление светодиодами.',
		gpio_switch: 'Переключатели GPIO.',
		done: 'Сигнал завершения загрузки.',
		openvpn: 'VPN OpenVPN.',
		wireguard: 'VPN WireGuard.',
		tailscale: 'VPN Tailscale.',
		podkop: 'Маршрутизация через VPN (Podkop).',
		'sing-box': 'Прокси и маршрутизация (sing-box).',
		xray: 'Прокси и маршрутизация (Xray).'
	};

	var SVC_SYSTEM = /^(sysfixtime|umgd|boot|system|sysctl|fstab|log|rpcd|uhttpd|dropbear|led|gpio_switch|done|cron|sysntpd|koka-update)$/;
	var SVC_NET = /(network|firewall|dnsmasq|odhcpd|wireguard|amnezia|zerotier|warp|zapret|splify|steer|sqm|mwan3|tailscale|dnsproxy|https-dns|adguard|smartdns|podkop|sing-box|xray|openvpn|vpn)/i;

	function svcGroup(name) {
		if (SVC_SYSTEM.test(name))
			return 'system';
		if (SVC_NET.test(name))
			return 'net';
		return 'apps';
	}

	function svcDesc(name) {
		return SVC_DESC[name] || 'Служба инициализации OpenWrt.';
	}

	function startupCards() {
		if (!document.body || document.body.getAttribute('data-page') !== 'admin-system-startup')
			return;

		var table = document.querySelector('#view table');
		if (!table || table.__kokaCards)
			return;

		var old = document.querySelector('#view .koka-svc-groups');
		if (old)
			old.parentNode.removeChild(old);

		var rows = [].slice.call(table.querySelectorAll('tr')).filter(function (tr) {
			return tr.querySelector('.cbi-section-actions') && tr.children.length >= 2;
		});
		if (!rows.length)
			return;

		table.__kokaCards = true;

		var GROUPS = {
			system: { title: 'Система', items: [] },
			net: { title: 'Сеть и VPN', items: [] },
			apps: { title: 'Приложения', items: [] }
		};

		rows.forEach(function (tr) {
			var cells = tr.children;
			var pri = (cells[0].textContent || '').trim();
			var name = (cells[1].textContent || '').trim();
			var actions = tr.querySelector('.cbi-section-actions');
			if (!name || !actions)
				return;

			var buttons = [].slice.call(actions.querySelectorAll('button'));
			var enableBtn = buttons.filter(function (b) {
				return /power|power-off/.test(b.getAttribute('data-koka-act') || '');
			})[0] || buttons[0];

			if (!enableBtn)
				return;

			var on = /power$/.test(enableBtn.getAttribute('data-koka-act') || '') ||
				enableBtn.classList.contains('cbi-button-positive');

			var card = E('article', {
				'class': 'koka-svc-card' + (on ? '' : ' is-off'),
				'data-name': name.toLowerCase(),
				'data-desc': svcDesc(name).toLowerCase(),
				'data-on': on ? '1' : '0'
			});

			var dot = E('span', { 'class': 'koka-svc-dot ' + (on ? 'on' : 'off') });
			var state = E('span', { 'class': 'koka-svc-state ' + (on ? 'on' : 'off') },
				on ? 'включён' : 'отключён');

			var head = E('div', { 'class': 'koka-svc-head' }, [
				dot,
				E('strong', { 'class': 'koka-svc-name', 'title': name }, name),
				E('span', { 'class': 'koka-svc-pri', 'title': 'Приоритет запуска' }, pri)
			]);

			var desc = E('p', { 'class': 'koka-svc-desc' }, svcDesc(name));

			/* Кнопка «Включено/Отключено» превращается в переключатель автозапуска. */
			enableBtn.classList.remove('koka-svc-btn');
			enableBtn.classList.add('koka-svc-switch');
			enableBtn.removeAttribute('data-koka-act');
			enableBtn.setAttribute('title', 'Автозапуск: ' + (on ? 'включён' : 'отключён'));

			enableBtn.addEventListener('click', function () {
				window.setTimeout(function () {
					var onNow = enableBtn.classList.contains('cbi-button-positive') ||
						/Включ|Enable/i.test(enableBtn.textContent || '');
					card.classList.toggle('is-off', !onNow);
					card.setAttribute('data-on', onNow ? '1' : '0');
					dot.className = 'koka-svc-dot ' + (onNow ? 'on' : 'off');
					state.className = 'koka-svc-state ' + (onNow ? 'on' : 'off');
					state.textContent = onNow ? 'включён' : 'отключён';
					enableBtn.setAttribute('title', 'Автозапуск: ' + (onNow ? 'включён' : 'отключён'));
					updateChips();
				}, 350);
			});

			var toggle = E('div', { 'class': 'koka-svc-toggle' }, [
				E('span', {}, 'Автозапуск'), enableBtn
			]);

			var acts = E('div', { 'class': 'koka-svc-actions' });
			buttons.forEach(function (b) {
				if (b !== enableBtn)
					acts.appendChild(b);
			});

			card.appendChild(head);
			card.appendChild(E('div', { 'class': 'koka-svc-statusrow' }, [ state ]));
			card.appendChild(desc);
			card.appendChild(E('div', { 'class': 'koka-svc-foot' }, [ toggle, acts ]));

			GROUPS[svcGroup(name)].items.push(card);
		});

		var wrap = E('div', { 'class': 'koka-svc-groups' });

		[ 'system', 'net', 'apps' ].forEach(function (key) {
			var g = GROUPS[key];
			if (!g.items.length)
				return;

			var grid = E('div', { 'class': 'koka-svc-grid' }, g.items);
			wrap.appendChild(E('section', { 'class': 'koka-svc-group' }, [
				E('h4', {}, [ E('span', {}, g.title), E('span', { 'class': 'koka-svc-count' }, String(g.items.length)) ]),
				grid
			]));
		});

		/* Фильтр по тексту + чипы состояния. */
		var filterInput = document.querySelector('#view .koka-filter-input');
		var stateFilter = 'all';
		var cards = [].slice.call(wrap.querySelectorAll('.koka-svc-card'));

		var empty = E('div', { 'class': 'koka-empty', 'hidden': true }, [
			E('span', { 'class': 'koka-empty-ico', 'aria-hidden': 'true' }),
			E('strong', {}, 'Ничего не найдено'),
			E('span', { 'class': 'koka-empty-text' }),
			E('button', {
				'type': 'button',
				'class': 'btn koka-empty-reset',
				'click': function () {
					if (filterInput)
						filterInput.value = '';
					stateFilter = 'all';
					updateChips();
					applyFilter();
					if (filterInput)
						filterInput.focus();
				}
			}, 'Сбросить фильтр')
		]);

		function applyFilter() {
			var q = filterInput ? (filterInput.value || '').trim().toLowerCase() : '';
			var visible = 0;

			cards.forEach(function (c) {
				var textOk = !q || (c.getAttribute('data-name') || '').indexOf(q) >= 0 ||
					(c.getAttribute('data-desc') || '').indexOf(q) >= 0;
				var stateOk = stateFilter === 'all' ||
					(stateFilter === 'on' && c.getAttribute('data-on') === '1') ||
					(stateFilter === 'off' && c.getAttribute('data-on') === '0');
				c.hidden = !(textOk && stateOk);
				if (!c.hidden)
					visible++;
			});

			[].slice.call(wrap.querySelectorAll('.koka-svc-group')).forEach(function (g) {
				var n = g.querySelectorAll('.koka-svc-card:not([hidden])').length;
				g.hidden = !n;
			});

			empty.hidden = visible > 0;
			empty.querySelector('.koka-empty-text').textContent = q
				? ('По запросу «' + q + '» ничего нет.')
				: 'В этой категории пока пусто.';
		}

		var chips = E('div', { 'class': 'koka-svc-chips' });

		function updateChips() {
			var onCount = cards.filter(function (c) { return c.getAttribute('data-on') === '1'; }).length;
			var offCount = cards.length - onCount;
			chips.textContent = '';
			[
				[ 'all', 'Все', cards.length ],
				[ 'on', 'Включены', onCount ],
				[ 'off', 'Отключены', offCount ]
			].forEach(function (row) {
				chips.appendChild(E('button', {
					'type': 'button',
					'class': 'koka-svc-chip' + (stateFilter === row[0] ? ' active' : ''),
					'click': function () {
						stateFilter = row[0];
						updateChips();
						applyFilter();
					}
				}, [ row[1] + ' ', E('span', {}, String(row[2])) ]));
			});
			applyFilter();
		}

		if (filterInput) {
			filterInput.placeholder = 'Поиск службы…';
			filterInput.addEventListener('input', applyFilter);
		}

		table.parentNode.insertBefore(chips, table);
		table.parentNode.insertBefore(wrap, table);
		table.parentNode.insertBefore(empty, table);
		table.style.display = 'none';

		updateChips();
	}

	/* Интерфейсы: карточки по категориям, действия переносятся вместе с обработчиками. */
	function interfacesCards() {
		if (!document.body || document.body.getAttribute('data-page') !== 'admin-network-network')
			return;

		var table = document.querySelector('#view table');
		if (!table || table.__kokaIfaceCards)
			return;

		var rows = [].slice.call(table.querySelectorAll('tr')).filter(function (tr) {
			return /^cbi-network-/.test(tr.id) && tr.querySelector('.cbi-section-actions');
		});
		if (!rows.length)
			return;

		table.__kokaIfaceCards = true;

		/* Старый табличный список прячем сразу — никакого «сначала таблица». */
		var loader = E('div', { 'class': 'koka-iface-loading' }, [
			E('span', { 'class': 'koka-spinner' }),
			E('span', {}, 'Собираю интерфейсы…')
		]);
		table.parentNode.insertBefore(loader, table);
		table.style.display = 'none';

		var old = document.querySelector('#view .koka-iface-groups');
		if (old)
			old.parentNode.removeChild(old);

		var GROUPS = {
			wan: { title: 'Интернет (WAN)', items: [] },
			lan: { title: 'Локальная сеть', items: [] },
			vpn: { title: 'VPN и туннели', items: [] },
			other: { title: 'Другие', items: [] }
		};
		var cards = [];

		rows.forEach(function (tr) {
			var name = tr.id.replace(/^cbi-network-/, '');
			var detailsCell = tr.children[1];
			var actions = tr.querySelector('.cbi-section-actions');
			if (!name || !detailsCell || !actions)
				return;

			var text = (detailsCell.textContent || '').replace(/\s+/g, ' ').trim();
			var proto = text.split(/Время работы/i)[0].replace(/^Протокол:\s*/i, '').trim();
			if (proto.length > 60)
				proto = proto.slice(0, 57) + '…';

			var up = /время работы|подключено|connected/i.test(text) && !/не подключено|disconnected|остановлен/i.test(text);
			var down = /не подключено|disconnected|остановлен/i.test(text);

			var img = tr.querySelector('.ifacebox-body img');
			var icon = E('span', { 'class': 'koka-iface-icon' },
				img ? E('img', { 'src': img.getAttribute('src'), 'alt': '' }) : null);

			/* Плашка состояния есть всегда: живой опрос обновит её,
			 * даже если в момент сборки карточка ещё не отдала статус. */
			var state = E('span', {
				'class': 'koka-iface-state ' + (up ? 'on' : 'off')
			}, up ? 'подключено' : (down ? 'отключено' : 'проверка…'));

			var headChildren = [
				icon,
				E('div', { 'class': 'koka-iface-title' }, [
					E('div', { 'class': 'koka-iface-name', 'title': name }, name),
					E('div', { 'class': 'koka-iface-sub' }, proto || 'интерфейс')
				]),
				state
			];

			var head = E('div', { 'class': 'koka-iface-head' }, headChildren);

			var details = E('div', { 'class': 'koka-iface-details' });
			var raw = (detailsCell.innerHTML || '')
				.replace(/<br\s*\/?>/gi, '\n')
				.replace(/<\/(div|p|li)>/gi, '\n');
			var tmp = document.createElement('div');
			tmp.innerHTML = raw;
			var lines = (tmp.textContent || '').split('\n').map(function (s) {
				return s.replace(/\s+/g, ' ').trim();
			}).filter(Boolean);

			var kv = E('div', { 'class': 'koka-iface-kv' });
			lines.forEach(function (line) {
				var p = line.indexOf(':');
				var key = p > 0 ? line.slice(0, p).trim() : '';
				var val = p > 0 ? line.slice(p + 1).trim() : line;

				if (/^протокол$/i.test(key))
					return;
				if (/undefined|null/i.test(val))
					val = '—';

				kv.appendChild(E('div', { 'class': 'koka-iface-kvrow' }, [
					E('span', { 'class': 'k' }, key),
					E('span', { 'class': 'v' }, val)
				]));
			});
			details.appendChild(kv);

			var acts = E('div', { 'class': 'koka-iface-actions' });
			/* Оригинальные кнопки LuCI должны остаться в строке таблицы:
			 * их обработчик iface_updown() ищет .reconnect/.down именно там.
			 * В карточку кладём клоны, которые вызывают оригинальный click(). */
			[].slice.call(actions.querySelectorAll('button, .btn, .cbi-button')).forEach(function (orig) {
				var b = orig.cloneNode(true);
				b.classList.add('koka-iface-act');
				b.removeAttribute('id');
				if (orig.disabled)
					b.disabled = true;
				b.setAttribute('type', 'button');
				b.addEventListener('click', function (ev) {
					ev.preventDefault();
					ev.stopPropagation();
					if (orig.disabled)
						return;
					orig.click();
					b.disabled = true;
					window.setTimeout(function () {
						b.disabled = !!orig.disabled;
					}, 4000);
				});
				acts.appendChild(b);
			});

			var live = E('div', { 'class': 'koka-iface-live idle' }, [
				E('span', { 'class': 'koka-iface-live-dot', 'aria-hidden': 'true' }),
				E('span', { 'class': 'koka-iface-live-rate rx' }, [
					E('i', { 'aria-hidden': 'true' }, '↓'),
					E('b', {}, '0 Б/с')
				]),
				E('span', { 'class': 'koka-iface-live-rate tx' }, [
					E('i', { 'aria-hidden': 'true' }, '↑'),
					E('b', {}, '0 Б/с')
				]),
				E('span', { 'class': 'koka-iface-live-note' }, 'ожидание'),
				sparkline()
			]);

			var card = E('article', {
				'class': 'koka-iface-card' + (down ? ' is-down' : ''),
				'data-name': name.toLowerCase(),
				'data-text': text.toLowerCase()
			}, [
				head,
				details,
				live,
				E('div', { 'class': 'koka-iface-foot' }, [ acts ])
			]);

			var cat = 'other';
			var hint = name + ' ' + proto;

			if (/(wg|awg|wireguard|amnezia|zerotier|tailscale|openvpn|warp|vpn|tun)/i.test(hint))
				cat = 'vpn';
			else if (/^(wan|wwan|wan6)/i.test(name) || /pppoe|dhcp.?client|modem|lte|5g/i.test(proto))
				cat = 'wan';
			else if (/^(lan|guest|iot)/i.test(name) || /мост|bridge|статич/i.test(proto))
				cat = 'lan';

			if (cat === 'vpn' && state)
				state.textContent = up ? 'туннель активен' : 'нет туннеля';

			GROUPS[cat].items.push(card);
			cards.push({ el: card, name: name, text: text.toLowerCase(), cat: cat });
		});

		var wrap = E('div', { 'class': 'koka-iface-groups' });

		[ 'wan', 'lan', 'vpn', 'other' ].forEach(function (key) {
			var g = GROUPS[key];
			if (!g.items.length)
				return;

			wrap.appendChild(E('section', {
				'class': 'koka-iface-group koka-cat-' + key + (g.items.length >= 3 ? ' koka-wide' : '')
			}, [
				E('h4', {}, [
					E('span', { 'class': 'koka-iface-cat-ico', 'aria-hidden': 'true' }),
					E('span', { 'class': 'koka-iface-cat-title' }, g.title),
					E('span', { 'class': 'koka-iface-count' }, String(g.items.length))
				]),
				E('div', { 'class': 'koka-iface-grid' }, g.items)
			]));
		});

		/* Категории + поиск + пустое состояние. */
		var catFilter = 'all';
		var chips = E('div', { 'class': 'koka-iface-chips' });

		var search = E('input', {
			'class': 'cbi-input-text koka-iface-search',
			'type': 'search',
			'placeholder': 'Поиск интерфейса…',
			'input': function () { applyFilter(); }
		});

		var empty = E('div', { 'class': 'koka-empty', 'hidden': true }, [
			E('span', { 'class': 'koka-empty-ico', 'aria-hidden': 'true' }),
			E('strong', {}, 'Ничего не найдено'),
			E('span', { 'class': 'koka-empty-text' }),
			E('button', {
				'type': 'button',
				'class': 'btn koka-empty-reset',
				'click': function () {
					search.value = '';
					catFilter = 'all';
					updateChips();
					applyFilter();
					search.focus();
				}
			}, 'Сбросить фильтр')
		]);

		function applyFilter() {
			var q = (search.value || '').trim().toLowerCase();
			var visible = 0;

			cards.forEach(function (c) {
				var textOk = !q || c.name.toLowerCase().indexOf(q) >= 0 ||
					(c.text || '').indexOf(q) >= 0;
				var catOk = catFilter === 'all' || c.cat === catFilter;
				c.el.hidden = !(textOk && catOk);
			});

			[].slice.call(wrap.querySelectorAll('.koka-iface-group')).forEach(function (g) {
				var n = g.querySelectorAll('.koka-iface-card:not([hidden])').length;
				g.hidden = !n;
				visible += n;
			});

			empty.hidden = visible > 0;
			empty.querySelector('.koka-empty-text').textContent = q
				? ('По запросу «' + q + '» ничего нет.')
				: 'В этой категории пока пусто.';
		}

		function updateChips() {
			var counts = { all: cards.length, wan: 0, lan: 0, vpn: 0, other: 0 };

			cards.forEach(function (c) { counts[c.cat] = (counts[c.cat] || 0) + 1; });

			chips.textContent = '';
			[
				[ 'all', 'Все', counts.all ],
				[ 'wan', 'WAN', counts.wan ],
				[ 'lan', 'LAN', counts.lan ],
				[ 'vpn', 'VPN', counts.vpn ],
				[ 'other', 'Другое', counts.other ]
			].forEach(function (row) {
				if (row[0] !== 'all' && !row[2])
					return;

				chips.appendChild(E('button', {
					'type': 'button',
					'class': 'koka-svc-chip' + (catFilter === row[0] ? ' active' : ''),
					'click': function () {
						catFilter = row[0];
						updateChips();
						applyFilter();
					}
				}, [ row[1] + ' ', E('span', {}, String(row[2])) ]));
			});
		}

		var toolbar = E('div', { 'class': 'koka-iface-toolbar' }, [ search ]);
		var page = E('div', { 'class': 'koka-iface-page' }, [ toolbar, chips, wrap, empty ]);
		updateChips();
		applyFilter();

		table.parentNode.insertBefore(page, table);
		table.style.display = 'none';

		if (loader.parentNode)
			loader.parentNode.removeChild(loader);

		/* Детектор может добавить радар позже — переносим его в карточку. */
		function moveRadar() {
			[].slice.call(table.querySelectorAll('.koka-detector-add')).forEach(function (btn) {
				if (btn.closest('.koka-iface-card'))
					return;

				var tr = btn.closest('tr');
				if (!tr)
					return;

				var name = tr.id.replace(/^cbi-network-/, '').toLowerCase();
				var card = null;

				[].slice.call(document.querySelectorAll('.koka-iface-card')).some(function (c) {
					if (c.getAttribute('data-name') === name) {
						card = c;
						return true;
					}
					return false;
				});

				if (!card)
					return;

				var acts = card.querySelector('.koka-iface-actions');
				if (!acts)
					return;

				if (acts.querySelector('.' + 'koka-detector-add')) {
					btn.parentNode && btn.parentNode.removeChild(btn);
					return;
				}

				btn.classList.add('koka-iface-act');
				acts.insertBefore(btn, acts.firstChild);
			});
		}

		moveRadar();
		/* Пусть детектор досыплет радары сразу, а не через 150 мс. */
		window.dispatchEvent(new Event('koka-ifaces-ready'));
		startIfaceLive();
		var tries = 0;
		var timer = window.setInterval(function () {
			moveRadar();
			if (++tries > 20)
				window.clearInterval(timer);
		}, 400);
	}

	/* ---------- живой трафик в карточках интерфейсов ---------- */
	var IFACE_STATS_CMD = 'for d in /sys/class/net/*; do n=${d##*/}; ' +
		'[ -r "$d/statistics/rx_bytes" ] && echo "$n $(cat "$d/statistics/rx_bytes") $(cat "$d/statistics/tx_bytes") ' +
		'$(cat "$d/statistics/rx_packets") $(cat "$d/statistics/tx_packets")"; done';
	var ifaceLiveTimer = null;
	var ifaceLivePrev = {};

	function fmtBytes(v) {
		var u = [ 'B', 'KB', 'MB', 'GB', 'TB', 'PB' ], i = 0;

		v = Math.max(0, v || 0);
		while (v >= 1024 && i < u.length - 1) {
			v /= 1024;
			i++;
		}

		return (i ? v.toFixed(2) : String(Math.round(v))) + ' ' + u[i];
	}

	function fmtRate(v) {
		v = Math.max(0, v || 0);
		if (v >= 1048576) return (v / 1048576).toFixed(1) + ' МиБ/с';
		if (v >= 1024) return Math.round(v / 1024) + ' КиБ/с';
		return Math.round(v) + ' Б/с';
	}

	function fmtDuration(sec) {
		sec = Math.max(0, sec || 0);

		var d = Math.floor(sec / 86400);
		var h = Math.floor(sec % 86400 / 3600);
		var m = Math.floor(sec % 3600 / 60);
		var s = Math.floor(sec % 60);
		var out = [];

		if (d) out.push(d + 'd');
		out.push(h + 'h');
		out.push(m + 'm');
		out.push(s + 's');

		return out.join(' ');
	}

	function parseIfaceStats(text) {
		var out = {};

		(text || '').split('\n').forEach(function (line) {
			var m = line.trim().split(/\s+/);
			if (m.length >= 3)
				out[m[0]] = {
					rx: parseInt(m[1], 10) || 0,
					tx: parseInt(m[2], 10) || 0,
					rxp: parseInt(m[3], 10) || 0,
					txp: parseInt(m[4], 10) || 0
				};
		});

		return out;
	}

	/* Мини-график: SVG-линия с заливкой вместо столбиков. */
	function sparkline() {
		var NS = 'http://www.w3.org/2000/svg';
		var host = E('span', { 'class': 'koka-iface-spark', 'aria-hidden': 'true' });
		var svg = document.createElementNS(NS, 'svg');
		var area = document.createElementNS(NS, 'path');
		var line = document.createElementNS(NS, 'path');

		svg.setAttribute('viewBox', '0 0 52 18');
		svg.setAttribute('preserveAspectRatio', 'none');
		area.setAttribute('class', 'area');
		line.setAttribute('class', 'line');
		svg.appendChild(area);
		svg.appendChild(line);
		host.appendChild(svg);

		return host;
	}

	function paintIfaceLive(card, meta, st, now) {
		var name = card.getAttribute('data-name');
		var live = card.querySelector('.koka-iface-live');
		if (!live)
			return;

		var up = meta.dev ? meta.up : !card.classList.contains('is-down');
		var prev = ifaceLivePrev[name];
		var rxRate = 0, txRate = 0;

		if (st) {
			if (prev && now > prev.t && now - prev.t < 12000) {
				var dt = (now - prev.t) / 1000;
				var drx = st.rx - prev.rx, dtx = st.tx - prev.tx;
				if (drx >= 0) rxRate = drx / dt;
				if (dtx >= 0) txRate = dtx / dt;
			}
			ifaceLivePrev[name] = { t: now, rx: st.rx, tx: st.tx };
		}
		else {
			delete ifaceLivePrev[name];
		}

		var rxEl = live.querySelector('.rx b'), txEl = live.querySelector('.tx b');
		var rxs = fmtRate(rxRate), txs = fmtRate(txRate);
		if (rxEl.textContent !== rxs) rxEl.textContent = rxs;
		if (txEl.textContent !== txs) txEl.textContent = txs;
		rxEl.title = (rxRate * 8 / 1e6).toFixed(2) + ' Мбит/с';
		txEl.title = (txRate * 8 / 1e6).toFixed(2) + ' Мбит/с';

		var flow = up && (rxRate + txRate) >= 512;
		live.classList.toggle('flow', flow);
		live.classList.toggle('idle', up && !flow);
		live.classList.toggle('down', !up);

		var note = live.querySelector('.koka-iface-live-note');
		var noteText = !meta.dev ? 'нет данных' : (!up ? 'нет связи' : (flow ? 'трафик идёт' : 'тишина'));
		if (note.textContent !== noteText) note.textContent = noteText;

		/* Мини-график за последние 12 замеров. */
		var hist = live.__kokaHist || (live.__kokaHist = []);
		hist.push(rxRate + txRate);
		if (hist.length > 12) hist.shift();

		var max = 1;
		hist.forEach(function (v) { if (v > max) max = v; });

		var spark = live.querySelector('.koka-iface-spark');
		var line = spark && spark.querySelector('.line');
		var area = spark && spark.querySelector('.area');

		if (line && area) {
			var pts = [];

			for (var i = 0; i < 12; i++) {
				var v = hist[hist.length - 12 + i] || 0;
				var x = (i * 52 / 11).toFixed(1);
				var y = (18 - Math.max(1, v / max * 15)).toFixed(1);
				pts.push(x + ' ' + y);
			}

			var d = 'M' + pts.join(' L');

			line.setAttribute('d', d);
			area.setAttribute('d', d + ' L52 18 L0 18 Z');
		}

		/* Плашка состояния: для туннелей формулировка другая. */
		var state = card.querySelector('.koka-iface-state');
		if (state && meta.dev) {
			var vpn = !!card.closest('.koka-cat-vpn');
			var label = up ? (vpn ? 'туннель активен' : 'подключено')
				: (vpn ? 'нет туннеля' : 'отключено');
			state.classList.toggle('on', up);
			state.classList.toggle('off', !up);
			if (state.textContent !== label) state.textContent = label;
		}

		/* Суммы RX/TX и время работы в деталях тоже обновляем. */
		if (st || meta.uptime != null) {
			[].slice.call(card.querySelectorAll('.koka-iface-kvrow')).forEach(function (row) {
				var k = row.querySelector('.k'), v = row.querySelector('.v');
				if (!k || !v)
					return;

				var key = k.textContent.trim();
				var text = null;

				if (st && /^(rx|received|получено)/i.test(key))
					text = fmtBytes(st.rx) + ' (' + st.rxp + ' пак.)';
				else if (st && /^(tx|transmitted|передано)/i.test(key))
					text = fmtBytes(st.tx) + ' (' + st.txp + ' пак.)';
				else if (meta.uptime != null && /время работы|uptime/i.test(key))
					text = fmtDuration(meta.uptime);

				if (text !== null && v.textContent !== text)
					v.textContent = text;
			});
		}

		card.classList.toggle('is-down', !!meta.dev && !up);
	}

	function ifaceLiveTick() {
		if (!document.body || document.body.getAttribute('data-page') !== 'admin-network-network' || document.hidden)
			return;

		Promise.all([
			L.require('network').then(function (network) {
				return network.getNetworks();
			}).catch(function () { return []; }),
			L.require('fs').then(function (fs) {
				return fs.exec('/bin/sh', [ '-c', IFACE_STATS_CMD ]);
			}).catch(function () { return null; })
		]).then(function (res) {
			var nets = res[0] || [];
			var stats = parseIfaceStats(res[1] && res[1].stdout);
			var now = Date.now();
			var info = {};

			nets.forEach(function (n) {
				var dev = n.getL3Device && n.getL3Device();
				info[n.getName()] = {
					up: !!(n.isUp && n.isUp()),
					uptime: n.getUptime ? n.getUptime() : null,
					dev: dev && dev.getName ? dev.getName() : null
				};
			});

			[].slice.call(document.querySelectorAll('.koka-iface-card')).forEach(function (card) {
				var name = card.getAttribute('data-name');
				var meta = info[name] || {};
				var st = stats[meta.dev] || stats[name] || null;
				paintIfaceLive(card, meta, st, now);
			});
		}).catch(function () {});
	}

	function startIfaceLive() {
		if (ifaceLiveTimer)
			return;
		ifaceLiveTick();
		ifaceLiveTimer = window.setInterval(ifaceLiveTick, 2500);
	}

	/* Единый современный заголовок страницы: иконка + название + описание. */
	function pageHeader() {
		if (!document.body || document.querySelector('.koka-page-head'))
			return;

		var h2 = document.querySelector('#view .cbi-map > h2') ||
			document.querySelector('#view > h2') ||
			document.querySelector('#view > div > h2');
		if (!h2)
			return;
		if (h2.closest('.koka-hero, .koka-svc-hero, .koka-wiz-hero, .koka-zm-off'))
			return;

		var title = (h2.textContent || '').trim();
		if (!title)
			return;

		var page = document.body.getAttribute('data-page') || '';
		var cat = 'system', ico = 'gear';

		if (/package/.test(page)) ico = 'box';
		else if (/startup/.test(page)) ico = 'power';
		else if (/system-admin/.test(page)) ico = 'user';
		else if (/crontab/.test(page)) ico = 'calendar';
		else if (/mount/.test(page)) ico = 'drive';
		else if (/network-wireless/.test(page)) { ico = 'wifi'; cat = 'network'; }
		else if (/network-firewall/.test(page)) { ico = 'shield'; cat = 'network'; }
		else if (/network-routes/.test(page)) { ico = 'route'; cat = 'network'; }
		else if (/network-dhcp/.test(page)) { ico = 'server'; cat = 'network'; }
		else if (/network/.test(page)) { ico = 'network'; cat = 'network'; }
		else if (/vpn/.test(page)) { ico = 'shield'; cat = 'vpn'; }
		else if (/services/.test(page)) { ico = 'service'; cat = 'services'; }
		else if (/status/.test(page)) { ico = 'chart'; cat = 'status'; }

		var descr = (h2.nextElementSibling && h2.nextElementSibling.classList.contains('cbi-map-descr'))
			? h2.nextElementSibling : null;

		var wrap = E('div', { 'class': 'koka-page-head', 'data-cat': cat });
		var icon = E('span', { 'class': 'koka-page-ico koka-page-ico-' + ico, 'aria-hidden': 'true' });
		var text = E('div', { 'class': 'koka-page-text' });

		h2.parentNode.insertBefore(wrap, h2);
		text.appendChild(h2);
		if (descr)
			text.appendChild(descr);

		wrap.appendChild(icon);
		wrap.appendChild(text);
	}

	/* ---------- Zapret Manager: левый сайдбар, избранное, поиск, ресурсы ---------- */

	var ZM_GROUPS = [
		{ id: 'bypass', title: 'Обход блокировок', items: ['strategy', 'zapret2', 'steer', 'forkozz'] },
		{ id: 'network', title: 'Сеть и DNS', items: ['hosts', 'adblock', 'dnsproxy', 'awg', 'tgproxy', 'mixomo', 'bytetube'] },
		{ id: 'system', title: 'Система', items: ['system', 'monitor', 'openwrt', 'terminal'] }
	];

	var ZM_INFO = {
		dashboard: ['Дашборд', 'Состояние компонентов и быстрые действия', 'gauge'],
		strategy: ['Zapret', 'Стратегии обхода блокировок', 'shield'],
		zapret2: ['Zapret2', 'Второй движок обхода', 'shield'],
		steer: ['Steer', 'Управление трафиком и маршрутами', 'route'],
		forkozz: ['Forkozz', 'Расширенные стратегии и правила', 'radar'],
		hosts: ['Хосты', 'Подмена и блокировка через hosts', 'server'],
		adblock: ['Блокировка рекламы', 'Реклама, трекеры и телеметрия', 'shield'],
		doh: ['DNS over HTTPS', 'Шифрованный DNS', 'globe'],
		dnsproxy: ['DNS-прокси', 'DoH/DoT, кэш и списки', 'globe'],
		awg: ['AmneziaWG', 'Туннели AmneziaWG', 'vpn'],
		tgproxy: ['TG WS Proxy', 'Прокси для Telegram', 'service'],
		mixomo: ['Mixomo', 'Туннели Mixomo', 'container'],
		bytetube: ['ByeTube', 'Ускорение и обход YouTube', 'play'],
		system: ['Система', 'Службы, обновления, обслуживание', 'gear'],
		monitor: ['Монитор ресурсов', 'CPU, память и нагрузка', 'chart'],
		openwrt: ['Настройка OpenWrt', 'Тонкая настройка роутера', 'box'],
		terminal: ['Терминал', 'Командная строка в браузере', 'edit']
	};

	/* Ключи health/dots из zapret-manager: health().dots.<key>. */
	var ZM_DOTS = {
		strategy: 'zapret', zapret2: 'zapret2', steer: 'steer', forkozz: 'forkop',
		hosts: 'hosts', adblock: 'adblock', awg: 'awg', tgproxy: 'tg',
		mixomo: 'mixomo', bytetube: 'bytetube', terminal: 'term'
	};

	/* Дополнительные слова для поиска (русские и латинские названия). */
	var ZM_ALIASES = {
		dashboard: 'обзор дашборд состояние главная',
		strategy: 'запрет zapret обход стратегии списки',
		zapret2: 'запрет2 zapret2 второй движок',
		steer: 'стир steer трафик маршруты',
		forkozz: 'форкозз forkozz netshift',
		hosts: 'хосты hosts домены адреса',
		adblock: 'реклама adblock блокировка трекеры',
		dnsproxy: 'днс прокси dns proxy doh dot',
		awg: 'амнезия amneziawg awg vpn туннели',
		tgproxy: 'телеграм telegram tg ws proxy прокси',
		mixomo: 'миксомо mixomo mihomo magitrickle',
		bytetube: 'байттьюб bytetube byedpi youtube ютуб',
		system: 'система обновления zram версии',
		monitor: 'монитор ресурсов monitor htop cpu процессы',
		openwrt: 'настройка openwrt сеть wifi время',
		terminal: 'терминал terminal консоль ssh'
	};

	var ZM_FAV_KEY = 'zapret-nav-favs';
	var ZM_FOLD_KEY = 'zapret-nav-folded';
	var ZM_DEFAULT_FAV = [ 'zapret2', 'awg', 'terminal' ];

	var zmFound = null;

	var zmnState = {
		zm: null, loading: false, busy: false, pulledAt: 0, pendingTries: 0,
		health: null, versions: null, sysInfo: null, board: null, upd: null
	};
	var zmnSrch = null;
	var zmnPullTimer = null;

	var ZMN_SVG = {
		search: '<svg viewBox="0 0 24 24"><circle cx="11" cy="11" r="6.7"/><path d="m16 16 4.3 4.3"/></svg>',
		star: '<svg viewBox="0 0 24 24"><path d="m12 3.4 2.7 5.4 6 .9-4.3 4.2 1 6-5.4-2.8L6.6 19.9l1-6L3.3 9.7l6-.9z"/></svg>',
		menu: '<svg viewBox="0 0 24 24"><path d="M4 7h16M4 12h16M4 17h16"/></svg>'
	};

	function zmSlug(href) {
		var clean = String(href || '').split('?')[0].split('#')[0].replace(/\/+$/, '');
		return clean.slice(clean.lastIndexOf('/') + 1);
	}

	function zmnOnPage() {
		var page = document.body ? (document.body.getAttribute('data-page') || '') : '';
		return page.indexOf('admin-services-zapret-manager') === 0;
	}

	function zmnSvg(name) {
		var s = E('span', { 'class': 'koka-zmn-svg', 'aria-hidden': 'true' });
		s.innerHTML = ZMN_SVG[name] || '';
		return s;
	}

	function zmnLsGet(k) {
		try { return window.localStorage.getItem(k); } catch (e) { return null; }
	}

	function zmnLsSet(k, v) {
		try {
			if (v == null) window.localStorage.removeItem(k);
			else window.localStorage.setItem(k, v);
		} catch (e) {}
	}

	function zmnFavGet() {
		var raw = zmnLsGet(ZM_FAV_KEY);
		if (raw == null) return ZM_DEFAULT_FAV.slice();
		try {
			var a = JSON.parse(raw);
			if (!Array.isArray(a)) return ZM_DEFAULT_FAV.slice();
			var out = [];
			a.forEach(function (id) {
				if (typeof id === 'string' && id !== 'dashboard' && ZM_INFO[id] && out.indexOf(id) < 0)
					out.push(id);
			});
			return out;
		} catch (e) {
			return ZM_DEFAULT_FAV.slice();
		}
	}

	function zmnFavSet(list) {
		zmnLsSet(ZM_FAV_KEY, JSON.stringify(list));
	}

	function zmnFavToggle(id) {
		if (!ZM_INFO[id] || id === 'dashboard') return;
		var fav = zmnFavGet(), i = fav.indexOf(id);
		if (i >= 0) fav.splice(i, 1); else fav.push(id);
		zmnFavSet(fav);
		zmnRender();
		window.setTimeout(function () {
			var b = document.querySelector('.koka-zmn-fav[data-id="' + id + '"]');
			if (b) { try { b.focus(); } catch (e) {} }
		}, 0);
	}

	function zmnFoldGet() {
		try {
			var o = JSON.parse(zmnLsGet(ZM_FOLD_KEY) || '{}');
			return o && typeof o === 'object' && !Array.isArray(o) ? o : {};
		} catch (e) {
			return {};
		}
	}

	function zmnFoldSet(o) {
		zmnLsSet(ZM_FOLD_KEY, JSON.stringify(o));
	}

	function zmnFoldToggle(gid) {
		var st = zmnFoldGet();
		if (st[gid]) delete st[gid]; else st[gid] = 1;
		zmnFoldSet(st);
		var group = document.querySelector('.koka-zmn-group[data-gid="' + gid + '"]');
		if (!group) return;
		var folded = group.classList.toggle('is-folded');
		var head = group.querySelector('.koka-zmn-gh');
		if (head) head.setAttribute('aria-expanded', folded ? 'false' : 'true');
	}

	function zmnNum(v) {
		if (typeof v === 'number' && isFinite(v)) return v;
		if (typeof v === 'string' && v.trim() !== '' && isFinite(Number(v))) return Number(v);
		return null;
	}

	function zmnSize(v) {
		var m = String(v == null ? '' : v).trim().match(/^([0-9]+(?:\.[0-9]+)?)\s*([KMGT]?)i?B?$/i);
		if (!m) return null;
		var n = parseFloat(m[1]);
		if (!isFinite(n)) return null;
		var mul = { '': 1, K: 1024, M: 1048576, G: 1073741824, T: 1099511627776 }[m[2].toUpperCase()] || 1;
		return n * mul;
	}

	function zmnFmt(bytes) {
		if (bytes == null || !isFinite(bytes) || bytes < 0) return '';
		var u = [ 'Б', 'КБ', 'МБ', 'ГБ', 'ТБ' ], i = 0, v = bytes;
		while (v >= 1024 && i < u.length - 1) { v /= 1024; i++; }
		return (i === 0 ? Math.round(v) : v >= 100 ? Math.round(v) : v.toFixed(1).replace(/\.0$/, '')) + ' ' + u[i];
	}

	function zmnPct(used, total) {
		if (used == null || total == null || !(total > 0)) return null;
		return Math.max(0, Math.min(100, Math.round(used / total * 100)));
	}

	/* Доступные обновления из versions(): { items: [{ name, installed, latest }] }.
	 * Неизвестные имена просто не привязываются к разделам. */
	function zmnVerRoute(name) {
		var n = String(name || '').toLowerCase().replace(/ё/g, 'е').trim();
		if (!n) return null;
		if (n.indexOf('zapret manager') >= 0) return 'system';
		if (/zapret\s*2/.test(n)) return 'zapret2';
		if (n.indexOf('zapret') >= 0) return 'strategy';
		if (n.indexOf('steer') >= 0) return 'steer';
		if (/mixomo|magi\s*trickle|magitrickle/.test(n)) return 'mixomo';
		if (/amnezia|awg/.test(n)) return 'awg';
		if (/byetube|byedpi/.test(n)) return 'bytetube';
		if (/tg\s*-?\s*ws|tgproxy|telegram/.test(n)) return 'tgproxy';
		if (/forkozz|netshift/.test(n)) return 'forkozz';
		if (/dns over https|\bdoh\b|dns-?прокси|dnsproxy/.test(n)) return 'dnsproxy';
		return null;
	}

	function zmnUpdates() {
		var out = { total: 0, byRoute: {}, list: [] };
		var v = zmnState.versions;
		var items = v && Array.isArray(v.items) ? v.items : [];
		items.forEach(function (it) {
			if (!it || typeof it !== 'object') return;
			var inst = it.installed == null ? '' : String(it.installed).trim();
			var lat = it.latest == null ? '' : String(it.latest).trim();
			if (!inst || !lat || inst === lat) return;
			var id = zmnVerRoute(it.name);
			if (!id) return;
			var rec = { id: id, name: String(it.name || id), installed: inst, latest: lat };
			out.list.push(rec);
			if (!out.byRoute[id]) out.byRoute[id] = rec;
			out.total++;
		});
		return out;
	}

	function zmnPanelUpd() {
		var u = zmnState.upd;
		if (!u || typeof u !== 'object' || u.error) return null;
		var cur = u.current == null ? '' : String(u.current).trim();
		var lat = u.latest == null ? '' : String(u.latest).trim();
		if (!cur || !lat || cur === lat || u.newer === false) return null;
		return { current: cur, latest: lat };
	}

	function zmnDot(id) {
		var key = ZM_DOTS[id];
		if (!key) return null;
		var h = zmnState.health;
		if (!h || typeof h !== 'object') return null;
		var v = null;
		if (h.dots && typeof h.dots === 'object' && typeof h.dots[key] === 'number') v = h.dots[key];
		else if (typeof h[key] === 'number') v = h[key];
		return v;
	}

	function zmnDotClass(v) {
		return v === 1 ? 'is-on' : v ? 'is-warn' : 'is-off';
	}

	function zmnDotTitle(v) {
		return v === 1 ? 'Работает' : v === 2 ? 'Остановлен' : v ? 'Требует внимания' : 'Не установлен или выключен';
	}

	function zmnLinkTitle(id, updates) {
		var info = ZM_INFO[id] || [ id, '', 'service' ];
		var t = info[0] + ' — ' + info[1];
		var d = zmnDot(id);
		if (d != null) t += '\nСтатус: ' + zmnDotTitle(d);
		var u = updates && updates.byRoute[id];
		if (u) t += '\nДоступно обновление: ' + u.latest + ' (установлено ' + u.installed + ')';
		return t;
	}

	function zmnRightFill(box, id, updates) {
		box.textContent = '';
		var d = zmnDot(id);
		if (d != null)
			box.appendChild(E('span', { 'class': 'koka-zmn-dot ' + zmnDotClass(d), 'title': zmnDotTitle(d), 'aria-label': 'Статус: ' + zmnDotTitle(d) }));
		var u = updates && updates.byRoute[id];
		if (u)
			box.appendChild(E('span', { 'class': 'koka-zmn-upd', 'title': 'Доступно обновление: ' + u.latest, 'aria-hidden': 'true' }, '↑'));
	}

	function zmnGroupIds(gid) {
		if (gid === 'fav')
			return zmnFavGet().filter(function (id) { return zmFound && zmFound[id] && ZM_INFO[id] && id !== 'dashboard'; });
		var g = null;
		ZM_GROUPS.forEach(function (x) { if (x.id === gid) g = x; });
		if (!g) return [];
		return g.items.filter(function (id) { return zmFound && zmFound[id] && ZM_INFO[id]; });
	}

	function zmnGroupSummary(ids, updates) {
		var active = 0, dots = 0, upd = 0;
		ids.forEach(function (id) {
			var d = zmnDot(id);
			if (d != null) { dots++; if (d === 1) active++; }
			if (updates.byRoute[id]) upd++;
		});
		return {
			updCount: upd,
			countText: dots > 0 ? active + '/' + dots : String(ids.length),
			countTitle: dots > 0 ? 'Работают ' + active + ' из ' + dots : 'Разделов: ' + ids.length
		};
	}

	function zmnItem(id, current, updates, favs) {
		var info = ZM_INFO[id] || [ id, '', 'service' ];
		var href = (zmFound && zmFound[id]) || '#';
		var isFav = favs.indexOf(id) >= 0;
		var right = E('span', { 'class': 'koka-zmn-right' });
		zmnRightFill(right, id, updates);
		var link = E('a', {
			'class': 'koka-zmn-link',
			'href': href,
			'title': zmnLinkTitle(id, updates),
			'aria-current': id === current ? 'page' : null,
			'click': function () {
				if (window.matchMedia && window.matchMedia('(max-width: 1180px)').matches) {
					var nav = document.querySelector('.koka-zmn');
					if (nav) nav.classList.remove('is-mob-open');
					var burger = document.querySelector('.koka-zmn-burger');
					if (burger) burger.setAttribute('aria-expanded', 'false');
				}
			}
		}, [
			E('span', { 'class': 'koka-zmn-ico koka-zm-ico-' + info[2], 'aria-hidden': 'true' }),
			E('span', { 'class': 'koka-zmn-t' }, [ E('span', { 'class': 'koka-zmn-name' }, info[0]) ]),
			right
		]);
		var favBtn = E('button', {
			'type': 'button',
			'class': 'koka-zmn-fav' + (isFav ? ' is-on' : ''),
			'data-id': id,
			'aria-pressed': isFav ? 'true' : 'false',
			'title': isFav ? 'Убрать из избранного' : 'В избранное',
			'aria-label': (isFav ? 'Убрать ' : 'Добавить ') + info[0] + (isFav ? ' из избранного' : ' в избранное'),
			'click': function (ev) {
				if (ev) { ev.preventDefault(); ev.stopPropagation(); }
				zmnFavToggle(id);
			}
		}, [ zmnSvg('star') ]);
		return E('div', { 'class': 'koka-zmn-item' + (id === current ? ' is-current' : ''), 'data-id': id }, [ link, favBtn ]);
	}

	function zmnGroupNode(g, ids, current, updates, favs, folded) {
		var isFavGroup = g.id === 'fav';
		var isFolded = !!folded[g.id];
		var sum = zmnGroupSummary(ids, updates);
		var headKids = [
			E('span', { 'class': 'koka-zmn-gchev', 'aria-hidden': 'true' }),
			E('span', { 'class': 'koka-zmn-gt' }, g.title),
			E('span', { 'class': 'koka-zmn-gn', 'title': sum.countTitle }, sum.countText)
		];
		if (sum.updCount > 0)
			headKids.push(E('span', { 'class': 'koka-zmn-gupd', 'title': 'Доступно обновлений: ' + sum.updCount, 'aria-label': 'Доступно обновлений: ' + sum.updCount }, String(sum.updCount)));
		var head = E('button', {
			'type': 'button',
			'class': 'koka-zmn-gh',
			'aria-expanded': isFolded ? 'false' : 'true',
			'aria-controls': 'koka-zmn-g-' + g.id,
			'click': function () { zmnFoldToggle(g.id); }
		}, headKids);
		var box = E('div', { 'class': 'koka-zmn-items', 'id': 'koka-zmn-g-' + g.id });
		if (!ids.length) {
			if (isFavGroup)
				box.appendChild(E('div', { 'class': 'koka-zmn-empty' }, 'Нажмите ☆ у раздела, чтобы закрепить его здесь'));
		} else {
			ids.forEach(function (id) { box.appendChild(zmnItem(id, current, updates, favs)); });
		}
		return E('section', {
			'class': 'koka-zmn-group' + (isFolded ? ' is-folded' : '') + (isFavGroup ? ' is-fav' : ''),
			'data-gid': g.id,
			'data-cat': g.id
		}, [ head, box ]);
	}

	function zmnResources() {
		var sys = zmnState.sysInfo || {}, board = zmnState.board || {}, mem = board.memory || {};
		var out = {};
		var t = parseFloat(sys.cpu_temp);
		if (isFinite(t)) out.temp = t;
		if (Array.isArray(board.load) && board.load.length) {
			var l = Number(board.load[0]);
			if (isFinite(l) && l >= 0) {
				if (l > 100) l = l / 65536;
				out.load = l;
			}
		}
		var total = zmnNum(mem.total), avail = zmnNum(mem.available);
		if (avail == null) avail = (zmnNum(mem.free) || 0) + (zmnNum(mem.buffered) || 0) + (zmnNum(mem.cached) || 0);
		if (total > 0) {
			out.ramUsed = total - avail; out.ramTotal = total;
			out.ramPct = zmnPct(out.ramUsed, total);
		}
		var ru = zmnSize(sys.root_used), rt = zmnSize(sys.root_total);
		if (!(rt > 0)) {
			var rf = zmnSize(sys.root_free);
			if (ru != null && rf != null) rt = ru + rf;
		}
		if (ru != null && rt > 0) {
			out.flashUsed = ru; out.flashTotal = rt;
			out.flashPct = zmnPct(ru, rt);
		}
		return out;
	}

	function zmnChip(key, val, title, href, cls) {
		var attrs = { 'class': 'koka-zmn-chip' + (href ? ' koka-zmn-chip-link' : '') + (cls ? ' ' + cls : ''), 'title': title };
		if (href) attrs.href = href;
		return E(href ? 'a' : 'span', attrs, [ E('span', { 'class': 'koka-zmn-chip-k' }, key), E('b', {}, val) ]);
	}

	function zmnResFill(box) {
		if (!box) return;
		box.textContent = '';
		var res = zmnResources(), upd = zmnUpdates(), panel = zmnPanelUpd();
		var links = zmFound || {};
		var mon = links['monitor'] || '';
		var made = 0;
		if (res.temp != null || res.load != null) {
			var v = res.temp != null ? (Math.round(res.temp * 10) / 10) + '°' : res.load.toFixed(2);
			var tt = [];
			if (res.temp != null) tt.push('Температура процессора: ' + res.temp + ' °C');
			if (res.load != null) tt.push('Средняя нагрузка: ' + res.load.toFixed(2));
			if (mon) tt.push('Нажмите — откроется «Монитор ресурсов»');
			box.appendChild(zmnChip('CPU', v, tt.join(' · '), mon));
			made++;
		}
		if (res.ramPct != null) {
			var rt2 = 'ОЗУ: ' + zmnFmt(res.ramUsed) + ' из ' + zmnFmt(res.ramTotal) + ' (' + res.ramPct + '%)' + (mon ? ' · Нажмите — «Монитор ресурсов»' : '');
			box.appendChild(zmnChip('ОЗУ', res.ramPct + '%', rt2, mon, res.ramPct >= 85 ? 'is-bad' : res.ramPct >= 65 ? 'is-warn' : ''));
			made++;
		}
		if (res.flashPct != null) {
			var ft = 'Флеш: ' + zmnFmt(res.flashUsed) + ' из ' + zmnFmt(res.flashTotal) + ' (' + res.flashPct + '%)' + (mon ? ' · Нажмите — «Монитор ресурсов»' : '');
			box.appendChild(zmnChip('Флеш', res.flashPct + '%', ft, mon, res.flashPct >= 85 ? 'is-bad' : res.flashPct >= 70 ? 'is-warn' : ''));
			made++;
		}
		if (!made)
			box.appendChild(E('span', { 'class': 'koka-zmn-chip is-muted', 'title': 'Данные о ресурсах роутера пока недоступны' }, 'Ресурсы —'));
		if (panel)
			box.appendChild(E('a', {
				'class': 'koka-zmn-chip koka-zmn-updchip koka-zmn-chip-link',
				'href': links['dashboard'] || '#',
				'title': 'Доступна новая версия панели ' + panel.latest + ' (установлена ' + panel.current + '). Нажмите, чтобы открыть дашборд'
			}, '↑ Панель ' + panel.latest));
		if (upd.total > 0) {
			var ut = upd.list.map(function (u) { return u.name + ' → ' + u.latest; }).join('; ');
			box.appendChild(E('a', {
				'class': 'koka-zmn-chip koka-zmn-updchip koka-zmn-chip-link',
				'href': links['system'] || links['dashboard'] || '#',
				'title': 'Доступны обновления: ' + ut + '. Нажмите — откроется «Система → Поиск новых версий»'
			}, '↑ Обновлений: ' + upd.total));
		}
		if (!panel && !upd.total && zmnState.versions && Array.isArray(zmnState.versions.items) && zmnState.versions.items.length)
			box.appendChild(E('span', { 'class': 'koka-zmn-chip is-muted', 'title': 'Новых версий панели и компонентов нет' }, 'Всё актуально'));
	}

	function zmnNavItemCount(found) {
		var n = 0;
		ZM_GROUPS.forEach(function (g) {
			g.items.forEach(function (id) { if (found && found[id] && ZM_INFO[id]) n++; });
		});
		return n;
	}

	function zmnBuild(current, found) {
		var favs = zmnFavGet(), folded = zmnFoldGet(), updates = zmnUpdates();
		var isMac = /Mac|iPhone|iPad|iPod/i.test((navigator && (navigator.platform || navigator.userAgent)) || '');
		var nav = E('nav', { 'class': 'koka-zmn', 'data-cur': current, 'aria-label': 'Разделы Zapret Manager' });

		nav.appendChild(E('div', { 'class': 'koka-zmn-top' }, [
			E('a', { 'class': 'koka-zmn-brand', 'href': found['dashboard'] || '#', 'title': 'Zapret Manager — открыть дашборд' }, [
				E('span', { 'class': 'koka-zmn-logo', 'aria-hidden': 'true' }),
				E('span', { 'class': 'koka-zmn-brand-t' }, [ E('b', {}, 'Zapret Manager'), E('small', {}, 'Koka edition') ])
			])
		]));

		nav.appendChild(E('button', {
			'type': 'button',
			'class': 'koka-zmn-searchbtn',
			'title': 'Поиск по разделам (' + (isMac ? '⌘K' : 'Ctrl+K') + ')',
			'aria-label': 'Поиск по разделам Zapret Manager',
			'click': function () { zmnSearchOpen(); }
		}, [ zmnSvg('search'), E('span', { 'class': 'koka-zmn-searchbtn-t' }, 'Поиск по разделам'), E('kbd', {}, isMac ? '⌘ K' : 'Ctrl K') ]));

		var res = E('div', { 'class': 'koka-zmn-res', 'aria-label': 'Ресурсы роутера' });
		zmnResFill(res);
		nav.appendChild(res);

		var burger = E('button', {
			'type': 'button',
			'class': 'koka-zmn-burger',
			'aria-expanded': 'false',
			'aria-controls': 'koka-zmn-body',
			'click': function () {
				var open = nav.classList.toggle('is-mob-open');
				burger.setAttribute('aria-expanded', open ? 'true' : 'false');
			}
		}, [ zmnSvg('menu'), E('span', { 'class': 'koka-zmn-burger-t' }, 'Разделы'), E('span', { 'class': 'koka-zmn-burger-n' }, String(zmnNavItemCount(found))) ]);
		nav.appendChild(burger);

		var body = E('div', { 'class': 'koka-zmn-body', 'id': 'koka-zmn-body' });
		var favIds = favs.filter(function (id) { return found[id] && ZM_INFO[id] && id !== 'dashboard'; });
		body.appendChild(zmnGroupNode({ id: 'fav', title: 'Избранное' }, favIds, current, updates, favs, folded));
		ZM_GROUPS.forEach(function (g) {
			var ids = g.items.filter(function (id) { return found[id] && ZM_INFO[id]; });
			if (!ids.length) return;
			body.appendChild(zmnGroupNode(g, ids, current, updates, favs, folded));
		});
		nav.appendChild(body);
		return nav;
	}

	/* Обновляет динамические части сайдбара (статусы, счётчики, ресурсы, бейджи)
	 * без пересборки DOM — фокус и прокрутка не теряются. */
	function zmnRefreshSidebarData() {
		var nav = document.querySelector('.koka-zmn');
		if (!nav || zmFound == null) return;
		var updates = zmnUpdates();
		$$('.koka-zmn-item', nav).forEach(function (item) {
			var id = item.getAttribute('data-id');
			if (!id || !ZM_INFO[id]) return;
			var right = item.querySelector('.koka-zmn-right');
			if (right) zmnRightFill(right, id, updates);
			var link = item.querySelector('.koka-zmn-link');
			if (link) link.title = zmnLinkTitle(id, updates);
		});
		$$('.koka-zmn-group', nav).forEach(function (group) {
			var gid = group.getAttribute('data-gid');
			if (!gid) return;
			var ids = zmnGroupIds(gid);
			var sum = zmnGroupSummary(ids, updates);
			var gn = group.querySelector('.koka-zmn-gn');
			if (gn) { gn.textContent = sum.countText; gn.title = sum.countTitle; }
			var up = group.querySelector('.koka-zmn-gupd');
			if (sum.updCount > 0) {
				if (!up) {
					up = E('span', { 'class': 'koka-zmn-gupd' }, String(sum.updCount));
					var head = group.querySelector('.koka-zmn-gh');
					if (head) head.appendChild(up);
				} else {
					up.textContent = String(sum.updCount);
				}
				up.title = 'Доступно обновлений: ' + sum.updCount;
				up.setAttribute('aria-label', up.title);
			} else if (up) {
				up.remove();
			}
		});
		zmnResFill(nav.querySelector('.koka-zmn-res'));
		var emptyFav = nav.querySelector('.koka-zmn-group[data-gid="fav"] .koka-zmn-items');
		if (emptyFav && zmnGroupIds('fav').length === 0 && !emptyFav.querySelector('.koka-zmn-empty'))
			emptyFav.appendChild(E('div', { 'class': 'koka-zmn-empty' }, 'Нажмите ☆ у раздела, чтобы закрепить его здесь'));
		zmnUpdateSearchIfOpen();
	}

	function zmnPull(force) {
		if (!zmnOnPage()) return;
		if (!force && Date.now() - zmnState.pulledAt < 15000) return;
		if (zmnState.busy) return;
		var zm = zmnState.zm;
		if (!zm) {
			if (zmnState.loading) return;
			if (!window.L || !L.require) return;
			zmnState.loading = true;
			L.require('zapret-manager.common').then(function (mod) {
				zmnState.zm = mod;
				zmnState.loading = false;
				zmnState.pulledAt = 0;
				zmnPull(true);
			}).catch(function () { zmnState.loading = false; });
			return;
		}
		zmnState.busy = true;
		zmnState.pulledAt = Date.now();
		function safe(fn, args) {
			try {
				if (typeof fn !== 'function') return Promise.resolve(null);
				return Promise.resolve(fn.apply(zm, args || [])).catch(function () { return null; });
			} catch (e) { return Promise.resolve(null); }
		}
		Promise.all([
			safe(zm.health), safe(zm.versions, [ '' ]), safe(zm.systemInfo), safe(zm.boardInfo), safe(zm.zmUpdateStatus)
		]).then(function (r) {
			function okv(x) { return x && typeof x === 'object' && !x.error ? x : null; }
			if (okv(r[0])) zmnState.health = r[0];
			if (okv(r[1])) zmnState.versions = r[1];
			if (okv(r[2])) zmnState.sysInfo = r[2];
			if (okv(r[3])) zmnState.board = r[3];
			if (okv(r[4])) zmnState.upd = r[4];
			zmnState.busy = false;
			zmnRefreshSidebarData();
			/* versions() мог запустить фоновую проверку (pending) — заглянем ещё раз. */
			if (zmnState.versions && zmnState.versions.pending) {
				if (zmnState.pendingTries < 6) {
					zmnState.pendingTries++;
					window.setTimeout(function () { zmnPull(true); }, 4500);
				}
			} else {
				zmnState.pendingTries = 0;
			}
		}).catch(function () { zmnState.busy = false; });
	}

	function zmnPullSoon() {
		if (zmnPullTimer) return;
		zmnPullTimer = window.setTimeout(function () { zmnPullTimer = null; zmnPull(true); }, 500);
	}

	/* ---------- Ctrl+K: быстрый переход по разделам Zapret Manager ---------- */

	function zmnSearchItems() {
		var found = zmFound || {}, out = [];
		if (found['dashboard'] && ZM_INFO.dashboard)
			out.push({ id: 'dashboard', title: ZM_INFO.dashboard[0], desc: ZM_INFO.dashboard[1], href: found['dashboard'], group: 'Обзор', gid: 'dashboard', cat: 'fav' });
		ZM_GROUPS.forEach(function (g) {
			g.items.forEach(function (id) {
				if (!found[id] || !ZM_INFO[id]) return;
				out.push({ id: id, title: ZM_INFO[id][0], desc: ZM_INFO[id][1], href: found[id], group: g.title, gid: g.id, cat: g.id });
			});
		});
		return out;
	}

	function zmnSearchMatch(q) {
		var items = zmnSearchItems();
		var toks = String(q == null ? '' : q).toLowerCase().replace(/ё/g, 'е').trim().split(/\s+/).filter(Boolean);
		if (!toks.length) return items;
		var scored = [];
		items.forEach(function (it) {
			var title = it.title.toLowerCase().replace(/ё/g, 'е');
			var hay = (title + ' ' + it.desc + ' ' + it.group + ' ' + (ZM_ALIASES[it.id] || '') + ' ' + it.id).toLowerCase().replace(/ё/g, 'е');
			var score = 0, ok = true;
			toks.forEach(function (tok) {
				var p = hay.indexOf(tok);
				if (p < 0) { ok = false; return; }
				score += title.indexOf(tok) === 0 ? 0 : p < 24 ? 1 : 2;
			});
			if (ok) scored.push({ it: it, score: score });
		});
		scored.sort(function (a, b) { return a.score - b.score; });
		return scored.map(function (x) { return x.it; });
	}

	function zmnSearchBuild() {
		if (zmnSrch || !document.body) return;
		var overlay = E('div', { 'class': 'koka-zmn-search', 'hidden': '', 'role': 'dialog', 'aria-modal': 'true', 'aria-label': 'Поиск по разделам Zapret Manager' });
		var input = E('input', {
			'type': 'text', 'class': 'koka-zmn-search-input',
			'placeholder': 'Поиск раздела: Zapret2, AmneziaWG, DNS…',
			'aria-label': 'Поиск по разделам Zapret Manager',
			'autocomplete': 'off', 'autocapitalize': 'off', 'spellcheck': 'false',
			'role': 'combobox', 'aria-controls': 'koka-zmn-search-list', 'aria-expanded': 'true'
		});
		var list = E('div', { 'class': 'koka-zmn-search-list', 'id': 'koka-zmn-search-list', 'role': 'listbox', 'aria-label': 'Разделы Zapret Manager' });
		var note = E('div', { 'class': 'koka-zmn-search-note' });
		var box = E('div', { 'class': 'koka-zmn-search-box' }, [
			E('div', { 'class': 'koka-zmn-search-row' }, [ zmnSvg('search'), input, E('kbd', { 'class': 'koka-zmn-search-esc' }, 'Esc') ]),
			list, note
		]);
		overlay.appendChild(box);
		overlay.addEventListener('mousedown', function (ev) { if (ev.target === overlay) zmnSearchClose(); });
		input.addEventListener('input', function () { zmnSearchDraw(input.value); });
		input.addEventListener('keydown', function (ev) {
			var s = zmnSrch;
			if (!s) return;
			if (ev.key === 'ArrowDown') { ev.preventDefault(); zmnSearchHi(s.active + 1); }
			else if (ev.key === 'ArrowUp') { ev.preventDefault(); zmnSearchHi(s.active - 1); }
			else if (ev.key === 'Home' && !ev.ctrlKey) { ev.preventDefault(); zmnSearchHi(0); }
			else if (ev.key === 'End' && !ev.ctrlKey) { ev.preventDefault(); zmnSearchHi(s.results.length - 1); }
			else if (ev.key === 'Enter') { ev.preventDefault(); zmnSearchPick(); }
			else if (ev.key === 'Escape') { ev.preventDefault(); ev.stopPropagation(); zmnSearchClose(); }
			else if (ev.key === 'Tab') { ev.preventDefault(); }
		});
		document.body.appendChild(overlay);
		zmnSrch = { overlay: overlay, input: input, list: list, note: note, results: [], active: -1, opener: null };
	}

	function zmnSearchDraw(q) {
		var s = zmnSrch;
		if (!s) return;
		var query = String(q == null ? '' : q);
		var results = zmnSearchMatch(query);
		var updates = zmnUpdates();
		s.results = results;
		s.active = results.length ? 0 : -1;
		s.list.textContent = '';
		if (!results.length) {
			s.list.appendChild(E('div', { 'class': 'koka-zmn-search-empty' }, 'Раздел не найден. Попробуйте «zapret», «dns», «терминал» или «AmneziaWG».'));
		} else {
			results.forEach(function (it, idx) {
				var right = E('span', { 'class': 'koka-zmn-right' });
				zmnRightFill(right, it.id, updates);
				var ico = (ZM_INFO[it.id] || [])[2] || 'service';
				var a = E('a', {
					'class': 'koka-zmn-sitem' + (idx === s.active ? ' is-active' : ''),
					'data-cat': it.gid === 'dashboard' ? 'fav' : it.cat,
					'href': it.href,
					'role': 'option',
					'id': 'koka-zmn-so-' + idx,
					'data-idx': String(idx),
					'aria-selected': idx === s.active ? 'true' : 'false'
				}, [
					E('span', { 'class': 'koka-zmn-ico koka-zm-ico-' + ico, 'aria-hidden': 'true' }),
					E('span', { 'class': 'koka-zmn-sitem-t' }, [
						E('span', { 'class': 'koka-zmn-sitem-name' }, it.title),
						E('span', { 'class': 'koka-zmn-sitem-meta' }, it.group + ' · ' + it.desc)
					]),
					right
				]);
				a.addEventListener('click', function () { zmnSearchClose(false); });
				a.addEventListener('pointermove', function () { if (s.active !== idx) zmnSearchHi(idx); });
				s.list.appendChild(a);
			});
		}
		s.note.textContent = results.length
			? (query.trim() ? 'Найдено разделов: ' + results.length + ' · ↑↓ выбрать · Enter открыть · Esc закрыть' : 'Все разделы · ↑↓ выбрать · Enter открыть · Esc закрыть')
			: 'Esc — закрыть';
		if (s.active >= 0) s.input.setAttribute('aria-activedescendant', 'koka-zmn-so-0');
		else s.input.removeAttribute('aria-activedescendant');
	}

	function zmnSearchHi(idx) {
		var s = zmnSrch;
		if (!s || !s.results.length) return;
		var n = s.results.length;
		idx = ((idx % n) + n) % n;
		if (s.active === idx) return;
		s.active = idx;
		[].forEach.call(s.list.children, function (el) {
			if (!el.getAttribute || el.getAttribute('data-idx') == null) return;
			var on = Number(el.getAttribute('data-idx')) === idx;
			el.classList.toggle('is-active', on);
			el.setAttribute('aria-selected', on ? 'true' : 'false');
			if (on) { try { el.scrollIntoView({ block: 'nearest' }); } catch (e) {} }
		});
		s.input.setAttribute('aria-activedescendant', 'koka-zmn-so-' + idx);
	}

	function zmnGo(href) {
		if (!href || href === '#') return;
		var a = document.createElement('a');
		a.href = href;
		a.style.display = 'none';
		document.body.appendChild(a);
		try { a.click(); } catch (e) {}
		if (a.parentNode) a.parentNode.removeChild(a);
	}

	function zmnSearchPick() {
		var s = zmnSrch;
		if (!s || s.active < 0) return;
		var a = s.list.querySelector('[data-idx="' + s.active + '"]');
		if (!a) return;
		var href = a.getAttribute('href');
		zmnSearchClose(false);
		zmnGo(href);
	}

	function zmnSearchClose(restoreFocus) {
		var s = zmnSrch;
		if (!s || s.overlay.hidden) return;
		s.overlay.hidden = true;
		document.body.classList.remove('koka-zmn-search-open');
		if (restoreFocus !== false && s.opener && document.body.contains(s.opener)) {
			try { s.opener.focus(); } catch (e) {}
		}
		s.opener = null;
	}

	function zmnSearchOpen() {
		if (!zmnOnPage()) return;
		if (!zmnSrch) zmnSearchBuild();
		if (!zmnSrch) return;
		zmnSrch.opener = document.activeElement;
		zmnSrch.overlay.hidden = false;
		document.body.classList.add('koka-zmn-search-open');
		zmnSrch.input.value = '';
		try { zmnSrch.input.focus(); } catch (e) {}
		zmnSearchDraw('');
	}

	function zmnUpdateSearchIfOpen() {
		if (!zmnSrch || zmnSrch.overlay.hidden) return;
		var cur = zmnSrch.active, q = zmnSrch.input.value;
		zmnSearchDraw(q);
		if (cur > 0 && cur < zmnSrch.results.length) zmnSearchHi(cur);
	}

	/* ---------- Кликабельные строки компонентов и версий на дашборде ---------- */

	function zmnCompRoute(l) {
		if (/^zapret\s*2\b/.test(l)) return 'zapret2';
		if (/^zapret\b/.test(l)) return 'strategy';
		if (/^steer\b/.test(l)) return 'steer';
		if (/^forkozz\b/.test(l)) return 'forkozz';
		if (/byetube/.test(l)) return 'bytetube';
		if (/^tg\s+ws|^tg\s+proxy|telegram/.test(l)) return 'tgproxy';
		if (/^mixomo|^mihomo|magitrickle/.test(l)) return 'mixomo';
		if (/^podkapot|^podkop/.test(l)) return 'podkoplite';
		if (/^amnezia|^awg\b/.test(l)) return 'awg';
		if (/dns over https|^doh\b/.test(l)) return 'doh';
		if (/^hosts\b|домены в hosts|^хосты/.test(l)) return 'hosts';
		if (/блокировка рекламы|^adblock/.test(l)) return 'adblock';
		if (/^терминал|^terminal/.test(l)) return 'terminal';
		if (/^htop\b/.test(l)) return 'monitor';
		return null;
	}

	function zmnRowHref(cardTitle, label) {
		var t = String(cardTitle || '').trim().toLowerCase();
		var l = String(label || '').trim().toLowerCase().replace(/ё/g, 'е');
		if (!l || !zmFound) return null;
		var id = null;
		if (t === 'версии') id = zmnVerRoute(l);
		else if (t === 'компоненты') id = zmnCompRoute(l);
		if (!id) return null;
		if (id === 'doh') return zmFound['dnsproxy'] || zmFound['doh'] || null;
		if (id === 'dnsproxy') return zmFound['dnsproxy'] || null;
		return zmFound[id] || null;
	}

	function zmMakeRows() {
		var page = document.body ? (document.body.getAttribute('data-page') || '') : '';
		if (page !== 'admin-services-zapret-manager-dashboard')
			return;
		$$('#view .zm-card .zm-row').forEach(function (row) {
			if (row.hasAttribute('data-zmn-row')) return;
			var card = row.closest ? row.closest('.zm-card') : null;
			if (!card) return;
			var h = card.querySelector(':scope > h3') || card.querySelector('h3');
			if (!h) return;
			var title = (h.textContent || '').trim();
			if (title !== 'Компоненты' && title !== 'Версии') return;
			var lab = row.querySelector('.zm-label');
			if (!lab) return;
			var label = (lab.textContent || '').trim();
			var href = zmnRowHref(title, label);
			if (!href) return;
			row.setAttribute('data-zmn-row', '1');
			row.setAttribute('data-zmn-href', href);
			row.classList.add('koka-zmn-rowlink');
			row.setAttribute('role', 'link');
			row.setAttribute('tabindex', '0');
			row.title = 'Открыть раздел «' + label + '»';
			row.setAttribute('aria-label', label + ' — открыть раздел');
			row.addEventListener('click', function (ev) {
				if (ev.target && ev.target.closest && ev.target.closest('a, button')) return;
				var h2 = row.getAttribute('data-zmn-href');
				if (h2) zmnGo(h2);
			});
			row.addEventListener('keydown', function (ev) {
				if (ev.key !== 'Enter' && ev.key !== ' ') return;
				ev.preventDefault();
				var h2 = row.getAttribute('data-zmn-href');
				if (h2) zmnGo(h2);
			});
		});
	}

	function zmnCleanup() {
		$$('.fs-content.koka-zmn-layout').forEach(function (el) { el.classList.remove('koka-zmn-layout'); });
		if (zmnSrch && !zmnSrch.overlay.hidden) zmnSearchClose(false);
		document.body.classList.remove('koka-zmn-search-open');
	}

	function zmnRender() {
		if (!zmnOnPage()) return;
		var content = document.querySelector('.fs-content');
		if (!content) return;
		var host = document.getElementById('tabmenu');
		if (!host) {
			host = E('div', { 'id': 'tabmenu' });
			content.appendChild(host);
		} else if (host.parentNode !== content) {
			content.appendChild(host);
		}
		var wasOpen = !!(host.querySelector && host.querySelector('.koka-zmn.is-mob-open'));
		content.classList.add('koka-zmn-layout');
		host.classList.add('koka-zmn-host');
		host.style.display = '';
		var current = zmSlug(location.pathname);
		var nav = zmnBuild(current, zmFound || {});
		if (wasOpen) {
			nav.classList.add('is-mob-open');
			var b = nav.querySelector('.koka-zmn-burger');
			if (b) b.setAttribute('aria-expanded', 'true');
		}
		host.textContent = '';
		host.appendChild(nav);
	}

	/* Koka-оформление Zapret Manager подключаем сами: у менеджера свой
	 * кэш CSS, и правка style.css через @import до него доходит не сразу. */
	function zmCss() {
		if (document.getElementById('koka-zm-css'))
			return;

		var href = (window.L && L.resource)
			? L.resource('view/zapret-manager/koka.css')
			: '/luci-static/resources/view/zapret-manager/koka.css';
		var tok = window.__kokaTok ? ('?v=' + encodeURIComponent(window.__kokaTok)) : '';

		var link = document.createElement('link');
		link.id = 'koka-zm-css';
		link.rel = 'stylesheet';
		link.href = href + tok;
		document.head.appendChild(link);
	}

	function zapretNav() {
		var page = document.body ? (document.body.getAttribute('data-page') || '') : '';

		if (page.indexOf('admin-services-zapret-manager') !== 0) {
			var old = document.querySelector('.fs-content.koka-zmn-layout');
			if (old) old.classList.remove('koka-zmn-layout');
			if (zmnSrch && !zmnSrch.overlay.hidden) zmnSearchClose(false);
			return;
		}

		zmCss();

		/* Удалённые из сборки разделы (поддержка, удалённый доступ)
		 * уводим на дашборд, чтобы не открывались по прямой ссылке. */
		if (/-(thanks|tailscale)$/.test(page)) {
			location.replace(location.pathname.replace(/\/(thanks|tailscale)\/?$/, '/dashboard') + location.search);
			return;
		}

		var content = document.querySelector('.fs-content') ||
			($('#view') ? $('#view').parentNode : null);
		if (!content)
			return;

		var host = document.getElementById('tabmenu');
		if (!host) {
			host = E('div', { 'id': 'tabmenu' });
			content.appendChild(host);
		} else if (host.parentNode !== content) {
			content.appendChild(host);
		}

		/* Список разделов кэшируем: после первой сборки LuCI может убрать
		 * исходный ul.tabs, а при переходах внутри SPA он нужен снова. */
		var ul = host.querySelector('ul.tabs');
		if (ul) {
			var fresh = {};
			$$('a', ul).forEach(function (a) {
				var slug = zmSlug(a.getAttribute('href'));
				if (slug)
					fresh[slug] = a.getAttribute('href');
			});
			if (Object.keys(fresh).length)
				zmFound = fresh;
		}

		if (!zmFound || !Object.keys(zmFound).length)
			return;

		/* Заменяем вкладку zapret doh на приложение DNS-прокси. */
		try {
			zmFound['dnsproxy'] = L.url('admin/services/dnsproxy');
		} catch (e) {
			zmFound['dnsproxy'] = '/cgi-bin/luci/admin/services/dnsproxy';
		}

		var current = zmSlug(location.pathname);
		var nav = host.querySelector('.koka-zmn');

		/* Уже собрано для этой страницы — обновляем только данные. */
		if (nav && nav.getAttribute('data-cur') === current && host.classList.contains('koka-zmn-host')) {
			content.classList.add('koka-zmn-layout');
			host.style.display = '';
			zmnPull();
			zmChrome();
			return;
		}

		zmnRender();
		zmnPull();
		zmChrome();
		window.setTimeout(zmChrome, 700);
		window.setTimeout(zmChrome, 1800);
	}

	/* Запуск Ctrl+K/Cmd+K, Esc, периодическое обновление статусов/ресурсов. */
	function zmnWire() {
		document.addEventListener('keydown', function (ev) {
			if (!zmnOnPage()) return;
			if (ev.altKey || ev.shiftKey) return;
			if (!(ev.ctrlKey || ev.metaKey)) return;
			var k = String(ev.key || '').toLowerCase();
			if (k !== 'k' && ev.code !== 'KeyK') return;
			ev.preventDefault();
			ev.stopPropagation();
			if (zmnSrch && !zmnSrch.overlay.hidden) zmnSearchClose();
			else zmnSearchOpen();
		}, true);
		document.addEventListener('keydown', function (ev) {
			if (ev.key !== 'Escape' || !zmnSrch || zmnSrch.overlay.hidden) return;
			ev.preventDefault();
			ev.stopPropagation();
			zmnSearchClose();
		}, true);

		/* События дашборда: обновляем бейджи/индикаторы без лишних запросов. */
		window.addEventListener('zm:health', function (ev) {
			if (!zmnOnPage() || !ev.detail || typeof ev.detail !== 'object') return;
			zmnState.health = ev.detail;
			zmnRefreshSidebarData();
		});
		window.addEventListener('zm:update', function (ev) {
			if (!zmnOnPage() || !ev.detail || typeof ev.detail !== 'object') return;
			zmnState.upd = ev.detail;
			zmnRefreshSidebarData();
		});
		window.addEventListener('zm:sysinfo', function (ev) {
			if (!zmnOnPage() || !ev.detail) return;
			if (ev.detail.sys && typeof ev.detail.sys === 'object') zmnState.sysInfo = ev.detail.sys;
			if (ev.detail.board && typeof ev.detail.board === 'object') zmnState.board = ev.detail.board;
			var res = document.querySelector('.koka-zmn-res');
			if (res) zmnResFill(res);
		});
		window.addEventListener('zm:changed', function () { if (zmnOnPage()) zmnPullSoon(); });

		document.addEventListener('visibilitychange', function () {
			if (document.visibilityState === 'visible' && zmnOnPage()) zmnPull(true);
		});
		window.addEventListener('focus', function () { if (zmnOnPage()) zmnPull(); });

		window.setInterval(function () {
			if (!zmnOnPage()) { zmnCleanup(); return; }
			if (document.visibilityState === 'visible') zmnPull();
		}, 45000);

		if (window.MutationObserver && document.body) {
			new MutationObserver(function () {
				if (!zmnOnPage()) zmnCleanup();
			}).observe(document.body, { attributes: true, attributeFilter: [ 'data-page' ] });
		}
	}

	/* Родной дашборд собираем в одну большую карточку с секциями. */
	function zmDashboard() {
		var page = document.body ? (document.body.getAttribute('data-page') || '') : '';

		if (page !== 'admin-services-zapret-manager-dashboard')
			return;

		var wrap = $('.zm-wrap');
		if (!wrap || wrap.classList.contains('koka-zm-big'))
			return;

		wrap.classList.add('koka-zm-big');

		var blocks = [].slice.call(wrap.children).filter(function (el) {
			return el.classList.contains('zm-card') || el.querySelector('.zm-card');
		});

		blocks.forEach(function (el, i) {
			el.classList.add('koka-zm-block');
			if (i === 0)
				el.classList.add('koka-zm-block-first');
		});

		/* «Систему» прячем в аккуратный спойлер — она занимает пол-экрана. */
		var sys = null;
		blocks.forEach(function (el) {
			var h = el.querySelector('h3');
			if (!sys && h && h.textContent.trim() === 'Система')
				sys = el;
		});

		if (sys) {
			var det = document.createElement('details');
			det.className = 'koka-zm-fold';

			var sum = document.createElement('summary');
			sum.className = 'koka-zm-fold-sum';
			sum.appendChild(E('span', { 'class': 'koka-zm-fold-dot', 'aria-hidden': 'true' }));
			sum.appendChild(document.createTextNode('Система'));
			sum.appendChild(E('span', { 'class': 'koka-zm-fold-hint' }, 'модель, память, температура, диск'));

			sys.parentNode.insertBefore(det, sys);
			det.appendChild(sum);
			det.appendChild(sys);

			sys.classList.remove('koka-zm-block', 'koka-zm-block-first');
			sys.classList.add('koka-zm-fold-body');

			var sysH = sys.querySelector('h3');
			if (sysH)
				sysH.style.display = 'none';
		}
	}

	/* Менеджер иногда перерисовывает содержимое после нас — следим за #view
	 * и повторно применяем шапку/оформление, пока открыта его страница. */
	var zmWatcher = null;
	var zmWatchEl = null;
	var zmWatchTimer = null;

	function watchZapret() {
		var page = document.body ? (document.body.getAttribute('data-page') || '') : '';
		var on = page.indexOf('admin-services-zapret-manager') === 0;

		if (!on) {
			if (zmWatcher) {
				zmWatcher.disconnect();
				zmWatcher = null;
				zmWatchEl = null;
			}
			return;
		}

		if (!window.MutationObserver)
			return;

		var view = $('#view');
		if (!view)
			return;

		if (zmWatcher && zmWatchEl === view)
			return;

		if (zmWatcher) {
			zmWatcher.disconnect();
			zmWatcher = null;
		}

		zmWatcher = new MutationObserver(function () {
			if (zmWatchTimer)
				return;

			zmWatchTimer = window.setTimeout(function () {
				zmWatchTimer = null;
				zmChrome();
			}, 150);
		});

		zmWatcher.observe(view, { childList: true, subtree: true });
		zmWatchEl = view;
	}

	/* Авторские ссылки и упоминания убираем; шапка менеджера становится
	 * обычной секцией Koka, чтобы не висеть отдельным блоком. */
	function zmChrome() {
		$$('.zm-webui-link, .zm-header-links, .zm-tm-ed').forEach(function (n) { n.remove(); });
		$$('a[href*="stresskvn"], a[href*="t.me/stressozz"]').forEach(function (n) { n.remove(); });
		zmDashboard();

		$$('.zm-header-by').forEach(function (n) {
			var m = (n.textContent || '').match(/v[\d.]+/i);
			if (!m) {
				n.remove();
				return;
			}
			if (n.textContent.trim() !== m[0])
				n.textContent = m[0];
			if (!n.classList.contains('koka-zm-verchip'))
				n.classList.add('koka-zm-verchip');
		});

		$$('.zm-header').forEach(function (h) {
			if (h.classList.contains('koka-zm-head'))
				return;

			h.classList.add('koka-zm-head');

			var h2 = h.querySelector('h2');
			if (h2 && /для LuCI и Web/i.test(h2.textContent || ''))
				h2.textContent = 'Zapret Manager';
			if (h2 && !h.querySelector('.koka-zm-hico'))
				h.insertBefore(E('span', { 'class': 'koka-zm-hico', 'aria-hidden': 'true' }), h2);
			if (h2 && !h.querySelector('.koka-zm-hsub'))
				h.appendChild(E('div', { 'class': 'koka-zm-hsub' }, 'Состояние и управление обходом блокировок'));
		});

		zmMakeRows();
	}

	/* Устройства: своя карточная сетка вместо таблицы LuCI. */
	function devicesCards() {
		if (!document.body || document.body.getAttribute('data-page') !== 'admin-network-network')
			return;

		var table = null;
		$$('#view table').forEach(function (t) {
			if (!table && t.querySelector('tr[id^="cbi-network-cfg"], tr[id^="cbi-network-dev:"]'))
				table = t;
		});

		if (!table || table.__kokaDevCards)
			return;

		var rows = [].slice.call(table.querySelectorAll('tr[id^="cbi-network-cfg"], tr[id^="cbi-network-dev:"]')).filter(function (tr) {
			return tr.querySelector('.cbi-section-actions');
		});

		if (!rows.length)
			return;

		table.__kokaDevCards = true;

		var grid = E('div', { 'class': 'koka-dev-grid' });

		rows.forEach(function (tr) {
			var cells = [].slice.call(tr.children);
			if (cells.length < 5)
				return;

			var first = cells[0];
			var img = first.querySelector('img');
			var badge = first.querySelector('.ifacebadge');
			var name = '';

			if (badge) {
				var last = badge.lastElementChild;
				name = (last && last.textContent || '').trim();
			}
			if (!name)
				name = (first.textContent || '').trim();

			var type = (cells[1].textContent || '').trim();
			var mac = (cells[2].textContent || '').trim();
			var mtu = (cells[3].textContent || '').trim();
			var actions = cells[4].querySelector('.cbi-section-actions') || cells[4];

			var acts = E('div', { 'class': 'koka-dev-actions' });
			$$('button, .cbi-button', actions).forEach(function (b) {
				if (b.classList.contains('koka-detector-add'))
					return;
				b.classList.add('koka-dev-act');
				acts.appendChild(b);
			});

			var icon = E('span', { 'class': 'koka-dev-icon' });
			if (img)
				icon.appendChild(E('img', { 'src': img.getAttribute('src'), 'alt': '' }));

			var head = E('div', { 'class': 'koka-dev-head' }, [
				icon,
				E('div', { 'class': 'koka-dev-title' }, [
					E('div', { 'class': 'koka-dev-name' }, name || 'устройство'),
					E('div', { 'class': 'koka-dev-type' }, type || 'устройство')
				])
			]);

			var kv = E('div', { 'class': 'koka-dev-kv' }, [
				E('div', { 'class': 'koka-dev-kvrow' }, [
					E('span', { 'class': 'k' }, 'MAC'),
					E('span', { 'class': 'v' }, mac || '—')
				]),
				E('div', { 'class': 'koka-dev-kvrow' }, [
					E('span', { 'class': 'k' }, 'MTU'),
					E('span', { 'class': 'v' }, mtu || '—')
				])
			]);

			grid.appendChild(E('article', { 'class': 'koka-dev-card' }, [head, kv, acts]));
		});

		if (!grid.children.length)
			return;

		table.parentNode.insertBefore(grid, table);
		table.style.display = 'none';
	}

	/* ---------- File Manager (luci-app-filemanager): иконки, подписи, живой фильтр ---------- */

	var FM_PAGE = 'admin-system-filemanager';

	var FM_ACTIONS = {
		'edit-button': { icon: 'edit', label: 'Редактировать' },
		'duplicate-button': { icon: 'duplicate', label: 'Дублировать' },
		'delete-button': { icon: 'delete', label: 'Удалить' },
		'download-button': { icon: 'download', label: 'Скачать' }
	};

	var FM_SVG = {
		edit: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 20h9"/><path d="M16.5 3.5a2.12 2.12 0 0 1 3 3L7 19l-4 1 1-4Z"/></svg>',
		duplicate: '<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="9" y="9" width="11" height="11" rx="2"/><path d="M5 15V5a2 2 0 0 1 2-2h10"/></svg>',
		delete: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M3 6h18"/><path d="M8 6V4h8v2"/><path d="M19 6l-1 14H6L5 6"/><path d="M10 11v6M14 11v6"/></svg>',
		download: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><path d="m7 10 5 5 5-5"/><path d="M12 15V3"/></svg>',
		sort: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="m7 15 5 5 5-5"/><path d="m7 9 5-5 5 5"/></svg>'
	};

	function fmIconButton(el) {
		if (!el || el.__kokaFmIcon)
			return false;

		for (var cls in FM_ACTIONS) {
			if (!el.classList.contains(cls))
				continue;

			var meta = FM_ACTIONS[cls];
			el.classList.add('koka-fm-act');
			el.innerHTML = FM_SVG[meta.icon];
			el.setAttribute('title', meta.label);
			el.setAttribute('aria-label', meta.label);
			el.setAttribute('role', 'button');
			el.tabIndex = 0;
			el.addEventListener('keydown', function (ev) {
				if (ev.key === 'Enter' || ev.key === ' ') {
					ev.preventDefault();
					el.click();
				}
			});
			el.__kokaFmIcon = true;
			return true;
		}
		return false;
	}

	function fmPolishRow(row) {
		if (!row || row.nodeType !== 1 || row.classList.contains('table-titles'))
			return false;

		var changed = false;

		if (!row.classList.contains('koka-fm-up') && row.querySelector('td[colspan] > a')) {
			row.classList.add('koka-fm-up');
			changed = true;
		}

		var cells = row.children;
		if (!cells.length)
			return changed;

		var first = cells[0];
		if (first && first.colSpan <= 1) {
			var link = first.querySelector('a.file-link, a.directory-link');
			if (link && !link.getAttribute('title'))
				link.setAttribute('title', (link.textContent || '').trim());
		}

		if (cells.length > 1) {
			var typeCell = cells[1];
			var typeText = (typeCell.textContent || '').trim();
			if (!typeCell.getAttribute('title') && typeText)
				typeCell.setAttribute('title', typeText);
			/* «Символическая ссылка» не влезает в колонку — короткая метка, полная в подсказке. */
			if (/^Символическая ссылка$/i.test(typeText) && typeCell.textContent !== 'Симлинк') {
				typeCell.textContent = 'Симлинк';
				changed = true;
			}
			else if (/^Symbolic link$/i.test(typeText) && typeCell.textContent !== 'Symlink') {
				typeCell.textContent = 'Symlink';
				changed = true;
			}
		}

		var last = cells[cells.length - 1];
		if (!last)
			return changed;

		var icons = $$('.edit-button, .duplicate-button, .delete-button, .download-button', last);
		if (!icons.length)
			return changed;

		if (!last.classList.contains('koka-fm-actions')) {
			last.classList.add('koka-fm-actions');
			changed = true;
		}

		icons.forEach(function (el) {
			if (fmIconButton(el))
				changed = true;
		});

		return changed;
	}

	function fmRefilter() {
		var input = $('#file-list-container .koka-filter-input');
		if (input && input.value)
			input.dispatchEvent(new Event('input', { bubbles: true }));
	}

	function fileManagerPolish() {
		if (!document.body || document.body.getAttribute('data-page') !== FM_PAGE)
			return;

		if (!$('#file-manager-container'))
			return;

		$$('#file-table .sort-button').forEach(function (btn) {
			if (btn.__kokaFmIcon)
				return;

			btn.__kokaFmIcon = true;
			btn.innerHTML = FM_SVG.sort;
			btn.setAttribute('aria-label', btn.getAttribute('title') || 'Сортировка');
		});

		var list = $('#file-list');
		if (!list)
			return;

		var changed = false;
		$$('tr', list).forEach(function (row) {
			if (fmPolishRow(row))
				changed = true;
		});

		if (changed)
			fmRefilter();

		if (!list.__kokaFmWatch && window.MutationObserver) {
			list.__kokaFmWatch = true;
			new MutationObserver(function () {
				/* Каталог перерисован: применяем фильтр к новым строкам сразу. */
				fmRefilter();
			}).observe(list, { childList: true });
		}
	}

	/* ---------- Менеджер пакетов: индикатор занятого места ---------- */

	var PM_PAGE = 'admin-system-package-manager';

	function pmBytes(value, unit) {
		var u = String(unit || '').toLowerCase()
			.replace(/и/g, 'i').replace(/б/g, 'b').replace(/к/g, 'k')
			.replace(/м/g, 'm').replace(/г/g, 'g').replace(/т/g, 't');

		if (u === 'b')
			return value;
		if (u === 'kib' || u === 'kb')
			return value * 1024;
		if (u === 'mib' || u === 'mb')
			return value * 1048576;
		if (u === 'gib' || u === 'gb')
			return value * 1073741824;
		if (u === 'tib' || u === 'tb')
			return value * 1099511627776;

		return 0;
	}

	function pmDiskRefresh(pb, badge, stats, state) {
		var title = pb.getAttribute('title') || '';
		var tile = pb.parentNode;

		if (!tile || title === state.lastTitle)
			return;

		state.lastTitle = title;

		var re = /([0-9]+(?:[.,][0-9]+)?)\s*(TiB|GiB|MiB|KiB|TB|GB|MB|KB|B|ТиБ|ГиБ|МиБ|КиБ|ТБ|ГБ|МБ|КБ|Б)/gi;
		var tokens = [];
		var m;

		while ((m = re.exec(title))) {
			tokens.push({
				text: m[1] + ' ' + m[2],
				bytes: pmBytes(parseFloat(m[1].replace(',', '.')), m[2])
			});
		}

		if (tokens.length < 2) {
			badge.textContent = '…';
			stats.replaceChildren();
			tile.classList.remove('koka-pm-disk-ready', 'is-warn', 'is-bad');
			return;
		}

		var used = tokens[0];
		var total = tokens[1];
		var free = tokens[2] || { text: '', bytes: Math.max(0, total.bytes - used.bytes) };
		var pct = total.bytes > 0 ? Math.min(100, used.bytes / total.bytes * 100) : 0;
		var pctTxt = pct >= 100 ? '100%'
			: pct === 0 ? '0%'
			: pct < 0.01 ? '<0.01%'
			: (pct < 1 ? pct.toFixed(2) : pct.toFixed(1)).replace(/\.?0+$/, '') + '%';

		badge.textContent = pctTxt;

		var ru = /использовано|свободно|занято|из/i.test(title);
		var labelUsed = ru ? 'Занято' : 'Used';
		var labelTotal = ru ? 'Всего' : 'Total';
		var labelFree = ru ? 'Свободно' : 'Free';

		function stat(k, v) {
			return E('span', { 'class': 'koka-pm-disk-stat' }, [
				E('span', { 'class': 'koka-pm-disk-k' }, k),
				E('strong', { 'class': 'koka-pm-disk-v' }, v)
			]);
		}

		stats.replaceChildren(
			stat(labelUsed, used.text),
			stat(labelTotal, total.text),
			stat(labelFree, free.text || (ru ? '—' : '—'))
		);

		tile.classList.add('koka-pm-disk-ready');
		tile.classList.toggle('is-zero', pct === 0);
		tile.classList.toggle('is-warn', pct >= 80 && pct < 90);
		tile.classList.toggle('is-bad', pct >= 90);
	}

	function packageManagerPolish() {
		if (!document.body || document.body.getAttribute('data-page') !== PM_PAGE)
			return;

		var pb = $('#view > .controls .cbi-progressbar');
		if (!pb || pb.__kokaPmDisk)
			return;

		var tile = pb.parentNode;
		var label = tile ? tile.querySelector(':scope > label') : null;

		if (!tile || !label)
			return;

		pb.__kokaPmDisk = true;

		var badge = E('b', { 'class': 'koka-pm-disk-pct' }, '…');
		label.appendChild(badge);

		var stats = E('div', { 'class': 'koka-pm-disk-stats' });
		pb.parentNode.insertBefore(stats, pb.nextSibling);

		var state = { lastTitle: null };

		pmDiskRefresh(pb, badge, stats, state);

		if (window.MutationObserver) {
			new MutationObserver(function () {
				pmDiskRefresh(pb, badge, stats, state);
			}).observe(pb, { attributes: true, attributeFilter: [ 'title' ] });
		}
	}

	/* ---------- Ruantiblock: цвет статус-бейджа ---------- */

	function ruantiblockPolish() {
		var page = document.body ? (document.body.getAttribute('data-page') || '') : '';

		if (page.indexOf('admin-services-ruantiblock') !== 0)
			return;

		var ruStatus = {
			'disabled': 'Отключён',
			'enabled': 'Включён',
			'running': 'Работает',
			'stopped': 'Остановлен',
			'active': 'Активен',
			'inactive': 'Неактивен'
		};

		$$('#view .label-status').forEach(function (el) {
			if (!el.children.length) {
				var raw = (el.textContent || '').trim();
				var translated = ruStatus[raw.toLowerCase()];
				if (translated && raw !== translated)
					el.textContent = translated;
			}

			var cls = ' ' + (el.className || '') + ' ';
			var danger = /\s(stopped|disabled|error)\s/.test(cls);
			var good = /\s(started|running|enabled|active)\s/.test(cls);
			var v = danger ? '--fs-danger' : (good ? '--fs-good' : '--fs-accent');
			var tint = (danger || good) ? '13%' : '14%';
			var line = (danger || good) ? '38%' : '34%';

			el.style.setProperty('color', 'var(' + v + ')', 'important');
			el.style.setProperty('background-color', 'color-mix(in srgb, var(' + v + ') ' + tint + ', transparent)', 'important');
			el.style.setProperty('background-image', 'none', 'important');
			el.style.setProperty('border-color', 'color-mix(in srgb, var(' + v + ') ' + line + ', transparent)', 'important');
		});
	}

	/* ---------- youtubeUnblock: русские подписи кнопок и статусов ---------- */

	function youtubeUnblockPolish() {
		var page = document.body ? (document.body.getAttribute('data-page') || '') : '';

		if (page.indexOf('admin-services-youtubeUnblock') !== 0)
			return;

		if (document.title && document.title.indexOf('Service Status') >= 0)
			document.title = document.title.replace('Service Status', 'Статус службы');

		var map = {
			'Enable': 'Включить',
			'Disable': 'Отключить',
			'Start': 'Запустить',
			'Stop': 'Остановить',
			'Restart': 'Перезапустить',
			'Firewall reload': 'Перезагрузить firewall',
			'Reset configuration': 'Сбросить конфигурацию',
			'Logs': 'Логи',
			'Service Status': 'Статус службы',
			'Configuration': 'Конфигурация',
			'active': 'активен',
			'inactive': 'неактивен',
			'enabled': 'включён',
			'disabled': 'отключён',
			'running': 'работает',
			'stopped': 'остановлен',
			'If you want to scroll logs, disable refreshing by clicking the button in the upper right corner of the screen':
				'Чтобы прокручивать логи, отключите обновление кнопкой в правом верхнем углу экрана.'
		};

		$$('#view button, #view .cbi-value-field, #view h3, #view p, #view .cbi-section-descr, .cbi-tabmenu a, .tabs a').forEach(function (el) {
			if (el.children.length)
				return;

			var raw = (el.textContent || '').trim();
			var translated = map[raw];

			if (translated && raw !== translated)
				el.textContent = translated;
		});
	}

	function polish() {
		if (!$('#view'))
			return;

		if (document.title && document.title.indexOf('DNS Proxy') >= 0)
			document.title = document.title.replace('DNS Proxy', 'DNS-прокси');

		offLegacyOverview();
		fixBrand();
		zapretNav();
		watchZapret();
		pageHeader();
		canonicalDashboardUrl();
		markCurrent();
		hideEmptyMenu();
		quietPoll();
		leds();
		decorateTables();
		startupButtons();
		startupCards();
		interfacesCards();
		devicesCards();
		menuCells();
		fileManagerPolish();
		packageManagerPolish();
		ruantiblockPolish();
		youtubeUnblockPolish();
		dirtyBar();
		compactToggle();
		ensureLateCards();
	}

	/* Вид иногда приходит позже первого прохода — добиваем карточки парой попыток. */
	var lateCardsTimer = null;

	function ensureLateCards() {
		if (lateCardsTimer)
			return;

		var page = document.body ? (document.body.getAttribute('data-page') || '') : '';
		var iface = page === 'admin-network-network';
		var startup = page === 'admin-system-startup';
		var zapret = page.indexOf('admin-services-zapret-manager') === 0;

		if (!iface && !startup && !zapret)
			return;

		var tries = 0;
		lateCardsTimer = window.setInterval(function () {
			tries++;

			var ok = iface
				? !!document.querySelector('.koka-iface-card')
				: startup
					? !!document.querySelector('.koka-svc-card')
					: !!document.querySelector('.koka-zmn');

			if (ok || tries > 8) {
				window.clearInterval(lateCardsTimer);
				lateCardsTimer = null;
				return;
			}

			polish();
		}, 700);
	}

	function schedule() {
		if (pending)
			return;

		pending = window.setTimeout(function () {
			pending = null;
			errorPage();
			polish();
		}, 250);
	}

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

	/* ---------- тонкая полоса загрузки при AJAX-переходах ---------- */
	function navProgress() {
		if (!document.body || document.getElementById('koka-progress'))
			return;

		var bar = E('div', { 'id': 'koka-progress', 'aria-hidden': 'true' });
		document.body.appendChild(bar);

		var tick = null, hideTimer = null, fallback = null;

		function start() {
			window.clearTimeout(hideTimer);
			window.clearTimeout(fallback);
			window.clearInterval(tick);

			var p = 14;
			bar.classList.add('on');
			bar.style.width = p + '%';

			tick = window.setInterval(function () {
				p += (90 - p) * 0.1;
				bar.style.width = p.toFixed(1) + '%';
			}, 280);

			fallback = window.setTimeout(done, 9000);
		}

		function done() {
			window.clearInterval(tick);
			window.clearTimeout(fallback);

			if (!bar.classList.contains('on'))
				return;

			bar.style.width = '100%';
			hideTimer = window.setTimeout(function () {
				bar.classList.remove('on');
				bar.style.width = '0';
			}, 220);
		}

		document.addEventListener('click', function (ev) {
			var a = ev.target && ev.target.closest ? ev.target.closest('a[href]') : null;
			if (!a || ev.button !== 0 || ev.metaKey || ev.ctrlKey || ev.shiftKey || ev.altKey)
				return;
			if (a.target === '_blank' || (a.getAttribute('href') || '').charAt(0) === '#')
				return;
			if (!/\/cgi-bin\/luci\//.test(a.getAttribute('href') || ''))
				return;
			start();
		}, true);

		window.addEventListener('popstate', start);

		var view = document.getElementById('view');
		if (view && window.MutationObserver) {
			new MutationObserver(function () {
				if (bar.classList.contains('on'))
					window.setTimeout(done, 80);
			}).observe(view, { childList: true });
		}

		window.addEventListener('load', done);
	}

	/* ---------- аккуратные модалки подтверждения ---------- */
	function modalPolish() {
		function apply() {
			if (!document.body || !document.body.classList.contains('modal-overlay-active'))
				return;

			var modal = document.querySelector('#modal_overlay .modal');
			if (!modal || modal.__kokaPolished)
				return;

			var row = modal.querySelector('.button-row');
			if (!row)
				return;

			modal.__kokaPolished = true;

			var buttons = [].slice.call(row.querySelectorAll('button'));
			var danger = buttons.filter(function (b) {
				return /danger|error|remove|delete/i.test(b.className || '') ||
					/Удал|Сброс|Delete|Remove/i.test(b.textContent || '');
			});

			danger.forEach(function (b) { b.classList.add('koka-danger'); });

			/* В диалогах без полей ввода ставим фокус на безопасную кнопку. */
			var safe = buttons.filter(function (b) { return danger.indexOf(b) < 0; })[0];
			if (danger.length && safe && !modal.querySelector('input, select, textarea') &&
				!modal.contains(document.activeElement))
				safe.focus();
		}

		window.setInterval(apply, 500);
		apply();
	}

	/* ---------- 404 без #view: оформляем в стиле Koka ---------- */

	function errorPage() {
		var content = $('.fs-content');
		if (!content || content.querySelector('#view'))
			return;

		var h2 = null;

		for (var i = 0; i < content.children.length; i++) {
			var el = content.children[i];
			if (el.tagName === 'H2') {
				h2 = el;
				break;
			}
		}

		if (!h2 || !/404|not found|не найдено/i.test(h2.textContent || ''))
			return;

		if (!content.classList.contains('koka-error-page')) {
			content.classList.add('koka-error-page');
			content.insertBefore(E('span', { 'class': 'koka-error-ico', 'aria-hidden': 'true' }), h2);
		}

		if (content.querySelector('.koka-error-actions'))
			return;

		var dash = '/cgi-bin/luci/admin/status/koka';
		try {
			if (window.L && L.url)
				dash = L.url('admin/status/koka');
		}
		catch (e) {}

		content.appendChild(E('div', { 'class': 'koka-error-actions' }, [
			E('a', { 'class': 'btn cbi-button cbi-button-action', 'href': dash }, 'На дашборд'),
			E('button', {
				'class': 'btn cbi-button',
				'type': 'button',
				'click': function () { history.back(); }
			}, 'Назад')
		]));
	}

	function boot() {
		noBatch();
		fixBrand();
		wireBrand();
		zmnWire();
		errorPage();
		polish();
		missingApp();
		navProgress();
		modalPolish();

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
