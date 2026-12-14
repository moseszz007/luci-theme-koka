'use strict';
/*
 * Koka: живая скорость WAN в хиро дашборда + копирование IP по нажатию.
 * Работает только на admin-status-koka.
 */
(function () {
	var STATS_CMD = 'for d in /sys/class/net/*; do n=${d##*/}; ' +
		'[ -r "$d/statistics/rx_bytes" ] && echo "$n $(cat "$d/statistics/rx_bytes") $(cat "$d/statistics/tx_bytes")"; done';
	var timer = null;
	var prev = null;
	var hist = [];

	function fmtRate(v) {
		v = Math.max(0, v || 0);
		if (v >= 1048576) return (v / 1048576).toFixed(1) + ' МиБ/с';
		if (v >= 1024) return Math.round(v / 1024) + ' КиБ/с';
		return Math.round(v) + ' Б/с';
	}

	function fmtCompact(v) {
		v = Math.max(0, v || 0);
		if (v >= 1048576) return (v / 1048576).toFixed(1) + 'M';
		if (v >= 1024) return Math.round(v / 1024) + 'K';
		return Math.round(v) + 'B';
	}

	function parseStats(text) {
		var out = {};

		(text || '').split('\n').forEach(function (line) {
			var m = line.trim().split(/\s+/);
			if (m.length >= 3)
				out[m[0]] = { rx: parseInt(m[1], 10) || 0, tx: parseInt(m[2], 10) || 0 };
		});

		return out;
	}

	function isDashboard() {
		return document.body && document.body.getAttribute('data-page') === 'admin-status-koka';
	}

	function copyText(text, el) {
		var done = function () {
			el.classList.add('is-copied');
			el.title = 'Скопировано';
			window.setTimeout(function () {
				el.classList.remove('is-copied');
				el.title = 'Нажмите, чтобы скопировать';
			}, 1200);
		};

		var fallback = function () {
			var ta = document.createElement('textarea');
			ta.value = text;
			ta.style.position = 'fixed';
			ta.style.opacity = '0';
			document.body.appendChild(ta);
			ta.select();
			try { document.execCommand('copy'); done(); } catch (e) {}
			document.body.removeChild(ta);
		};

		if (navigator.clipboard && navigator.clipboard.writeText) {
			navigator.clipboard.writeText(text).then(done).catch(fallback);
			return;
		}

		fallback();
	}

	/* Видимая вёрстка дашборда: топология с WAN-узлом; запасной вариант — плитки. */
	function heroHost() {
		var sub = document.querySelector('.koka-topo-sub[data-topo="wan"]');
		var node = sub && sub.closest ? sub.closest('.koka-topo-node') : null;

		if (node)
			return { node: node, value: sub, topo: true };

		var tile = document.querySelector('.koka-hero-metrics .koka-metric');

		if (tile)
			return { node: tile, value: tile.querySelector('b'), topo: false };

		return null;
	}

	function ensureLive(host) {
		var sub = host.node.querySelector('.koka-metric-live');

		if (sub)
			return sub;

		sub = document.createElement('span');
		sub.className = 'koka-metric-live' + (host.topo ? ' koka-topo-live' : '');
		sub.innerHTML = '<span class="rx">↓ <b>0</b></span><span class="tx">↑ <b>0</b></span>';
		host.node.appendChild(sub);

		var NS = 'http://www.w3.org/2000/svg';
		var svg = document.createElementNS(NS, 'svg');
		var area = document.createElementNS(NS, 'path');
		var line = document.createElementNS(NS, 'path');

		svg.setAttribute('viewBox', '0 0 52 14');
		svg.setAttribute('preserveAspectRatio', 'none');
		svg.setAttribute('class', 'koka-hero-spark' + (host.topo ? ' koka-hero-spark-inline' : ''));
		area.setAttribute('class', 'area');
		line.setAttribute('class', 'line');
		svg.appendChild(area);
		svg.appendChild(line);

		if (host.topo)
			sub.appendChild(svg);
		else
			host.node.appendChild(svg);

		if (host.value && /^[0-9a-f:.]+$/i.test((host.value.textContent || '').trim())) {
			host.value.classList.add('koka-copyable');
			host.value.title = 'Нажмите, чтобы скопировать';
			host.value.addEventListener('click', function (ev) {
				ev.preventDefault();
				ev.stopPropagation();
				copyText((host.value.textContent || '').trim(), host.value);
			});
		}

		return sub;
	}

	function tick() {
		if (!isDashboard())
			return;

		var host = heroHost();
		if (!host)
			return;

		Promise.all([
			L.require('network').then(function (network) {
				return network.getNetworks();
			}).catch(function () { return []; }),
			L.require('fs').then(function (fs) {
				return fs.exec('/bin/sh', [ '-c', STATS_CMD ]);
			}).catch(function () { return null; })
		]).then(function (res) {
			var nets = res[0] || [];
			var stats = parseStats(res[1] && res[1].stdout);
			var wan = nets.filter(function (n) { return /^wan/i.test(n.getName()); })[0] ||
				nets.filter(function (n) { return n.isUp && n.isUp(); })[0] || null;
			var dev = wan && wan.getL3Device ? wan.getL3Device() : null;
			var devName = dev && dev.getName ? dev.getName() : 'pppoe-wan';
			var st = stats[devName] || stats['wan'] || null;
			var now = Date.now();
			var rx = 0, tx = 0;

			if (st && prev && now > prev.t) {
				var dt = (now - prev.t) / 1000;
				rx = Math.max(0, (st.rx - prev.rx) / dt);
				tx = Math.max(0, (st.tx - prev.tx) / dt);
			}

			if (st)
				prev = { t: now, rx: st.rx, tx: st.tx };

			var sub = ensureLive(host);
			var fmt = host.topo ? fmtCompact : fmtRate;
			var rxEl = sub.querySelector('.rx b'), txEl = sub.querySelector('.tx b');

			rxEl.textContent = fmt(rx);
			txEl.textContent = fmt(tx);
			rxEl.title = fmtRate(rx);
			txEl.title = fmtRate(tx);

			hist.push(rx + tx);
			if (hist.length > 12)
				hist.shift();

			var max = 1;
			hist.forEach(function (v) { if (v > max) max = v; });

			var pts = [];
			for (var i = 0; i < 12; i++) {
				var v = hist[hist.length - 12 + i] || 0;
				pts.push((i * 52 / 11).toFixed(1) + ' ' + (14 - Math.max(1, v / max * 11)).toFixed(1));
			}

			var d = 'M' + pts.join(' L');
			var svg = host.node.querySelector('.koka-hero-spark');
			if (svg) {
				svg.querySelector('.line').setAttribute('d', d);
				svg.querySelector('.area').setAttribute('d', d + ' L52 14 L0 14 Z');
			}
		}).catch(function () {});
	}

	function start() {
		if (timer)
			return;

		/* До прихода данных красим фон оптимистично в зелёный,
		 * чтобы при обновлении не было синего/красного всплеска. */
		if (isDashboard()) {
			var b = document.body.style;
			if (!b.getPropertyValue('--koka-glow-a')) {
				b.setProperty('--koka-glow-a', '#34d399');
				b.setProperty('--koka-glow-b', '#2dd4bf');
				b.setProperty('--koka-glow-c', '#7aa2ff');
			}
		}

		tick();
		timer = window.setInterval(tick, 2500);
	}

	if (document.readyState === 'loading')
		document.addEventListener('DOMContentLoaded', start);
	else
		start();
})();
