#!/bin/sh
# Koka-слой для Zapret Manager из форка moseszz007/Zapret-Manager.
#
# Скачивает koka/bootstrap.sh из форка (с зеркалами) и запускает его:
# LuCI-режим без отдельной веб-панели, оформление Koka, карточки «Подбор» и
# «Тест» стратегий Zapret2, автофикс запуска Zapret2 после ребута и cron-сторож,
# возвращающий слой после самообновления панели.
#
# Используется мастером настройки Koka (setup-tasks.sh, задача zapret).
# Идемпотентно; можно запускать повторно:
#   sh /usr/share/koka/install-zapret-layer.sh

REPO="moseszz007/Zapret-Manager"
BRANCH="main"
B=/tmp/koka-bootstrap.sh
LOG=/tmp/koka-setup.log

fetch() {   # <url> <out>
	if command -v curl >/dev/null 2>&1; then
		curl -fsSL --connect-timeout 10 --max-time 60 -A koka-setup -o "$2" "$1" 2>/dev/null && return 0
	fi
	if command -v wget >/dev/null 2>&1; then
		wget -q -T 60 -O "$2" "$1" 2>/dev/null && return 0
	fi
	if command -v uclient-fetch >/dev/null 2>&1; then
		uclient-fetch -q -T 60 -O "$2" "$1" 2>/dev/null && return 0
	fi
	return 1
}

ok_out() { echo ">>> Koka-слой Zapret Manager применён"; exit 0; }

for u in \
	"https://raw.githubusercontent.com/$REPO/$BRANCH/koka/bootstrap.sh" \
	"https://cdn.jsdelivr.net/gh/$REPO@$BRANCH/koka/bootstrap.sh" \
	"https://gh-proxy.org/https://raw.githubusercontent.com/$REPO/$BRANCH/koka/bootstrap.sh" \
	"https://ghfast.top/https://raw.githubusercontent.com/$REPO/$BRANCH/koka/bootstrap.sh"
do
	rm -f "$B"
	fetch "$u" "$B" || continue
	# Проверяем, что скачался скрипт, а не HTML-заглушка.
	head -n 1 "$B" 2>/dev/null | grep -qx '#!/bin/sh' || continue
	sh -n "$B" 2>/dev/null || continue
	if sh "$B" >"$LOG" 2>&1; then
		rm -f "$B"
		ok_out
	fi
done
rm -f "$B"

# Запасной вариант: слой уже лежал на роутере с прошлой установки.
if [ -x /root/koka/install.sh ] && sh /root/koka/install.sh >"$LOG" 2>&1; then
	echo ">>> Koka-слой Zapret Manager применён (из /root/koka)"
	exit 0
fi

echo "!!! Не удалось применить Koka-слой Zapret Manager — лог: $LOG"
exit 1
