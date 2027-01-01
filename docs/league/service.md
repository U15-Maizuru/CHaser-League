# Web サービスと試合の実行プログラム

```
Web サービス (apps/service。Render など)                Docker の使えるマシン (実行プログラム: apps/runner)
 ├ Blockly CHaser (apps/server・apps/web)
 │   画面・部屋・対戦・観戦・マップ                  ├ Web サービスに試合を取りに行く (https)
 ├ /league/       リーグの画面 (apps/league-web)      ├ driver + Docker で2試合 (先手・後手を入れ替え)
 ├ /api/league/*  ログイン・提出・ランキング・棋譜    └ 結果と記録を返す
 ├ /api/runner/*  試合の受け渡し  ◀────────────────
 └ /api/admin/*   参加コードの発行・失効・一覧  ◀── 管理者の PC (invite remote)
```

- 実行プログラムから Web サービスに取りに行くので、試合を動かすマシンは外からの接続を受けなくてよい。
- 次の対戦は、実行プログラムが問い合わせたときに決める (`League.plan`。[scheduling.md](scheduling.md))。実行プログラムが止まっていても、試合はたまらない。
- 同時に渡す試合は1つ。期限 (20分) までに結果が来なければ取り消し、実行環境の不具合として扱う
  (レーティングは動かさず、League の待ち時間が伸びる)。
- 受け取った記録は、Web サービスの審判で再生し直し、結果が合うときだけレーティングに入れる。
  実行プログラムのバージョン違いや不具合で、間違った結果が入らないようにするため。
- 他人の提出プログラムは、実行プログラムの Docker の中でだけ動かす (隔離の内容は [rules.md](rules.md))。
- リース・落ちたときの扱い・試合が進まないときの調べ方は、[runner.md](runner.md)。

## Web サービス (apps/service)

```bash
pnpm build                                # Blockly CHaser の画面と、リーグの画面をビルドする (scripts/build-web.mjs)
pnpm start                                # 起動 (= pnpm --filter @league/service start。tsx で動く。Render では、メモリを減らすため node を直接起動する: deploy.md)
pnpm --filter @league/service test        # 統合テスト (実行プログラムとつないで試合を通す)
```

