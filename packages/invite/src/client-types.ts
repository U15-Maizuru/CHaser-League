// 管理 API (/api/admin) の、CLI・サーバーで共有する型。実行時の処理は持たない。

import type { ReviewCause } from './review.ts';
import type { Ledger } from './ledger.ts';
import type { LoginKeep } from './login-keep.ts';
import type { GroupVisibility, NicknameScope, RankingScope } from './visibility.ts';

export interface IssuedEntry {
  serial: number;
  nickname: string;
  code: string;
  /** 有効期限 (ms)。null なら期限なし。仮IDのあいだは、コードの期限と仮IDの期限の、早いほう (カードに出す期限) */
  expiresAt: number | null;
  /** 仮のニックネーム (仮ID) か。カードには「仮ID」と出す */
  provisional?: boolean;
}

export interface IssueWarning {
  /** 一覧の何人目か (1 から) */
  index: number;
  nickname: string;
  message: string;
}

export interface IssueResult {
  entries: IssuedEntry[];
  warnings: IssueWarning[];
}

/** 一括発行の指定 (台帳に書き込む IssueOptions とは別) */
export interface BatchIssueOptions {
  /** 仮のニックネーム (仮ID) として発行する (講習会で、先にコードを作って配るとき)。仮IDは、名前が決まるまで、どの画面にも出ず、呼び名で出る */
  provisional?: boolean;
  /** 仮IDの期限 (日数。発行の日から数える。コードの期限とは別)。null: 仮IDの期限なし。省略: 7 日。provisional のときだけ */
  provisionalDays?: number | null;
  /**
   * 入れるグループの名前。同じ名前 (表記ゆれを同じとみなす) のグループがあれば、それに入れ、なければ、新しく作る (有効日数は、この発行の日数)。
   * ないときは、一般参加のグループ
   */
  groupName?: string;
  /** 入れるグループの ID (既存)。groupName とは、どちらか一方 */
  group?: number;
  /** 有効日数。ないときは、グループの既定 (新しいグループ・一般参加のグループは、サーバーの既定) */
  days?: number;
  noExpiry?: boolean;
}

/** グループ (講習会・大会などの単位)。ID は画面には出さない */
export interface GroupView {
  id: number;
  name: string;
  /** 既定の有効日数。null は、期限なし。一般参加のグループは、サーバーの設定 (LEAGUE_CODE_DAYS) の値 */
  validityDays: number | null;
  /** 作った時刻 (ms)。一般参加のグループは 0 */
  createdAt: number;
  /** 発行した数 (失効を含む) */
  total: number;
  /** いま有効な (失効していない) 数 */
  active: number;
  /** 一般参加のグループ。名前・有効日数の変更、削除、ここへ移すことは、できない */
  fixed: boolean;
  /** ログインを残す長さ (一人ずつの設定がなければ、これ)。ないときは、サーバーの既定 */
  loginKeep?: LoginKeep;
  /** 参加者に、グループの中の順位を見せない (一般参加のグループは、いつも見せないので、付かない) */
  hideRanking?: true;
  /** 順位表と名前を見せる範囲の、最初の値と上限 (一般参加のグループには付かない) */
  visibility?: GroupVisibility;
  /** このグループの人は、ニックネームを申し込めない (呼び名だけ)。一般参加のグループは、いつも付く */
  noNickname?: true;
  /** このグループの人が持てる、控えの数 (一人ずつの設定がなければ、これ)。ないときは、既定 (CANDIDATES_DEFAULT。控えなし)。一般参加のグループでも決められる */
  candidates?: number;
  /** 管理者が、既定の有効日数を固定している (主催者は変えられない) */
  expiryLocked?: true;
  /** 試合を待っている人の数 (いなければ付かない) */
  waiting?: number;
  /** 試合の順番を優先にしている人の数 (いなければ付かない) */
  priority?: number;
  /** 担当の主催者 (いなければ付かない)。pending: 承認待ち */
  organizer?: { id: string; name: string; pending: boolean };
}

