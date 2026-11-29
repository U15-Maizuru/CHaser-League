// 管理 API (/api/admin) の、CLI・サーバーで共有する型。実行時の処理は持たない。

import type { LabelWarning } from './label.ts';
import type { Ledger } from './ledger.ts';

export interface IssuedEntry {
  serial: number;
  nickname: string;
  code: string;
  /** 有効期限 (ms)。null なら期限なし */
  expiresAt: number | null;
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
  /**
   * 入れるグループの名前。同じ名前 (表記ゆれを同じとみなす) のグループがあれば、それに入れ、なければ、新しく作る (有効日数は、この発行の日数)。
   * ないときは、公開申請のグループ
   */
  groupName?: string;
  /** 入れるグループの ID (既存)。groupName とは、どちらか一方 */
  group?: number;
  /** 有効日数。ないときは、グループの既定 (新しいグループ・公開申請のグループは、サーバーの既定) */
  days?: number;
  noExpiry?: boolean;
}

/** グループ (講習会・大会などの単位)。ID は画面には出さない */
export interface GroupView {
  id: number;
  name: string;
  /** 既定の有効日数。null は、期限なし。公開申請のグループは、サーバーの設定 (LEAGUE_CODE_DAYS) の値 */
  validityDays: number | null;
  /** 作った時刻 (ms)。公開申請のグループは 0 */
  createdAt: number;
  /** 発行した数 (失効を含む) */
  total: number;
  /** いま有効な (失効していない) 数 */
  active: number;
  /** 公開申請のグループ。名前・有効日数の変更、削除、ここへ移すことは、できない */
  fixed: boolean;
}

export type IssuedStatus = 'active' | 'revoked' | 'expired';

/** 発行済みのコードの一覧の1行 (コードそのものは含まない) */
export interface IssuedView {
  serial: number;
  nickname: string;
  group: number;
  groupName: string;
  issuedAt: number;
  expiresAt: number | null;
  revokedAt?: number;
  status: IssuedStatus;
  /** 提出したプログラムが、サーバーに残っているか (失効させると消える) */
  hasProgram: boolean;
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
}

/** 順位表 (参加者どうしに見せるものと同じ。ニックネームが出る) */
export interface RankingView {
  ranked: RankingRowView[];
  /** 試合が足りない人 (暫定) */
  provisional: RankingRowView[];
  /** 組み込みの AI (順位はつけない) */
  anchors: (RankingRowView & { level: number; style: string; summary: string })[];
}

/** 管理アプリの「参加者」の 1 行 (提出した人。ユーザーごとに、いちばん新しい提出) */
export interface ParticipantView {
  userId: string;
  /** ニックネーム (参加者どうしのランキングに出る名前) */
  nickname: string;
  /** 公開用の呼び名 (色 + 動物) */
  codename: string;
  /** 本人が、公開ランキングにニックネームを出してよいと言っているか */
  showNickname: boolean;
  /** 管理者が、公開ランキングでニックネームを出さないようにしているか */
  hidden: boolean;
  /** ログインなしの公開ランキングに、いま出る名前 */
  publicName: string;
  /** 管理者が、対戦とランキングから外しているか */
  excluded: boolean;
  rating: number;
  games: number;
  /** いちばん新しい提出の状態 (active / suspended / retired) */
  status: 'active' | 'suspended' | 'retired';
}

/** 発行済みのコードを、もう一度見るとき (配ったコードをなくした人向け) */
export interface CodeView {
  serial: number;
  nickname: string;
  code: string;
  expiresAt: number | null;
  status: IssuedStatus;
}