| 環境変数 | 必須 | 内容 |
|---|---|---|
| `LEAGUE_INVITE_SECRET` | ○ | 参加コードの秘密鍵 ([invite.md](invite.md))。セッションの鍵もここから作る |
| `LEAGUE_DATA_DIR` | | リーグのデータの保存先。既定は `./league-data`。Render では永続ディスクの場所 |
| `LEAGUE_RUNNER_TOKEN` | | 実行プログラムの合言葉 (32文字以上)。ないと実行プログラムの API を開かない (試合が行われない) |
| `LEAGUE_ADMIN_TOKEN` | | 管理 API (`/api/admin`) の合言葉 (32文字以上)。ないと管理 API を開かない (参加コードを発行できない)。実行プログラムの合言葉とは別の値にする |
| `LEAGUE_CODE_DAYS` | | 新しいグループと、一般参加のグループに発行するコードの、既定のコードの期限（日数） (既定 30、最大 3000) |
| `LEAGUE_APPLY_MODE` | | `manual` で、一般参加 ([一般参加と許可待ち](#一般参加と許可待ち)) を常に受け付ける (`LEAGUE_ADMIN_TOKEN` が要る)。`off` (既定) は、管理アプリで時間を決めて開いたときだけ |
| `LEAGUE_JOIN_MAX_PER_DAY` | | 一般参加で入れる人数の、全体の 1 日の上限 (既定 50) |
| `LEAGUE_ACTIVE_DAYS` | | ログインも提出もない人を、対戦から外すまでの日数 (既定 30、最大 3650)。登録は残り、ログインか再提出で戻る |
| `LEAGUE_LANGUAGES` | | 提出を受け付ける言語 (`javascript`, `python`)。既定は `javascript` |
| `LEAGUE_ANCHORS` | | `off` で、組み込みの AI (基準 Bot、[anchors.md](anchors.md)) を使わない。既定は使う (同梱の AI と、管理アプリから登録した AI が対戦相手になる。同梱の AI は Python で動くので、実行プログラムに Python のイメージが要る) |
| `LEAGUE_WEB_DIST` | | リーグの画面のビルドの場所。既定は `apps/league-web/dist` |
| `MANAGE_WEB_DIST` | | スマホの管理画面 ([mobile.md](mobile.md)) のビルドの場所。既定は `apps/manage-web/dist` |
| `ORGANIZE_WEB_DIST` | | 主催者の画面 ([organizer.md](organizer.md)) のビルドの場所。既定は `apps/organize-web/dist` |
| `LEAGUE_PUBLIC_ORIGIN` | | 外から見たサービスのオリジン (`https://ホスト`。パスは付けない)。主催者の API の送り元の確かめと、パスキーのドメインに使う。なければ要求の Host から作る (Render の後ろでも `trust proxy` で正しく見える)。独自のドメインに移すときは、[organizer.md](organizer.md) のパスキーの注意を読む |
| `LEAGUE_PUSH_SUBJECT` | | スマホへの通知の配信元に渡す連絡先 (URL か `mailto:`)。既定は `https://example.com` (個人や組織を特定しない) |
| `PORT` | | 既定 3000 |
| `NODE_ENV=production` | | クッキーを https だけで送る |
| `COMMON_KEY`・`WEB_DIST` など | | Blockly CHaser の設定 (`apps/server/src/config.ts`)。`COMMON_KEY` は既定値が公開リポジトリにあるので、本番では必ず設定する |

### ファイルの構成 (apps/service/src)

HTTP に依存しない中身 (左) と、HTTP とつなぐ部分 (右) に分けてある。

| 中身 | 役目 |
|---|---|
| `core.ts` | `LeagueService`: リーグの状態 (League) と保存先を持つ窓口。提出の受け付け・順位表・対戦の記録と状況 |
| `names.ts` | `Names`: 見る人に見せる名前 (ニックネームか、呼び名か)・いま効いている見せる範囲・マイページの設定 |
| `anchors.ts` / `anchor-registry.ts` | `Anchors`: 組み込みの AI の使う・使わない・登録・差し替え・削除・定義ファイル・段階 (Lv.)。`AnchorRegistry`: 同梱の AI と、登録した AI の定義とソース |
| `runner-queue.ts` | 試合の実行プログラムとのやりとり: 試合を渡す・結果を再生し直して確かめて反映する・期限切れを捨てる |
| `server-ledger.ts` | 発行したコードの台帳: ログインのときのコードの確認・発行・失効・一覧 |
| `nicknames.ts` | `NicknameRules`: ニックネームの検査 (形式・NG ワード・重複)。一括発行と本人の申請で共通 |
| `codes.ts` | `CodeAdmin`: 管理者による一括発行 (グループ名の検査)・失効 |
| `purge.ts` | 失効した人の完全な削除 (失効から、試合の記録の保存期間 + 1 日たったら、台帳・Entry・プログラム・設定・印を消す。1 時間に 1 回)。通し番号は戻さない。あわせて、古い版の Entry の整理 (`LeagueService.pruneOldVersions`: 1 人あたり、現役の版 + 古い版 5 件 (`OLD_VERSIONS_KEPT`) を残し、それより古い版は、試合の記録に出なくなったら消す。マイページの履歴は、この範囲)。版の番号は、いちばん大きい番号 + 1 |
| `join.ts` | `JoinService`: 一般参加 (受付・1 日の上限・仮ID の項目を作る) |
| `reviews.ts` | `ReviewAdmin`: 許可待ちの一覧・プログラムの中身・許可・取り消し |
| `flags.ts` | プログラムに付ける印 (エラー・警告): エントリーのときのソースの確かめ (`scanSource`)・試合の跡の確かめ (`scanGame`)・印の帳面 (`FlagBook`、`flags.json`) |
| `suspension.ts` | 対戦のお休みの理由と、参加者に見せる文 (理由の言い換え) |
| `participants.ts` | `ParticipantAdmin`: 参加者の一覧・ニックネームの付け直し・公開で名前を出さない・対戦から外す |
| `profiles.ts` / `codename.ts` | 参加者ごとの設定 (呼び名・順位表と名前を見せる範囲・管理者の非表示と除外) と、呼び名の表 ([codenames.md](codenames.md)) |
| `runtime-settings.ts` | 期限つきで有効にするもの (`TimedSwitch`: ランキングの公開・一般参加の受付) と、試合の一時停止・お知らせ (`Operations`)。`settings.json` に残す |
| `session.ts` | ログインのセッション (署名つきのクッキー) |
| `organizers.ts` / `organizer-ops.ts` / `organizer-notifier.ts` | 主催者 ([organizer.md](organizer.md)): 主催者とパスキーとログインの証し・担当の中かの確かめと操作・通知 |
| `store.ts` / `config.ts` / `errors.ts` | ファイルへの保存・環境変数の読み込み・利用者に見せてよい失敗 (`UserError`) |

| HTTP | 役目 |
|---|---|
| `app.ts` | サーバーの組み立て (Blockly CHaser・リーグの画面と API) |
| `routes-league.ts` / `routes-admin.ts` / `routes-runner.ts` | `/api/league` (画面)・`/api/admin` (管理アプリと管理者の CLI)・`/api/runner` (実行プログラム)。共通の部品は `http.ts`。管理 API は、運営のもの (`routes-admin-operations.ts`) と人のもの (`routes-admin-people.ts`) と主催者の管理 (`routes-admin-organizers.ts`) に分けてある。`/api/organizer` (主催者の画面) は `routes-organizer.ts`、管理の画面の CSP は `page-security.ts` |

テストは、`test-harness.ts` (共通の準備) を使う `service.test.ts` (ログイン・提出・試合の通し)・`codes.test.ts` (一括発行・失効)・`join.test.ts` (一般参加と許可待ち)・`flags.test.ts` (印)。

## 画面

| パス | 画面 | ビルドの場所 |
|---|---|---|
| `/` `/learn` `/create` … | Blockly CHaser の画面 (学ぶ・作る・戦う・マップ・設定) | `apps/web/dist` (Blockly CHaser のサーバーの部品が配信。`WEB_DIST` で変えられる) |
| `/organize/` | 主催者の画面 ([organizer.md](organizer.md)。`LEAGUE_ADMIN_TOKEN` があるときだけ。厳しい CSP・手元用の追加ヘッダは差し込まない) | `apps/organize-web/dist` (`ORGANIZE_WEB_DIST` で変えられる) |
| `/manage/` | スマホの管理画面 ([mobile.md](mobile.md)。`LEAGUE_ADMIN_TOKEN` があるときだけ) | `apps/manage-web/dist` (`MANAGE_WEB_DIST` で変えられる) |
| `/league/` | リーグの画面 (ログイン・マイページ・ランキング・対戦の記録・あそびかた・保護者・先生の方へ)。`/league/request` は、主催者が発行の依頼ファイルを作るページ (リンクしない・検索に出さない・サーバーへは何も送らない。[invite.md](invite.md#主催者からの依頼-依頼ファイル)) | `apps/league-web/dist` (`LEAGUE_WEB_DIST` で変えられる) |

- Blockly CHaser のホームとメニューの「リーグ」の入口は、`pnpm build` が Blockly CHaser の画面に `VITE_LEAGUE_URL=/league` を付けてビルドしたときだけ出る
  (`apps/web/src/lib/league.ts`)。デスクトップ版や、Blockly CHaser の画面だけのビルドには付かないので、そちらにはリーグが出てこない。
  Blockly CHaser のパッケージ (`@blockly-chaser/*`) はリーグ (`@league/*`) に依存しない (リーグが Blockly CHaser を使うだけ)。
  このことと、画面だけのビルドにリーグの部品が入らないことは、CI で `scripts/check-standalone.mjs` が確かめる。
- リーグの画面は、Blockly CHaser の画面の部品を読み込んで使う (`@blockly-chaser-web/*` = `apps/web/src/*`):
  デザイン (tokens.css など)、盤面 (`GameBoard`)、ブロックのファイルの変換 (`programFileToCode`、Blockly CHaser の主催者の画面と同じ)、
  言葉の設定 (日本語 / にほんご。保存先は Blockly CHaser と共通)。
- 提出は、「作る」で保存したブロックのファイル (.blch / .json / .xml) をそのまま選ぶ。画面の中で JavaScript にしてから送る。
- Blockly CHaser の「作る」からもエントリーできる (「リーグにエントリー」ボタン。`VITE_LEAGUE_URL` のあるビルドだけ。`apps/web/src/components/LeagueSubmitDialog.tsx`)。
  同じオリジンなので、リーグのログインのクッキーがそのまま使える (未ログインなら、ダイアログの中で参加コードを入れてログインする)。
  一般参加を受け付けているとき (`/api/league/info`) は、ダイアログの「戦わせる」で、参加 (仮ID を作ってログイン) とエントリーを一度に済ませ、
  参加コードを 1 回見せる。参加コードを持っている人は、「参加コードを持っている」から入れる。受け付けていないときは、管理者から受け取るよう案内する。
  出すコードは `generateDisplayCode` で、リーグの画面で .blch を変換したコードと同じになる (`apps/web/src/blockly/leagueCode.test.ts`)。
  開いた時点で、いまのブロックを「前回実行したプログラム」に保存するので、コードを受け取るまでのあいだに画面が失われても、「作る」を開き直せば戻る。
  .py と .js も選べる (受け付ける言語は `LEAGUE_LANGUAGES`)。
- **あそびかた** (`/league/guide`、子ども向け) と **保護者・先生の方へ** (`/league/about`、大人向け) は、ログインしていなくても読める。
  入口に 2 つを並べてリンクし、メニューにも「あそびかた」を出す (「リーグ」の下に開く項目) (`apps/league-web/src/routes/Guide.tsx`・`About.tsx`)。
  ゲームのルールそのものはリーグだけの話ではないので、Blockly CHaser の **ルール** のページ (`/rules`、`apps/web/src/components/RulesContent.tsx`。
  デスクトップ版にも入る) に置き、あそびかたからはリンクだけにする (リーグが Blockly CHaser を見る向きだけ)。
  ルールのページは、ホームの「ルールを確かめる」・「学ぶ」の見出しの横のボタンから開き、「作る」(ブロック・Python) では、作りかけの画面が閉じないようにダイアログで開く。
  あそびかたは、設定で変わる数字 (時間・試合数・回数・日数) を書かず、管理アプリの中だけの言葉 (エラー・警告・許可待ち・仮ID) と連絡先を出さない。
  保護者・先生の方へは、大人が読むので t() で包まない (にほんご版を作らない)。運営者の名前と連絡先は、リポジトリには書かず、
  管理アプリの「サーバー → 連絡先」で決めて `settings.json` に置き、`/api/league/info` の `contact` で渡す。決めていなければ、連絡先の欄ごと出さない
  (データを消す頼みの質問は、メールかフォームがあるときだけ出す)。
- 対戦の記録は、審判の記録を画面の中で最初から再生し直して、盤面のコマにする (`apps/league-web/src/replay.ts`)。

### API (画面から)
ログインのあとは、署名つきのクッキー (`HttpOnly`、`SameSite=Lax`、既定 7日。コードの期限が先ならそこまで) を使う。覚えておく長さは、**一人ずつの設定 → グループの設定 → 既定 (7日)** の順で決まる (「ブラウザを閉じるまで」は、クッキーに期限を付けず、サーバーでも 12 時間で切る)。クッキーには発行の時刻 (`iat`) が入り、毎回の確認で、失効と「ログインの解除」の印 (人・グループ) と比べる ([invite.md](invite.md#ログインを残す長さとログインの解除))。POST は JSON だけ。

| | 内容 |
|---|---|
| `GET /api/league/info` | ログイン不要。ランキングを公開しているか (`publicRanking`)・一般参加を受け付けているか (`joinOpen`)・受け付けるプログラムの言語 (`languages`。エントリーの画面が、参加の前に断るため)・お知らせ (`notice`)・にぎわい (`activity`: 参加者の数と今日の試合の数。参加者が 5 人より少ないうちは null)・運営者の名前と連絡先 (`contact`: `{operator?, email?, formUrl?}`。決めていなければ null)。画面は 1 分ごとに読み直す |
| `POST /api/league/join` `{website?}` | ログイン不要。一般参加: 仮ID の項目を作って、そのままログインする。参加コード (`code`) を 1 回だけ返す。受け付けていなければ 403、今日の上限なら 503。IP ごとに 1 時間 30 回まで (教室は同じ IP に見えるので、ゆるい連打止めだけ)。`website` は人には見えない罠の項目 (埋まっていれば、参加した振りをして何も作らない) |
| `POST /api/league/login` `{code}` | 参加コードでログイン。失敗だけを数えて、IP ごとに 15 分 30 回まで (教室の全員が同じ IP に見えても、ログインできるように) |
| `POST /api/league/logout` | |
| `POST /api/league/me/nickname` `{nickname}` | ニックネームを申し込む (検査を通ったものだけ。承認待ちの前の申請は置き換わる)。管理者が承認するまで、名前は変わらない |
| `POST /api/league/me/nickname/cancel` | 出した申請を取り下げる (承認待ち・却下の、どちらも消す) |
| `GET /api/league/me` | 自分の参加者 (提出したバージョン) と成績、受け付けている言語、出した申請 (`nameRequest`: 承認待ち `pending`、または却下 `rejected` と理由。なければ null)、ニックネーム (`nickname`。発行のときに決まったもの。**仮IDのままの人は、呼び名**が入り、`provisional: true`)、呼び名と、順位表と名前を見せる範囲 (`profile`: `codename`・いま効いている `ranking` と `nickname`・選べる `rankingChoices` と `nicknameChoices`・`inGroup`・`hidden`)。順位のついた参加者には、全体の順位 (`rank`) と、自分のグループの中の順位 (`groupRank`。見られる人だけ) が付く (順位表にのせていなくても、のせていたら何位か)。`groupRanking`: 自分のグループの中の順位を見られるか ([グループの中の順位](#グループの中の順位))。`underReview`: 許可待ち (組み込みの AI とだけ対戦する。理由は返さない)。お休み中の提出の `suspendedReason` は、参加者に見せる文 ([一般参加と許可待ち](#一般参加と許可待ち))。`candidateLimit`: 持てる控えの数。提出には、控えの印 `candidate` と、数を超えて対戦しない控えの印 `benched` が付く。`anchorRecords`: 組み込みの AI ごとの、提出ごとの成績 (控えと代表をくらべる表に使う) ([控え](#控え)) |
| `GET /api/league/me/codenames` | 公開用の呼び名の候補 (ほかの人が使っていないもの 4 つ) |
| `POST /api/league/me/profile` `{codename?, ranking?, nickname?}` | 呼び名 (候補の表のもの) と、順位表にのせる範囲・ニックネームを見せる範囲 ([順位表と名前を見せる範囲](#順位表と名前を見せる範囲))。グループの「選べるのは」より広いものは 400 |
| `GET /api/league/me/entries/:id/source` | 自分が提出したプログラム |
| `POST /api/league/submissions` `{language, source, candidate?}` | 提出。30秒に1回・1日30回まで。**名前を送っても使わず、ニックネームが表示名になる**。`candidate: true` なら控えとして出す (持てる数が 0 なら 403、代表がまだなければ 400、いっぱいなら 409) |
| `POST /api/league/me/candidates/:id/promote` | 控えを代表にする (控えは退役し、同じプログラムが代表の新しい版になる)。頻度の制限に数えず、プログラムの検査もし直さない |
| `POST /api/league/me/candidates/:id/withdraw` | 控えをやめる (退役させる) |
| `GET /api/league/ranking` | 順位表 (`ranked`・`provisional`、組み込みの AI は別枠の `anchors` に段階・戦い方つき)。`userId` は返さない。のる人と名前は、見る人で決まる ([順位表と名前を見せる範囲](#順位表と名前を見せる範囲))。のる人だけで順位を付け直す。管理アプリで公開している間は、ログインなしでも見られる (「だれでも」にした人だけがのる)。`?scope=group`: ログインしている人の、**自分のグループの中の順位** (見られない人は 403、ログインしていなければ 401) |
| `GET /api/league/pairs?mine=1` | 最近の対戦 |
| `GET /api/league/pairs/:id` | 2試合の記録 (棋譜)。Bot のログは本人のぶんだけ |
| `GET /api/league/status` | 負荷の状況・実行プログラムの状態 (最後の問い合わせ・試合中か)・データの置き場の使用量 (`diskBytes`。永続ディスクが足りなくなる前に気づくための目安) |

### API (管理者から)
`Authorization: Bearer <LEAGUE_ADMIN_TOKEN>`。管理者の PC の CLI (`invite remote ...`、[invite.md](invite.md#発行と失効)) から使う。

| | 内容 |
|---|---|
| `POST /api/admin/issue` `{labels, group?, groupName?, days?, noExpiry?, provisional?, provisionalDays?}` | 一括発行 (最大 500 人)。`provisional: true` なら、仮ID として発行する (`provisionalDays`: 仮IDの期限の日数。省略は 7、`null` は期限なし) ([invite.md](invite.md#仮id-講習会で先にコードを作って配る))。ニックネームをサーバーの台帳に登録して、コードを返す。全部の検査に通らなければ、1つも発行しない。グループは ID (`group`) か名前 (`groupName`。なければ作る) で選ぶ (どちらもなければ、一般参加のグループ) |
| `GET /api/admin/groups` | グループの一覧 (一般参加のグループが先頭。既定のコードの期限（日数）・発行した数・有効な数つき) |
| `GET /api/admin/name-requests` | 本人が出した、ニックネームの申請 (承認待ち。古い順。何回目か `renameCount`・警告つき) |
| `POST /api/admin/name-requests/:serial/approve` `{nickname?}` | 承認する (`nickname` を渡すと、直して承認。検査に通らなければ、承認しない) |
| `POST /api/admin/name-requests/:serial/reject` `{reason?}` | 却下する (理由は本人に見える) |
| `POST /api/admin/name-requests/approve-all` `{serials?}` | 警告のない申請を、まとめて承認する。承認した数 `approved` と、承認しなかったもの `skipped` を返す |
| `POST /api/admin/groups` `{name, validityDays?, loginKeep?}` | グループを作る (同じ名前は 409。コードの期限（日数）を省くとサーバーの既定、`null` は期限なし。`loginKeep`: `"browser"` か 1〜30 の日数) |
| `POST /api/admin/groups/:id` `{name?, validityDays?, loginKeep?, showRanking?, visibility?}` | グループの名前・既定のコードの期限（日数）・ログインを残す長さ・参加者にグループの中の順位を見せるか (`showRanking`。既定は見せる。一覧では、見せないグループに `hideRanking: true`)・順位表と名前を見せる範囲の「はじめは」と「選べるのは」 (`visibility`: `{rankingDefault?, rankingMax?, nicknameDefault?, nicknameMax?}`。まるごと置き換える。`{}` で決まりなし。「はじめは」が「選べるのは」より広いと 400)・控えの数 (`candidates`: 0〜5。`null` は「決めない」= 0) を変える (`loginKeep: null` は「決めない」。一般参加のグループで変えられるのは `candidates` だけで、ほかは 409) |
| `POST /api/admin/groups/:id/cut-sessions` | このグループの全員をログアウトさせる (コードもプログラムも、そのまま) |
| `POST /api/admin/groups/:id/priority` `{priority}` | グループのいまのメンバーのうち、試合を待っている人の順番を優先にする (`true`) / 全員の優先をやめる (`false`)。変わった人数を `changed` で返す。グループの一覧には、待っている人の数 `waiting` と優先の数 `priority` が付く |
| `POST /api/admin/groups/:id/delete` | グループを消す (メンバーがいる・一般参加のグループは 409) |
| `POST /api/admin/codes/move` `{serials, group}` | 選んだコードを、既存のグループへ移す (一般参加のグループへは移せない) |
| `POST /api/admin/codes/revoke` `{serials}` | 選んだコードを、まとめて失効させる (プログラムも消す。すでに失効している人は、残っているプログラムだけ消す) |
| `POST /api/admin/codes/login-keep` `{serials, loginKeep}` | 選んだ人だけのログインを残す長さを決める (`null`: グループに従う)。次にログインしたときから効く |
| `POST /api/admin/codes/cut-sessions` `{serials}` | 選んだ人をログアウトさせる (失効した人は数えない)。ログアウトさせた数を `cut` で返す |
| `POST /api/admin/codes/candidates` `{serials, candidates}` | 選んだ人だけの、控えの数を決める (0〜5。`null`: グループに従う)。下げても控えは消さず、数を超えたぶん (古いほう) はお休み |
| `POST /api/admin/codes/priority` `{serials, priority}` | 選んだ人の試合の順番を優先にする (試合を待っている人だけ) / やめる。変わった人数を `changed` で返す。落ち着いたら自動で外れる ([scheduling.md](scheduling.md#試合の順番の優先))。参加者の一覧には `waiting`・`priority` が付く |
| `POST /api/admin/codes/extend` `{serials, days?, noExpiry?}` | 選んだコードの期限を延ばす (縮めない。日数を省くと、それぞれのグループの既定)。コードは変わらない |
| `GET /api/admin/participants` | 参加者 (提出した人) の一覧。ユーザーごとに、いちばん新しい代表の名前・成績・状態と、対戦から外しているか。控え (`candidates`: 名前・成績・状態・お休みか) と、持てる数 (`candidateLimit`) |
| `POST /api/admin/participants/:userId/nickname` `{nickname}` | ニックネームの付け直し (検査を通ったものだけ)。台帳・リーグの表示名・提出・棋譜の名前を、まとめて変える |
| `POST /api/admin/participants/:userId/submission` `{language, source}` | 代理エントリー (いつも代表として出す。本人の許可を得て預かったプログラムを、その人の提出として登録する)。表示名・検査・頻度の制限は本人の提出と同じ。失効したコードの人は 409。本人のマイページに「(管理者が代わりにエントリー)」と出る (`proxy`) |
| `POST /api/admin/participants/:userId/hidden` `{hidden}` | 公開ランキングで、ニックネームを出さない (本人の許可より優先)・出せるようにする |
| `GET /api/admin/settings` / `POST /api/admin/settings` `{activeWithinDays?, paused?, anchorsEnabled?, publicRankingHours?, joinHours?}` | 対戦から外すまでの日数 (環境変数より優先)・試合の一時停止 (実行プログラムに新しい試合を渡さない)・組み込みの AI を使うか (環境変数より優先。設定の `anchors` に定義と成績)・ランキングの公開と一般参加の受付 (時間を決めて始める。1〜720 時間。0 ですぐにやめる。時間が来ると自動で戻る)。どれかが正しくなければ、何も変えない。`settings.json` に残る |
| `POST /api/admin/anchors` `{key, name, style, summary, rating, language, source}` ・ `POST .../anchors/:key` (ソースは省ける) ・ `POST .../anchors/:key/delete` | 組み込みの AI の登録・差し替え・削除 ([anchors.md](anchors.md))。返事はリーグの設定 (ソースは含まない) |
| `GET /api/admin/anchors/:key/definition` | 組み込みの AI の定義ファイル (`*.anchor.json`) の中身。登録と同じ形で、ソースも含む (同梱の AI も)。なければ 404 |
| `GET /api/admin/ranking` `?group=ID&posting=1` | 順位表 (全員とニックネーム。行に、本人が選んだ順位表にのせる範囲 `visibility`)。大会の結果の書き出し・印刷に使う。`posting=1` は**掲示用**: 参加者が見るのと同じ (のせていない人を除いて順位を付け直し、名前も、その表を見る参加者に見せるもの)。`group` を付けると、そのグループの中の順位 (見せない設定のグループ・一般参加のグループも見られる。ないグループは 404) |
| `POST /api/admin/notice` `{text, hours?}` | リーグの画面の上に出すお知らせ (200 文字まで。空で消す。`hours` を省くと、消すまで出す) |
| `POST /api/admin/contact` `{operator?, email?, formUrl?}` | 「保護者・先生の方へ」に出す、運営者の名前 (60 文字まで)・メールアドレス・問い合わせフォームの URL (https だけ)。まるごと置き換え、空の項目は落とし、全部空なら消す。形が正しくなければ、何も変えない |
| `POST /api/admin/participants/:userId/excluded` `{excluded, note?, message?}` | 対戦とランキングから外す・戻す。外している間は、提出し直しもできない (`profiles.json` に残る)。`note`: 管理者だけのメモ・`message`: 本人に見せる文 (ないときは「管理者が、対戦をお休みにしています」。どちらも 200 文字まで。戻すと消える) |
| `GET /api/admin/status` | 状況 (許可待ちの人数 `reviewCount`・名前の申請の件数・発行数・一般参加の受付 `joinOpen`・実行プログラムの最後の問い合わせ・今日の負荷・言語・データの使用量)。管理アプリのホームと定期確認に使う。データが空か (`empty`。ディスクが消えたサーバーを見分けて、自動で戻すため)・保守プログラムの最後の報告 (`agent`)・時間を決めて始めた公開と受付の期限 (`expires`。期限の 1 日前の通知に使う) |
| `GET /api/admin/issued` | 発行済みのコードの一覧 (新しい順。状態: 有効・失効・期限切れ。プログラムが残っているか `hasProgram`。仮IDのままか `provisional`・仮IDの期限 `provisionalExpiresAt` (`expiresAt` はコードの期限)。コードそのものは含まない) |
| `GET /api/admin/codes/:serial` | 発行済みのコードを、もう一度見る (配ったコードをなくした人向け。秘密鍵と台帳から作り直す) |
| `POST /api/admin/revoke` `{serial}` | コードを失効させる (そのセッションも、すぐに使えなくなる)。**その人のプログラムと、棋譜の中の Bot のログも消し、対戦とランキングから外す** (元に戻せない。成績・名前・試合の動きは、試合の記録が期限で消えるまで残り、そのあと自動で完全に消える: `purge.ts`、[invite.md](invite.md#発行と失効))。消した数を `erasedPrograms` で返す。すでに失効済みなら 409 |
| `GET /api/admin/export` | 台帳の写し (ニックネームが入る。コードは入らない。戻すことはできない) |
| `GET /api/admin/backup?pairs=1` | 完全バックアップ (gzip で圧縮して返す。戻せる形式。置き場のファイルを 1 つの JSON にまとめる。ニックネーム・プログラム・印が入る。棋譜は `pairs=1` のときだけ) |
| `POST /api/admin/agent/report` | 保守プログラム (常設の PC、[watcher.md](watcher.md)) からの報告 (バックアップの一覧・知らせ・最後の復元の結果)。返事に、復元の依頼が入る。報告はメモリに持つ (再起動で消え、次の報告で戻る) |
| `GET /api/admin/agent` / `POST /api/admin/agent/restore-request` `{name}` | 管理アプリが見る、保守プログラムの状態 / 保守プログラムの置き場のバックアップで戻してほしいと頼む |
| `GET /api/admin/watch` / `POST /api/admin/watch` `{backupHours, backupKeep, autoRestore}` | 保守プログラムの設定 (管理アプリで決めて、保守プログラムが読んで従う。`settings.json` に残る) |
| `POST /api/admin/restore` `{backup, confirm?}` | 完全バックアップから戻す。`confirm` がなければ、確かめて中身の要約を返すだけ。戻す前の状態を `pre-restore.json` に残し、戻したあとは、同じプロセスでサービスを作り直してファイルを読み直す。古い形式の台帳・空のバックアップは断る。戻してから読み直すまでの数秒は、`/api` は 503 を返し、ファイルにも書かない（その間に届いた試合の結果で、戻したデータを上書きしないため） |
| `GET /api/admin/reviews` | 許可待ちの人 (古い順)。わけ (`cause`: 一般参加 `join`・警告で自動で戻した `warning`・管理者が許可を取り消した `manual`)・いまのプログラム (代表) と AI との成績・最近の印 (`flags`)・控え (`candidates`) |
| `GET /api/admin/reviews/:serial/source` `?entry=ID` | 許可待ちの人の、いまのプログラム (代表) の中身 (`program`。まだエントリーしていなければ null)。`entry` で、その人の控えの中身 |
| `POST /api/admin/reviews/:serial/ok` ・ `.../hold` | 対戦を許可する (ほかの参加者とも対戦し、順位表にのる)・対戦の許可を取り消す |
| `POST /api/admin/devices/pair-code` | スマホの登録コードを出す (1 回きり・10 分。登録は 5 台まで) |
| `GET /api/admin/devices` | 登録したスマホの一覧 (`devices`)・スマホからの最近の操作 (`audit`、新しい順 50 件)・台数の上限 (`max`) |
| `POST /api/admin/devices/:id/delete` | スマホの登録を解除する (すぐ使えなくなる) |

### API (スマホの管理画面から)
登録したスマホのクッキー (`league_mobile`。[mobile.md](mobile.md))。**ここにある操作だけ**ができる。管理の合言葉は通らず、`/api/admin/*` はスマホの資格では通らない。書き換えは JSON だけ。
| 操作 | 内容 |
|---|---|
| `POST /api/mobile/pair` `{code, name?}` | 登録コードと引き換えに、このスマホの資格を受け取る (クッキーを設定)。IP ごとに 15 分 10 回まで。ログイン不要 |
| `GET /api/mobile/me` | 登録の確認 (端末の名前・通知の設定・通知の公開鍵)。クッキーの期限を延ばす |
| `POST /api/mobile/logout` | このスマホの登録を解除する |
| `GET /api/mobile/status` | 状況 (`status`: 管理 API の `/status` と同じ) とお知らせ (`notice`) |
| `POST /api/mobile/pause` `{paused}` | 試合の一時停止・再開 |
| `POST /api/mobile/notice` `{text, hours?}` | お知らせを出す (空で消す) |
| `GET /api/mobile/reviews` `GET /api/mobile/reviews/:serial/source?entry=ID` `POST /api/mobile/reviews/:serial/ok|hold` | 許可待ちの一覧・プログラムの中身・許可・取り消し |
| `GET /api/mobile/name-requests` `POST /api/mobile/name-requests/:serial/approve|reject` `POST /api/mobile/name-requests/approve-all` | ニックネームの申請の一覧・承認・却下・警告のないものをまとめて承認 (直して承認は、管理 API だけ) |
| `GET /api/mobile/participants` | 参加者の一覧 |
| `POST /api/mobile/participants/:userId/excluded` `{excluded, note?, message?}` | 対戦とランキングから外す・戻す |
| `GET /api/mobile/ranking` | 順位表 |
| `POST /api/mobile/push/subscribe` `{subscription}` ・ `.../unsubscribe` ・ `.../test` | 通知の宛先の登録・解除・試しの通知 |

書き換えは、`mobile-audit.jsonl` に記録される (どの端末が何をしたか。個人の情報は入らない)。

### API (主催者の画面から)
`Authorization: Bearer <ログインの証し>` (パスキーでログインして受け取る。クッキーは使わない)。主催者の担当のグループのことだけができる。
一覧は [organizer.md](organizer.md#api-主催者の画面から-apiorganizer)。管理 API の主催者の管理 (`/api/admin/organizers` など) も、そこにある。

### API (実行プログラムから)
`Authorization: Bearer <LEAGUE_RUNNER_TOKEN>`。約束は `packages/runner-protocol`。

| | 内容 |
|---|---|
| `POST /api/runner/claim` `{protocol, runnerId}` | 次の試合。ないときは `{job: null, retryAfterMs, reason}`。約束の版が違うと 409 |
| `POST /api/runner/jobs/:id/report` | 2試合の結果と記録。実行できなかったときは `{ok: false, error}` |

### 保存するもの (`LEAGUE_DATA_DIR`)
`league.json` (League の状態)、`submissions/` (提出)、`pairs/` (棋譜、14日で消す)、
`invite-ledger.json` (発行したコードの台帳。ニックネームとグループは入るが、コードは持たない)、
`flags.json` (プログラムに付けた印。1 人 30 件まで)、`applications/` (前の公開申請の記録。もう使わない。前のバックアップと形をそろえるため、フォルダだけ残す)、`profiles.json` (参加者ごとの設定: 呼び名・順位表と名前を見せる範囲・管理者の非表示と除外 (メモと本人に見せる文)。前の形の `showNickname: true` は、どちらの範囲も「だれでも」と読む)、`settings.json` (管理アプリで切り替えた、公開と受付の期限・一時停止・お知らせ・連絡先・対戦から外すまでの日数)、`organizers.json` (主催者・パスキーの公開鍵・主催者コードの HMAC・通知の宛先。バックアップに入る)、`organizer-audit.jsonl` (主催者の操作の記録。バックアップに入らない)。
台帳のグループと項目には、管理者が期限を固定した印 (`expiryLocked`)、項目には、主催者が止めた印 (`stopped`。止める前の期限を持つ) と、最後にログインした日 (`lastLoginDay`) が付く。
台帳の、一般参加で入った人には `selfJoined`、許可待ちの人には `review` (`since`・`cause`) が付く。

**Render の無料枠では、これらはスピンダウンや再デプロイのたびに消える** (無料の Web サービスには永続ディスクがない)。
永続ディスクの付く有料のインスタンスにして、`LEAGUE_DATA_DIR` をディスクの接続先にする ([deploy.md](deploy.md))。
ディスク付きのサービスは、台数を増やせない。

### 一般参加と許可待ち
入口を気楽にするため、受付を開いているあいだは、Blockly CHaser の「作る」で作ったプログラムを「リーグにエントリー」→「戦わせる」と押すだけで参加できる
(以前の、ニックネーム案を出して承認を待つ公開申請は、これに置き換えた)。
リーグの入口の画面 (Web で見つけた子が一人で来る想定) では参加させず、大きな「作ってみる」で「作る」へ案内する。参加コードを持っている人は、その下で入れる。
先に参加だけして空のアカウントが増えないように、参加は、最初のエントリーと一緒にだけ行う。

**考え方**: 人が一人ずつプログラムを読んでも、安全はほとんど増えない (プログラムは、読む前に AI との試合で動いている。
最初はふつうのプログラムで対戦の許可を得て、あとで入れ替えることもできる)。守りの本体は、Docker の隔離と、試合を動かす PC を分けること
([deploy.md](deploy.md#試合を動かすマシンのネットワーク))。許可待ちは「まだ信用していないプログラムを、量を絞って動かす期間」とし、
管理者が見るのは、強い警告が出た人だけにする。人を傷つける道 (自由な名前・文) は、一般参加の人には開けない。

- **受付**: 管理アプリで時間を決めて開く (`LEAGUE_APPLY_MODE=manual` なら、常に)。新しく入れるのは、全体で 1 日 `LEAGUE_JOIN_MAX_PER_DAY` 人 (既定 50) まで。
  IP ごとの上限は、ゆるい連打止めだけ (学校では、教室の全員が同じ IP に見えるので、IP では絞らない)。
- **入ったとき**: 一般参加のグループに、仮ID (呼び名で見える) の項目を作り、そのままログインして、プログラムをエントリーする。
  参加コードを見せ、ファイルにも保存できる (ログイン中は、マイページでもう一度見られる。`GET /api/league/me/code`)。
- **「戦わせる」の前に聞くこと**: ログインしていないときは、「はじめて」と「参加コードを持っている」を、同じ大きさで並べて聞く
  (ログインが切れた子や、講習会でコードを受け取った子が、まちがえて新しく作らないように)。ブラウザには何も覚えない (講習会では、同じ PC をほかの人も使う)。
  ログイン中は「〇〇 さんとしてエントリーします」と「〇〇 ではない」(ログアウトして、最初から) を出す。
- **名前**: 一般参加の人は、呼び名 (色と動物) だけ。ニックネームは申し込めない (講習会などのグループの人だけの機能。グループで「使わない」にもできる)。
  一般参加の人が見るときは、ほかの人のニックネームを、公開の順位表と同じ決まりで見せる (「参加者みんな」は、コードを配った人たちだけ)。
- **許可待ちのあいだ** (`join`): 組み込みの AI とだけ、1 人 1 日 10 試合まで対戦し (`maxAnchorsOnlyGamesPerPlayerPerDay`)、順位表にのらない。
  全体でも 1 日 200 試合まで、後回し (`maxAnchorsOnlyGamesPerDay`・`anchorsOnlyPriority`)。
  本人には「いまは、組み込みの AI と対戦しています。ほかの人と対戦するまで、もう少し待ってね。」とだけ出す。
- **自動の許可** (`reviews.ts` の `autoApprove`。30 秒ごと): 入って 1 日たち、いまのプログラムで AI と 10 試合していれば、許可する (数は `packages/invite` の `SELF_JOIN` にまとめてある)
  (ほかの参加者とも対戦し、順位表にのる)。弱い警告 (印だけ) では止めない。管理者が許可を取り消した人 (`manual`)・強い警告の人 (`warning`) は、自動では許可されない。
  管理者は、先に許可することもできる。講習会などのグループへ移すと、一般参加の許可待ちは外れる。
- **印** (`flags.ts`): エントリーのときのソースと、試合の跡を確かめて、印を付ける。**「エラー」「警告」は管理アプリの中だけの言葉**。
  - エラー: 落ちる・時間切れ・反則・メモリを使い切った・命令を送りすぎた。子どものプログラムでは、よくあること
  - 警告: 使えないことを試した跡、または、使えない部品がソースにある。**強い警告** (外とつながろうとした・プログラムを増やそうとした・
    ソースに socket / subprocess / child_process など) は、一般参加の人も、講習会のコードの人も、**試合を全部止めて** (AI とも対戦しない)、
    管理者の許可を待つ (`warning`)。弱いもの (ファイルを書こうとした・os や eval がある) は、印を付けるだけ
  - ソースの確かめは、決まった書き方を探すだけなので、書き方を変えればすり抜けられる。気づくための仕組みで、止めるのは Docker
- **一般参加の一時停止**: 一般参加の人に強い警告が出たら、一般参加を 6 時間止める (`SELF_JOIN.pauseHours`。作り直して、続けて試せないように)。
  管理アプリの「運営」で、すぐに再開できる。講習会などのコードの人の警告では止めない。
- **入れ替えたあとの古いプログラム**: 戻す操作がないので、入れ替えたときに、古いプログラムのソースを消す (`Core.submit`)。レーティング・勝敗・一覧・試合の記録は残る (一覧の言語は空になる)。渡しかけの試合は、ソースを試合に含めて渡すので、影響しない。レーティングは、これまでどおり引き継ぐ。
- **エントリーし直しの回数**: 1 日 30 回まで、続けてのエントリーは間隔をあける (いままでどおり。ソースの確かめを、何度も試して探れないように)。
- **お休みとログイン**: 一般参加の人のログインは 30 日残す (`SELF_JOIN.loginDays`)。14 日ログインもエントリーもなければお休み
  (`SELF_JOIN.activeDays`。全体の「対戦から外すまでの日数」より長くはならない)。お休みのあいだは、順位表にのせない
  (ログインし直して作ったアカウントと、同じ子が並ばないように)。ログインすれば戻る。使われないアカウントの自動削除は、まだしない。
- **参加者に見せる文** (`suspension.ts`): 自分で直せること (何度も止まった) は、何が起きたかを。管理者が決めたこと (手で外した・許可待ち・止めた) は、
  理由を言わず、いまどうなっているかだけ (止めた人には「いまは、対戦をお休みしています。管理者が確かめたら、また対戦します。」)。
  手で外すときは、「管理者だけのメモ」と「本人に見せる文」を分けて書ける。
- **知らせ**: 確認待ちの件数 (管理アプリのメニューとトレイ・スマホ) は、強い警告で止めた人と管理者が許可を取り消した人だけ。自動の許可を待つ人は数えない
  (管理アプリでは、たたんで見られる)。強い警告で止めたら、スマホに急ぎで知らせる。

### グループの中の順位
講習会などで、自分と同じグループの人の中での順位を見せる。

- **全体の順位表を、グループの人だけに絞って、順位を付け直す**。対戦は、いままでどおり全体の中で組むので、レーティングと並べる値 (rating − 2×RD) は全体の表と同じ。行には、全体の順位 (`overallRank`。暫定の人は 0) も付く。組み込みの AI は、目安として、そのまま出す (順位はつけない)。
- 参加者は、**自分のグループだけ**を見る (グループを外から選ばせない)。**グループの名前は返さない・出さない** (先生の管理用の名前なので)。画面には「自分のグループ」とだけ出る。
- 見られないのは: **一般参加のグループ** (前の名前は「公開申請」「すぐ参加」) の人 (知らない人どうしの集まりなので)、管理者が「見せない」にしたグループ (台帳のグループの `hideRanking`。順位で比べない授業など) の人、ログインしていない人 (公開ランキングには、グループの切り替えを出さない)。
- リーグの画面のランキングに「みんな / 自分のグループ」の切り替えが出る (見られる人だけ。最初は「自分のグループ」、そのあとは最後に選んだ方をブラウザが覚える)。マイページの「いまのプログラム」に、「自分のグループで ◯ 位」「みんなの中で ◯ 位」が出る。
- 管理アプリの「ランキング」でグループを選ぶと、そのグループの順位表になる (見せない設定のグループも見られる)。CSV (全体の順位の列つき。ファイル名にグループの名前) と印刷も、そのまま使える。「グループ」の行の「操作」→「グループの順位を見る」からも開ける。

### 控え
参加者が、いまの順位を保ったまま、直したプログラムを戦わせてみるための仕組み。ふつうの提出が**代表**、別に出すのが**控え** (対戦の組み方は [scheduling.md](scheduling.md#控え))。

- **持てる数**は、管理者が決める: **一人ずつの設定 → グループの設定 → 0 (持てない)** (`server-ledger.ts` の `candidateLimitOf`)。0〜5。
  一般参加のグループも、この数だけは変えられる。数を下げても控えは消さず、超えたぶん (古いほう) はお休み。
- 控えを出せるのは、代表 (退役していないもの) がある人だけ。控えは、組み込みの AI とだけ対戦し、順位表にのらない。
- 控えの試合 (棋譜と最近の対戦) を見られるのは、**本人と管理者だけ** (`core.ts` の `canSeePair`)。
- **代表にする**と、控えのプログラムが代表の新しい版になる (レーティングはいまの代表から引き継ぐ)。**控えをやめる**と、退役する。
  どちらも、エントリーの頻度の制限には数えない。代表にするときは、控えを出したときに検査を通っているので、検査し直さない。
- 許可待ちの人の控えも、管理アプリとスマホの「許可待ち」で中身を見られる。許可の自動の判定 (`autoApprove`) は、代表の成績だけを見る。
- 古い版の削除は、代表と控えを分けて数える。

### 順位表と名前を見せる範囲
順位表にのりたくない人・ニックネームを知らない人に見せたくない人のために、本人が選ぶ (実装は `packages/invite/src/visibility.ts` と `core.ts` の `ranking` と、`names.ts` の `nameFor`)。
見る人の範囲は入れ子: **自分のグループ ⊂ リーグの参加者みんな (ログインした人) ⊂ だれでも (公開)**。

| 本人が選ぶもの | 選べる値 (狭い順) | 既定 |
|---|---|---|
| 順位表にのせる範囲 (`ranking`) | のせない `none` / 自分のグループの順位表だけ `group` / みんなの順位表まで `all` / 公開の順位表まで `public` | `all` |
| ニックネームを見せる人 (`nickname`) | 自分のグループの人だけ `group` / 参加コードをもらった参加者みんな `all` / だれでも `public` | `group` |

- **順位表にのる人は、表で決まる**: みんなの順位表には `all` 以上、公開の順位表には `public`、グループの順位表には、そのグループの `group` 以上の人。のる人だけで順位を付け直す (番号が飛ぶと、だれかが抜けているとわかるので)。見る人ごとに順位の番号が変わらないよう、見る人では変えない。
- **名前は、見る人で決まる**: 本人・同じグループの人 (一般参加のグループどうしは除く)・管理者にはニックネーム。ほかの参加者には `nickname` が `all` 以上ならニックネーム、ログインしていない人には `public` で管理者が止めていなければニックネーム。
  **一般参加の人が見るときは、ログインしていない人と同じ** (`all` は、コードを配った人たちのつもりで選ばれているので、Web から入った知らない人には広げない)。それ以外は呼び名 ([codenames.md](codenames.md))。順位表・対戦の一覧・対戦の記録の再生で、同じ決め方を通す。仮IDのままの人は、いつも呼び名。
- **順位表にのせなくても、試合はする** (レーティングと対戦の組み方は変わらない)。マイページには、のせていたら何位かを見せる。
- **グループの決まり (管理者)**: グループごとに、本人が選ぶ前の値「**はじめは**」(`rankingDefault`・`nicknameDefault`) と、本人が選べるいちばん広い範囲「**選べるのは ◯◯ まで**」(`rankingMax`・`nicknameMax`) を決められる (台帳のグループの `visibility`)。選べる範囲を狭めても本人の選択は消さず、効く範囲だけを狭める (広げ直すと、また効く)。一般参加のグループには決めない (既定を使う)。
- **管理アプリ**: 「ランキング」は、全員とニックネーム (本人の選択の印つき)。**掲示用**にすると、参加者が見るのと同じ表になる (教室に貼る・配るとき)。全体の掲示用は、どのグループでもない参加者が見る名前、グループの掲示用は、そのグループの人が見る名前。

## 実行プログラム (apps/runner)

```bash
pnpm --filter @league/runner build-images   # Bot のイメージを作る (初回と、packages/driver の Dockerfile・py/ を変えたとき)
pnpm --filter @league/runner start          # 起動
```

- 設定は `apps/runner/.env.example` を `.env` にコピーして書く (`LEAGUE_SERVICE_URL`・`LEAGUE_RUNNER_TOKEN`・`LEAGUE_RUNNER_ID`)。
  環境変数で直接渡してもよい (環境変数が優先)。`LEAGUE_SERVICE_URL` は https だけ (localhost を除く。合言葉を送るため)。
- Docker が動いていなければ起動しない。`LEAGUE_RUNNER_UNSAFE_LOCAL=1` で隔離なしにできるが、
  自分のプログラムだけで試すときに限る。
- Web サービスに届かないときは、待ち時間を伸ばしながら再試行する (合言葉の誤り・約束の版違いは、5 分おき)。
