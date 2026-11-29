#!/bin/sh
# Установка LuCI-приложения с GitHub Releases (только пакеты moseszz007/*).
# Вывод идёт в /tmp/koka-pkg.log; в конце маркер "__KOKA_DONE__ 0" (успех)
# или "__KOKA_DONE__ 1" (ошибка).

PKG="$1"
DONE="__KOKA_DONE__"

case "$PKG" in
	luci-app-dnsproxy|luci-app-internet-detector|luci-app-zerotier) ;;
	*)
		echo "ОШИБКА: пакет '$PKG' не разрешён."
		echo "$DONE 1"
		exit 1
		;;
esac

REPO="moseszz007/$PKG"
API="https://api.github.com/repos/$REPO/releases/latest"
LATEST="https://github.com/$REPO/releases/latest"

fail() {
	echo "ОШИБКА: $1"
	echo "$DONE 1"
	exit 1
}

fetch() {
	if command -v curl >/dev/null 2>&1; then
		curl -fsSL --connect-timeout 8 --max-time 30 -A "koka-install" "$1" && return 0
		return 1
	fi
	if command -v wget >/dev/null 2>&1; then
		wget -q -T 30 -O - "$1" && return 0
		return 1
	fi
	if command -v uclient-fetch >/dev/null 2>&1; then
		uclient-fetch -q -T 30 -O - "$1" && return 0
		return 1
	fi
	return 1
}

head_location() {
	if command -v curl >/dev/null 2>&1; then
		curl -fsSI --connect-timeout 8 --max-time 20 -A "koka-install" "$LATEST" 2>/dev/null \
			| tr -d '\r' | sed -n 's#^[Ll]ocation: .*/tag/v\{0,1\}\([^/[:space:]]*\).*#\1#p' | head -n 1
		return 0
	fi
	if command -v wget >/dev/null 2>&1; then
		wget -q -S --spider -T 20 "$LATEST" 2>&1 \
			| tr -d '\r' | sed -n 's#^ *[Ll]ocation: .*/tag/v\{0,1\}\([^/[:space:]]*\).*#\1#p' | head -n 1
		return 0
	fi
	return 1
}

latest_version() {
	_v=$(fetch "$API" | tr ',' '\n' | grep '"tag_name"' | head -n 1 | cut -d '"' -f4)
	[ -z "$_v" ] && _v=$(head_location)
	printf '%s' "${_v#v}"
}

download() {
	rm -f "$2"
	if command -v curl >/dev/null 2>&1; then
		curl -fsSL --connect-timeout 10 --max-time 180 -A "koka-install" -o "$2" "$1" \
			&& [ -s "$2" ] && return 0
	fi
	if command -v wget >/dev/null 2>&1; then
		wget -q -T 180 -O "$2" "$1" && [ -s "$2" ] && return 0
	fi
	if command -v uclient-fetch >/dev/null 2>&1; then
		uclient-fetch -q -T 180 -O "$2" "$1" && [ -s "$2" ] && return 0
	fi
	return 1
}

if command -v apk >/dev/null 2>&1; then
	MGR="apk"
	EXT="apk"
elif command -v opkg >/dev/null 2>&1; then
	MGR="opkg"
	EXT="ipk"
else
	fail "не найден ни apk, ни opkg"
fi

echo "Пакетный менеджер: $MGR"
echo "Смотрю последний релиз $REPO…"

VER=$(latest_version)
[ -n "$VER" ] || fail "GitHub не ответил (ни API, ни редирект releases/latest)"
echo "Последний релиз: $VER"

if [ "$MGR" = "apk" ]; then
	CUR=$(apk list -I "$PKG" 2>/dev/null | head -n 1 | awk '{print $1}')
else
	CUR=$(opkg list-installed "$PKG" 2>/dev/null | head -n 1 | awk '{print $1}')
fi

[ -n "$CUR" ] && echo "Уже установлено: $CUR"

if [ "$EXT" = "apk" ]; then
	URL="https://github.com/$REPO/releases/download/v$VER/$PKG-$VER.apk"
	KEY="https://github.com/$REPO/releases/download/v$VER/$PKG.rsa.pub"
else
	URL="https://github.com/$REPO/releases/download/v$VER/${PKG}_${VER}_all.ipk"
fi

echo "Скачиваю $PKG $VER…"
download "$URL" "/tmp/$PKG.$EXT" || fail "не удалось скачать $URL"

if [ "$MGR" = "apk" ]; then
	mkdir -p /etc/apk/keys
	if [ ! -s "/etc/apk/keys/$PKG.rsa.pub" ]; then
		download "$KEY" "/etc/apk/keys/$PKG.rsa.pub" >/dev/null 2>&1 || \
			echo "Ключ подписи не скачался — ставлю с --allow-untrusted"
	fi
	echo "Устанавливаю…"
	apk add --allow-untrusted "/tmp/$PKG.$EXT" || fail "apk add завершился с ошибкой"
else
	echo "Устанавливаю…"
	opkg install "/tmp/$PKG.$EXT" || fail "opkg install завершился с ошибкой"
fi

rm -f "/tmp/$PKG.$EXT" 2>/dev/null
rm -f /tmp/luci-indexcache* 2>/dev/null
rm -rf /tmp/luci-modulecache/ 2>/dev/null
[ -x /etc/init.d/rpcd ] && /etc/init.d/rpcd reload >/dev/null 2>&1

echo "Готово: $PKG $VER установлен."
echo "$DONE 0"
