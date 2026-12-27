# CHaser League

U15舞鶴プロコン向けの CHaser の遊び場。

- **Blockly CHaser** — ブロック (Blockly) と Python で CHaser を学び・作り・対戦する。ブラウザ・タブレット・デスクトップ版 (Electron)
- **リーグ** — 作った Bot を出すと、自動で対戦して、ランキングを出す

このリポジトリは、Blockly CHaser v3 (`blockly-chaser-maizuru`) をフォークして、リーグを足していくもの。
Blockly CHaser の再構築の計画は [docs/rewrite/plan.md](docs/rewrite/plan.md)、進み具合は [docs/rewrite/05-progress.md](docs/rewrite/05-progress.md)。

# リーグ
仕様と運用は [docs/league/](docs/league/) にある。

| 知りたいこと | 文書 |
|---|---|
| Web サービス・API・環境変数 | [service.md](docs/league/service.md) |
| 試合の実行プログラムの動き・調べ方 | [runner.md](docs/league/runner.md) |
| 対戦の選び方・負荷・ランキング | [scheduling.md](docs/league/scheduling.md) |
| 審判・Bot の隔離・時間の制限 | [rules.md](docs/league/rules.md) |
| デプロイ・常設の PC | [deploy.md](docs/league/deploy.md)・[station.md](docs/league/station.md)・[watcher.md](docs/league/watcher.md) |
| 参加コード・管理アプリ・組み込みの AI | [invite.md](docs/league/invite.md)・[admin.md](docs/league/admin.md)・[anchors.md](docs/league/anchors.md) |

各パッケージ・アプリの入口は、それぞれの `README.md`。

# 版の番号
いまの版は **3.3.0**。変更の記録は [CHANGELOG.md](CHANGELOG.md)。

- Blockly CHaser・リーグ・管理アプリ・station などは、**全部同じ番号**で上げる (利用者から見ると、どれも Blockly CHaser の一部なので)。
  旧版 (blockly-chaser-maizuru-legacy) は 2.7.0+MZ まで。この版は 3 から始める。
- 上げるときは `node scripts/set-version.mjs <版>`。全部の `package.json` と、.blch に書く版 (`APP_VERSION`) を書き換える。
  CHANGELOG.md に書き足し、`v<版>` のタグを付ける。
- station は、版が変わったときだけ Bot の Docker イメージを作り直すので、実行環境を変えたリリースでは必ず上げる。

# Blockly CHaser

## 開発
```bash
pnpm install
pnpm typecheck
pnpm test                      # 単体・統合テスト (e2e を含む。e2e だけなら下)
pnpm --filter @blockly-chaser/e2e test    # Playwright (デスクトップ / タブレット横 / タブレット縦)。前面で実行すること
```

## 起動
| 使い方 | コマンド | 備考 |
|---|---|---|
| 開発 (画面だけ再読み込みが速い) | `pnpm --filter @blockly-chaser/server dev` と `pnpm --filter @blockly-chaser/web dev` | 画面は http://localhost:5173、サーバーは 3000。LAN 内の端末からも開ける |
| 本番と同じ構成 | `pnpm --filter @blockly-chaser/web build` → `pnpm --filter @blockly-chaser/server start` | サーバーが画面を配信する (http://localhost:3000) |
| デスクトップ版 (Electron) | `pnpm --filter @blockly-chaser/desktop start` | サーバーと画面を同梱。同じネットワークの端末から接続できる (メニュー「ファイル」→「他の端末から接続するアドレス」) |

## 配布
```bash
pnpm --filter @blockly-chaser/desktop dist:win    # Windows (ポータブル版の exe)。apps/desktop/release/ に出る
pnpm --filter @blockly-chaser/desktop dist:mac    # macOS (dmg)。macOS 上で実行すること
```
- 配布版は、画面 (`web/`) とゲームのデータ (`data/`) を `resources/` の下に置き、サーバーが読む。
- ポートは 3000 を優先し、使用中なら空いているポートを使う (`BLOCKLY_CHASER_PORT` で変更できる)。
- VS Code の端末などで `ELECTRON_RUN_AS_NODE=1` が設定されていると、Electron がただの Node として動いて起動に失敗する。`pnpm --filter @blockly-chaser/desktop start` はこの変数を外して起動するが、`electron` を直接呼ぶときは自分で外すこと。

## オフライン (PWA)
- 本番ビルドの画面は Service Worker で、画面のファイル (約 4MB) を保存する。いちど開いたあとは、ネットワークがなくても「まなぶ」と「つくる (ひとりで練習)」が使える。
- Python の実行環境 (約 14MB) と漢字の読みの辞書 (約 17MB) は、サーバーの通信量を抑えるため、**使ったときに**保存する。オフラインで Python を使うには、その端末で一度、つながっているときに Python を使っておく (画面が新しくなっても、保存したものを使い続ける)。デスクトップ版は、アプリの中に持っているので、最初からオフラインで使える。
- 対戦・マップのアップロードにはサーバーが要る。
- https か localhost でないと、ブラウザは Service Worker を許さない。LAN 内の別の端末から `http://<IP>:3000` で開く場合は、オフライン機能は働かない (通常の利用には影響しない)。
