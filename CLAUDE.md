# CHaser League

Blockly CHaser (小学生向けビジュアルプログラミング (Blockly / Python) で CHaser ゲームを遊ぶアプリ) と、
提出された Bot を自動で対戦させるリーグ。Blockly CHaser v3 (`blockly-chaser-maizuru`) をフォークして始めた。
Blockly CHaser の旧版 (Express+EJS+jQuery): `..\blockly-chaser-maizuru-legacy` (参照専用、ここからコピーするときは出典を明記)。

## 構成 (Blockly CHaser)
- `packages/engine` — ゲーム規則 (純粋関数、サーバー/ブラウザ/Python橋渡しで共有)
- `packages/protocol` — Socket.io イベントとペイロードの型
- `apps/server` — Node + socket.io (ルーム/対戦/CPU/マップ)
- `apps/web` — Vite + React + TypeScript (PC・タブレット対応、PWA)
- `apps/desktop` — Electron
- `e2e` — Playwright
- `docs/rewrite` — 計画・仕様

## 構成 (リーグ)
- `packages/referee` — 1 試合の審判 (手番・反則・時間切れ・記録と再現)。ルール本体は `packages/engine` だけ
- `packages/driver` — 提出された Bot を書き換えずに動かし、審判とつないで 1 試合を進める
- `packages/league` — 対戦スケジュール (負荷の制御) と Glicko のランキング。保存先にも実行環境にも依存しない
- `packages/anchors` — 同梱の組み込みの AI (基準 Bot)。Python のソース (`bots/`)・最初のレーティングの一覧・校正の道具。ほかの AI は、管理アプリから登録する
- `packages/invite` — 参加コード (秘密鍵と通し番号から作る 10 文字) と、発行の台帳・CLI
- `packages/runner-protocol` — Web サービスと試合の実行プログラムのあいだの約束 (試合の受け渡しと結果の形)
- `packages/ops` — 運営の決まり (バックアップ・自動復元・停止や期限の知らせ)。管理アプリと、常設の PC の保守プログラムから使う。Electron に依存しない
- `apps/service` — Web サービス。Blockly CHaser を同じ http サーバーに取り付け、リーグの API (`/api/league`)・実行プログラムへの試合の受け渡し (`/api/runner`)・管理 API (`/api/admin`) を足す
- `apps/league-web` — リーグの画面 (`/league`。ログイン・提出・ランキング・対戦の記録の再生)。Blockly CHaser の画面の部品 (`apps/web`) を読み込んで使う
- `apps/runner` — 試合の実行プログラム。Docker の使えるマシンで動き、Web サービスから試合を取りに行って、結果を返す
- `apps/admin` — 管理アプリ (Electron)。管理者の PC で動き、Web サービスの管理 API につないで、コードの発行・申請の承認・参加者の対応・グループ・主催者・ランキング・運営の設定 (公開と受付・一時停止・お知らせ) を行い、確認待ちなどを通知する
- `apps/manage-web` — スマホの管理画面 (`/manage`。PWA)。管理アプリのうち、外出先で要るもの (申請の承認・状況・一時停止・参加者・ランキング) と、通知。PC の管理アプリで登録 (QR) したスマホだけが使える。Web サービスが配る
- `apps/organize-web` — 主催者の画面 (`/organize`)。講習会の主催者が、主催者コードで登録したパスキーでログインして、自分の担当のグループの発行・設定・名前の承認・人への対応をする。Web サービスが配る (守りは docs/league/organizer.md)
- `apps/watcher` — 保守プログラム。常設の PC (画面なし) で動いて、バックアップ・自動復元・状態の報告をし、管理アプリからの復元の依頼を受ける
- `apps/station` — 常設の Windows PC 用アプリ (Electron)。トレイに常駐して、保守プログラムと実行プログラムを動かし、見張る
- `docs/league` — リーグの仕様と運用
- `docs/manual` — 使う人向けの説明書 (参加コードをもらった人・自分で参加する人・講習会をする人・管理者)
- `docs/handbook` — 配布用の手引き (手引きだけで使える。画像つき。むやみに公開しない)

## ルール
- TypeScript strict。コメントは日本語。
- コミットは Conventional Commits (feat/fix/chore/docs/refactor/test)。
- 旧版の機能を落とさない。保存データ (Blockly保存形式・クリア記録) は互換を保つ。
- UI 変更は実機 (Electron とタブレットブラウザ) で確認してから完了とする。