/** グループの設定の変更 (管理 API の POST /groups/:id)。ないものは、変えない。null は「決めない」に戻す */
export interface GroupChanges {
  name?: string;
  validityDays?: number | null;
  loginKeep?: LoginKeep | null;
  showRanking?: boolean;
  visibility?: GroupVisibility;
  allowNickname?: boolean;
  /** 控えの数 (0〜CANDIDATES_MAX)。一般参加のグループで変えられるのは、これだけ */
  candidates?: number | null;
}

export type IssuedStatus = 'active' | 'revoked' | 'expired';

/** 発行済みのコードの一覧の1行 (コードそのものは含まない) */
export interface IssuedView {
  serial: number;
  nickname: string;
  group: number;
  groupName: string;
  issuedAt: number;
  /** コードの期限 (ms)。null なら期限なし */
  expiresAt: number | null;
  /** 仮IDの期限 (ms)。仮IDのあいだだけ。コードの期限とは別で、早いほうが効く */
  provisionalExpiresAt?: number;
  revokedAt?: number;
  /** 管理者が期限を固定している (主催者は変えられない) */
  expiryLocked?: true;
  /** 主催者が「このコードを止める」で止めている */
  stopped?: true;
  status: IssuedStatus;
  /** 提出したプログラムが、サーバーに残っているか (失効させると消える) */
  hasProgram: boolean;
  /** この人だけのログインを残す長さ (グループの設定より優先)。ないときは、グループに従う */
  loginKeep?: LoginKeep;
  /** この人だけの、控えの数 (グループの設定より優先)。ないときは、グループに従う */
  candidates?: number;
  /** 仮のニックネーム (仮ID) のまま。名前が決まるまで、どの画面にも出ず、呼び名で出る */
  provisional?: boolean;
}

/** 順位表の 1 行 */
export interface RankingRowView {
  /** 順位 (暫定の人は 0) */
  rank: number;
  id: string;
  name: string;
  rating: number;
  rd: number;
  /** 順位を決める値 (レーティング - 2 × RD) */
  score: number;
  games: number;
  wins: number;
  draws: number;
  losses: number;
  /** グループで絞った順位表のときだけ: 全体での順位 (暫定の人と、全体の順位表にのせていない人は 0) */
  overallRank?: number;
  /** 管理者が見る順位表 (掲示用でないもの) だけ: この人が選んでいる、順位表にのせる範囲 */
  visibility?: RankingScope;
}

/**
 * 順位表。管理者が見るものは、全員とニックネームがのる。掲示用 (posting) は、参加者が見るのと同じ (順位表にのせていない人を除き、順位を付け直す)。
 * グループで絞ったときは、rank がグループの中の順位になる
 */
export interface RankingView {
  ranked: RankingRowView[];
  /** 試合が足りない人 (暫定) */
  provisional: RankingRowView[];
  /** 組み込みの AI (順位はつけない)。level: 段階 (使っている AI の、強さの低い順に 1, 2, 3…。自動で付く) */
  anchors: (RankingRowView & { level: number; style: string; summary: string })[];
}

/** 管理アプリの「参加者」の 1 行 (提出した人。ユーザーごとに、いちばん新しい提出) */
export interface ParticipantView {
  userId: string;
  /** ニックネーム (参加者どうしのランキングに出る名前) */
  nickname: string;
  /** 公開用の呼び名 (色 + 動物) */
  codename: string;
  /** 順位表にのせる範囲 (いま効いているもの: 本人の選択・グループの最初の値と上限から決まる) */
  rankingScope: RankingScope;
  /** ニックネームを見せる範囲 (いま効いているもの) */
  nicknameScope: NicknameScope;
  /** 管理者が、公開の順位表でニックネームを見せないようにしているか */
  hidden: boolean;
  /** ログインなしの公開の順位表で、いま見える名前 */
  publicName: string;
  /** 管理者が、対戦とランキングから外しているか */
  excluded: boolean;
  /** 外したときの、管理者だけのメモ */
  excludedNote?: string;
  /** 外したときに、本人に見せる文 (ないときは、決まった文「管理者が、対戦をお休みにしています」) */
  excludedMessage?: string;
  /** 許可待ち (組み込みの AI とだけ対戦し、順位表にのらない) */
  underReview: boolean;
  rating: number;
  games: number;
  /** いちばん新しい代表の状態 (active / suspended / retired) */
  status: 'active' | 'suspended' | 'retired';
  /** 控え (やめていないもの。新しい順)。前の版のサーバーには、ない */
  candidates?: CandidateView[];
  /** この人が持てる控えの数 (一人ずつの設定 → グループの設定 → 既定)。前の版のサーバーには、ない */
  candidateLimit?: number;
  /** 代表が試合を待っている (まだ順位が落ち着いていない)。試合を優先にできるのは、この人だけ */
  waiting?: true;
  /** 管理者が、試合の順番を優先にしている (落ち着いたら、自動で外れる) */
  priority?: true;
}

