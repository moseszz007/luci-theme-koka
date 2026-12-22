#!/bin/sh
# Задачи мастера настройки Koka — перенос компонентов из Start_setup_OpenWrt.
#   setup-tasks.sh <task> <netid> <autostart> <luci>
# Пишет прогресс в stdout и завершает строкой __KOKA_DONE__ 0|1.

TASK="$1"
NETID="$2"
AUTO="$3"
LANUI="$4"
DONE="__KOKA_DONE__"

say() { echo ">>> $1"; }
fail() { echo "!!! $1"; echo "$DONE 1"; exit 1; }
ok() { echo "$DONE 0"; exit 0; }

if command -v apk >/dev/null 2>&1; then
	PM="apk add"
	ALLOW="--allow-untrusted"
else
	PM="opkg install"
	ALLOW=""
fi

fetch() {	# <url> <out>
	if command -v curl >/dev/null 2>&1; then
		curl -fsSL --connect-timeout 10 --max-time 120 -A koka-setup -o "$2" "$1" && return 0
	fi
	if command -v wget >/dev/null 2>&1; then
		wget -q -T 120 -O "$2" "$1" && return 0
	fi
	if command -v uclient-fetch >/dev/null 2>&1; then
		uclient-fetch -q -T 120 -O "$2" "$1" && return 0
	fi
	return 1
}

case "$TASK" in
base)
	say "Базовый набор пакетов"
	$PM nano unzip ttyd luci-app-ttyd luci-i18n-ttyd-ru \
		luci-app-filemanager luci-i18n-filemanager-ru luci-i18n-base-ru \
		|| fail "Не удалось установить базовые пакеты"
	;;
dnsproxy)
	say "DNS-прокси: демон и LuCI"
	$PM dnsproxy >/dev/null 2>&1 || true
	sh /usr/share/koka/install-app.sh luci-app-dnsproxy || fail "Не удалось установить luci-app-dnsproxy"
	;;
dnsproxy-config)
	say "Готовый конфиг DNS-прокси"
	sh /usr/share/koka/apply-dnsproxy-config.sh || fail "Не удалось применить конфиг dnsproxy"
	;;
zapret)
	# Мой Zapret Manager — только из форка moseszz007/Zapret-Manager, с зеркалами
	# и проверкой, что скачался скрипт, а не HTML «not found» от провайдера.
	say "Zapret Manager"
	_zm_urls="
https://raw.githubusercontent.com/moseszz007/Zapret-Manager/main/ZapretManager_LuCI.sh
https://cdn.jsdelivr.net/gh/moseszz007/Zapret-Manager@main/ZapretManager_LuCI.sh
https://gh-proxy.org/https://raw.githubusercontent.com/moseszz007/Zapret-Manager/main/ZapretManager_LuCI.sh
https://ghfast.top/https://raw.githubusercontent.com/moseszz007/Zapret-Manager/main/ZapretManager_LuCI.sh
"
	_zm_ok=0
	for _u in $_zm_urls; do
		rm -f /tmp/koka-zapret.sh
		fetch "$_u" /tmp/koka-zapret.sh || continue
		head -n 1 /tmp/koka-zapret.sh 2>/dev/null | grep -qx '#!/bin/sh' || continue
		grep -q '^# Version:' /tmp/koka-zapret.sh 2>/dev/null || continue
		grep -q 'ZM_INSTALLER_EOF' /tmp/koka-zapret.sh 2>/dev/null || continue
		sh -n /tmp/koka-zapret.sh 2>/dev/null || continue
		_zm_ok=1
		break
	done
	[ "$_zm_ok" = 1 ] || { rm -f /tmp/koka-zapret.sh; fail "Не удалось скачать установщик Zapret Manager: GitHub и зеркала не ответили"; }
	sh /tmp/koka-zapret.sh || fail "Установщик Zapret Manager завершился с ошибкой"
	rm -f /tmp/koka-zapret.sh
	# Установщик из форка сам применяет Koka-слой; если не получилось — применяем здесь.
	if [ -x /root/koka/install.sh ] && grep -q 'z2t_' /opt/zapret-manager-luci/mod/zapret.sh 2>/dev/null; then
		echo ">>> Koka-слой Zapret Manager применён установщиком"
	else
		sh /usr/share/koka/install-zapret-layer.sh || fail "Не удалось применить Koka-слой Zapret Manager"
	fi
	;;
