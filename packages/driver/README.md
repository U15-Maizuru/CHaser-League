# @league/driver

提出された Bot を、書き換えずに動かし、審判 (`@league/referee`) とつないで 1 試合を進める。

- Bot の言語 (Python / Blockly の JavaScript)・隔離 (Docker)・時間の制限・容量の上限: [docs/league/rules.md](../../docs/league/rules.md)
- `playMatch` が入口。`sandbox: 'docker'` が他人のコード用、`'none'` は自分のコードの確認用 (他人のコードに使わない)。
- Docker のイメージ: `docker/` (`pnpm --filter @league/runner build-images` で作る)