/** 控え (組み込みの AI とだけ戦い、順位表にのらない版) */
export interface CandidateView {
  id: string;
  rating: number;
  games: number;
  wins: number;
  draws: number;
  losses: number;
  status: 'active' | 'suspended' | 'retired';
  /** 控えの数の上限を超えているので、試合をお休みしている */
  benched?: true;
  createdAt: number;
}

/** 発行済みのコードを、もう一度見るとき (配ったコードをなくした人向け) */
export interface CodeView {
  serial: number;
  nickname: string;
  code: string;
  expiresAt: number | null;
  status: IssuedStatus;
  provisional?: boolean;
}

/** 管理アプリのホームと、定期的な確認に使う、サーバーの状況 */
export interface AdminStatus {
  /** サーバーの、いまの時刻 (ms)。実行プログラムが止まった時間などを、サーバーの時計で測るため */
  now: number;
  /** データの置き場の使用量 (バイト) */
  diskBytes: number;
  /** 管理者の許可を待っている人 (強い警告で試合を止めた人・管理者が許可を取り消した人) の数。一般参加で入って、自動の許可を待っている人は入らない */
  reviewCount: number;
  /** 一般参加で入って、自動の許可を待っている人 (組み込みの AI とだけ対戦している) の数 */
  joinWaitingCount: number;
  /** 承認待ちの、ニックネームの申請 (本人が出したもの) の数。主催者にまかせているグループのものは入らない */
  nameRequestCount: number;
  /** 主催者が作って、管理者の承認を待っている講座 (グループ) の数 */
  pendingGroupCount: number;
  /** 発行したコードの数 (失効・期限切れも含む) */
  issuedCount: number;
  /** 一般参加を受け付けているか (受付を開いていて、強い警告で止めていない) */
  joinOpen: boolean;
  /** 一般参加の人に強い警告が出たので、一般参加を止めている期限 (ms)。止めていなければ null */
  joinPausedUntil: number | null;
  /** 試合を実行するプログラム (別のマシン) の状態。lastSeenAt: 最後に試合を問い合わせた時刻 (ms)。まだ通信がなければ null */
  runner: { lastSeenAt: number | null; runnerId: string | null; busy: boolean };
  /** 保守プログラム (常設の PC) の状態。lastSeenAt: 最後に報告があった時刻 (ms)。まだ報告がなければ null */
  agent: { lastSeenAt: number | null; agentId: string | null };
  /** 今日の負荷 */
  load: {
    gamesToday: number;
    busySecondsToday: number;
    /** 今日の経過時間に対する、試合に使った時間の割合 (0〜1) */
    dutyToday: number;
    /** 使える持ち時間 (秒)。負なら、使いすぎで待っている */
    tokensSeconds: number;
    /** 対戦の対象になっている参加者の数 */
    activeEntries: number;
    avgGameSeconds: number;
  };
  /** 提出を受け付けている言語 */
  languages: string[];
  /** 試合を一時停止しているか */
  paused: boolean;
  /** データが空か (発行したコード・参加者が 1 つもない)。ディスクが消えて、新しく始まったサーバーを見分けるのに使う */
  empty: boolean;
  /** 時間を決めて始めた、ランキングの公開と参加の受付の期限 (ms)。始めていないもの・環境変数で常時のものは null (期限の 1 日前の通知に使う) */
  expires: { publicRanking: number | null; join: number | null };
  /** 最後に資格を取り上げた時刻 (スマホの解除・主催者の停止や担当の変更など。ms)。サーバーが起動してからなければ null。変わったら、すぐにバックアップを取り直す。前の版のサーバーは返さない */
  accessRevokedAt?: number | null;
  /** 残りの試合の状態 (前の版のサーバーは返さない) */
  matches?: MatchesView;
  /** 試合をする PC を、いつも動かすか、動かせるときだけか (前の版のサーバーは返さない。そのときは always とみなす) */
  matchPc?: MatchPc;
  /** 最後に、完全バックアップを取った (か、バックアップから戻した) 時刻 (ms)。わからなければ null */
  lastBackupAt?: number | null;
}

