#!/bin/sh
# CHaser League の常設マシン用まとめインストーラ。root で動かす:  sudo sh install.sh
#
#   保守プログラム (watcher: バックアップ・自動復元・状態の報告) と、
#   実行プログラム (runner: 試合を Docker の中で動かす) を、1 回で入れる。
#   足りないもの (Docker・Node.js) は、確認してから入れる (Debian / Ubuntu)。URL と合言葉は、ここで聞く。
#
#   sudo sh install.sh                  両方を入れる
#   sudo sh install.sh --only=watcher   保守プログラムだけ (Docker は要らない)
#   sudo sh install.sh --only=runner    実行プログラムだけ
#   sudo sh install.sh --yes            確認に、すべて「はい」と答える (聞かれた値は、環境変数で渡す。下記)
#
# 聞かずに済ませるとき (自動化): CHASER_URL / CHASER_ADMIN_TOKEN / CHASER_RUNNER_TOKEN を環境変数で渡す。
# 何度動かしてもよい (更新のときは、すでに合言葉が入っているものは、聞かない)。
set -eu

HERE=$(cd "$(dirname "$0")" && pwd)
ONLY=both
YES=0
for a in "$@"; do
  case "$a" in
    --only=watcher) ONLY=watcher ;;
    --only=runner) ONLY=runner ;;
    --yes|-y) YES=1 ;;
    *) echo "知らない引数です: $a" >&2; exit 1 ;;
  esac
done
WANT_W=0; WANT_R=0
[ "$ONLY" != runner ] && WANT_W=1
[ "$ONLY" != watcher ] && WANT_R=1

die() { echo "エラー: $*" >&2; exit 1; }
say() { echo "== $*"; }

[ "$(id -u)" -eq 0 ] || die "root で動かしてください: sudo sh install.sh"
command -v systemctl >/dev/null 2>&1 || die "systemd が見つかりません。このインストーラは、systemd のある Linux (Debian / Ubuntu など) 用です"

# はい / いいえ を聞く (--yes なら、聞かずに「はい」)
confirm() {
  [ "$YES" -eq 1 ] && return 0
  [ -t 0 ] || return 1
  printf '%s [y/N] ' "$1"
  read -r ans || ans=
  case "$ans" in y|Y|yes|YES|はい) return 0 ;; *) return 1 ;; esac
}

is_debian_like() {
  command -v apt-get >/dev/null 2>&1 && [ -r /etc/os-release ] && grep -Eqi '^(ID|ID_LIKE)=.*(debian|ubuntu)' /etc/os-release
}

# ---------------------------------------------------------------- Node.js 22 以上
node_ok() { [ -n "${1:-}" ] && [ -x "$1" ] && [ "$("$1" -p 'process.versions.node.split(".")[0]' 2>/dev/null || echo 0)" -ge 22 ]; }

NODE=${NODE:-$(command -v node || true)}
if ! node_ok "$NODE"; then
  PRIVATE_NODE=/opt/chaser-node/bin/node
  if node_ok "$PRIVATE_NODE"; then
    NODE=$PRIVATE_NODE
  else
    say "Node.js 22 以上が見つかりません"
    echo "   Debian / Ubuntu の標準の Node.js は古いので、公式の配布 (nodejs.org) から、/opt/chaser-node に入れます (ほかの Node.js には触れません)"
    confirm "   入れますか?" || die "Node.js 22 以上を入れて、もう一度動かしてください (入れたあと、sudo NODE=\$(command -v node) sh install.sh)"
    command -v curl >/dev/null 2>&1 || { is_debian_like && apt-get install -y curl || die "curl がありません。入れてください"; }
    command -v xz >/dev/null 2>&1 || { is_debian_like && apt-get install -y xz-utils || die "xz がありません。入れてください"; }
    case "$(uname -m)" in
      x86_64) ARCH=x64 ;;
      aarch64|arm64) ARCH=arm64 ;;
      *) die "この CPU ($(uname -m)) 用の Node.js を、自動では入れられません。自分で 22 以上を入れてください" ;;
    esac
    WORK=$(mktemp -d)
    trap 'rm -rf "$WORK"' EXIT
    BASE=https://nodejs.org/dist/latest-v22.x
    curl -fsSL "$BASE/SHASUMS256.txt" -o "$WORK/SHASUMS256.txt" || die "nodejs.org につながりません"
    FILE=$(grep -o "node-v[0-9.]*-linux-$ARCH.tar.xz" "$WORK/SHASUMS256.txt" | head -n 1)
    [ -n "$FILE" ] || die "Node.js の配布ファイルが見つかりません"
    curl -fSL "$BASE/$FILE" -o "$WORK/$FILE" || die "Node.js をダウンロードできません"
    (cd "$WORK" && grep " $FILE\$" SHASUMS256.txt | sha256sum -c -) || die "Node.js のダウンロードが壊れています。もう一度動かしてください"
    rm -rf /opt/chaser-node
    mkdir -p /opt/chaser-node
    tar -xJf "$WORK/$FILE" -C /opt/chaser-node --strip-components=1
    NODE=$PRIVATE_NODE
    say "Node.js $("$NODE" -v) を入れました"
  fi
