#!/bin/sh
# Apply the standalone Koka theme: icon set, interface icons, LuCI activation.
# Runs from the package postinst and from a manual install.
set -e

DIR="$(cd "$(dirname "$0")" && pwd)"

# 1. Clean up the old "skin over footstrap" install (r19 and older).
CSS=/www/luci-static/footstrap/cascade.css
HEAD=/usr/share/ucode/luci/template/themes/footstrap/partials/head.ut
if [ -f "$CSS.bak-koka" ]; then
	cp "$CSS.bak-koka" "$CSS"
	rm -f "$CSS.bak-koka"
fi
if [ -f "$HEAD.bak-koka" ]; then
	cp "$HEAD.bak-koka" "$HEAD"
	rm -f "$HEAD.bak-koka"
fi
rm -f /www/luci-static/footstrap/koka-icon-bust.js
rm -f /www/luci-static/resources/view/status/koka_[0-9]*.js

# 2. Вернуть стоковые иконки LuCI, если старые версии темы их перезаписали.
#    Свои иконки тема больше не копирует в luci-base: они лежат в
#    /luci-static/koka/icons/ и подставляются на лету (koka-icon-bust.js),
#    поэтому обновление luci-base их не затирает.
ICONS=/www/luci-static/resources/icons
for bak in "$ICONS"/*.bak-koka; do
	[ -e "$bak" ] || continue
	cp "$bak" "${bak%.bak-koka}"
	rm -f "$bak"
done

# 3. Снять старый патч списка интерфейсов, если он остался от прошлых версий.
IFACE_JS=/www/luci-static/resources/view/network/interfaces.js
if [ -f "$IFACE_JS.bak-koka" ]; then
	cp "$IFACE_JS.bak-koka" "$IFACE_JS"
	rm -f "$IFACE_JS.bak-koka"
fi

# 4. Internet Detector — часть темы: демон, LuCI-приложение и первый экземпляр.
detector_dl() {	# <url> <out>
	if command -v curl >/dev/null 2>&1; then
		curl -fsSL --connect-timeout 10 --max-time 60 -A koka-install -o "$2" "$1" && return 0
	fi
	if command -v wget >/dev/null 2>&1; then
		wget -q -T 60 -O "$2" "$1" && return 0
	fi
	if command -v uclient-fetch >/dev/null 2>&1; then
		uclient-fetch -q -T 60 -O "$2" "$1" && return 0
	fi
	return 1
}

fetch_detector_daemon() {
	_branch="24.10"
	if command -v apk >/dev/null 2>&1; then
		_branch="25.12"
	fi

	_api="/tmp/koka-idet-api.json"
	detector_dl "https://api.github.com/repos/gSpotx2f/packages-openwrt/contents/$_branch" "$_api" || return 1
	[ -s "$_api" ] || return 1

	_file=$(tr ',' '\n' < "$_api" | grep '"name"' \
		| grep -F "internet-detector" | grep -v -F "luci-" \
		| head -n 1 | cut -d'"' -f4)
	rm -f "$_api"
	[ -n "$_file" ] || return 1

	detector_dl "https://github.com/gSpotx2f/packages-openwrt/raw/master/$_branch/$_file" \
		"/tmp/$_file" || return 1

	if command -v apk >/dev/null 2>&1; then
		apk add --allow-untrusted "/tmp/$_file"
	else
		opkg install "/tmp/$_file"
	fi
	_rc=$?
	rm -f "/tmp/$_file"
	return $_rc
}

ensure_detector() {
	if command -v apk >/dev/null 2>&1; then
		_pm="apk add"
	else
		_pm="opkg install"
	fi

	if [ ! -x /usr/bin/internet-detector ]; then
		echo 'Installing Internet Detector daemon...'
		$_pm internet-detector >/dev/null 2>&1 || true
		if [ ! -x /usr/bin/internet-detector ]; then
			fetch_detector_daemon >/tmp/koka-detector.log 2>&1 || true
		fi
	fi

	[ -x /usr/bin/internet-detector ] || return 0

	if [ ! -f /www/luci-static/resources/view/internet-detector.js ] && [ -x /usr/share/koka/install-app.sh ]; then
		echo 'Installing Internet Detector UI...'
		/usr/share/koka/install-app.sh luci-app-internet-detector >/tmp/koka-detector.log 2>&1 || true
	fi

	$_pm luci-i18n-internet-detector-ru >/dev/null 2>&1 || true

	[ -f /etc/config/internet-detector ] || touch /etc/config/internet-detector

	# Koka: patched detector view — кэш данных формы для быстрых повторных загрузок.
	DET_VIEW=/www/luci-static/resources/view/internet-detector.js
	DET_PATCH=/usr/share/koka/internet-detector.js
	if [ -f "$DET_VIEW" ] && [ -f "$DET_PATCH" ]; then
		if ! grep -q "koka-id-appdata" "$DET_VIEW"; then
			[ -f "$DET_VIEW.bak-koka" ] || cp "$DET_VIEW" "$DET_VIEW.bak-koka"
			cp "$DET_PATCH" "$DET_VIEW"
		fi
	fi
	rm -f /tmp/luci-indexcache.*
	rm -rf /tmp/luci-modulecache

	if ! uci -q show internet-detector 2>/dev/null | grep -q "=instance"; then
		wan_dev=""
		if command -v jsonfilter >/dev/null 2>&1; then
			wan_dev=$(ubus call network.interface.wan status 2>/dev/null | jsonfilter -e '@.l3_device' 2>/dev/null)
			[ -n "$wan_dev" ] || wan_dev=$(ubus call network.interface.wan status 2>/dev/null | jsonfilter -e '@.device' 2>/dev/null)
		fi
		[ -n "$wan_dev" ] || wan_dev="wan"

		uci set internet-detector.wan=instance
		uci set internet-detector.wan.iface="$wan_dev"
		uci set internet-detector.wan.type='internet'
		uci set internet-detector.wan.description='WAN'
		uci set internet-detector.wan.hosts='ya.ru'
		uci set internet-detector.wan.check_type='1'
		uci set internet-detector.wan.interval_up='30'
		uci set internet-detector.wan.interval_down='5'
		uci set internet-detector.wan.connection_attempts='2'
		uci set internet-detector.wan.connection_timeout='2'
		uci set internet-detector.wan.enabled='1'
	fi

	if [ -z "$(uci -q get internet-detector.config.mode)" ]; then
		uci set internet-detector.config=main
		uci set internet-detector.config.mode='1'
	fi
	uci commit internet-detector

	if [ -x /etc/init.d/internet-detector ]; then
		/etc/init.d/internet-detector enable >/dev/null 2>&1 || true
		/etc/init.d/internet-detector restart >/dev/null 2>&1 || true
	fi
}

ensure_detector

# Ширина контента по умолчанию: 1440 → 1680 для широких мониторов.
if [ "$(uci -q get koka.settings.content_width)" = "1440" ]; then
	uci set koka.settings.content_width='1680'
	uci commit koka
fi

# 5. Runtime directory for the appearance page uploads.
mkdir -p /etc/koka

# 6. Register the theme and make it active.
uci set luci.themes.Koka='/luci-static/koka'
uci set luci.main.mediaurlbase='/luci-static/koka'
uci commit luci

# 7. Drop LuCI caches so new templates and CSS are picked up.
rm -f /tmp/luci-indexcache.*
rm -rf /tmp/luci-modulecache

# 8. Register the settings object luci.koka in rpcd (shared config for all devices).
#    rpcd reads /usr/libexec/rpcd only at start, so a theme update needs one reload.
if command -v ubus >/dev/null 2>&1 && ! ubus -S list 2>/dev/null | grep -qx 'luci\.koka'; then
	/etc/init.d/rpcd restart >/dev/null 2>&1
elif ! ubus -v list luci.koka 2>/dev/null | grep -q '"run_setup"'; then
	# Появились новые методы мастера — rpcd читает /usr/libexec/rpcd только при старте.
	/etc/init.d/rpcd restart >/dev/null 2>&1
elif ! ubus -v list luci.koka 2>/dev/null | grep -q '"version"'; then
	# Новый метод проверки версии темы (свежесть вкладки) — тоже нужен рестарт.
	/etc/init.d/rpcd restart >/dev/null 2>&1
fi

echo 'Koka theme applied. Hard-refresh the browser (Ctrl+F5).'