/** 試合をする PC の動かし方。変わるのは、通知と、参加者への説明だけ (試合の進め方は同じ) */
export type MatchPc = 'always' | 'whenever';

/** 残りの試合の状態 */
export interface MatchesView {
  /** ranking: 順位表の試合がある / candidates: 残りは控えの試合だけ / capped: 残りはあるが、今日の上限に届いた / done: 必要な試合は終わった */
  state: 'ranking' | 'candidates' | 'capped' | 'done';
  /** まだ順位が落ち着いていない人の数 */
  waiting: number;
  /** まだ試合が要る控えの数 */
  candidates: number;
  /** 落ち着いていない人のうち、いちばん長く待っている時間 (ms)。いなければ null */
  longestWaitMs: number | null;
  /** 最後の試合の時刻 (ms)。なければ null */
  lastPairAt: number | null;
  /** 試合の順番を優先にしている人の数 */
  priority: number;
}

/** 時間を決めて有効にするもの (ランキングの公開・参加の受付) の状態 */
export interface TimedState {
  /** 環境変数で、常に有効 (管理アプリでは止められない) */
  always: boolean;
  /** 管理アプリで決めた期限 (ms)。有効でなければ null */
  until: number | null;
  /** いま有効か */
  active: boolean;
}

/** 保守プログラム (常設の PC で、バックアップなどをするもの) の設定。管理アプリで決めて、保守プログラムが読んで従う */
export interface WatchSettings {
  /** 自動でバックアップを取る間隔 (時間)。0 は、自動で取らない */
  backupHours: number;
  /** バックアップを残す個数 */
  backupKeep: number;
  /** サーバーのデータが空になっていたら、最新のバックアップから自動で戻すか */
  autoRestore: boolean;
}

/** 保守プログラムが、サーバーに知らせる、自分の置き場にあるバックアップ 1 つ */
export interface AgentBackup {
  /** ファイル名 (league-backup-YYYYMMDD-HHMMSS.json) */
  name: string;
  bytes: number;
  /** 取った時刻 (ms) */
  at: number;
  /** 中身の件数 (戻す前の確認に出す)。読めなかったときは null */
  summary: { submissions: number; applications: number; codes: number; pairs: number; includesPairs: boolean } | null;
}

/** 保守プログラムが、記録に残したこと (知らせ) */
export interface AgentNote {
  /** 時刻 (ms。保守プログラムの PC の時計) */
  at: number;
  message: string;
}

/** 保守プログラムが、最後に済ませた「このバックアップで戻して」の依頼の結果 */
export interface AgentRestoreResult {
  name: string;
  ok: boolean;
  message: string;
  /** 済ませた時刻 (ms。保守プログラムの PC の時計) */
  at: number;
  /** 管理アプリの依頼で戻したとき、その依頼の識別子 (依頼の requestedAt をそのまま返す)。依頼に答えたことを、サーバーが確かめるのに使う。自動で戻したときは null */
  requestedAt: number | null;
}

