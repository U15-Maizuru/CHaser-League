# @league/runner

試合の実行プログラム。Docker の使えるマシンで動き、Web サービスから試合を取りに行って、結果を返す。

- 動き・リース・調べ方: [docs/league/runner.md](../../docs/league/runner.md)
- 設置・起動: [docs/league/deploy.md](../../docs/league/deploy.md) の「5. 試合を動かすマシン」
- 設定: [.env.example](.env.example) (`LEAGUE_SERVICE_URL`・`LEAGUE_RUNNER_TOKEN`・`LEAGUE_RUNNER_ID`)

```bash
pnpm --filter @league/runner build-images   # Bot のイメージを作る (初回と Dockerfile を変えたとき)
pnpm --filter @league/runner start
pnpm --filter @league/runner package        # Linux 用の tar.gz (systemd)
```

他人のプログラムを動かすので、本番は必ず Docker で動かす。