splify)
	say "Splify2"
	fetch "https://gitlab.com/xyzmean/splify2/-/raw/main/install.sh" /tmp/koka-splify.sh \
		|| fail "Не удалось скачать установщик Splify2"
	sh /tmp/koka-splify.sh || fail "Установщик Splify2 завершился с ошибкой"
	rm -f /tmp/koka-splify.sh
	;;
fix-apk)
	say "Фикс APK в LuCI"
	if [ -f /usr/libexec/package-manager-call ]; then
		sed -i 's/action="add"/action="add --allow-untrusted"/g' /usr/libexec/package-manager-call
		say "Фикс применён"
	else
		fail "Это не OpenWrt 25.12 — фикс не нужен"
	fi
	;;
zerotier)
	say "ZeroTier: демон и панель"
	$PM zerotier luci-app-zerotier luci-i18n-zerotier-ru >/dev/null 2>&1 \
		|| $PM zerotier luci-app-zerotier >/dev/null 2>&1 \
		|| $PM zerotier \
		|| fail "Не удалось установить ZeroTier"
	sh /usr/share/koka/install-app.sh luci-app-zerotier >/dev/null 2>&1 || true

	if [ -n "$NETID" ]; then
		case "$NETID" in
			*[!0-9a-fA-F]*) fail "Network ID должен быть 16 hex-символов" ;;
		esac
		if [ ${#NETID} -ne 16 ]; then
			fail "Network ID должен быть 16 hex-символов"
		fi
		NETID=$(printf '%s' "$NETID" | tr 'A-F' 'a-f')
		if ! uci -q show zerotier 2>/dev/null | grep -q "\.id='$NETID'"; then
			sid=$(uci add zerotier network)
			uci set "zerotier.$sid.id=$NETID"
			uci set "zerotier.$sid.allow_managed=1"
			uci set "zerotier.$sid.allow_global=0"
			uci set "zerotier.$sid.allow_default=0"
			uci set "zerotier.$sid.allow_dns=0"
			say "Сеть $NETID добавлена"
		fi
	fi

	if [ "$AUTO" = "1" ]; then
		uci -q get zerotier.global >/dev/null 2>&1 || uci set zerotier.global=zerotier
		uci set zerotier.global.enabled='1'
		[ -x /etc/init.d/zerotier ] && /etc/init.d/zerotier enable >/dev/null 2>&1 || true
	else
		[ -x /etc/init.d/zerotier ] && /etc/init.d/zerotier disable >/dev/null 2>&1 || true
	fi
	uci commit zerotier

	if [ "$LANUI" = "1" ]; then
		uci set firewall.luci_zerotier=rule
		uci set firewall.luci_zerotier.name='Allow-LuCI-ZeroTier'
		uci set firewall.luci_zerotier.src='*'
		uci set firewall.luci_zerotier.device='zt*'
		uci set firewall.luci_zerotier.proto='tcp'
		uci set firewall.luci_zerotier.dest_port='80 443'
		uci set firewall.luci_zerotier.target='ACCEPT'
		uci commit firewall
	fi

	[ -x /etc/init.d/zerotier ] && /etc/init.d/zerotier restart >/dev/null 2>&1 || true
	[ -x /etc/init.d/firewall ] && /etc/init.d/firewall reload >/dev/null 2>&1 || true
	;;
*)
	fail "Неизвестная задача: $TASK"
	;;
esac

rm -f /tmp/luci-indexcache.* >/dev/null 2>&1
rm -rf /tmp/luci-modulecache >/dev/null 2>&1
ok