/** 保守プログラムからの報告 (定期的に送る) */
export interface AgentReport {
  /** 保守プログラムの名前 (ログ用。既定はマシンの名前) */
  agentId: string;
  /** 報告の形の版 */
  protocol: number;
  backups: AgentBackup[];
  notes: AgentNote[];
  lastRestore: AgentRestoreResult | null;
}

/** 報告への返事。戻してほしい依頼があれば、そのバックアップの名前 */
export interface AgentReportReply {
  restoreRequest: { name: string; requestedAt: number } | null;
}

/** 管理アプリが見る、保守プログラムの状態 */
export interface AgentView {
  agentId: string;
  /** 最後に報告があった時刻 (サーバーの時計。ms) */
  lastSeenAt: number;
  backups: AgentBackup[];
  notes: AgentNote[];
  lastRestore: AgentRestoreResult | null;
  /** 戻してほしいと頼んで、まだ済んでいないもの */
  restoreRequest: { name: string; requestedAt: number } | null;
}

/**
 * 「保護者・先生の方へ」のページに出す、運営者の名前と連絡先。どれも省ける (空のものは持たない)。
 * リポジトリには書かず、管理アプリで決めて、サーバーの settings.json に置く
 */
export interface LeagueContact {
  /** 運営者の名前 (団体名など) */
  operator?: string;
  /** 連絡先のメールアドレス */
  email?: string;
  /** 問い合わせフォームの URL (https だけ) */
  formUrl?: string;
}

/** 管理者が決められる、リーグの設定 */
export interface LeagueSettings {
  /** ログインも提出もない人を、対戦から外すまでの日数 */
  activeWithinDays: number;
  /** 管理アプリで決める前の値 (環境変数 LEAGUE_ACTIVE_DAYS か既定) */
  defaultActiveWithinDays: number;
  /** 試合を一時停止しているか (実行プログラムに、新しい試合を渡さない) */
  paused: boolean;
  /** 試合をする PC の動かし方 (前の版のサーバーは返さない) */
  matchPc?: MatchPc;
  /** リーグの画面の上に出しているお知らせ。出していなければ null (until: 期限 ms、null は消すまで) */
  notice: { text: string; until: number | null } | null;
  /** 「保護者・先生の方へ」に出す、運営者の名前と連絡先。決めていなければ null */
  contact: LeagueContact | null;
  /** 組み込みの AI (基準 Bot)。使うか・定義・成績 */
  anchors: AnchorsState;
  /** ランキングを、ログインなしで見せるか */
  publicRanking: TimedState;
  /** 一般参加 (だれでも「作る」の「戦わせる」で、その場で参加できる。確かめるまでは組み込みの AI とだけ対戦) の受付 */
  join: TimedState;
  /** 一般参加の人に強い警告が出たので、一般参加を止めている期限 (ms)。止めていなければ null */
  joinPausedUntil: number | null;
}

/** 組み込みの AI の、使うか・定義・成績 */
export interface AnchorsState {
  enabled: boolean;
  /** 環境変数 LEAGUE_ANCHORS の既定 (管理アプリで決める前の値) */
  defaultEnabled: boolean;
  list: AnchorStats[];
}

/** 組み込みの AI の 1 体: 定義と成績 (ソースは返さない) */
export interface AnchorStats {
  /** リーグの参加者の ID (`anchor.<key>`) */
  id: string;
  /** 登録するときの ID (ファイル名の部分。`anchor.` を除いたもの) */
  key: string;
  /** リポジトリに同梱の AI (true) か、管理アプリから登録した AI (false) か。同梱の AI は、差し替えも削除もできない */
  builtIn: boolean;
  /** プログラムの言語 (python / javascript) */
  language: string;
  name: string;
  /** 段階 (使っている AI の、強さの低い順に 1, 2, 3…。自動で付く。使っていないときも、同じ決め方で付ける) */
  level: number;
  /** 戦い方の一言 */
  style: string;
  summary: string;
  /** いまのレーティング (試合で動く) */
  rating: number;
  /** 定義の、最初のレーティング */
  initialRating: number;
  games: number;
  wins: number;
  draws: number;
  losses: number;
}

