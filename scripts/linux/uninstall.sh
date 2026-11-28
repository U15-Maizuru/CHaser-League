#!/bin/sh
# 保守プログラムと実行プログラムを、この Linux から外す。root で動かす:  sudo sh uninstall.sh [--purge]
# --purge: バックアップ・設定・専用の利用者も消す (付けないと、残す)。Docker と /opt/chaser-node (入れたなら) は、そのまま残す。
set -eu
HERE=$(cd "$(dirname "$0")" && pwd)
[ "$(id -u)" -eq 0 ] || { echo "エラー: root で動かしてください: sudo sh uninstall.sh" >&2; exit 1; }
sh "$HERE/watcher/uninstall.sh" "$@"
sh "$HERE/runner/uninstall.sh" "$@"
