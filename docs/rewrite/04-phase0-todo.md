# Phase 0 残タスク

完了:
- [x] ルート/機能のインベントリ → `00-inventory.md`
- [x] Socket イベント一覧 (ペイロードは一部のみ) → `01-socket-spec.md`
- [x] ゲーム規則の重複調査 (一次) → `02-engine-duplication.md`
- [x] 保存キーの洗い出し (一次) → `03-storage-compat.md`

未完 (旧版を起動して確認する必要がある):
- [ ] 旧版を起動し、各画面のスクリーンショットと操作フローを記録 (現状のUX課題の洗い出し)
- [ ] tutorial_board.js / pyCHaser.local.py と server.js の規則差の確定 (`02` の未確認1〜3)
- [ ] Socket 全ペイロードの型確定
- [ ] 旧版で保存したプログラム・クリア記録のサンプル採取 (fixtures)
- [ ] 旧版 E2E (Playwright): チュートリアル1面 / ブロック実行 / CPU対戦 / 観戦 / マップ作成
- [ ] タブレット実機での現行版確認 (手元の端末が必要)