/**
 * 管理アプリから登録する組み込みの AI の定義。ソースは、サーバーのデータにだけ置く。
 * key は英小文字・数字・_ (1〜32 文字)。前に同じ key で使っていた AI の成績 (レーティング) は、そのまま引き継ぐ
 */
export interface AnchorInput {
  key: string;
  name: string;
  /** 戦い方の一言 */
  style: string;
  /** 説明 (ランキングに出る) */
  summary: string;
  /** 最初のレーティング (100〜3000)。はじめて登録したときだけ使う */
  rating: number;
  language: string;
  source: string;
}

/** 登録した AI の差し替え。ソースを省くと、いまのソースのまま */
export type AnchorUpdate = Omit<AnchorInput, 'key' | 'source'> & { source?: string };

/** リーグの設定を変えるときの指定 (渡したものだけ変える) */
export interface LeagueSettingsInput {
  /** 対戦から外すまでの日数 (1〜3650) */
  activeWithinDays?: number;
  /** 試合の一時停止 (true) / 再開 (false) */
  paused?: boolean;
  /** 試合をする PC を、いつも動かす / 動かせるときだけ動かす */
  matchPc?: MatchPc;
  /** 組み込みの AI を使う (true) / 使わない (false) */
  anchorsEnabled?: boolean;
  /** ランキングを、ログインなしで見せる時間 (1〜720 時間。0 で、すぐにやめる) */
  publicRankingHours?: number;
  /** 一般参加を受け付ける時間 (1〜720 時間。0 で、すぐに閉じる) */
  joinHours?: number;
  /** 強い警告で止めている、一般参加を再開する (true だけ) */
  resumeJoin?: true;
}

/** 完全バックアップの中身の要約 (復元の確認に出す) */
export interface BackupSummary {
  createdAt: number;
  includesPairs: boolean;
  submissions: number;
  applications: number;
  pairs: number;
  hasLeague: boolean;
}

/** 台帳の写し (バックアップ用) */
export interface ExportData {
  ledger: Ledger;
}

/**
 * プログラムに付いた印 (管理アプリの中だけで見る。参加者の画面には「エラー」「警告」とは出さない)。
 *   error   … 落ちる・時間切れ・反則・メモリを使い切った・出力が多すぎる (子どものプログラムでよくあること。続くと自動で止まる)
 *   warning … 使えないことを試した跡・使えない部品が入っている。強いもの (hold) は、自動で許可待ち (組み込みの AI とだけ対戦) に戻す
 */
export type FlagLevel = 'error' | 'warning';
export type FlagKind =
  // エラー
  | 'timeout'
  | 'crash'
  | 'violation'
  | 'memory'
  | 'flood'
  // 警告
  | 'network'
  | 'spawn'
  | 'file-write'
  | 'source';

export interface FlagView {
  at: number;
  level: FlagLevel;
  kind: FlagKind;
  /** どのプログラム (提出) で起きたか */
  entryId: string;
  /** どの対戦で起きたか (エントリーのときの中身の確認なら、ない) */
  pairId?: string;
  /** 起きたことの説明 (管理者向け。例: 「ソースに subprocess が入っている」) */
  detail: string;
  /** この印で、自動で対戦の許可を取り消した */
  held?: true;
}

/** 許可待ちの人 1 人 (管理アプリ・スマホの「許可待ち」の一覧) */
export interface ReviewView {
  serial: number;
  userId: string;
  /** 呼び名 (画面に出ている名前) */
  codename: string;
  /** ニックネーム。仮ID のままなら null */
  nickname: string | null;
  groupName: string;
  /** 許可待ちになった理由: join 一般参加 / warning 警告で自動で戻した / manual 管理者が許可を取り消した */
  cause: ReviewCause;
  since: number;
  selfJoined: boolean;
  /** いまのプログラム。まだエントリーしていなければ null */
  entry: { id: string; language: string | null; createdAt: number; rating: number; games: number; wins: number; draws: number; losses: number } | null;
  /** 最近の印 (新しい順) */
  flags: FlagView[];
  /** 控え (やめていないもの。新しい順)。控えも組み込みの AI と戦うので、読めるようにする。前の版のサーバーには、ない */
  candidates?: { id: string; language: string | null; createdAt: number; games: number; wins: number; draws: number; losses: number }[];
}

