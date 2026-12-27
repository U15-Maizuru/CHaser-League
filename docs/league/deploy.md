# デプロイの手順（Render + 試合の実行プログラム）

> この手順で、Render に実際にデプロイして確かめた。Render の画面の項目名や設定が変わったときは、このファイルを直すこと。

```
Render (Web サービス + 永続ディスク)                  Docker の使えるマシン (実行プログラム)
  apps/service  ← Blockly CHaser・リーグの API・画面 ──────────▶  apps/runner (試合を問い合わせる)
                                                       Bot は Docker の中でだけ動かす
管理者の PC: invite remote ── 管理 API ──▶ Render
```

詳しい仕組みは [service.md](service.md)、参加コードは [invite.md](invite.md)。

## 0. 先に決めること

| | 内容 |
|---|---|
| Render のプラン | **Starter の Web サービス + 永続ディスク**を使う。無料の Web サービスには永続ディスクがなく、スピンダウン・再デプロイのたびに、提出・ランキング・棋譜・台帳が**消える**（[Render: Deploy for Free](https://render.com/docs/free)）。料金は [Render: Persistent Disks](https://render.com/docs/disks) と料金表で、契約前に確かめること |
| 台数 | **1 台だけ**。永続ディスクのあるサービスは、台数を増やせない（[Persistent Disks](https://render.com/docs/disks)）。Blockly CHaser の部屋もメモリ上にあり、1 プロセス前提 |
| 実行プログラム | Render ではなく、**Docker の使える別のマシン**（管理者の PC・VM など）。他人のプログラムを動かすので、Render の上では動かさない |
| ドメイン | **主催者のパスキーは、作ったときのドメインに結びつく**（[organizer.md](organizer.md)）。あとで独自のドメインに移すと、主催者全員がパスキーを作り直す（管理者が主催者コードを出し直す）ことになる。独自のドメインにする見込みがあるなら、主催者を作る前に移す |
| 再デプロイ | 永続ディスク付きは、再デプロイの間、短い停止が出る。進行中の Blockly CHaser の対戦は中断される。**GitHub に push するたびに、自動で再デプロイされる**（[自動デプロイ](#自動デプロイ)） |

## 1. 事前に作るもの（自分の PC で）

```bash
# 参加コードの秘密鍵 (失くすと、発行済みのコードは全部使えなくなる。安全な場所に保存する)
pnpm --filter @league/invite invite secret
# 合言葉 (実行プログラム用・管理 API 用。32 文字以上) を 2 つ。別々の値にする
node -e "console.log(require('crypto').randomBytes(24).toString('hex'))"
# Blockly CHaser の COMMON_KEY (ルームデータの認証キー。既定値は公開リポジトリに含まれるので、必ず変える)
node -e "console.log(require('crypto').randomBytes(16).toString('hex'))"
```

これらは、リポジトリ・ログ・チャットに貼らない。

## 2. Render に Web サービスを作る

Render の画面で「New → Web Service」、このリポジトリ（GitHub）を接続する。【項目名は Render の画面で確認】

| 項目 | 値 |
|---|---|
| Language / Runtime | Node（**22 以上**。`package.json` の `engines`） |
| Branch | **`main`**（このブランチへの push で自動デプロイされる） |
| Auto-Deploy | **After CI Checks Pass**（このリポジトリには CI がある。[自動デプロイ](#自動デプロイ)） |
| Instance Type | Starter（有料） |
| Build Command | `pnpm install --frozen-lockfile --prod=false && pnpm build` |
| Start Command | `cd apps/service && exec node --import tsx src/index.ts` （[メモリの使用量](#メモリの使用量)） |
| Health Check Path | `/healthz` （`{"ok":true}` を返す） |
| Disk | 名前は任意、容量 1GB 程度から。**Mount Path** は後で `LEAGUE_DATA_DIR` に設定する（例 `/var/data`） |

### メモリの使用量

Start Command は、`pnpm start` ではなく、`node` を直接起動する形にする。`pnpm start` でも動くが、起動に使った pnpm（2 つ）と
tsx の親のプロセスが、起動したあとも残って、メモリを使い続ける。

手元の Windows で、空のデータで起動した直後に測った値（Render の Linux では、数字は変わる。Render では、まだ測っていない）:

| 起動のしかた | 合計 | 内訳 |
|---|---|---|
| `pnpm start` | 約 400MB | サーバー 84MB、pnpm 約 200MB、tsx の親 44MB、esbuild 56MB、ほか（Windows だけのもの）約 20MB |
| `node` を直接 | 約 100〜140MB | サーバー 82MB、esbuild 19〜56MB |

- 変えると、サービスが起動し直す。永続ディスクがないときは、データが一度消えるので、**先に管理アプリでバックアップを取り**、
  管理アプリか保守プログラムを動かしたままにする（最新のバックアップから、自動で戻る。棋譜は戻らない）。
- うまく起動しないときは、`pnpm start` に戻す。

### ビルドの注意

- **pnpm**: `package.json` の `packageManager` は `pnpm@11.8.0`。Render の Node 環境で pnpm が使えるか（`corepack enable` が要るか）は、
  初回のビルドのログで確かめる。使えなければ、Build Command の先頭に `corepack enable &&` を足す。
- **devDependencies**: ビルド（`vite` など）には devDependencies が要る。`NODE_ENV=production` がビルドのときにも効くと、pnpm が
  devDependencies を入れない可能性がある。そのため Build Command に `--prod=false` を付けてある。
- **Electron**: ワークスペースにはデスクトップ版（`apps/desktop`）があり、`pnpm install` が Electron の本体（約 100MB）も取りに行く。
  Render のビルドでは不要。環境変数 `ELECTRON_SKIP_BINARY_DOWNLOAD=1`（Electron の公式の変数）で省けるはず。
- **ビルドの内容**: `pnpm build` は、Blockly CHaser の画面（`apps/web/dist`）・リーグの画面（`apps/league-web/dist`）・スマホの管理画面（`apps/manage-web/dist`）・主催者の画面（`apps/organize-web/dist`）を作る（`scripts/build-web.mjs`）。

## 自動デプロイ

Render は GitHub のリポジトリに接続していて、**設定したブランチに push（マージ）されると、自動でビルドして再デプロイする**
（[Render: Deploying on Render](https://render.com/docs/deploys)）。

| 気をつけること | 内容 |
|---|---|
| **デプロイするブランチ** | `main`。作業用のブランチは、デプロイされない。**`main` にマージした時点で、本番に出る** |
| **再起動の影響** | 再デプロイのたびにプロセスが入れ替わる。進行中の Blockly CHaser の対戦は中断される。実行プログラムが持っていた試合は、再起動後に結果を返しても「もう受け付けていません」(409) で断られ、レーティングには入らない。提出・レーティング・台帳は永続ディスクに残る |
| **対戦の少ない時間に** | 講習会・大会の最中は、`main` にマージしない（または、Render の Auto-Deploy を一時的に Off にする） |
| **CI** | `.github/workflows/ci.yml` が、push のたびに型検査・テスト (E2E を含む)・Blockly CHaser の画面のビルドを回す。「After CI Checks Pass」にすると、通らない版はデプロイされない（[Render の更新情報](https://render.com/changelog/skip-auto-deploying-if-ci-checks-fail)。CI のチェックが 1 つも検出されないと、デプロイしない） |
| **関係ない変更でも再デプロイされる** | 文書（`docs/`）・デスクトップ版（`apps/desktop/`）・実行プログラム（`apps/runner/`）を変えても、サービスは再デプロイされる。Render の **Build Filters**（Settings → Build & Deploy）で、「このパスが変わったときだけ」に絞れる（[Render: Monorepo Support](https://render.com/docs/monorepo-support)） |

Build Filters の設定:

- Included Paths: `apps/service/**`, `apps/server/**`, `apps/web/**`, `apps/league-web/**`, `apps/manage-web/**`, `apps/organize-web/**`, `packages/**`, `data/**`, `scripts/**`, `package.json`, `pnpm-lock.yaml`, `pnpm-workspace.yaml`, `tsconfig.base.json`
- Ignored Paths: `docs/**`, `apps/desktop/**`, `apps/runner/**`, `e2e/**`
  (スマホの管理画面 `apps/manage-web/**` と主催者の画面 `apps/organize-web/**` はサービスが配るので、除かない。管理アプリ・常設 PC 用アプリの `apps/admin/**`・`apps/station/**`・`apps/watcher/**` は、サービスのビルドに入らないので、除いてよい)

サービスが依存するパッケージ（`packages/driver`・`referee`・`league`・`invite`・`runner-protocol`）は、実行プログラムとも共有しているので、
`packages/**` は含めたままにする。

## 3. 環境変数（Render の Environment）

| 環境変数 | 値 |
|---|---|
| `LEAGUE_INVITE_SECRET` | **必須**。手順 1 の秘密鍵 |
| `LEAGUE_DATA_DIR` | **必須（永続ディスクを使うため）**。ディスクの Mount Path（例 `/var/data`）。未設定だと、消えるディレクトリに保存される |
| `COMMON_KEY` | 推奨。手順 1 の値。未設定だと、起動ログに警告が出る |
| `LEAGUE_RUNNER_TOKEN` | 実行プログラムを使うなら必須。32 文字以上。**ないと試合が行われない** |
| `LEAGUE_ADMIN_TOKEN` | 参加コードを発行するなら必須。32 文字以上。実行プログラムの合言葉とは別の値 |
| `LEAGUE_LANGUAGES` | 既定 `javascript`。Python も受けるなら `javascript,python` |
| `LEAGUE_ANCHORS` | 組み込みの AI を使わないなら `off`（既定は使う） |
| `LEAGUE_ACTIVE_DAYS` | ログインも提出もない人を対戦から外すまでの日数（既定 30）。登録は残る |
| `LEAGUE_CODE_DAYS` | 新しいグループと一般参加のグループに発行するコードの、既定の有効日数（既定 30） |
| `LEAGUE_APPLY_MODE` | 一般参加を常に受け付けるなら `manual`（既定 `off`: 管理アプリで時間を決めて開く）。`LEAGUE_ADMIN_TOKEN` が要る |
| `LEAGUE_JOIN_MAX_PER_DAY` | 一般参加で入れる人数の、全体の 1 日の上限（既定 50） |
| `LEAGUE_PUBLIC_ORIGIN` | 省略可。外から見た URL（例 `https://<サービス名>.onrender.com`。パスは付けない）。主催者の画面の送り元の確かめとパスキーに使う。省略すると、要求の Host から作る |
| `NODE_ENV` | `production`（クッキーを https だけで送る）。Render が既定で入れる場合がある |
| `ELECTRON_SKIP_BINARY_DOWNLOAD` | `1`（上の注意） |
| `PORT` | Render が決めるので設定しない（コードは `PORT` を読む） |

## 4. 初回の確認

1. デプロイのログに、`listening on http://localhost:... (league data: /var/data, ...)` が出る。
   `[設定] ...` が出て落ちるときは、メッセージのとおり環境変数を直す（`LEAGUE_INVITE_SECRET` が短い、など）。
2. `https://<サービス名>.onrender.com/healthz` が `{"ok":true}` を返す。
3. `/league/` でリーグの画面（ログイン）が出る。`/` は Blockly CHaser の画面。
4. 管理者の PC から、試しに一括発行して、そのコードで `/league/` にログインできることを確かめる:
   ```bash
   # names.txt は 1 行 1 人のニックネーム (本名は入れない)
   LEAGUE_URL=https://<サービス名>.onrender.com LEAGUE_ADMIN_TOKEN=... \
     pnpm --filter @league/invite invite remote issue --labels names.txt --group 試し --out codes.csv
   ```
5. **再デプロイしても、発行済みのコードが残る**ことを確かめる（永続ディスクが効いているか。`invite remote list`）。
   データの置き場の使用量（`diskBytes`）と、実行プログラムとの通信は、ログインして `/api/league/status` で見られる。

## 5. 試合を動かすマシン

試合を動かす「実行プログラム」は、**Docker の使えるマシンなら、どこでもよい**（管理者の PC、学校の PC、クラウドの VM など）。
Render には、実行プログラムのほうから取りに行く（外からの接続は受けない）。つなぐ先は、設定の 3 つだけ（`apps/runner/.env.example`）。
動かす場所を変えるときは、**マシンを移して、同じ設定で起動するだけ**（コードや Render 側の変更は要らない）。

| 設定 | 内容 |
|---|---|
| `LEAGUE_SERVICE_URL` | Render の URL（**https** だけ。localhost を除く。合言葉を送るため） |
| `LEAGUE_RUNNER_TOKEN` | Render の `LEAGUE_RUNNER_TOKEN` と同じ合言葉 |
| `LEAGUE_RUNNER_ID` | 省略可。ログに出る名前（既定はマシンの名前） |

Node 22 以上・pnpm・Docker・git を入れて、リポジトリを取ってくる。

```bash
pnpm install --frozen-lockfile
cp apps/runner/.env.example apps/runner/.env    # 開いて、URL と合言葉を書く (.env は git に入らない)
pnpm --filter @league/runner build-images       # Bot のイメージを作る (初回と、Dockerfile・py/ を変えたとき)
                                               # 組み込みの AI は Python で動くので、JavaScript だけを受け付けるときも、Python のイメージが要る
pnpm --filter @league/runner start              # 起動 (Docker が動いていないと、起動しない)
```

- イメージは、Python と JavaScript の両方を作る（受け付ける言語を変えたとき、作り直さなくてよいように）。
- Windows では、Docker Desktop を入れて、**起動しておく**。実行プログラムを止めている間（PC の電源を切る・スリープする・コンソールを閉じる）は、試合が進まない。
- 試合は、同時に 1 つだけ渡される。結果は、Web サービスの審判で再生し直して確かめてから、レーティングに入れる。
- 隔離の内容（ネットなし・読み取り専用・メモリ/プロセス数/CPU の上限）は [rules.md](rules.md)。

### 試合を動かすマシンのネットワーク

一般参加を開くと、Web で見つけた知らない人のプログラムも、このマシンで動く。Docker の隔離（ネットなし・特権なし・root でない・読み取り専用・
プロセス数とメモリの上限。`packages/driver/src/docker.ts`）で守っているが、コンテナから抜け出される弱点がゼロとは言えない。
抜け出されたときに、ほかの PC へ広がらないように、次のようにしておく（コードではなく、置き方の決まり）。

- 試合を動かすマシンは、ほかの PC と別のネットワークに置く（ゲスト用の Wi-Fi や、別の VLAN）
- そのマシンのファイアウォールは、Web サービスへの外向きの通信だけを許し、ほかは（特に同じネットワークの中は）閉じる
- 共有フォルダ・保存したパスワード・リモートデスクトップの資格を置かない。個人のデータや秘密も置かない
- Docker（WSL）と OS を、いつも新しくしておく

### 常時動かす（常設の PC・クラウドの VM など）

- **Windows の常設 PC**: 保守プログラムと実行プログラムを 1 つにした、トレイ常駐のアプリがある（[station.md](station.md)）。Docker Desktop が要る。
- **まとめて入れる（推奨）**: 保守プログラム（[watcher.md](watcher.md)）と実行プログラムを、1 つの tar.gz にして、`sudo sh install.sh` 1 回で入れられる。
  Docker と Node.js 22 以上がなければ、確認してから入れる（Debian / Ubuntu。Node.js は nodejs.org から `/opt/chaser-node` へ。ほかの Node.js には触れない）。
  URL と 2 つの合言葉は、その場で聞く（伏せ字）。`--only=watcher` / `--only=runner` で片方だけも可。

  ```bash
  pnpm package:linux                            # 開発 PC で。→ dist/chaser-league-<版>-linux.tar.gz
  # 常設の Linux で
  tar xzf chaser-league-<版>-linux.tar.gz && cd chaser-league-<版> && sudo sh install.sh
  ```

  2 つは、利用者・設定ファイル・合言葉が別のまま動く。**Linux での実機の確認は、まだ**（Windows で、tar.gz を作ることと、中身の一覧と、まとめたプログラムが起動して設定の不足を知らせることだけ確かめた）。
- 実行プログラムだけを個別に入れる場合。Docker と Node 22 以上が要る（リポジトリも `pnpm install` も、常設のマシンでは要らない）。

  ```bash
  pnpm --filter @league/runner package          # 開発 PC で。→ apps/runner/dist/chaser-runner-<版>-linux.tar.gz
  # 常設の Linux で
  tar xzf chaser-runner-<版>-linux.tar.gz && cd chaser-runner-<版>
  sudo sh install.sh                            # Bot のイメージも作る (初回は数分)。更新も同じ
  sudoedit /etc/chaser-runner/runner.env        # URL と合言葉
  sudo systemctl restart chaser-runner
  ```

  専用の利用者 `chaser-runner`（ログイン不可）で動く。Docker を動かすため `docker` グループに入る（root とほぼ同じ権限なので、この利用者で他のことはしない）。
  保守プログラムとは、利用者・設定ファイル・合言葉を分けてある（同じマシンに両方入れてもよい）。
- Google Cloud の無料枠（e2-micro）で動かす場合は、リージョン（米国の 3 か所だけ）・ディスクの種類・通信量（月 1GB まで）に条件がある。
  1 ペアの報告の大きさ・e2-micro での性能（時間切れが出ないか）は、この作り直しでは測っていない。

### プロキシが要る環境（学校など）

- **実行プログラム（runner）と保守プログラム（watcher）**: `pnpm ... start` が、Node のプロキシ対応（`--use-env-proxy`）つきで起動する。
  環境変数 `HTTPS_PROXY`（`https://` のサーバーへ）と、必要なら `HTTP_PROXY`・`NO_PROXY`（プロキシを通さない宛先）を決めて、起動する。
  ```powershell
  $env:HTTPS_PROXY = "http://proxy.example.jp:8080"; pnpm --filter @league/runner start
  ```
  環境変数がなければ、これまでどおり、直接つなぐ。`.env` に書いても効かない（Node が、起動の最初にしか読まないため）。この起動オプションは、新しい Node（22 系の後半）にしかない。手元の 22.23 では起動することを確かめた。古い 22 系で、起動オプションが通らないときは、Node を上げる（どの版から入ったかは、確かめていない）。
- **管理アプリ**: 通信を Chromium の層（`net.fetch`）で行うので、**OS のプロキシ設定（Windows の「プロキシ」・自動構成スクリプト）に、そのまま従う**。アプリ側の設定は要らない。
- **本物のプロキシを通した通信は、確かめていない**。ユーザー名とパスワードを聞かれるプロキシ（認証つき）は、対応していない（管理アプリは、認証の画面を出さない）。

## 6. 運用

- **データが消えたとき・コードが使えなくなったとき**: 参加者が「参加コードが違います」と言ってきたら、入力の間違いのほかに、サーバーのデータが消えていることを疑う。
  `invite remote list` が空なら、データが消えている。管理アプリの「サーバー」→「データ」の完全バックアップから戻す（自動で戻す設定なら、空になったのに気づいた時点で戻る）。
  バックアップもなければ、一括発行で発行し直して配る（提出・ランキングは失われる）。
  消えていないのに通らないときは、**`LEAGUE_INVITE_SECRET` が、以前と同じか**を確かめる（違うと、コードが通らない）。
- **ディスク**: 提出・棋譜（既定 14 日で消える）・台帳が増える。使用量を見て、足りなくなる前に増やす
  （最小サイズ・拡張・縮小の条件は、Render の文書を見る）。
- **更新**: `main` に push（マージ）すると、自動で再デプロイされる（[自動デプロイ](#自動デプロイ)）。
- **秘密鍵**: `LEAGUE_INVITE_SECRET` を変えると、発行済みのコードが全部使えなくなる。漏れたとき以外は変えない。別に控えておく。
- **失効**: `invite remote revoke --serial N`（通し番号は `invite remote list` で見る）。すぐに効く。

## 7. 足りないもの

- `render.yaml`（Blueprint）はない。設定は、上の表を画面で入れる。
- 試合を動かすマシンの性能は、使うマシンで見る。負荷の見積もりは [scheduling.md](scheduling.md)。