fi
export NODE

# ---------------------------------------------------------------- Docker (実行プログラムだけ)
if [ "$WANT_R" -eq 1 ] && ! command -v docker >/dev/null 2>&1; then
  say "Docker が見つかりません"
  echo "   実行プログラムは、提出されたプログラムを Docker の中 (ネットなし・読み取り専用・上限つき) でしか動かしません"
  is_debian_like || die "Docker を、自分で入れてください (https://docs.docker.com/engine/install/)。入れたあと、もう一度動かしてください"
  confirm "   apt で docker.io を入れますか?" || die "Docker を入れて、もう一度動かしてください (実行プログラムなしで進めるなら: sudo sh install.sh --only=watcher)"
  apt-get update
  apt-get install -y docker.io
  systemctl enable --now docker
  say "Docker を入れました"
fi

# ---------------------------------------------------------------- URL と合言葉
has_token() { grep -Eq "^$2=.+" "$1" 2>/dev/null; }
# 伏せ字で聞く
ask_secret() {
  [ -t 0 ] || die "聞けません (端末ではありません)。環境変数 $2 で渡してください"
  printf '%s' "$1" >&2
  stty -echo 2>/dev/null || true
  read -r _v || _v=
  stty echo 2>/dev/null || true
  echo >&2
  printf '%s' "$_v"
}

URL=${CHASER_URL:-}
ADMIN_TOKEN=${CHASER_ADMIN_TOKEN:-}
RUNNER_TOKEN=${CHASER_RUNNER_TOKEN:-}
NEED_W=0; NEED_R=0
[ "$WANT_W" -eq 1 ] && ! has_token /etc/chaser-watcher/watcher.env LEAGUE_ADMIN_TOKEN && NEED_W=1
[ "$WANT_R" -eq 1 ] && ! has_token /etc/chaser-runner/runner.env LEAGUE_RUNNER_TOKEN && NEED_R=1

if [ "$NEED_W" -eq 1 ] || [ "$NEED_R" -eq 1 ]; then
  say "つなぐ先の設定"
  if [ -z "$URL" ]; then
    [ -t 0 ] || die "聞けません (端末ではありません)。環境変数 CHASER_URL で渡してください"
    printf 'Web サービスの URL (例: https://xxxx.onrender.com): '
    read -r URL || URL=
  fi
  URL=$(printf '%s' "$URL" | sed 's|/*$||')
  case "$URL" in
    https://?*) ;;
    http://localhost*|http://127.0.0.1*) ;;
    *) die "URL は https:// で始めてください (合言葉を送るため)" ;;
  esac
  if [ "$NEED_W" -eq 1 ] && [ -z "$ADMIN_TOKEN" ]; then
    echo "管理 API の合言葉: Render の LEAGUE_ADMIN_TOKEN と同じ値 (全データを読み書きできる強い権限)"
    ADMIN_TOKEN=$(ask_secret '  保守プログラム用の合言葉 (入力は表示されません): ' CHASER_ADMIN_TOKEN)
  fi
  if [ "$NEED_R" -eq 1 ] && [ -z "$RUNNER_TOKEN" ]; then
    echo "実行プログラムの合言葉: Render の LEAGUE_RUNNER_TOKEN と同じ値"
    RUNNER_TOKEN=$(ask_secret '  実行プログラム用の合言葉 (入力は表示されません): ' CHASER_RUNNER_TOKEN)
  fi
  [ "$NEED_W" -eq 1 ] && [ -z "$ADMIN_TOKEN" ] && die "管理 API の合言葉が空です"
  [ "$NEED_R" -eq 1 ] && [ -z "$RUNNER_TOKEN" ] && die "実行プログラムの合言葉が空です"
  if [ "$NEED_W" -eq 1 ] && [ "$NEED_R" -eq 1 ] && [ "$ADMIN_TOKEN" = "$RUNNER_TOKEN" ]; then
    die "2 つの合言葉は、別の値にしてください (片方が漏れても、もう片方の権限が渡らないように)"
  fi
fi

# ---------------------------------------------------------------- 入れる
if [ "$WANT_W" -eq 1 ]; then
  say "保守プログラムを入れます"
  if [ "$NEED_W" -eq 1 ]; then
    CHASER_URL=$URL CHASER_TOKEN=$ADMIN_TOKEN sh "$HERE/watcher/install.sh"
  else
    sh "$HERE/watcher/install.sh"
  fi
fi
if [ "$WANT_R" -eq 1 ]; then
  say "実行プログラムを入れます (Bot のイメージを作るので、初回は数分かかります)"
  if [ "$NEED_R" -eq 1 ]; then
    CHASER_URL=$URL CHASER_TOKEN=$RUNNER_TOKEN sh "$HERE/runner/install.sh"
  else
    sh "$HERE/runner/install.sh"
  fi
fi

say "終わりました"
[ "$WANT_W" -eq 1 ] && echo "  保守プログラムの様子:  journalctl -u chaser-watcher -f"
[ "$WANT_R" -eq 1 ] && echo "  実行プログラムの様子:  journalctl -u chaser-runner -f"
echo "  管理アプリの「ホーム」に、それぞれの通信が出れば、つながっています"
