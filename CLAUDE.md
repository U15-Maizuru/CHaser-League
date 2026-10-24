# blockly-chaser (v3 再構築)

小学生向けビジュアルプログラミング (Blockly / Python) で CHaser ゲームを遊ぶアプリ。
旧版 (Express+EJS+jQuery) の全面再構築。旧版: `..\blockly-chaser-maizuru-legacy` (参照専用、ここからコピーするときは出典を明記)。

## 構成
- `packages/engine` — ゲーム規則 (純粋関数、サーバー/ブラウザ/Python橋渡しで共有)
- `packages/protocol` — Socket.io イベントとペイロードの型
- `apps/server` — Node + socket.io (ルーム/対戦/CPU/マップ)
- `apps/web` — Vite + React + TypeScript (PC・タブレット対応、PWA)
- `apps/desktop` — Electron
- `e2e` — Playwright
- `docs/rewrite` — 計画・仕様

## ルール
- TypeScript strict。コメントは日本語。
- コミットは Conventional Commits (feat/fix/chore/docs/refactor/test)。
- 旧版の機能を落とさない。保存データ (Blockly保存形式・クリア記録) は互換を保つ。
- UI 変更は実機 (Electron とタブレットブラウザ) で確認してから完了とする。