/** 許可待ちの人の、いまのプログラム (対戦を許可する前に読む) */
export interface ReviewProgram {
  entryId: string;
  language: string;
  source: string;
}

/** 本人が出した、ニックネームの申請 (承認待ち)。管理者が、承認・直して承認・却下をする */
export interface NameRequestView {
  /** 通し番号 (承認・却下で指定する) */
  serial: number;
  userId: string;
  /** いまのニックネーム (仮ID のままなら、仮ID) */
  current: string;
  /** 仮ID のまま (最初のニックネームの申請) */
  provisional: boolean;
  /** いま、画面に出ている名前 (呼び名) */
  codename: string;
  groupName: string;
  /** 申請されたニックネーム */
  requested: string;
  /** 検査の警告の文 (本名らしい、など)。あるものは、一括承認の対象にならない */
  warnings: string[];
  createdAt: number;
  /** これまでに承認された回数 (最初のニックネームも数える)。何度も変える人に気づくための目安 */
  renameCount: number;
}

/** 一括承認の結果 */
export interface NameRequestBulkResult {
  approved: number;
  /** 承認しなかったもの (警告がある・もう使われている、など) と、その理由 */
  skipped: { serial: number; requested: string; reason: string }[];
}

/** 管理に使うスマホ 1 台 (PC の管理アプリで登録したもの) */
export interface DeviceView {
  id: string;
  /** スマホで登録のときに付けた名前 */
  name: string;
  createdAt: number;
  /** 最後に使った時刻 (ms)。書き直しは 10 分おきなので、目安 */
  lastSeenAt: number;
  /** 通知を受け取る設定になっているか */
  pushEnabled: boolean;
  /** バックアップから戻したので、再開するまで止めている (なくしたスマホが、戻したことで使えるようにならないように) */
  held: boolean;
}

/** スマホからの管理操作の記録 1 件 (どの端末が、何をしたか。ニックネームや理由は入らない) */
export interface DeviceAuditEntry {
  at: number;
  device: string;
  name: string;
  /** pause / resume / notice-set / notice-clear / review-ok / review-hold / name-approve / name-reject / name-approve-all / participant-exclude / participant-restore */
  action: string;
  /** 対象の ID (申請の ID・参加者の識別子) */
  detail: string;
}

/** 登録したスマホの一覧と、最近の操作の記録 */
export interface DevicesView {
  devices: DeviceView[];
  audit: DeviceAuditEntry[];
  /** 登録できる台数の上限 */
  max: number;
}

/** スマホの登録コード (1 回きり・短い期限)。url を QR にして、スマホのカメラで読み取る */
export interface PairCodeView {
  code: string;
  /** コードの期限 (ms) */
  expiresAt: number;
  /** スマホで開く、登録のアドレス (コードは # の後ろに入る。サーバーには送られない) */
  url: string;
}

// ---------------------------------------------------------------- 主催者 (docs/league/organizer.md)

/** 主催者ごとの設定 (管理者が決める) */
export interface OrganizerSettingsView {
  /** グループを自由に作れる (G3)。false なら、作ったグループは管理者の承認を待つ (G2) */
  freeGroups: boolean;
  /** 発行できる人数の上限 (担当のグループの合計。期限が切れていない人だけを数える) */
  issueCap: number;
}

