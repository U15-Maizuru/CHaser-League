// 画面 (renderer) とメインの間の取り決め。画面は、プリロードが渡す window.adminBridge だけを通して、メインに頼む。
//
// 合言葉 (管理 API のトークン) はメインだけが持つ。画面には、あるかどうか (hasToken) しか渡さない。
// サーバーへの通信も、メインが行う (画面は、サーバーに直接つながらない)。

import type {
  AdminStatus,
  AgentView,
  AnchorInput,
  AnchorStats,
  AnchorUpdate,
  BackupSummary,
  BatchIssueOptions,
  CodeView,
  DeviceAuditEntry,
  DevicesView,
  DeviceView,
  FlagView,
  CandidateView,
  GroupChanges,
  GroupView,
  GroupVisibility,
  IssueResult,
  IssuedEntry,
  IssuedStatus,
  IssuedView,
  LeagueContact,
  LeagueSettings,
  MatchPc,
  LoginKeep,
  NameRequestBulkResult,
  NameRequestView,
  OrganizerAdminView,
  OrganizerAuditEntry,
  OrganizerCodeView,
  OrganizerSettingsView,
  OrganizersView,
  PairCodeView,
  ParticipantView,
  RankingRowView,
  RankingView,
  ReviewProgram,
  ReviewView,
  TimedState,
  WatchSettings,
} from '@league/invite/client';
import type { BackupFileInfo } from '@league/ops';

export type {
  AdminStatus,
  AgentView,
  AnchorInput,
  AnchorStats,
  AnchorUpdate,
  BackupFileInfo,
  BackupSummary,
  BatchIssueOptions,
  CodeView,
  DeviceAuditEntry,
  DevicesView,
  DeviceView,
  FlagView,
  CandidateView,
  GroupChanges,
  GroupView,
  GroupVisibility,
  IssueResult,
  IssuedEntry,
  IssuedStatus,
  IssuedView,
  LeagueContact,
  LeagueSettings,
  MatchPc,
  LoginKeep,
  NameRequestBulkResult,
  NameRequestView,
  OrganizerAdminView,
  OrganizerAuditEntry,
  OrganizerCodeView,
  OrganizerSettingsView,
  OrganizersView,
  PairCodeView,
  ParticipantView,
  RankingRowView,
  RankingView,
  ReviewProgram,
  ReviewView,
  TimedState,
  WatchSettings,
};

/** 操作の結果。IPC で例外を投げると、メッセージに余計な文字が付くので、成功か失敗かを値で返す */
export type Result<T> = { ok: true; value: T } | { ok: false; error: string; status?: number };

export interface SettingsView {
  serverUrl: string;
  /** 合言葉が保存されているか (合言葉そのものは、画面に渡さない) */
  hasToken: boolean;
  /** 合言葉を、暗号化してディスクに保存できるか。できないときは、アプリを閉じると忘れる */
  tokenPersisted: boolean;
  /** 確認待ちの件数を、何分ごとに見に行くか */
  pollMinutes: number;
  /** 新しい申請があったとき、通知を出すか */
  notify: boolean;
}

export interface SettingsInput {
  serverUrl: string;
  /** 省略すると、保存済みの合言葉をそのまま使う */
  token?: string;
  pollMinutes: number;
  notify: boolean;
}

/** ファイルの保存の結果。null は、保存の画面で取り消したとき */
export type SavedFile = { path: string } | null;

/** 自動バックアップの状態 */
export interface BackupStatus {
  /** バックアップを残しているフォルダ (サーバーごとに分かれる) */
  dir: string;
  files: BackupFileInfo[];
  /** 自動で取る間隔 (時間)。0 は、自動で取らない */
  hours: number;
  /** 残す個数 */
  keep: number;
  /** サーバーのデータが空になっていたら、最新のバックアップから自動で戻すか */
  autoRestore: boolean;
  /** 直近の自動バックアップの失敗 (うまくいったら null) */
  lastError: string | null;
}

export interface BackupSettingsInput {
  hours: number;
  keep: number;
  autoRestore: boolean;
}

/** 復元の前に見せる、バックアップの中身 */
export interface RestorePreview {
  name: string;
  summary: BackupSummary;
}

export interface AdminBridge {
  getSettings(): Promise<SettingsView>;
  saveSettings(input: SettingsInput): Promise<Result<SettingsView>>;
  /** 保存せずに、つながるかを確かめる。token を省略すると、保存済みの合言葉を使う */
  testConnection(input: { serverUrl: string; token?: string }): Promise<Result<AdminStatus>>;

