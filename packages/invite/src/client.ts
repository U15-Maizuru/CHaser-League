// 管理 API (/api/admin) のクライアント。CLI (`invite remote`) から使う。
// fetch だけを使うので、Node でもブラウザでも動く (ファイルや node: の部品は使わない)。
// 型は client-types.ts、日時の表示と CSV は client-format.ts にある (ここから、まとめて出す)。

import type {
  AdminStatus,
  AgentReport,
  AgentReportReply,
  AgentView,
  BackupSummary,
  BatchIssueOptions,
  CodeView,
  DevicesView,
  ExportData,
  GroupView,
  IssuedEntry,
  IssuedView,
  IssueResult,
  LeagueContact,
  AnchorInput,
  AnchorUpdate,
  LeagueSettings,
  LeagueSettingsInput,
  NameRequestBulkResult,
  NameRequestView,
  OrganizerAuditEntry,
  OrganizerCodeView,
  OrganizerSettingsView,
  OrganizersView,
  DeviceView,
  GroupChanges,
  PairCodeView,
  ParticipantView,
  RankingView,
  ReviewProgram,
  ReviewView,
  WatchSettings,
} from './client-types.ts';
import type { LoginKeep } from './login-keep.ts';

export type * from './client-types.ts';
export type { LoginKeep } from './login-keep.ts';
export { LOGIN_KEEP_DAYS_MAX, isLoginKeep } from './login-keep.ts';
export { CANDIDATES_DEFAULT, CANDIDATES_MAX, isCandidateCount } from './candidates.ts';
export { csvField, entriesToCsv, expiryText, jstDate, jstDateTime, rankingToCsv, serialOfUserId, userIdOfSerial } from './client-format.ts';

// ニックネームの検査の警告の文言 (label.ts は、Node の部品を使わないので、画面でも読み込める)
export { WARNING_TEXT, normalizeForMatch } from './label.ts';
export * from './visibility.ts';
export * from './review.ts';
export * from './texts.ts';
export * from './pc-state.ts';

export class AdminError extends Error {
  /** HTTP の状態コード。サーバーにつながらなかったときは 0 */
  readonly status: number;

  // 引数プロパティ (readonly status など) は、Node の型除去だけの実行 (CLI) では使えないので、ふつうに書く
  constructor(message: string, status: number) {
    super(message);
    this.status = status;
  }
}

export interface AdminClientOptions {
  /** サーバーの URL (例 https://example.onrender.com)。末尾の / は除く */
  baseUrl: string;
  /** 管理 API の合言葉 (LEAGUE_ADMIN_TOKEN) */
  token: string;
  /** テスト用: fetch の差し替え */
  fetch?: typeof fetch;
  /** 応答を待つ時間 (ms)。既定 30 秒 */
  timeoutMs?: number;
}

export class AdminClient {
  private readonly base: string;
  private readonly token: string;
  private readonly doFetch: typeof fetch;
  private readonly timeoutMs: number;

  constructor(options: AdminClientOptions) {
    this.base = options.baseUrl.trim().replace(/\/+$/, '');
    if (!/^https?:\/\/[^/\s]+/.test(this.base)) throw new AdminError('サーバーの URL を入れてください (例 https://example.onrender.com)', 0);
    this.token = options.token.trim();
    if (!this.token) throw new AdminError('管理 API の合言葉がありません', 0);
    this.doFetch = options.fetch ?? fetch;
    this.timeoutMs = options.timeoutMs ?? 30_000;
  }

