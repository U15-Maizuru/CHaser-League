#!/bin/sh
# 実行プログラム (chaser-runner) を、この Linux に入れる。root で動かす:  sudo sh install.sh
# 何度動かしてもよい (設定ファイルは上書きしない。更新のときは、プログラムとイメージが入れ替わる)。
set -eu

NAME=chaser-runner
APP_DIR=/opt/$NAME
CONF_DIR=/etc/$NAME
CONF=$CONF_DIR/runner.env
DATA_DIR=/var/lib/$NAME
UNIT=/etc/systemd/system/$NAME.service
HERE=$(cd "$(dirname "$0")" && pwd)

die() { echo "エラー: $*" >&2; exit 1; }

[ "$(id -u)" -eq 0 ] || die "root で動かしてください: sudo sh install.sh"
command -v systemctl >/dev/null 2>&1 || die "systemd が見つかりません (systemctl がありません)。手動で動かす方法は README.txt を見てください"
command -v docker >/dev/null 2>&1 || die "Docker が見つかりません。提出されたプログラムは Docker の中でしか動かさないので、先に入れてください (Debian / Ubuntu なら: sudo apt install docker.io)"
getent group docker >/dev/null 2>&1 || die "docker グループがありません。Docker を入れ直してください"

NODE=${NODE:-$(command -v node || true)}
[ -n "$NODE" ] && [ -x "$NODE" ] || die "Node.js が見つかりません。Node 22 以上を入れてください (すでに入れてあるなら: sudo NODE=\$(command -v node) sh install.sh)"
NODE_MAJOR=$("$NODE" -p 'process.versions.node.split(".")[0]')
[ "$NODE_MAJOR" -ge 22 ] || die "Node.js が古すぎます ($("$NODE" -v))。22 以上にしてください"
NODE=$(readlink -f "$NODE")

# 専用の利用者 (ログインできない)。Docker を動かせるように docker グループに入れる
# ※ docker グループは、root とほぼ同じ権限。この PC では、他の用事に使わない専用の利用者だけにする
if ! id "$NAME" >/dev/null 2>&1; then
  useradd --system --home-dir "$DATA_DIR" --no-create-home --shell /usr/sbin/nologin --groups docker "$NAME"
  echo "利用者 $NAME を作りました (docker グループ)"
else
  usermod -aG docker "$NAME"
fi

# プログラムと、イメージの素材を入れ替える
rm -rf "$APP_DIR/lib" "$APP_DIR/docker" "$APP_DIR/py" "$APP_DIR/js"
install -d -m 0755 "$APP_DIR"
cp -R "$HERE/lib" "$HERE/docker" "$HERE/py" "$HERE/js" "$APP_DIR/"
chmod -R go-w,a+rX "$APP_DIR"
# 試合のたびに、提出されたプログラムを一時的に置く場所 (Docker が読めるよう、PrivateTmp ではなく、ここに置く)
install -d -m 0750 -o "$NAME" -g "$NAME" "$DATA_DIR" "$DATA_DIR/tmp"
install -d -m 0750 -o root -g "$NAME" "$CONF_DIR"

if [ ! -f "$CONF" ]; then
  install -m 0640 -o root -g "$NAME" "$HERE/runner.env.example" "$CONF"
  echo "設定ファイルを作りました: $CONF"
fi
# まとめインストーラ (や自動化) から、URL と合言葉が環境変数で渡されたら、設定に書く (引数には出さない)
if [ -n "${CHASER_URL:-}" ] && [ -n "${CHASER_TOKEN:-}" ]; then
  TMP=$(mktemp)
  awk '/^LEAGUE_SERVICE_URL=/ { print "LEAGUE_SERVICE_URL=" ENVIRON["CHASER_URL"]; next }
       /^LEAGUE_RUNNER_TOKEN=/ { print "LEAGUE_RUNNER_TOKEN=" ENVIRON["CHASER_TOKEN"]; next }
       { print }' "$CONF" > "$TMP"
  install -m 0640 -o root -g "$NAME" "$TMP" "$CONF"
  rm -f "$TMP"
fi

sed "s|@NODE@|$NODE|g" "$HERE/chaser-runner.service" > "$UNIT"
chmod 0644 "$UNIT"
systemctl daemon-reload
systemctl enable "$NAME" >/dev/null 2>&1

# Bot のイメージ (Python と JavaScript の両方。初回は、ネットから取るので、数分かかる)
echo "Bot のイメージを作っています…"
if ! (cd "$DATA_DIR" && setpriv --reuid="$NAME" --regid="$NAME" --groups=docker "$NODE" "$APP_DIR/lib/build-images.mjs"); then
  echo "イメージを作れませんでした。Docker が動いているか (systemctl status docker)、ネットにつながるかを見て、もう一度 sudo sh install.sh を動かしてください" >&2
  exit 1
fi

if grep -Eq '^LEAGUE_RUNNER_TOKEN=.+' "$CONF"; then
  systemctl restart "$NAME"
  echo "起動しました。様子:  journalctl -u $NAME -f"
else
  cat <<EOF

入れました (版 @VERSION@)。あと 1 つ:
  1. $CONF を開いて、LEAGUE_SERVICE_URL と LEAGUE_RUNNER_TOKEN を書く
       sudoedit $CONF
  2. 起動する
       sudo systemctl restart $NAME
  3. 様子を見る
       journalctl -u $NAME -f
(マシンの再起動のあとは、自動で立ち上がります)
EOF
fi
