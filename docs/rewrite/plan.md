# 再構築計画

## 決定事項
- フロント: Vite + React + TypeScript (strict)。状態管理は Zustand。
- 旧版は置き換える (並走しない)。新規リポジトリで開発し、完成後に切り替える。
- 対応端末: PC (Win/Mac, Electron) + タブレット (ブラウザ/PWA で LAN 内サーバーへ接続)。
- 見た目は刷新。デザイントークンから作り直す。

## 構成
pnpm workspace: `packages/engine` / `packages/protocol` / `apps/server` / `apps/web` / `apps/desktop` / `e2e`

## 画面構成
ホーム ─ まなぶ(チュートリアル) / つくる(ワークスペース: ブロック基本・発展・Python をタブ切替) / たたかう(CPU・ルーム参加・観戦) / マップ

## タブレット前提の設計
- Blockly はタッチ操作前提 (大きめフライアウト)。盤面は縦横回転でレイアウト切替。
- ホバー依存の操作を作らない。画面キーボード表示時も入力欄が隠れない。
- ファイル保存/読込は iPad 等の実機で経路を確認する。

## フェーズ
- Phase 0: 機能インベントリ / Socket 仕様書 / エンジン重複調査 / 保存互換仕様 / 旧版E2E / タブレット実機確認
- Phase 1: 土台 (TS, Vite+React, トークン, CI)
- Phase 2: engine 抽出 (旧 `chaser/*.test.js` を移植して合格条件に)
- Phase 3: サーバー分割・protocol 型付け
- Phase 4: フロント移植 (ワークスペース→チュートリアル→対戦/観戦→マップエディタ→Python)
- Phase 5: Electron・配布
- Phase 6: アクセシビリティ・性能・ユーザーテスト

## 未確認事項 (Phase 0 で確認)
- server.js / encode_core.js / pyCHaser.local.py のゲーム規則が重複・不一致か
- クリア記録の保存場所と形式
- Pyodide のオフライン配信方式とタブレットでのキャッシュ容量