  status(): Promise<Result<AdminStatus>>;
  /** 許可待ちの人 (組み込みの AI とだけ対戦している人。古い順) */
  reviews(): Promise<Result<ReviewView[]>>;
  /** 許可待ちの人の、いまのプログラムの中身 (まだエントリーしていなければ null) */
  /** 許可待ちの人の、いまのプログラム (entryId を渡すと、その控えのプログラム) */
  reviewSource(serial: number, entryId?: string): Promise<Result<ReviewProgram | null>>;
  /** 対戦を許可する (ほかの参加者とも対戦し、順位表にのる)。残りの一覧を返す */
  approveReview(serial: number): Promise<Result<ReviewView[]>>;
  /** 対戦の許可を取り消す (組み込みの AI とだけ対戦する)。一覧を返す */
  holdReview(serial: number): Promise<Result<ReviewView[]>>;
  issue(labels: string[], options?: BatchIssueOptions): Promise<Result<IssueResult>>;
  /** グループの一覧 (一般参加のグループが先頭) */
  groups(): Promise<Result<GroupView[]>>;
  /** グループを作る。validityDays: 既定のコードの期限 (日数。null: 期限なし。省略: サーバーの既定)。一覧を返す */
  createGroup(name: string, validityDays?: number | null, loginKeep?: LoginKeep): Promise<Result<GroupView[]>>;
  /** グループの名前・コードの期限・ログインを残す長さ (null: 決めない)・参加者にグループの中の順位を見せるか・控えの数 (null: 決めない) を変える (一般参加のグループは、控えの数だけ)。一覧を返す */
  updateGroup(id: number, changes: GroupChanges): Promise<Result<GroupView[]>>;
  /** このグループの全員をログアウトさせる (コードもプログラムも、そのまま。講習会の終わりに) */
  cutGroupSessions(id: number): Promise<Result<null>>;
  /** グループの、試合を待っている人の順番を優先にする (true) / 全員の優先をやめる (false)。変わった人数を返す */
  setGroupPriority(id: number, priority: boolean): Promise<Result<number>>;
  /** 選んだ人の試合の順番を優先にする (試合を待っている人だけ) / やめる。変わった人数を返す */
  setPriority(serials: number[], priority: boolean): Promise<Result<number>>;
  /** グループを消す (メンバーがいないものだけ)。一覧を返す */
  deleteGroup(id: number): Promise<Result<GroupView[]>>;
  /** 選んだコードを、既存のグループへ移す (一般参加のグループへは、移せない)。移した数を返す */
  moveCodes(serials: number[], group: number): Promise<Result<number>>;
  /** 選んだ人だけの、ログインを残す長さを決める (null: 決めない = グループに従う)。次にログインしたときから効く。変えた数を返す */
  setLoginKeep(serials: number[], loginKeep: LoginKeep | null): Promise<Result<number>>;
  /** 選んだ人だけの、控えの数を決める (null: 決めない = グループに従う)。すぐに効く。変えた数を返す */
  setCandidates(serials: number[], candidates: number | null): Promise<Result<number>>;
  /** 選んだ人をログアウトさせる (コードもプログラムも、そのまま)。ログアウトさせた数を返す */
  cutSessions(serials: number[]): Promise<Result<number>>;
  /** 発行済みのコードの一覧 (新しい順。コードそのものは入らない) */
  issued(): Promise<Result<IssuedView[]>>;
  /** 発行済みのコードを、もう一度見る */
  code(serial: number): Promise<Result<CodeView>>;
  /** 選んだコードを、まとめて見る (参加カードの印刷用)。一度に 500 件まで */
  codes(serials: number[]): Promise<Result<CodeView[]>>;
  /**
   * 選んだコードを、まとめて失効させて、その人たちのプログラムを消す (対戦とランキングからも外れる。元に戻せない)。
   * すでに失効している人は、残っているプログラムだけを消す。revoked: 新しく失効させた数、erasedPrograms: 消したプログラムの数
   */
  revokeMany(serials: number[]): Promise<Result<{ revoked: number; erasedPrograms: number }>>;
  /**
   * 選んだコードの期限を延ばす (縮めない)。days も noExpiry もないときは、それぞれの人のグループの既定の有効日数で延ばす。
   * 期限は台帳にあり、コードには入っていないので、延ばしても、コードは変わらない (配り直しは要らない)
   */
  extendCodes(options: { serials: number[]; days?: number; noExpiry?: boolean }): Promise<Result<IssuedEntry[]>>;
  /** 本人が出した、ニックネームの申請 (承認待ち。古い順) */
  nameRequests(): Promise<Result<NameRequestView[]>>;
  /** 申請を承認する。nickname を渡すと、直して承認する (検査を通ったものだけ) */
  approveNameRequest(serial: number, nickname?: string): Promise<Result<null>>;
  /** 申請を却下する。理由は、本人に見える */
  rejectNameRequest(serial: number, reason?: string): Promise<Result<null>>;
  /** 警告のない申請を、まとめて承認する (serials を渡すと、その中のもの) */
  approveAllNameRequests(serials?: number[]): Promise<Result<NameRequestBulkResult>>;
  /** 参加者 (エントリーした人) の一覧 */
  participants(): Promise<Result<ParticipantView[]>>;
  /** ニックネームを付け直す (検査に通ったものだけ) */
  renameParticipant(userId: string, nickname: string): Promise<Result<ParticipantView[]>>;
  /** 代理エントリー: 本人の許可を得て預かったプログラムを、その人のエントリーとして登録する (userId は、参加者の識別子) */
  submitForParticipant(userId: string, language: string, source: string): Promise<Result<ParticipantView[]>>;
  /** 公開ランキングで、ニックネームを出さない (true) / 出せるようにする (false) */
  setParticipantHidden(userId: string, hidden: boolean): Promise<Result<ParticipantView[]>>;
  /** サーバーの、リーグの設定 (ランキングの公開・一般参加の受付) */
  leagueSettings(): Promise<Result<LeagueSettings>>;
  /** 対戦から外すまでの日数 (1〜3650) を変える */
  saveLeagueSettings(activeWithinDays: number): Promise<Result<LeagueSettings>>;
  /** 試合を一時停止する (true) / 再開する (false)。一時停止中は、実行プログラムに新しい試合を渡さない */
  setPaused(paused: boolean): Promise<Result<LeagueSettings>>;
  /** 試合をする PC の動かし方 (いつも動かす / 動かせるときだけ) を変える */
  setMatchPc(matchPc: MatchPc): Promise<Result<LeagueSettings>>;
  /** 組み込みの AI を使う (true) / 使わない (false) */
  setAnchorsEnabled(enabled: boolean): Promise<Result<LeagueSettings>>;
  /** 組み込みの AI を登録する (ソースは、サーバーのデータにだけ置く) */
  addAnchor(input: AnchorInput): Promise<Result<LeagueSettings>>;
  /** 登録した組み込みの AI を差し替える (source を省くと、いまのソースのまま) */
  updateAnchor(key: string, input: AnchorUpdate): Promise<Result<LeagueSettings>>;
  /** 組み込みの AI の定義ファイル (*.anchor.json。ソースつき) を、サーバーから取って保存する。「定義ファイルから読む」で、そのまま登録し直せる */
  saveAnchorDefinition(key: string): Promise<Result<SavedFile>>;
  /** 登録した組み込みの AI を消す (成績は残り、同じ ID で登録し直すと引き継ぐ) */
  deleteAnchor(key: string): Promise<Result<LeagueSettings>>;
  /** リーグの画面の上に出すお知らせ (text が空なら消す)。hours: 出す時間 (1〜720)。省略は、消すまで */
  setNotice(text: string, hours?: number): Promise<Result<LeagueSettings>>;
  /** 「保護者・先生の方へ」に出す、運営者の名前と連絡先 (まるごと置き換える。全部空なら消す) */
  setContact(contact: LeagueContact): Promise<Result<LeagueSettings>>;
  /** ランキングを、ログインなしで見せる時間 (1〜720 時間)。0 で、すぐにやめる */
  setPublicRanking(hours: number): Promise<Result<LeagueSettings>>;
  /** 一般参加を受け付ける時間 (1〜720 時間)。0 で、すぐに閉じる */
  setJoinOpen(hours: number): Promise<Result<LeagueSettings>>;
  /** 強い警告で止めている、一般参加を、すぐに再開する */
  resumeJoin(): Promise<Result<LeagueSettings>>;
  /**
   * 対戦とランキングから外す (true) / 戻す (false)。外している間は、エントリーし直しもできない。
   * 外すときに、管理者だけのメモ (note) と、本人に見せる文 (message) を添えられる
   */
  setParticipantExcluded(userId: string, excluded: boolean, texts?: { note?: string; message?: string }): Promise<Result<ParticipantView[]>>;
  /** スマホの登録コードを出す (1 回きり・10 分)。url を QR にして、スマホで読み取る */
  pairCode(): Promise<Result<PairCodeView>>;
  /** 登録したスマホの一覧と、スマホからの最近の操作 */
  devices(): Promise<Result<DevicesView>>;
  /** スマホの登録を解除する (そのスマホは、すぐに使えなくなる)。残りの一覧を返す */
  deleteDevice(id: string): Promise<Result<DeviceView[]>>;
  /** バックアップから戻したあとに止めていたスマホを、再開する */
  resumeDevice(id: string): Promise<Result<DeviceView[]>>;
  /** 主催者の一覧と、最近の操作の記録 */
  organizers(): Promise<Result<OrganizersView>>;
  /** 主催者を作り、主催者コードを出す (コードは、この時しか見られない) */
  createOrganizer(input: OrganizerInput): Promise<Result<OrganizersView & { code: OrganizerCodeView }>>;
  /** 名前・設定・資格の期限 (今日から何日)・確認待ちに残すか */
  updateOrganizer(id: string, changes: OrganizerChanges): Promise<Result<OrganizersView>>;
  /** 主催者コードを出し直す (前のコードは使えなくなる) */
  reissueOrganizerCode(id: string): Promise<Result<OrganizersView & { code: OrganizerCodeView }>>;
  /** 止める・再開する・消す */
  organizerAction(id: string, action: 'stop' | 'resume' | 'delete'): Promise<Result<OrganizersView>>;
  /** 主催者にグループを追加する (付け替えも) */
  assignOrganizerGroup(id: string, group: number): Promise<Result<OrganizersView>>;
  /** 主催者からグループを外す */
  unassignOrganizerGroup(group: number): Promise<Result<OrganizersView>>;
  /** 主催者が作った講座 (承認待ち) を承認する */
  approveOrganizerGroup(group: number): Promise<Result<OrganizersView>>;
  /** その主催者の操作の記録 */
  organizerAudit(id: string): Promise<Result<OrganizerAuditEntry[]>>;
  /** グループの既定の有効日数を固定する・外す */
  setGroupExpiryLock(group: number, locked: boolean): Promise<Result<null>>;
  /** 選んだ人の期限を固定する・外す。変えた数を返す */
  setExpiryLock(serials: number[], locked: boolean): Promise<Result<number>>;
  /**
   * 順位表。group: そのグループの人だけにして、順位を付け直す (行に、全体の順位が付く)。
   * posting: 掲示用 (参加者が見るのと同じ。順位表にのせていない人を除き、名前も、その範囲の参加者に見せるもの)。ないときは、全員とニックネーム
   */
  ranking(group?: number, posting?: boolean): Promise<Result<RankingView>>;
  /** 順位表を、CSV (Excel 用の BOM つき) で保存する。group: そのグループの中の順位表 (ファイル名に、グループの名前が入る)。posting: 掲示用 */
  saveRankingCsv(group?: number, posting?: boolean): Promise<Result<SavedFile>>;
  /** 発行したコードの一覧を、CSV (Excel 用の BOM つき) で保存する */
  saveCsv(entries: IssuedEntry[]): Promise<Result<SavedFile>>;
  /** 完全バックアップ (戻せる形式) を、好きな場所に保存する */
  saveBackup(): Promise<Result<SavedFile>>;
  /** 自動バックアップの状態 (残っているバックアップ・間隔・個数) */
  backupStatus(): Promise<BackupStatus>;
  setBackupSettings(input: BackupSettingsInput): Promise<Result<BackupStatus>>;
  /** 今すぐ、PC にバックアップを取る */
  backupNow(): Promise<Result<BackupStatus>>;
  /** バックアップのフォルダを、エクスプローラーで開く */
  openBackupDir(): Promise<void>;
  /** 復元の確認: バックアップの中身を、サーバーの検査に通して見せる (何も変えない) */
  previewRestore(name: string): Promise<Result<RestorePreview>>;
  /** 復元する: いまの状態を、先にもう 1 度 PC にバックアップしてから、サーバーをバックアップの状態に置き換える。サーバーは、戻したデータを読み直す */
  restoreBackup(name: string): Promise<Result<RestorePreview>>;
  /** 保守プログラム (常設の PC) の状態: 最後の報告・バックアップの一覧・知らせ。まだ報告がなければ null */
  agentView(): Promise<Result<AgentView | null>>;
  /** 保守プログラムの置き場のバックアップで、戻してほしいと頼む (保守プログラムが、次の報告のときに受け取って戻す) */
  requestAgentRestore(name: string): Promise<Result<AgentView | null>>;
  /** 保守プログラムの設定 (バックアップの間隔・個数・自動で戻すか)。まだ決めていなければ null */
  watchSettings(): Promise<Result<WatchSettings | null>>;
  setWatchSettings(input: WatchSettings): Promise<Result<WatchSettings>>;
  /** 今すぐ、確認待ちの件数を見に行く */
  checkNow(): Promise<void>;
  /**
   * いま分かっている確認待ちの件数 (取れていないときは null)。画面は、開いたときにこれで件数を取る
   * (メインが押し出す onPending は、画面の準備前に届くと取りこぼすため)
   */
  getPending(): Promise<number | null>;

