// 管理 API (/api/admin) の、CLI・サーバーで共有する型。実行時の処理は持たない。

import type { LabelWarning } from './label.ts';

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
  /** 有効日数。ないときは、グループの既定 (新しいグループ・公開申請のグループは、サーバーの既定) */
  days?: number;
  noExpiry?: boolean;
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