  private async call<T>(method: 'GET' | 'POST', pathname: string, body?: unknown): Promise<T> {
    let res: Response;
    try {
      res = await this.doFetch(`${this.base}/api/admin${pathname}`, {
        method,
        headers: { Authorization: `Bearer ${this.token}`, ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}) },
        ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
        signal: AbortSignal.timeout(this.timeoutMs),
      });
    } catch (e) {
      const timeout = e instanceof Error && (e.name === 'TimeoutError' || e.name === 'AbortError');
      throw new AdminError(timeout ? 'サーバーの応答がありません (時間切れ)' : `サーバーにつながりません (${this.base})`, 0);
    }
    let json: { ok?: boolean; error?: string } & Record<string, unknown> = {};
    try {
      json = (await res.json()) as typeof json;
    } catch {
      /* 本文が JSON でないとき */
    }
    if (res.status === 401) throw new AdminError('合言葉が違います。サーバーの LEAGUE_ADMIN_TOKEN と合わせてください', 401);
    if (res.status === 404 && json.error === undefined) {
      throw new AdminError('管理 API がありません。サーバーに LEAGUE_ADMIN_TOKEN が設定されているか確かめてください', 404);
    }
    if (!res.ok) throw new AdminError(json.error ?? `サーバーのエラー (${res.status})`, res.status);
    return json as T;
  }

  /** 一括発行。全部の検査に通らなければ、1つも発行しない (理由は行ごとに、エラーの本文に入る) */
  async issue(labels: string[], options: BatchIssueOptions): Promise<IssueResult> {
    const body = {
      labels,
      ...(options.groupName !== undefined ? { groupName: options.groupName } : {}),
      ...(options.group !== undefined ? { group: options.group } : {}),
      ...(options.days !== undefined ? { days: options.days } : {}),
      ...(options.noExpiry ? { noExpiry: true } : {}),
      ...(options.provisional ? { provisional: true } : {}),
      ...(options.provisional && options.provisionalDays !== undefined ? { provisionalDays: options.provisionalDays } : {}),
    };
    const r = await this.call<IssueResult>('POST', '/issue', body);
    return { entries: r.entries, warnings: r.warnings };
  }

  /** サーバーの状況 (確認待ちの件数・実行プログラム・負荷など) */
  async status(): Promise<AdminStatus> {
    const { ok: _ok, ...rest } = await this.call<AdminStatus & { ok: boolean }>('GET', '/status');
    return rest;
  }

  /**
   * 発行したコードを失効させる (そのコードのセッションも、すぐに使えなくなる)。
   * その人のプログラムも消え、対戦とランキングから外れる (元に戻せない)。消したプログラムの数を返す
   */
  async revoke(serial: number): Promise<{ erasedPrograms: number }> {
    const r = await this.call<{ erasedPrograms: number }>('POST', '/revoke', { serial });
    return { erasedPrograms: r.erasedPrograms };
  }

  /** 発行済みのコードを、もう一度見る (配ったコードをなくした人向け) */
  async code(serial: number): Promise<CodeView> {
    return (await this.call<{ code: CodeView }>('GET', `/codes/${serial}`)).code;
  }

  /** 完全バックアップ (戻せる形式)。ニックネーム・プログラムが入る。includePairs で棋譜も入れる */
  async backup(options: { includePairs?: boolean } = {}): Promise<Record<string, unknown>> {
    return (await this.call<{ backup: Record<string, unknown> }>('GET', `/backup${options.includePairs ? '?pairs=1' : ''}`)).backup;
  }

  /**
   * 完全バックアップから戻す。confirm が false なら、中身を確かめて要約を返すだけ (何も変えない)。
   * latest: いちばん新しいバックアップのとき。戻したスマホと主催者を止めない (付けなければ、管理者が再開するまで止まる)
   */
  async restore(backup: unknown, confirm: boolean, options: { latest?: boolean } = {}): Promise<{ restored: boolean; summary: BackupSummary }> {
    const r = await this.call<{ restored: boolean; summary: BackupSummary }>('POST', '/restore', { backup, confirm, ...(options.latest === true ? { latest: true } : {}) });
    return { restored: r.restored, summary: r.summary };
  }

  /** 保守プログラム (常設の PC) の設定。まだ決めていなければ null (保守プログラムは、自分の既定値を使う) */
  async watchSettings(): Promise<WatchSettings | null> {
    return (await this.call<{ watch: WatchSettings | null }>('GET', '/watch')).watch;
  }

  /** 保守プログラムの設定を決める (サーバーに残り、保守プログラムが読んで従う) */
  async setWatchSettings(settings: WatchSettings): Promise<WatchSettings> {
    return (await this.call<{ watch: WatchSettings }>('POST', '/watch', settings)).watch;
  }

  /** 保守プログラムからの報告 (定期的に送る)。返事に、「このバックアップで戻して」の依頼が入る */
  async reportAgent(report: AgentReport): Promise<AgentReportReply> {
    const { ok: _ok, ...rest } = await this.call<{ ok?: boolean } & AgentReportReply>('POST', '/agent/report', report);
    return rest;
  }

  /** 保守プログラムの状態 (最後の報告・バックアップの一覧・知らせ)。まだ報告がなければ null */
  async agent(): Promise<AgentView | null> {
    return (await this.call<{ agent: AgentView | null }>('GET', '/agent')).agent;
  }

  /** 保守プログラムの置き場のバックアップで、戻してほしいと頼む (保守プログラムが、次の報告のときに受け取って戻す) */
  async requestAgentRestore(name: string): Promise<void> {
    await this.call('POST', '/agent/restore-request', { name });
  }

  /** 台帳の写し (バックアップ用。ニックネームが入る) */
  async exportAll(): Promise<ExportData> {
    const r = await this.call<ExportData>('GET', '/export');
    return { ledger: r.ledger };
  }

  /** 許可待ちの人 (組み込みの AI とだけ対戦している人。古い順) */
  async reviews(): Promise<ReviewView[]> {
    return (await this.call<{ reviews: ReviewView[] }>('GET', '/reviews')).reviews;
  }

  /** 許可待ちの人の、いまのプログラムの中身 (まだエントリーしていなければ null)。entryId を渡すと、その控えのプログラム */
  async reviewSource(serial: number, entryId?: string): Promise<ReviewProgram | null> {
    const query = entryId ? `?entry=${encodeURIComponent(entryId)}` : '';
    return (await this.call<{ program: ReviewProgram | null }>('GET', `/reviews/${serial}/source${query}`)).program;
  }

  /** 対戦を許可する (ほかの参加者とも対戦し、順位表にのる) */
  async approveReview(serial: number): Promise<void> {
    await this.call('POST', `/reviews/${serial}/ok`, {});
  }

  /** 対戦の許可を取り消す (組み込みの AI とだけ対戦する) */
  async holdReview(serial: number): Promise<void> {
    await this.call('POST', `/reviews/${serial}/hold`, {});
  }

  /** 本人が出した、ニックネームの申請 (承認待ち。古い順) */
  async nameRequests(): Promise<NameRequestView[]> {
    return (await this.call<{ requests: NameRequestView[] }>('GET', '/name-requests')).requests;
  }

  /** 申請を承認する。nickname を渡すと、直して承認する (検査を通ったものだけ)。名前が決まる (仮ID の印と仮IDの期限が外れ、記録の名前もまとめて変わる) */
  async approveNameRequest(serial: number, nickname?: string): Promise<void> {
    await this.call('POST', `/name-requests/${serial}/approve`, nickname !== undefined ? { nickname } : {});
  }

  /** 申請を却下する。理由は、本人に見える */
  async rejectNameRequest(serial: number, reason?: string): Promise<void> {
    await this.call('POST', `/name-requests/${serial}/reject`, reason ? { reason } : {});
  }

  /** 警告のない申請を、まとめて承認する (serials を渡すと、その中の警告のないもの)。警告のあるものと、もう使われているものは、承認しない */
  async approveAllNameRequests(serials?: number[]): Promise<NameRequestBulkResult> {
    const r = await this.call<NameRequestBulkResult>('POST', '/name-requests/approve-all', serials ? { serials } : {});
    return { approved: r.approved, skipped: r.skipped };
  }

  /** グループの一覧 (ID の順。一般参加のグループが先頭) */
  async groups(): Promise<GroupView[]> {
    return (await this.call<{ groups: GroupView[] }>('GET', '/groups')).groups;
  }

  /** グループを作る。validityDays: 既定の有効日数 (null: 期限なし。省略: サーバーの既定)。同じ名前があれば断る (409)。一覧を返す */
  async createGroup(name: string, validityDays?: number | null, loginKeep?: LoginKeep): Promise<GroupView[]> {
    return (await this.call<{ groups: GroupView[] }>('POST', '/groups', { name, ...(validityDays !== undefined ? { validityDays } : {}), ...(loginKeep !== undefined ? { loginKeep } : {}) })).groups;
  }

  /**
   * グループの名前・有効日数・ログインを残す長さ (null: 決めない = サーバーの既定)・参加者にグループの中の順位を見せるか・控えの数 (null: 決めない) を変える
   * (一般参加のグループは、控えの数だけ変えられる)。ほかのグループと同じ名前は、断る (409)。一覧を返す
   */
  async updateGroup(id: number, changes: GroupChanges): Promise<GroupView[]> {
    return (await this.call<{ groups: GroupView[] }>('POST', `/groups/${id}`, changes)).groups;
  }

  /** このグループの全員をログアウトさせる (コードもプログラムも、そのまま。講習会の終わりに) */
  async cutGroupSessions(id: number): Promise<void> {
    await this.call('POST', `/groups/${id}/cut-sessions`, {});
  }

  /** グループを消す (メンバーがいないものだけ)。一覧を返す */
  async deleteGroup(id: number): Promise<GroupView[]> {
    return (await this.call<{ groups: GroupView[] }>('POST', `/groups/${id}/delete`, {})).groups;
  }

  /** 選んだ人だけの、ログインを残す長さを決める (null: 決めない = グループに従う)。次にログインしたときから効く。変えた数を返す */
  async setLoginKeep(serials: number[], loginKeep: LoginKeep | null): Promise<number> {
    return (await this.call<{ changed: number }>('POST', '/codes/login-keep', { serials, loginKeep })).changed;
  }

  /** 選んだ人だけの、控えの数を決める (null: 決めない = グループに従う)。すぐに効く (減らすと、多いぶんの控えは試合をお休みする)。変えた数を返す */
  async setCandidates(serials: number[], candidates: number | null): Promise<number> {
    return (await this.call<{ changed: number }>('POST', '/codes/candidates', { serials, candidates })).changed;
  }

  /** 選んだ人の試合の順番を優先にする / やめる。優先にできるのは、試合を待っている人だけ。変わった人数を返す */
  async setPriority(serials: number[], priority: boolean): Promise<number> {
    return (await this.call<{ changed: number }>('POST', '/codes/priority', { serials, priority })).changed;
  }

  /** グループのいまのメンバーのうち、試合を待っている人を優先にする / グループの全員の優先をやめる。変わった人数を返す */
  async setGroupPriority(id: number, priority: boolean): Promise<number> {
    return (await this.call<{ changed: number }>('POST', `/groups/${id}/priority`, { priority })).changed;
  }

  /** 選んだ人をログアウトさせる (コードもプログラムも、そのまま。その人は、コードでもう一度ログインする)。ログアウトさせた数を返す */
  async cutSessions(serials: number[]): Promise<number> {
    return (await this.call<{ cut: number }>('POST', '/codes/cut-sessions', { serials })).cut;
  }

  /** 選んだコードを、既存のグループへ移す (一般参加のグループへは、移せない)。移した数を返す */
  async moveCodes(serials: number[], group: number): Promise<number> {
    return (await this.call<{ moved: number }>('POST', '/codes/move', { serials, group })).moved;
  }

  /**
   * 選んだコードを、まとめて失効させて、その人たちのプログラムを消す (対戦とランキングからも外れる。元に戻せない)。
   * すでに失効している人は、残っているプログラムだけを消す。revoked: 新しく失効させた数、erasedPrograms: 消したプログラムの数
   */
  async revokeMany(serials: number[]): Promise<{ revoked: number; erasedPrograms: number }> {
    const r = await this.call<{ revoked: number; erasedPrograms: number }>('POST', '/codes/revoke', { serials });
    return { revoked: r.revoked, erasedPrograms: r.erasedPrograms };
  }

  /**
   * 選んだコードの期限を延ばす (縮めない)。days も noExpiry もないときは、それぞれの人のグループの既定の有効日数で延ばす。
   * 期限は台帳にあり、コードには入っていないので、延ばしても、コードは変わらない (配り直しは要らない)。延ばしたものを返す
   */
  async extendCodes(options: { serials: number[]; days?: number; noExpiry?: boolean }): Promise<IssuedEntry[]> {
    return (await this.call<{ entries: IssuedEntry[] }>('POST', '/codes/extend', options)).entries;
  }

  /** リーグの設定 (対戦から外すまでの日数・一時停止・お知らせ・ランキングの公開・一般参加の受付) */
  async leagueSettings(): Promise<LeagueSettings> {
    const { ok: _ok, ...rest } = await this.call<LeagueSettings & { ok: boolean }>('GET', '/settings');
    return rest;
  }

  /** リーグの設定を変える (渡したものだけ)。どれかが正しくなければ、何も変えない */
  async setLeagueSettings(input: LeagueSettingsInput): Promise<LeagueSettings> {
    const { ok: _ok, ...rest } = await this.call<LeagueSettings & { ok: boolean }>('POST', '/settings', input);
    return rest;
  }

  /** 組み込みの AI を登録する (ソースは、サーバーのデータにだけ置く) */
  async addAnchor(input: AnchorInput): Promise<LeagueSettings> {
    const { ok: _ok, ...rest } = await this.call<LeagueSettings & { ok: boolean }>('POST', '/anchors', input);
    return rest;
  }

  /** 登録した組み込みの AI の定義やソースを差し替える (key は変えられない)。成績はそのまま */
  async updateAnchor(key: string, input: AnchorUpdate): Promise<LeagueSettings> {
    const { ok: _ok, ...rest } = await this.call<LeagueSettings & { ok: boolean }>('POST', `/anchors/${encodeURIComponent(key)}`, input);
    return rest;
  }

  /** 登録した組み込みの AI を消す (対戦から外れる。成績は残り、同じ key で登録し直すと引き継ぐ) */
  /** 組み込みの AI の定義ファイル (*.anchor.json) の中身。登録するときと同じ形で、ソースも含む */
  async anchorDefinition(key: string): Promise<AnchorInput> {
    return (await this.call<{ definition: AnchorInput }>('GET', `/anchors/${encodeURIComponent(key)}/definition`)).definition;
  }

  async deleteAnchor(key: string): Promise<LeagueSettings> {
    const { ok: _ok, ...rest } = await this.call<LeagueSettings & { ok: boolean }>('POST', `/anchors/${encodeURIComponent(key)}/delete`, {});
    return rest;
  }

  /** リーグの画面の上に出すお知らせ (text が空なら消す)。hours: 出す時間 (1〜720)。省略は、消すまで */
  async setNotice(text: string, hours?: number): Promise<LeagueSettings> {
    const { ok: _ok, ...rest } = await this.call<LeagueSettings & { ok: boolean }>('POST', '/notice', { text, ...(hours !== undefined ? { hours } : {}) });
    return rest;
  }

  /** 「保護者・先生の方へ」に出す、運営者の名前と連絡先 (まるごと置き換える。全部空なら消す) */
  async setContact(contact: LeagueContact): Promise<LeagueSettings> {
    const { ok: _ok, ...rest } = await this.call<LeagueSettings & { ok: boolean }>('POST', '/contact', contact);
    return rest;
  }

  /** 代理提出: 本人の許可を得て預かったプログラムを、その人の提出として登録する (userId は、参加者の識別子)。一覧を返す */
  async submitForParticipant(userId: string, input: { language: string; source: string }): Promise<ParticipantView[]> {
    return (await this.call<{ participants: ParticipantView[] }>('POST', `/participants/${encodeURIComponent(userId)}/submission`, input)).participants;
  }

  /** 公開ランキングで、ニックネームを出さない (true) / 出せるようにする (false)。一覧を返す */
  async setParticipantHidden(userId: string, hidden: boolean): Promise<ParticipantView[]> {
    return (await this.call<{ participants: ParticipantView[] }>('POST', `/participants/${encodeURIComponent(userId)}/hidden`, { hidden })).participants;
  }

  /** 順位表 (参加者どうしに見せるものと同じ。ニックネームが出る)。大会の結果の書き出し・印刷に使う */
  /** スマホの登録コードを出す (1 回きり・10 分)。url は、サーバーの URL から作る */
  async createPairCode(): Promise<PairCodeView> {
    const r = await this.call<{ code: string; expiresAt: number }>('POST', '/devices/pair-code', {});
    return { code: r.code, expiresAt: r.expiresAt, url: `${this.base}/manage/#pair=${encodeURIComponent(r.code)}` };
  }

  /** 登録したスマホの一覧と、スマホからの最近の操作 */
  async devices(): Promise<DevicesView> {
    const r = await this.call<DevicesView & { ok: boolean }>('GET', '/devices');
    return { devices: r.devices, audit: r.audit, max: r.max };
  }

  /** スマホの登録を解除する (そのスマホは、すぐに使えなくなる)。残りの一覧を返す */
  async deleteDevice(id: string): Promise<DeviceView[]> {
    return (await this.call<{ devices: DeviceView[] }>('POST', `/devices/${encodeURIComponent(id)}/delete`, {})).devices;
  }

  // ---------------------------------------------------------------- 主催者 (docs/league/organizer.md)

  /** 主催者の一覧と、最近の操作の記録 */
  async organizers(): Promise<OrganizersView> {
    const r = await this.call<OrganizersView>('GET', '/organizers');
    return { organizers: r.organizers, audit: r.audit };
  }

  /** 主催者を作り、主催者コードを出す (コードは、この時しか見られない) */
  async createOrganizer(input: { name: string; settings?: Partial<OrganizerSettingsView>; termDays?: number; self?: boolean; groups?: number[] }): Promise<OrganizersView & { code: OrganizerCodeView }> {
    const r = await this.call<OrganizersView & { code: OrganizerCodeView }>('POST', '/organizers', input);
    return { organizers: r.organizers, audit: r.audit, code: r.code };
  }

  /** 名前・主催者ごとの設定・資格の期限 (今日から何日)・確認待ちに残すか */
  async updateOrganizer(id: string, changes: { name?: string; settings?: Partial<OrganizerSettingsView>; termDays?: number; keepInAdminQueue?: boolean }): Promise<OrganizersView> {
    const r = await this.call<OrganizersView>('POST', `/organizers/${encodeURIComponent(id)}`, changes);
    return { organizers: r.organizers, audit: r.audit };
  }

  /** 主催者コードを出し直す (前のコードは使えなくなる) */
  async reissueOrganizerCode(id: string): Promise<OrganizersView & { code: OrganizerCodeView }> {
    const r = await this.call<OrganizersView & { code: OrganizerCodeView }>('POST', `/organizers/${encodeURIComponent(id)}/code`, {});
    return { organizers: r.organizers, audit: r.audit, code: r.code };
  }

  /** 止める・再開する (戻したあとの見直し待ちも、再開で解く)・消す */
  async organizerAction(id: string, action: 'stop' | 'resume' | 'delete'): Promise<OrganizersView> {
    const r = await this.call<OrganizersView>('POST', `/organizers/${encodeURIComponent(id)}/${action}`, {});
    return { organizers: r.organizers, audit: r.audit };
  }

  /** グループを担当させる (ほかの主催者の担当なら、付け替える) */
  async assignOrganizerGroup(id: string, group: number): Promise<OrganizersView> {
    const r = await this.call<OrganizersView>('POST', `/organizers/${encodeURIComponent(id)}/groups`, { group });
    return { organizers: r.organizers, audit: r.audit };
  }

  /** グループの担当を外す */
  async unassignOrganizerGroup(group: number): Promise<OrganizersView> {
    const r = await this.call<OrganizersView>('POST', `/groups/${group}/unassign`, {});
    return { organizers: r.organizers, audit: r.audit };
  }

  /** 主催者が作った講座 (承認待ち) を承認する */
  async approveOrganizerGroup(group: number): Promise<OrganizersView> {
    const r = await this.call<OrganizersView>('POST', `/groups/${group}/approve`, {});
    return { organizers: r.organizers, audit: r.audit };
  }

  /** その主催者の操作の記録 (新しい順) */
  async organizerAudit(id: string): Promise<OrganizerAuditEntry[]> {
    return (await this.call<{ audit: OrganizerAuditEntry[] }>('GET', `/organizers/${encodeURIComponent(id)}/audit`)).audit;
  }

  /** グループの既定の有効日数を固定する・外す (主催者は変えられなくなる) */
  async setGroupExpiryLock(group: number, locked: boolean): Promise<void> {
    await this.call('POST', `/groups/${group}/expiry-lock`, { locked });
  }

  /** 選んだ人の期限を固定する・外す。変えた数を返す */
  async setExpiryLock(serials: number[], locked: boolean): Promise<number> {
    return (await this.call<{ changed: number }>('POST', '/codes/expiry-lock', { serials, locked })).changed;
  }

  /** バックアップから戻したあとに止めていたスマホを、再開する。一覧を返す */
  async resumeDevice(id: string): Promise<DeviceView[]> {
    return (await this.call<{ devices: DeviceView[] }>('POST', `/devices/${encodeURIComponent(id)}/resume`, {})).devices;
  }

  /**
   * 順位表 (参加者どうしに見せるものと同じ。ニックネームが出る)。大会の結果の書き出し・印刷に使う。
   * group を渡すと、そのグループの人だけにして、順位を付け直す (行に、全体の順位 overallRank が付く。AI は、そのまま)
   */
  /** 順位表。group: そのグループの中の順位。posting: 掲示用 (参加者が見るのと同じ。順位表にのせていない人を除き、名前もその範囲で) */
  async ranking(group?: number, posting = false): Promise<RankingView> {
    const q = new URLSearchParams();
    if (group !== undefined) q.set('group', String(group));
    if (posting) q.set('posting', '1');
    const qs = q.toString();
    const r = await this.call<RankingView>('GET', qs ? `/ranking?${qs}` : '/ranking');
    return { ranked: r.ranked, provisional: r.provisional, anchors: r.anchors };
  }

  /** 参加者 (提出した人) の一覧 */
  async participants(): Promise<ParticipantView[]> {
    return (await this.call<{ participants: ParticipantView[] }>('GET', '/participants')).participants;
  }

  /** ニックネームを付け直す (検査に通ったものだけ)。台帳・提出・棋譜の名前も変わる。一覧を返す */
  async renameParticipant(userId: string, nickname: string): Promise<ParticipantView[]> {
    return (await this.call<{ participants: ParticipantView[] }>('POST', `/participants/${encodeURIComponent(userId)}/nickname`, { nickname })).participants;
  }

  /**
   * 対戦とランキングから外す (true) / 戻す (false)。外している間は、提出し直しもできない。一覧を返す。
   * 外すときに、管理者だけのメモ (note) と、本人に見せる文 (message) を添えられる
   */
  async setParticipantExcluded(userId: string, excluded: boolean, texts: { note?: string; message?: string } = {}): Promise<ParticipantView[]> {
    return (await this.call<{ participants: ParticipantView[] }>('POST', `/participants/${encodeURIComponent(userId)}/excluded`, { excluded, ...texts })).participants;
  }

  /** 発行済みのコードの一覧 (新しい順)。コードそのものは入らない */
  async issued(): Promise<IssuedView[]> {
    return (await this.call<{ issued: IssuedView[] }>('GET', '/issued')).issued;
  }
}
