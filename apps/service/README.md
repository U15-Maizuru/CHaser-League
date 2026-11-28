# @league/service

Web サービスの本体。Blockly CHaser を同じ http サーバーに取り付け、リーグの API (`/api/league`)・実行プログラムへの試合の受け渡し (`/api/runner`)・管理 API (`/api/admin`) を足す。

- 構成・API・環境変数: [docs/league/service.md](../../docs/league/service.md)
- 実行プログラムとのやりとり: [docs/league/runner.md](../../docs/league/runner.md) (`src/runner-queue.ts`)
- デプロイ: [docs/league/deploy.md](../../docs/league/deploy.md)
