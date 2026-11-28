// 管理 API (/api/admin) の、CLI・サーバーで共有する型。実行時の処理は持たない。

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
  /** 入れるグループの名前。同じ名前 (表記ゆれを同じとみなす) のグループがあれば、それに入れ、なければ、新しく作る (有効日数は、この発行の日数) */
  groupName: string;
  /** 有効日数。ないときは、グループの既定 (新しいグループは、サーバーの既定) */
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
