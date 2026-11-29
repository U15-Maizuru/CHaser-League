#!/bin/sh
# 保守プログラムを、この Linux から外す。root で動かす:  sudo sh uninstall.sh
# バックアップ (/var/lib/chaser-watcher) と設定 (/etc/chaser-watcher) は、残す。消すなら、--purge を付ける。
set -eu

NAME=chaser-watcher
[ "$(id -u)" -eq 0 ] || { echo "エラー: root で動かしてください: sudo sh uninstall.sh" >&2; exit 1; }

systemctl disable --now "$NAME" >/dev/null 2>&1 || true
rm -f "/etc/systemd/system/$NAME.service"
systemctl daemon-reload
rm -rf "/opt/$NAME"
echo "外しました。バックアップと設定は、残してあります (/var/lib/$NAME, /etc/$NAME)"

if [ "${1:-}" = "--purge" ]; then
  rm -rf "/var/lib/$NAME" "/etc/$NAME"
  id "$NAME" >/dev/null 2>&1 && userdel "$NAME" || true
  echo "バックアップと設定と、専用の利用者も消しました"
fi
