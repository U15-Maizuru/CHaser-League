# @blockly-chaser/server

Blockly CHaser のサーバー (Node + socket.io)。ルーム・参加・マッチ・観戦・CPU・タイムアウト・切断・HTTP API。

- 単体で起動する: `pnpm --filter @blockly-chaser/server dev` / `start`
- リーグでは、`apps/service` が既存の http サーバーに取り付けて使う ([docs/league/service.md](../../docs/league/service.md))。
- イベントの仕様: [docs/rewrite/01-socket-spec.md](../../docs/rewrite/01-socket-spec.md)
