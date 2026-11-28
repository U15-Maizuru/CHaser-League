#!/bin/sh
# 実行プログラムを、この Linux から外す。root で動かす:  sudo sh uninstall.sh
# 設定 (/etc/chaser-runner) は残す。設定と専用の利用者まで消すなら、--purge を付ける。Bot のイメージも消す。
set -eu

NAME=chaser-runner
[ "$(id -u)" -eq 0 ] || { echo "エラー: root で動かしてください: sudo sh uninstall.sh" >&2; exit 1; }

systemctl disable --now "$NAME" >/dev/null 2>&1 || true
rm -f "/etc/systemd/system/$NAME.service"
systemctl daemon-reload
rm -rf "/opt/$NAME" "/var/lib/$NAME"
echo "外しました。設定は、残してあります (/etc/$NAME)"

if [ "${1:-}" = "--purge" ]; then
  rm -rf "/etc/$NAME"
  id "$NAME" >/dev/null 2>&1 && userdel "$NAME" || true
  echo "設定と、専用の利用者も消しました"
fi
