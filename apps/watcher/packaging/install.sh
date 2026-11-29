#!/bin/sh
# 保守プログラム (chaser-watcher) を、この Linux に入れる。root で動かす:  sudo sh install.sh
# 何度動かしてもよい (設定ファイルは上書きしない。更新のときは、プログラムだけ入れ替わる)。
set -eu

NAME=chaser-watcher
APP_DIR=/opt/$NAME
CONF_DIR=/etc/$NAME
CONF=$CONF_DIR/watcher.env
DATA_DIR=/var/lib/$NAME
UNIT=/etc/systemd/system/$NAME.service
HERE=$(cd "$(dirname "$0")" && pwd)

die() { echo "エラー: $*" >&2; exit 1; }

[ "$(id -u)" -eq 0 ] || die "root で動かしてください: sudo sh install.sh"
command -v systemctl >/dev/null 2>&1 || die "systemd が見つかりません (systemctl がありません)。手動で動かす方法は README.txt を見てください"

# Node 22 以上 (sudo だと PATH が変わるので、見つからなければ NODE=/path/to/node を渡す)
NODE=${NODE:-$(command -v node || true)}
[ -n "$NODE" ] && [ -x "$NODE" ] || die "Node.js が見つかりません。Node 22 以上を入れてください (すでに入れてあるなら: sudo NODE=\$(command -v node) sh install.sh)"
NODE_MAJOR=$("$NODE" -p 'process.versions.node.split(".")[0]')
[ "$NODE_MAJOR" -ge 22 ] || die "Node.js が古すぎます ($("$NODE" -v))。22 以上にしてください"
NODE=$(readlink -f "$NODE")

# 専用の利用者 (ログインできない)
if ! id "$NAME" >/dev/null 2>&1; then
  useradd --system --home-dir "$DATA_DIR" --no-create-home --shell /usr/sbin/nologin "$NAME"
  echo "利用者 $NAME を作りました"
fi

install -d -m 0755 "$APP_DIR"
install -m 0644 "$HERE/watcher.mjs" "$APP_DIR/watcher.mjs"
install -d -m 0750 -o "$NAME" -g "$NAME" "$DATA_DIR"
install -d -m 0750 -o root -g "$NAME" "$CONF_DIR"

# 設定ファイル: 合言葉が入るので、root と専用の利用者だけが読める。すでにあれば、そのまま残す
if [ ! -f "$CONF" ]; then
  install -m 0640 -o root -g "$NAME" "$HERE/watcher.env.example" "$CONF"
  echo "設定ファイルを作りました: $CONF"
fi
# まとめインストーラ (や自動化) から、URL と合言葉が環境変数で渡されたら、設定に書く (引数には出さない)
if [ -n "${CHASER_URL:-}" ] && [ -n "${CHASER_TOKEN:-}" ]; then
  TMP=$(mktemp)
  awk '/^LEAGUE_SERVICE_URL=/ { print "LEAGUE_SERVICE_URL=" ENVIRON["CHASER_URL"]; next }
       /^LEAGUE_ADMIN_TOKEN=/ { print "LEAGUE_ADMIN_TOKEN=" ENVIRON["CHASER_TOKEN"]; next }
       { print }' "$CONF" > "$TMP"
  install -m 0640 -o root -g "$NAME" "$TMP" "$CONF"
  rm -f "$TMP"
fi

sed "s|@NODE@|$NODE|g" "$HERE/chaser-watcher.service" > "$UNIT"
chmod 0644 "$UNIT"
systemctl daemon-reload
systemctl enable "$NAME" >/dev/null 2>&1

# 合言葉が入るまでは、起動しない (起動しても、設定エラーで止まるだけなので)
if grep -Eq '^LEAGUE_ADMIN_TOKEN=.+' "$CONF"; then
  systemctl restart "$NAME"
  echo "起動しました。様子:  journalctl -u $NAME -f"
else
  cat <<EOF

入れました (版 @VERSION@)。あと 1 つ:
  1. $CONF を開いて、LEAGUE_SERVICE_URL と LEAGUE_ADMIN_TOKEN を書く
       sudoedit $CONF
  2. 起動する
       sudo systemctl restart $NAME
  3. 様子を見る
       journalctl -u $NAME -f
(マシンの再起動のあとは、自動で立ち上がります)
EOF
fi
