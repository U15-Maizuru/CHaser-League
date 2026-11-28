# 常設 PC 用アプリ（apps/station、Windows）

常設の Windows PC に入れて、**保守プログラム（[watcher](watcher.md)）と実行プログラム（runner、[deploy.md](deploy.md) の「試合を動かすマシン」）を、1 つのアプリで動かす・見張る**もの。
Node.js も pnpm も、リポジトリも要らない（Electron の中の Node で動かす）。Linux の常設マシンは、[deploy.md](deploy.md) の「常時動かす」のパッケージ。

```
トレイ (常駐) ─ CHaser League Station
   ├─ 子プロセス: 保守プログラム (管理 API の合言葉だけを持つ)
   └─ 子プロセス: 実行プログラム (実行プログラムの合言葉だけを持つ。Docker Desktop を使う)
```

## 入れ方・使い方

```bash
pnpm --filter @league/station dist:win    # → apps/station/release/CHaser League Station Setup <版>.exe (署名なし)
```

1. 常設の PC に、**Docker Desktop** を入れて、起動しておく（実行プログラムを動かすなら）。
2. `Setup ... .exe` を動かす（利用者ごとに入る。管理者権限は要らない）。署名がないので、Windows に警告が出る（「詳細情報」→「実行」）。
3. 開いた画面に、Web サービスの URL と、2 つの合言葉（Render の `LEAGUE_ADMIN_TOKEN` と `LEAGUE_RUNNER_TOKEN`。別の値）を入れて、「保存して、動かす」。
   初回は、Bot のイメージ（Python と JavaScript）を作るので、数分かかる。
4. ウィンドウを閉じても、トレイで動き続ける。終了は、トレイの「終了」。**Windows にログインすると、自動で起動する**（画面は出ない。画面の設定で外せる）。

実行プログラムは、Docker が動いていないと起動できない。その間は、「Docker が動いていません」と出して、間をあけて（5 秒から最大 1 分）試し続ける。
Docker Desktop を起動すれば、自動でつながる。

## 作り

| | |
|---|---|
| `src/main/main.ts` | トレイ・ウィンドウ・子プロセスの起動。合言葉は、メインだけが持つ |
| `src/main/supervisor.ts` | 子プロセスの見張り（落ちたら、間をあけて起こし直す。設定の間違いなら、待たずに理由を出す）。テストあり |
| `src/main/settings.ts` | 設定の保存。合言葉は、OS の機能（safeStorage = Windows のログインに紐づく暗号化）で暗号化する。テストあり |
| `src/main/proxy.ts` | Windows のプロキシ設定の答え（`PROXY host:port; DIRECT` など）を読んで、子プロセスに渡す環境変数にする。テストあり |
| `src/engine/` | 子プロセスの入口。プロキシの差し込み（`proxy.ts`）を先に読み込んでから、`apps/watcher`・`apps/runner` の本体を動かす |
| `src/renderer/` | 画面（素の HTML・JS）。合言葉は、メインから受け取らない（入っているかだけ） |
| `build.mjs` | メインと、`apps/watcher`・`apps/runner` を、それぞれ 1 つのファイルにまとめる。Bot のイメージの素材は `packages/driver` から写す |

- 子プロセスは、Electron 自身を Node として使う（`ELECTRON_RUN_AS_NODE`）。Electron 33 は Node 20 で、保守プログラムが Node 20 で動くことは、手元のサービスにつないで確かめた。
- 2 つの子プロセスには、それぞれの合言葉だけを、環境変数で渡す（片方が、もう片方の合言葉を持たない）。
- データの置き場（バックアップ・設定・記録）は、`%APPDATA%\CHaser League Station` の下（画面の「データの場所を開く」）。バックアップには、ニックネーム・提出されたプログラムが入るので、共有しない。

## プロキシ

設定は要らない。**Windows のプロキシ設定（自動構成スクリプト PAC を含む）に、自動で従う**（管理アプリと同じ）。

- 子プロセスの Node（Electron 内蔵の Node 20）は、Windows のプロキシ設定を見ない。そこで、メインが、サーバーへの経路を、Chromium の機能（`session.resolveProxy`）で解決して、
  子プロセスの環境変数（`HTTPS_PROXY`・`HTTP_PROXY`）で渡す。子プロセスは、先頭で読み込む `src/engine/proxy.ts`（undici の `EnvHttpProxyAgent`）が、その環境変数に従う。
- どのプロキシを使ったかは、画面の「記録」に出る（「プロキシ ○○:8080 を通します」「直接つなぎます」）。つながらなくなって待機に入るたびに、読み直す。
- **Windows の環境変数 `HTTPS_PROXY` が、すでにあれば、それを優先する**（Windows の設定は聞かない）。`NO_PROXY` も効く。
- SOCKS は、使えないので飛ばす（PAC の答えの、次の候補を見る）。使えるものがなければ、直接つなぐ。

確かめたこと（手元で）: 子プロセス（Electron 内蔵の Node 20）が、プロキシがあれば通り、届かないプロキシなら失敗し、`NO_PROXY` の宛先なら直接つながること。
`resolveProxy` の答えの読み取りは、単体テストで確かめた。**この PC には Windows のプロキシ設定がなく、`resolveProxy` が実際に `PROXY ...` を返す場合は、確かめていない**。

## まだないもの・注意

- **Windows の実機で、通しの確認はしていない**（インストーラーで入れる・Docker Desktop で試合を動かす・ログイン時の自動起動・PC の再起動をまたいだ動作）。確かめたのは、ビルド・スモーク起動・テスト・Node 20 での保守プログラムの通信まで。
- **プロキシ（学校など）は、対応している（下の「プロキシ」）が、本物のプロキシでは、確かめていない**。ユーザー名とパスワードを聞かれるプロキシ（認証つき）は、対応していない。
- **Docker のプロキシは、別**。Bot のイメージを作るとき（Docker がネットから取る）は、Docker Desktop の設定（Settings → Resources → Proxies）で決める。このアプリの設定は、効かない。
- 署名がない。自動更新もない（新しい版は、Setup を入れ直す。設定は残る）。
- Mac は対象にしていない。
