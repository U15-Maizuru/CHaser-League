# 機能インベントリ(旧版 → 新版の対応)

調査対象: 旧版 `blockly-chaser-maizuru-legacy` (v2.6.3+MZ)。
根拠: ルート定義・EJS・README・CHANGELOG・主要JSの先頭部分の確認。**画面を起動しての操作確認は未実施** (Phase 0 の残タスク)。

## 旧ルート → 新画面

| 旧ルート | 内容 | 新画面 |
|---|---|---|
| `/` | メニュー (チュートリアル / 対戦 / プログラミング基本・発展・Python) | ホーム |
| `/menu-tutorial` | ステージ選択 | まなぶ > ステージ地図 |
| `/tutorial` | ブロックでステージ攻略 | まなぶ > ステージ (ブロック) |
| `/tutorial-python` | Pythonでステージ攻略 | まなぶ > ステージ (Python) ※1画面でモード切替 |
| `/menu-programming` `/programming` | ブロック基本 (サーバー接続して対戦) | つくる > ブロック基本 |
| `/menu-programming-exp` `/programming-exp` | ブロック発展 | つくる > ブロック発展 |
| `/python-programming` | Python練習 (オフライン、Pyodide) | つくる > Python |
| `/menu-match` | ルーム一覧 / ルームコード参加 / マップ作成・アップロード | たたかう > ロビー |
| `/match` | 対戦画面 (CPU/プレイヤー) ※view: `match-cpu` `match-player` `match-player-python` | たたかう > 試合 |
| `/watching` | 観戦 | たたかう > 観戦 |
| `/map-editor` | マップエディタ | マップ |
| (設定モーダル `config.ejs`) | 言語 ja/ja-k、BGM 等 | 設定 |

## HTTP API (旧 `app.js`)
`GET /api/bgm` / `GET /api/game[?room_id=]` / `GET /api/tutorial` / `GET /api/join` / `POST /api/upload-map` (レート制限あり)。
合言葉つきルーム (キーに `?` を含む) は一覧から除外する仕様 (サーバー側で実施済み) を維持する。

## 保持すべき機能 (チェックリスト)
- [ ] ブロック/Python の実行・停止・ステップ実行 UI、実行中ブロックのハイライト
- [ ] プログラム保存 (手動: JSON圧縮 `fflate` / 自動: 実行時) と読込、前回実行の復元
- [ ] JavaScript/Python コード表示
- [ ] ブロック→Python練習への変換 (`Code.convertToPythonPractice`)
- [ ] チュートリアル全ステージ (load_data/tutorial_stage_data/*.json、約50)、クリア保存、Python 側は別保存・行数ヒント
- [ ] CPU 対戦 (強さ選択: cpu_level_table / cpu_strategies)、プレイヤー対戦、観戦
- [ ] ルームコード・合言葉、マップのアップロード (`COMMON_KEY` 認証)、プレイヤー名フィルタ (ng_words)
- [ ] マップエディタ、ランダムマップ生成
- [ ] BGM (load_data/bgm_data)、効果音
- [ ] ja / ja-k 表記切替 (+ kuroshiro による名前の変換)
- [ ] Electron 配布 (Win portable / mac dmg)
- [ ] 公開サーバー向け堅牢化 (helmet・rate limit・入力検証・socket レート制限・COMMON_KEY 警告)
