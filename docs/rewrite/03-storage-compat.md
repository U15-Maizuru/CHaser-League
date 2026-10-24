# 保存データの互換仕様

根拠: `localStorage`/`cookie` の呼び出し箇所を grep。**キー名の一部は変数経由で未特定**。値の形式は未確認。

## cookie
- `lng` = `ja` | `ja-k` (サーバーが `req.cookies.lng` で言語を決定)。新版は SPA なので localStorage に移し、初回に cookie から移行する。

## localStorage (特定できたもの)
| キー | 用途 |
|---|---|
| `Local…` (複数) | プログラミング画面の自動保存 (正確なキー名未特定) |
| `LastRun` | 前回実行したプログラム |
| `GAME_BGM` / `RESULT_BGM` | BGM 設定 |
| `pending_python_practice_code` / `_map` | ブロック→Python練習への受け渡し |
| `<STORAGE_PREFIX><stage_id>` / `stage_data.stage_id` | チュートリアルのクリア・進捗 |
| `TUTORIAL_MODE_KEY` | チュートリアルのブロック/Python モード |
| `py_<tutorial_data_name>` | Python チュートリアル進捗 |

## ファイル
- プログラムの手動保存: JSON を `fflate` で圧縮した形式。拡張子・ヘッダは未確認 → **旧版で保存したサンプルを実際に作り、新版が読めるテストを Phase 1 で用意する**。
- `load_data/workspace_xml_data/*.xml` は Blockly XML のサンプル (旧形式)。
- ルーム/マップ定義: `load_data/game_server_data/*.json`。`map_format.js` / `validate_room.js` が形式を規定 (サイズ 5〜30、ターン 1〜500、legend は floor/block/item のみ)。

## 方針
- 新版は初回起動時に旧キーを検出して新スキーマ (バージョン番号つき) へ一度だけ移行し、旧キーは消さない。
- 移行テスト: 旧版で作ったデータを fixtures として `e2e/fixtures/legacy/` に置き、読み込めることを自動検証する。