/** 管理アプリに見せる、主催者 1 人 */
export interface OrganizerAdminView {
  id: string;
  name: string;
  createdAt: number;
  /** 資格の期限 (ms) */
  expiresAt: number;
  /** active: 使える / unregistered: まだパスキーを登録していない / stopped: 止めた / expired: 資格の期限切れ / held: バックアップから戻したので、見直し待ち */
  state: 'active' | 'unregistered' | 'stopped' | 'expired' | 'held';
  /** 管理者自身 */
  self: boolean;
  /** (管理者自身のとき) 名前の申請を、確認待ちにも残す */
  keepInAdminQueue: boolean;
  settings: OrganizerSettingsView;
  groups: { id: number; name: string }[];
  /** 承認を待っているグループ (G2) */
  pendingGroups: { id: number; name: string }[];
  /** 担当のグループの、期限が切れていない人の数 (上限と比べる) */
  activeCount: number;
  passkeys: number;
  /** 出したまま使われていない主催者コードの期限 (ms)。なければ null */
  codeExpiresAt: number | null;
  lastLoginAt: number | null;
  pushCount: number;
}

/** 主催者の操作の記録 1 件 (ニックネームや理由は入らない) */
export interface OrganizerAuditEntry {
  at: number;
  organizer: string;
  name: string;
  action: string;
  /** 対象 (グループの ID・通し番号など) */
  target: string;
  detail: string;
}

/** 主催者の一覧と、承認待ちのグループの数・最近の記録 */
export interface OrganizersView {
  organizers: OrganizerAdminView[];
  audit: OrganizerAuditEntry[];
}

/** 出した主催者コード (この時しか見られない) */
export interface OrganizerCodeView {
  organizerId: string;
  code: string;
  expiresAt: number;
}

/** 主催者の画面に見せる、グループ 1 つ */
export interface OrganizerGroupView {
  id: number;
  name: string;
  /** 管理者の承認を待っている (発行できない) */
  pending: boolean;
  createdAt: number;
  /** 既定の有効日数 (null: 期限なし) */
  validityDays: number | null;
  /** 管理者が既定の有効日数を固定している */
  expiryLocked: boolean;
  loginKeep: LoginKeep | null;
  showRanking: boolean;
  visibility: GroupVisibility;
  allowNickname: boolean;
  candidates: number | null;
  /** 人数 (失効した人を除く) */
  members: number;
  /** 期限が切れていない人の数 */
  activeMembers: number;
  /** 承認待ちの名前の申請 */
  nameRequests: number;
}

/** 主催者の画面に見せる、参加者 1 人 (5 章の「見せる」だけ) */
export interface OrganizerPersonView {
  serial: number;
  /** ニックネーム (仮IDのときは、配った仮ID) */
  nickname: string;
  provisional: boolean;
  codename: string;
  group: number;
  /** active / expired / stopped (主催者が止めた) / revoked */
  status: 'active' | 'expired' | 'stopped' | 'revoked';
  expiresAt: number | null;
  provisionalExpiresAt: number | null;
  /** 管理者が期限を固定している */
  expiryLocked: boolean;
  /** 最後にログインした日の始まり (ms)。なければ null */
  lastLoginAt: number | null;
  loginKeep: LoginKeep | null;
  candidates: number | null;
  /** 本人が選んだ見せる範囲 */
  rankingScope: RankingScope;
  nicknameScope: NicknameScope;
  /** 承認待ちの名前の申請 */
  nameRequest: { nickname: string; warnings: string[]; at: number; renameCount: number } | null;
  /** エントリー (なければ null) */
  entry: { language: string | null; rating: number; games: number; wins: number; draws: number; losses: number; groupRank: number | null } | null;
  /** 対戦の状態 (本人の画面と同じ文) */
  playText: string;
}

/** 主催者の画面の、自分の情報 */
export interface OrganizerMeView {
  name: string;
  expiresAt: number;
  settings: OrganizerSettingsView;
  activeCount: number;
  groups: OrganizerGroupView[];
  /** kind: 保存場所の名前 (「Windows Hello」など。わからなければ null) */
  passkeys: { id: string; name: string; kind: string | null; createdAt: number; lastUsedAt: number }[];
  pushCount: number;
  vapidPublicKey: string;
  /** その場の確かめ直しが効いているか */
  stepUp: boolean;
  now: number;
}
