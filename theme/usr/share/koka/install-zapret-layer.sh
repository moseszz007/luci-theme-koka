#!/bin/sh
# Koka-слой для Zapret Manager из форка moseszz007/Zapret-Manager:
# LuCI-режим без отдельной веб-панели, Koka-оформление, карточки Zapret2
# (подбор и тест стратегий), автофикс запуска Zapret2 после ребута и cron-сторож,
# возвращающий слой после самообновления панели.
#
# Используется мастером настройки Koka (setup-tasks.sh, задача zapret) после
# установки Zapret Manager. Идемпотентно; можно запускать повторно:
#   sh /usr/share/koka/install-zapret-layer.sh

REPO="moseszz007/Zapret-Manager"
BRANCH="main"
KT=/tmp/koka-zm-layer
TGZ="$KT.tgz"
LOG=/tmp/koka-zm-layer.log

fetch() {   # <url> <out>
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

for u in \
	"https://codeload.github.com/$REPO/tar.gz/refs/heads/$BRANCH" \
	"https://github.com/$REPO/archive/refs/heads/$BRANCH.tar.gz" \
	"https://gh-proxy.org/https://github.com/$REPO/archive/refs/heads/$BRANCH.tar.gz" \
	"https://ghfast.top/https://github.com/$REPO/archive/refs/heads/$BRANCH.tar.gz"
do
	rm -rf "$KT" "$TGZ"
	fetch "$u" "$TGZ" || continue
	mkdir -p "$KT"
	tar -xzf "$TGZ" -C "$KT" 2>/dev/null || continue
	ki="$(find "$KT" -type f -path '*/koka/install.sh' 2>/dev/null | head -n 1)"
	[ -n "$ki" ] || continue
	if sh "$ki" >"$LOG" 2>&1; then
		rm -rf "$KT" "$TGZ"
		echo ">>> Koka-слой Zapret Manager применён"
		exit 0
	fi
done
rm -rf "$KT" "$TGZ"

# Запасной вариант: слой уже лежал на роутере с прошлой установки.
if [ -x /root/koka/install.sh ] && sh /root/koka/install.sh >"$LOG" 2>&1; then
	echo ">>> Koka-слой Zapret Manager применён (из /root/koka)"
	exit 0
fi

echo "!!! Не удалось применить Koka-слой Zapret Manager — лог: $LOG"
exit 1
