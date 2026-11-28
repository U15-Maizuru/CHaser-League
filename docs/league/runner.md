# 試合の実行プログラム (runner) の動き

試合は、**実行プログラム (`apps/runner`) が Web サービスに取りに行く**形で動く。
誰がどの試合を、いつ動かすかは、ほとんど Web サービス側が決める。実行プログラムは、渡された試合を動かして返すだけ。

設置・起動の手順は [deploy.md](deploy.md) の「5. 試合を動かすマシン」、API の一覧は [service.md](service.md)、
対戦の選び方と負荷の予算は [scheduling.md](scheduling.md)、Bot の隔離と制限は [rules.md](rules.md)。
この文書は、それらをつないで「なぜ試合が進まないか」を調べるための地図。

## 1. 流れ

```
実行プログラム (apps/runner)                         Web サービス (apps/service)
 │  POST /api/runner/claim {protocol, runnerId}  ──▶  RunnerQueue.claim
 │                                                      ├ 版が違えば 409
 │                                                      ├ 実行中の試合があれば busy (30 秒後)
 │                                                      ├ 一時停止中なら paused (60 秒後)
 │                                                      └ League.plan(now) で次のペアを決める
 │  ◀── {job} または {job:null, retryAfterMs, reason}
 │
 │  driver (playMatch) で 2 試合 (a が先手 → b が先手)
 │
 │  POST /api/runner/jobs/:jobId/report  ──────────▶  RunnerQueue.report
 │                                                      ├ 記録を自分の審判で再生し直して確かめる
 │                                                      └ 合えば League.applyPairResult → 保存
 │  ◀── 200 または 4xx
 ▼  すぐ次を問い合わせる (待たない)
```

- 次の対戦は、**問い合わせを受けたときに決める**。実行プログラムが止まっていても、試合はたまらない。
- 認証は `Authorization: Bearer <LEAGUE_RUNNER_TOKEN>`。管理 API の合言葉とは別の値。
- 実行プログラムは外からの接続を受けない。ポートを開ける必要はない。

## 2. 約束 (packages/runner-protocol)

型と定数は [packages/runner-protocol/src/index.ts](../../packages/runner-protocol/src/index.ts)。

| 項目 | 内容 |
|---|---|
| `RUNNER_PROTOCOL` (現在 1) | 約束の版。`claim` で送り、サーバーの値と違うと **409** で試合を渡さない |
| `RunnerJob` | `jobId`・マップ・Bot 2 体 (`a`, `b`: entryId・言語・ソース・表示名)・`turnTimeoutMs`・`thinkBudgetMs` |
| 2 試合の向き | `games[0]` は a が先手 (cool)、`games[1]` は b が先手 |
| `JobReport` | `{ok:true, games:[2 試合の結果・記録・所要時間・ログ]}` か、`{ok:false, error}` (実行環境の不具合) |
| ログ | Bot の標準エラーは 1 試合・1 体あたり最大 8000 文字 (`MAX_LOG_CHARS`)。後ろを残す |

### 版を上げるとき
- 約束 (型・意味) を**互換でなく**変えるときは、`RUNNER_PROTOCOL` を上げる。
- 上げると、古い実行プログラムは 409 になり、試合が止まる。**Web サービスと実行プログラムの両方を更新する**必要がある。
  先にどちらを更新してもよいが、揃うまで試合は進まない。
- 互換な追加 (省略できる項目を増やす) なら、版は上げなくてよい。ただし、古い側が無視しても結果が正しくなる場合に限る。
- 実行プログラムの更新は、tar.gz パッケージ ([deploy.md](deploy.md)) や station ([station.md](station.md)) で配る。

## 3. 同時に動く試合は 1 つ (リース)

Web サービスは、試合を渡すと `inFlight` として 1 つだけ覚え、**20 分の期限 (リース)** を付ける。

| 状況 | 起きること |
|---|---|
| 実行中に別の問い合わせ (同じ runner でも別の runner でも) | `{job:null, reason:'busy', retryAfterMs:30000}` |
| 期限内に結果が来た | 検証して反映。次の問い合わせに進める |
| **期限内に結果が来ない** | 取り消す。`recordInfraError` で**実行環境の不具合**として扱う (レーティングは動かさない。待ち時間は 60 秒から倍々、最大 30 分) |
| 期限切れのあとに結果が来た | **409**「もう受け付けていません」。jobId は試合ごとに別なので、古い結果が新しい試合に入ることはない |
| Web サービスが再起動した | 実行中の試合の情報は残らない ([deploy.md](deploy.md) の「再起動の影響」)。結果を返しても 409 で、レーティングには入らない |

- 期限は `leaseMs` (既定 20 分。[apps/service/src/config.ts](../../apps/service/src/config.ts))。**環境変数では変えられない** (コードの既定値のみ)。
- 取り消しの確認は、問い合わせ (`claim`)・結果の受け取り (`report`) のたびと、サービスの定期タイマー (`app.ts`) で行う。
- 実行プログラムからの**生存通知 (heartbeat) はない**。

### 実行プログラムが途中で落ちたとき
1. 落ちたあと、試合は **最大 20 分** そのまま「実行中」として残る。
2. その間、再起動した実行プログラムが問い合わせても、`busy` (30 秒おきに再試行) になる。**新しい試合は渡されない**。
3. 20 分たつと取り消され、実行環境の不具合として記録される (待ち時間 60 秒から)。レーティングは動かない。
4. 以降は通常どおり。

待たずに戻したいときは、Web サービスを再起動する (実行中の試合の記憶が消える。ただし、ほかの進行中の Blockly CHaser の対戦も切れる)。
`busy` の状態は、管理アプリのホームや `GET /api/admin/status` の `runner.busy` で見られる。