  /** 確認待ちの件数が分かるたびに呼ばれる。件数が取れない (設定がない・つながらない) ときは null。解除する関数を返す */
  onPending(callback: (count: number | null) => void): () => void;
  /** 通知を押したときなど、メインが画面を切り替えてほしいとき */
  onNavigate(callback: (page: NavigatePage) => void): () => void;
}

/** 主催者を作るときの入力 */
export interface OrganizerInput {
  name: string;
  settings?: Partial<OrganizerSettingsView>;
  termDays?: number;
  self?: boolean;
  groups?: number[];
}

/** 主催者の変更 (書いたものだけ変える) */
export interface OrganizerChanges {
  name?: string;
  settings?: Partial<OrganizerSettingsView>;
  termDays?: number;
  keepInAdminQueue?: boolean;
}

export type NavigatePage = 'home' | 'reviews' | 'settings';

/** メインに頼む操作の名前 (ipcMain.handle / ipcRenderer.invoke のチャンネルは 'admin:' + 名前) */
export const METHODS = [
  'getSettings',
  'saveSettings',
  'testConnection',
  'status',
  'reviews',
  'reviewSource',
  'approveReview',
  'holdReview',
  'issue',
  'groups',
  'createGroup',
  'updateGroup',
  'cutGroupSessions',
  'setGroupPriority',
  'setPriority',
  'deleteGroup',
  'moveCodes',
  'setLoginKeep',
  'setCandidates',
  'cutSessions',
  'issued',
  'code',
  'codes',
  'revokeMany',
  'extendCodes',
  'nameRequests',
  'approveNameRequest',
  'rejectNameRequest',
  'approveAllNameRequests',
  'participants',
  'renameParticipant',
  'setParticipantExcluded',
  'setParticipantHidden',
  'submitForParticipant',
  'leagueSettings',
  'saveLeagueSettings',
  'setPaused',
  'setMatchPc',
  'setNotice',
  'setContact',
  'setAnchorsEnabled',
  'addAnchor',
  'updateAnchor',
  'saveAnchorDefinition',
  'deleteAnchor',
  'setPublicRanking',
  'setJoinOpen',
  'resumeJoin',
  'pairCode',
  'devices',
  'deleteDevice',
  'resumeDevice',
  'organizers',
  'createOrganizer',
  'updateOrganizer',
  'reissueOrganizerCode',
  'organizerAction',
  'assignOrganizerGroup',
  'unassignOrganizerGroup',
  'approveOrganizerGroup',
  'organizerAudit',
  'setGroupExpiryLock',
  'setExpiryLock',
  'ranking',
  'saveRankingCsv',
  'saveCsv',
  'saveBackup',
  'backupStatus',
  'setBackupSettings',
  'backupNow',
  'openBackupDir',
  'previewRestore',
  'restoreBackup',
  'agentView',
  'requestAgentRestore',
  'watchSettings',
  'setWatchSettings',
  'checkNow',
  'getPending',
] as const satisfies readonly (keyof AdminBridge)[];

export type Method = (typeof METHODS)[number];
export type Handlers = Pick<AdminBridge, Method>;

/** メインから画面へ送るイベントのチャンネル */
export const EVENT_PENDING = 'admin-event:pending';
export const EVENT_NAVIGATE = 'admin-event:navigate';