/** 管理アプリのホームと、定期的な確認に使う、サーバーの状況 */
export interface AdminStatus {
  /** サーバーの、いまの時刻 (ms)。実行プログラムが止まった時間などを、サーバーの時計で測るため */
  now: number;
  /** データの置き場の使用量 (バイト) */
  diskBytes: number;
  /** 確認待ちの公開申請の数 */
  pendingCount: number;
  /** 発行したコードの数 (失効・期限切れも含む) */
  issuedCount: number;
  /** 公開申請を受け付けているか */
  applyOpen: boolean;
  /** 試合を実行するプログラム (別のマシン) の状態。lastSeenAt: 最後に試合を問い合わせた時刻 (ms)。まだ通信がなければ null */
  runner: { lastSeenAt: number | null; runnerId: string | null; busy: boolean };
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
  /** データが空か (発行したコード・申請・参加者が 1 つもない)。ディスクが消えて、新しく始まったサーバーを見分けるのに使う */
  empty: boolean;
  /** 時間を決めて始めた、ランキングの公開と公開申請の受付の期限 (ms)。始めていないもの・環境変数で常時のものは null (期限の 1 日前の通知に使う) */
  expires: { publicRanking: number | null; apply: number | null };
}

/** 時間を決めて有効にするもの (ランキングの公開・公開申請の受付) の状態 */
export interface TimedState {
  /** 環境変数で、常に有効 (管理アプリでは止められない) */
  always: boolean;
  /** 管理アプリで決めた期限 (ms)。有効でなければ null */
  until: number | null;
  /** いま有効か */
  active: boolean;
}

/** 管理者が決められる、リーグの設定 */
export interface LeagueSettings {
  /** ログインも提出もない人を、対戦から外すまでの日数 */
  activeWithinDays: number;
  /** 管理アプリで決める前の値 (環境変数 LEAGUE_ACTIVE_DAYS か既定) */
  defaultActiveWithinDays: number;
  /** 試合を一時停止しているか (実行プログラムに、新しい試合を渡さない) */
  paused: boolean;
  /** リーグの画面の上に出しているお知らせ。出していなければ null (until: 期限 ms、null は消すまで) */
  notice: { text: string; until: number | null } | null;
  /** 組み込みの AI (基準 Bot)。使うか・定義・成績 */
  anchors: AnchorsState;
  /** ランキングを、ログインなしで見せるか */
  publicRanking: TimedState;
  /** 公開申請 (見知らぬ人が、ニックネーム案を出して、招待コードを申し込む) の受付 */
  apply: TimedState;
}

/** 組み込みの AI の、使うか・定義・成績 */
export interface AnchorsState {
  enabled: boolean;
  /** 環境変数 LEAGUE_ANCHORS の既定 (管理アプリで決める前の値) */
  defaultEnabled: boolean;
  list: AnchorStats[];
}

/** 組み込みの AI の 1 体: 定義と成績 */
export interface AnchorStats {
  id: string;
  name: string;
  /** 段階 (1 が入門) */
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

/** リーグの設定を変えるときの指定 (渡したものだけ変える) */
export interface LeagueSettingsInput {
  /** 対戦から外すまでの日数 (1〜3650) */
  activeWithinDays?: number;
  /** 試合の一時停止 (true) / 再開 (false) */
  paused?: boolean;
  /** 組み込みの AI を使う (true) / 使わない (false) */
  anchorsEnabled?: boolean;
  /** ランキングを、ログインなしで見せる時間 (1〜720 時間。0 で、すぐにやめる) */
  publicRankingHours?: number;
  /** 公開申請を受け付ける時間 (1〜720 時間。0 で、すぐに閉じる) */
  applyHours?: number;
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

/** 台帳と申請の写し (バックアップ用)。受付キーのハッシュは入らない */
export interface ExportData {
  ledger: Ledger;
  applications: ApplicationView[];
}

export type ApplicationState = 'pending' | 'approved' | 'rejected';

/** 公開申請の一覧の1行 (受付キーは入らない) */
export interface ApplicationView {
  /** 申請の ID (管理者が承認・却下で指定する。8 文字) */
  id: string;
  nickname: string;
  state: ApplicationState;
  createdAt: number;
  decidedAt?: number;
  /** 却下の理由 (申請した人に見える) */
  reason?: string;
  /** 承認したときの、台帳の通し番号 */
  serial?: number;
  /** ニックネームの検査の警告 (本名らしい、など)。承認する前に見る */
  warnings: LabelWarning[];
}