### 1 回の試合に、どれくらいかかるか (見積もり)
リースの 20 分に収まる根拠は、コードの定数からの概算で、実測ではない。
- 1 試合の持ち時間は 1 人 200 秒 (`DEFAULT_THINK_BUDGET_MS`)。両者が使い切ると 400 秒。
- Docker の起動待ちは、最初の応答まで 1 体 15 秒 (`DEFAULT_DOCKER_STARTUP_MS`)。
- 2 試合で、最悪でおよそ 2 × (400 + 30) = 860 秒 (約 14 分)。20 分より短い。
- 実際の試合は、数秒〜数十秒。`initialGameSeconds` の既定は 10 秒。

## 4. 実行プログラムの動き (apps/runner)

[apps/runner/src/runner.ts](../../apps/runner/src/runner.ts) の `runLoop` → `runOnce` → `runJob`。

| 場面 | 動き |
|---|---|
| 試合を受け取った | `runJob` が 2 試合 (a 先手、b 先手) を **順に** 動かし、すぐ `report` する。続けて次を問い合わせる (待たない) |
| 試合がない (`job:null`) | サーバーが返した `retryAfterMs` だけ待つ (最低 1 秒) |
| Docker が動かない等、実行環境の不具合 | `{ok:false, error}` を返す。サーバー側で不具合として扱われ、待ち時間が伸びる |
| Bot が負ける (時間切れ・異常終了・反則) | 不具合ではなく**試合の結果** (`ok:true`)。レーティングに入る |
| Web サービスに届かない | 5 秒から倍々、最大 5 分で再試行。成功すると元に戻る |
| 401 (合言葉の誤り) / 409 (版違い・期限切れ) | **5 分**待つ |
| `claim` や `report` の応答 | 60 秒で打ち切る (`AbortSignal.timeout`) |
| 起動時 | `LEAGUE_SERVICE_URL` と `LEAGUE_RUNNER_TOKEN` がなければ終了。https でなければ終了 (localhost は可)。Docker が動いていなければ終了 |
| 止めるとき | SIGINT / SIGTERM で、いまの試合のあと (待ち中なら即) 止まる |

注意: `report` が 409 になったとき (期限切れなど) も、401/409 の扱いで **5 分** 待つ。試合の結果は捨てられる。

## 5. 負荷の調整 (まとめ)

詳しい式と数値は [scheduling.md](scheduling.md)。

| しくみ | 場所 | 効果 |
|---|---|---|
| 稼働時間の予算 (トークンバケット) | `League.plan` / `refill` | `dutyCycle` (既定 0.2) の割合までしか実行環境を使わない。上限 `burstSeconds` (300 秒)。足りなければ `idle: budget` で待たせる |
| 1 日の上限 | `League` | 全体 1500 試合・1 人 40 試合・1 人 900 秒・同じペア 2 回 |
| 同時 1 試合 | `RunnerQueue.inFlight` | 実行環境は 1 台の想定 |
| 持ち時間 | driver | 1 人 200 秒。遅いプログラムが占有しない |
| 連続の失敗 | `League.trackFailures` | 6 試合連続の時間切れ・異常終了・反則で、対戦から外す |
| 不具合の待ち | `League.recordInfraError` | 60 秒 → 最大 30 分 |
| 一時停止 | 管理アプリ | 新しい試合を渡さない (`paused`、60 秒おきに問い合わせ) |

### `claim` が `job:null` を返す理由 (`reason`)

| reason | 意味 | 待ち |
|---|---|---|
| `busy` | 実行中の試合がある | 30 秒 |
| `paused` | 管理アプリで一時停止中 | 60 秒 |
| `no-entries` | 対戦できる参加者が 2 人未満 | 60 秒 |
| `satisfied` | 全員のレーティングが収束していて、試合の必要がない | 60 秒 |
| `budget` | 稼働時間の予算が足りない | 不足分に応じる (最大 5 分で打ち切り) |
| `daily-cap` | 1 日の試合数の上限 | 翌日の始まりまで (最大 5 分で打ち切り、そのあとまた聞く) |
| `backoff` | 実行環境の不具合のあとの待ち | 残り時間 (最大 5 分で打ち切り) |

## 6. 試合が進まないときの調べ方

1. **実行プログラムは生きているか**: 管理アプリのホームの「実行プログラム」(最後の問い合わせの時刻)。停止は管理アプリが通知する ([admin.md](admin.md))。
2. **理由は何か**: 実行プログラムのログに、`claim` の応答 (`retryAfterMs`・`reason`) はふだん出ない。`GET /api/admin/status` で `runner.busy` を確認する。
   - `busy` が長く続く → 3 節「途中で落ちたとき」。最大 20 分で自然に戻る。
   - `reason: budget / daily-cap / satisfied` → 異常ではない。負荷を抑えているか、試合が足りている。
   - `backoff` → 直前に実行環境の不具合があった。Docker とログを見る。
3. **Web サービスのログ**: `期限までに返さなかったので、取り消します`・`実行できませんでした`・`結果を確かめられませんでした` が出ていないか。
4. **版の食い違い**: 実行プログラムのログに 409 と「約束の版が違います」。どちらかを更新する。
5. **合言葉**: 401。`LEAGUE_RUNNER_TOKEN` が Web サービスと同じか。
6. **Docker**: 起動時に終了していないか。Windows では Docker Desktop が起動しているか。

## 7. 確かめていないこと
- 20 分のリースが、実機の低速な環境 (e2-micro など) で足りるかは、実測していない (3 節の見積もりは定数からの概算)。
- 実行プログラムが落ちて 20 分待つ間の運用 (通知の出方) は、実際には試していない。
