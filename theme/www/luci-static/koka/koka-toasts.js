/* Тема Koka: стандартные уведомления LuCI превращаются в тосты. */
(function () {
	'use strict';

	var MAX_TOASTS = 4;
	var OUT_MS = 260;
	var WAIT_MS = 30000;

	function $(sel, root) {
		return (root || document).querySelector(sel);
	}

	function $$(sel, root) {
		return Array.prototype.slice.call((root || document).querySelectorAll(sel));
	}

	function getDelay(kind) {
		if (kind === 'warning')
			return 10000;
		if (kind === 'danger')
			return 14000;
		return 6000;
	}

	function detectKind(el) {
		if (el.classList.contains('success'))
			return 'success';
		if (el.classList.contains('warning'))
			return 'warning';
		if (el.classList.contains('danger') || el.classList.contains('error'))
			return 'danger';
		return 'info';
	}

	function isToast(el) {
		return el && el.nodeType === 1 &&
			el.classList.contains('alert-message') &&
			el.classList.contains('fade-in') &&
			!el.classList.contains('koka-toast');
	}

	function tray() {
		var host = document.getElementById('koka-toasts');

		if (host)
			return host;

		host = document.createElement('div');
		host.id = 'koka-toasts';
		host.className = 'koka-toast-tray';
		host.setAttribute('aria-live', 'polite');
		document.body.appendChild(host);

		return host;
	}

	function dismiss(el) {
		if (!el || el.__kokaToastDismissing)
			return;

		el.__kokaToastDismissing = true;
		clearTimer(el);
		el.classList.add('koka-toast-out');

		window.setTimeout(function () {
			if (el.parentNode)
				el.parentNode.removeChild(el);
		}, OUT_MS);
	}

	function clearTimer(el) {
		if (el.__kokaToastTimer) {
			window.clearTimeout(el.__kokaToastTimer);
			el.__kokaToastTimer = null;
		}
	}

	function startTimer(el) {
		clearTimer(el);

		if (el.__kokaToastDismissing)
			return;

		if (typeof el.__kokaToastRemaining !== 'number' || el.__kokaToastRemaining < 0)
			el.__kokaToastRemaining = getDelay(el.getAttribute('data-kind') || 'info');

		el.__kokaToastStartedAt = Date.now();
		el.__kokaToastTimer = window.setTimeout(function () {
			dismiss(el);
		}, el.__kokaToastRemaining);
	}

	function pauseTimer(el) {
		if (el.__kokaToastDismissing || !el.__kokaToastTimer)
			return;

		var elapsed = Date.now() - (el.__kokaToastStartedAt || Date.now());
		el.__kokaToastRemaining = Math.max(0, (el.__kokaToastRemaining || 0) - elapsed);
		clearTimer(el);
	}

	function resumeTimer(el) {
		if (el.__kokaToastDismissing || el.__kokaToastTimer)
			return;

		startTimer(el);
	}

	function ensureBar(el) {
		var bar = el.querySelector('.koka-toast-bar');
		if (bar)
			return;

		bar = document.createElement('span');
		bar.className = 'koka-toast-bar';
		bar.setAttribute('aria-hidden', 'true');
		el.appendChild(bar);
	}

	function bindClose(el) {
		var closeButtons = $$('.close, button.close', el);

		if (!closeButtons.length) {
			closeButtons = $$('button', el).filter(function (b) {
				return /^(закрыть|close|×|✕)$/i.test((b.textContent || '').trim());
			});
		}

		closeButtons.forEach(function (btn) {
			if (btn.__kokaToastCloseBound)
				return;

			btn.__kokaToastCloseBound = true;
			btn.addEventListener('click', function (ev) {
				ev.preventDefault();
				ev.stopPropagation();
				dismiss(el);
			});
		});
	}

	function enforceLimit() {
		var host = document.getElementById('koka-toasts');
		if (!host)
			return;

		var toasts = $$('.koka-toast', host).filter(function (el) {
			return !el.__kokaToastDismissing;
		});

		while (toasts.length > MAX_TOASTS)
			dismiss(toasts.shift());
	}

	function enhanceToast(el) {
		if (!isToast(el))
			return;

		var host = tray();
		var kind = detectKind(el);

		/* Переносим уведомление из потока страницы в фиксированный трей. */
		if (el.parentNode !== host)
			host.appendChild(el);

		el.classList.add('koka-toast');
		el.setAttribute('data-kind', kind);
		el.__kokaToastRemaining = getDelay(kind);
		el.__kokaToastDismissing = false;
		el.style.setProperty('--koka-toast-dur', el.__kokaToastRemaining + 'ms');

		ensureBar(el);
		bindClose(el);

		el.addEventListener('pointerenter', function () {
			pauseTimer(el);
		});

		el.addEventListener('pointerleave', function () {
			resumeTimer(el);
		});

		el.addEventListener('focusin', function () {
			pauseTimer(el);
		});

		el.addEventListener('focusout', function (ev) {
			var next = ev.relatedTarget;
			if (next && el.contains(next))
				return;
			resumeTimer(el);
		});

		enforceLimit();
		startTimer(el);
	}

	function scanContainer(container) {
		$$('.alert-message', container).forEach(enhanceToast);
	}

	function observeContainer(container) {
		if (container.__kokaToastObserver)
			return;

		var observer = new MutationObserver(function (mutations) {
			var needsScan = false;

			mutations.forEach(function (mutation) {
				if (!mutation.addedNodes || !mutation.addedNodes.length)
					return;

				Array.prototype.slice.call(mutation.addedNodes).forEach(function (node) {
					if (node.nodeType !== 1)
						return;

					if (node.matches && node.matches('.alert-message')) {
						enhanceToast(node);
						return;
					}

					if (node.querySelector && node.querySelector('.alert-message'))
						needsScan = true;
				});
			});

			if (needsScan)
				scanContainer(container);

			enforceLimit();
		});

		observer.observe(container, { childList: true, subtree: true });
		container.__kokaToastObserver = observer;
		scanContainer(container);
	}

	function attach(container) {
		if (!container || container.__kokaToastAttached)
			return;

		container.__kokaToastAttached = true;
		observeContainer(container);
	}

	function waitForContainer() {
		var existing = $('#notifications') || $('#maincontent');

		if (existing) {
			attach(existing);
			return;
		}

		var done = false;
		var bodyObserver = null;
		var timeoutId = null;

		function finish(container) {
			if (done)
				return;
			done = true;

			if (bodyObserver)
				bodyObserver.disconnect();
			if (timeoutId)
				window.clearTimeout(timeoutId);

			if (container)
				attach(container);
		}

		bodyObserver = new MutationObserver(function () {
			var container = $('#notifications') || $('#maincontent');
			if (container)
				finish(container);
		});

		bodyObserver.observe(document.body, { childList: true, subtree: true });

		timeoutId = window.setTimeout(function () {
			finish($('#notifications') || $('#maincontent'));
		}, WAIT_MS);
	}

	function init() {
		/* Трей создаём заранее, чтобы CSS-позиционирование было готово. */
		if (document.body)
			tray();
		waitForContainer();
	}

	if (document.readyState === 'loading')
		document.addEventListener('DOMContentLoaded', init);
	else
		init();
})();
