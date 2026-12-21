// 主催者の操作 (自分のグループだけ)。中身は、管理 API と同じ部品 (CodeAdmin・NameRequests・ParticipantAdmin) を呼ぶ。
// ここでは、担当の中か (ほかのグループの人・グループを触らせない)・主催者ごとの設定 (上限・G2/G3)・管理者の固定 を確かめる。
// 返す形は、主催者に見せるもの (計画 5 章) だけを入れて、ここで作る (警告の印・メモ・プログラムが混ざらないように)。
// HTTP には依存しない (routes-organizer.ts が HTTP とつなぐ)。

import {
  PLAY_TEXT,
  PUBLIC_APPLY_GROUP,
  WARNING_TEXT,
  expiryEndMs,
  serialOfUserId,
  userIdOf,
  type GroupView,
  type IssueResult,
  type OrganizerGroupView,
  type OrganizerMeView,
  type OrganizerPersonView,
} from '@league/invite';
import type { CodeAdmin } from './codes.js';
import type { LeagueService } from './core.js';
import { UserError } from './errors.js';
import type { NameRequests } from './name-requests.js';
import type { OrganizerRecord, OrganizerRegistry } from './organizers.js';
import type { ParticipantAdmin } from './participants.js';
import { passkeyKindOf } from './passkey-kinds.js';
import type { ServerLedger } from './server-ledger.js';
import type { ServiceConfig } from './config.js';


export interface OrganizerOpsDeps {
  registry: OrganizerRegistry;
  codes: CodeAdmin;
  ledger: ServerLedger;
  participants: ParticipantAdmin;
  nameRequests: NameRequests;
  service: LeagueService;
  config: ServiceConfig;
  now: () => number;
}

const MAX_SELECT = 1000;

export class OrganizerOps {
  constructor(private readonly d: OrganizerOpsDeps) {}

  // ---------------------------------------------------------------- 担当の中か

  /** 承認済みの担当のグループ */
  private approved(o: OrganizerRecord): Set<number> {
    return new Set(o.groups.filter((g) => g !== PUBLIC_APPLY_GROUP && this.d.ledger.groupById(g)));
  }

  /** 担当のグループか確かめる (承認待ちのグループは、approvedOnly のときは断る)。ほかのグループは 404 (あるかどうかも見せない) */
  requireGroup(o: OrganizerRecord, raw: unknown, approvedOnly = true): number {
    const id = typeof raw === 'number' ? raw : typeof raw === 'string' && /^\d{1,9}$/.test(raw) ? Number(raw) : Number.NaN;
    const mine = o.groups.includes(id) || (!approvedOnly && o.pendingGroups.includes(id));
    if (!Number.isInteger(id) || id === PUBLIC_APPLY_GROUP || !mine || !this.d.ledger.groupById(id)) {
      if (approvedOnly && o.pendingGroups.includes(id)) throw new UserError('この講座は、まだ管理者の承認を待っています。承認されると、発行できるようになります', 409);
      throw new UserError('その講座はありません', 404);
    }
    return id;
  }

  /** 通し番号の一覧を確かめる。1 つでも担当の外の人が入っていたら、何もしない (404)。操作のときに、いまのグループで確かめる */
  requireSerials(o: OrganizerRecord, raw: unknown): number[] {
    if (!Array.isArray(raw) || raw.length === 0 || raw.length > MAX_SELECT || raw.some((s) => typeof s !== 'number' || !Number.isInteger(s))) {
      throw new UserError('人を選んでください');
    }
    const mine = this.approved(o);
    const list = [...new Set(raw as number[])];
    for (const s of list) {
      const g = this.d.ledger.groupOf(s);
      if (g === undefined || !mine.has(g)) throw new UserError('担当の講座にいない人が入っています。一覧を読み直してください', 404);
    }
    return list;
  }

  private requireSerial(o: OrganizerRecord, raw: unknown): number {
    const n = typeof raw === 'string' && /^\d{1,9}$/.test(raw) ? Number(raw) : raw;
    return this.requireSerials(o, [n])[0]!;
  }

  // ---------------------------------------------------------------- 見る

  /** 担当のグループの、期限が切れていない人の数 (上限と比べる) */
  activeCount(o: OrganizerRecord): number {
    return this.d.ledger.activeCountIn(this.approved(o));
  }

  me(o: OrganizerRecord, stepUp: boolean, vapidPublicKey: string): OrganizerMeView {
    return {
      name: o.name,
      expiresAt: o.expiresAt,
      settings: { ...o.settings },
      activeCount: this.activeCount(o),
      groups: this.groups(o),
      passkeys: o.passkeys.map((p) => ({ id: p.id, name: p.name, kind: passkeyKindOf(p.aaguid), createdAt: p.createdAt, lastUsedAt: p.lastUsedAt })),
      pushCount: o.push.length,
      vapidPublicKey,
      stepUp,
      now: this.d.now(),
    };
  }

  groups(o: OrganizerRecord): OrganizerGroupView[] {
    const all = new Map(this.d.ledger.groupList(this.d.config.codeDays).map((g) => [g.id, g] as const));
    const pending = new Set(o.pendingGroups);
    const out: OrganizerGroupView[] = [];
    for (const id of [...o.groups, ...o.pendingGroups]) {
      const g = all.get(id);
      if (!g || g.fixed) continue;
      out.push(this.groupView(g, pending.has(id)));
    }
    return out.sort((a, b) => b.createdAt - a.createdAt);
  }

  private groupView(g: GroupView, pending: boolean): OrganizerGroupView {
    const entries = this.d.ledger.entriesInGroups(new Set([g.id]));
    return {
      id: g.id,
      name: g.name,
      pending,
      createdAt: g.createdAt,
      validityDays: g.validityDays,
      expiryLocked: g.expiryLocked === true,
      loginKeep: g.loginKeep ?? null,
      showRanking: !g.hideRanking,
      visibility: g.visibility ?? {},
      allowNickname: !g.noNickname,
      candidates: g.candidates ?? null,
      members: entries.filter((e) => e.revokedAt === undefined).length,
      activeMembers: entries.filter((e) => this.d.ledger.status(e) === 'active').length,
      nameRequests: entries.filter((e) => e.nameRequest?.state === 'pending').length,
    };
  }

  /** 担当のグループの人 (group を渡すと、そのグループだけ)。新しい順 */
  people(o: OrganizerRecord, group?: unknown): OrganizerPersonView[] {
    const groups = group === undefined ? this.approved(o) : new Set([this.requireGroup(o, group)]);
    const svc = this.d.service;
    return this.d.ledger
      .entriesInGroups(groups)
      .filter((e) => e.revokedAt === undefined)
      .sort((a, b) => b.issuedAt - a.issuedAt || b.serial - a.serial)
      .map((e) => {
        const userId = userIdOf(e.serial);
        const vis = svc.names.visibilityOf(userId);
        const entries = svc.entriesOf(userId).filter((x) => !x.candidate);
        const cur = entries[0];
        const ranks = cur ? svc.ranksOf(userId, e.group) : new Map<string, { rank: number; groupRank?: number }>();
        const status: OrganizerPersonView['status'] = e.stopped ? 'stopped' : this.d.ledger.status(e);
        return {
          serial: e.serial,
          nickname: e.label,
          provisional: e.provisional === true,
          codename: svc.profiles.profileOf(userId).codename,
          group: e.group,
          status,
          expiresAt: this.d.ledger.expiresAt(e),
          provisionalExpiresAt: this.d.ledger.provisionalExpiresAt(e),
          expiryLocked: e.expiryLocked === true,
          lastLoginAt: e.lastLoginDay === undefined ? null : expiryEndMs(e.lastLoginDay) - 86_400_000,
          loginKeep: e.loginKeep ?? null,
          candidates: e.candidates ?? null,
          rankingScope: vis.ranking,
          nicknameScope: vis.nickname,
          nameRequest:
            e.nameRequest?.state === 'pending'
              ? { nickname: e.nameRequest.nickname, warnings: e.nameRequest.warnings.map((w) => WARNING_TEXT[w]), at: e.nameRequest.at, renameCount: e.renameCount ?? 0 }
              : null,
          entry: cur
            ? { language: cur.language, rating: Math.round(cur.rating), games: cur.games, wins: cur.wins, draws: cur.draws, losses: cur.losses, groupRank: ranks.get(cur.id)?.groupRank ?? null }
            : null,
          playText: this.playText(e.serial, cur),
        };
      });
  }

  /** 対戦の状態 (本人のマイページと同じ状態を、短い書き言葉で) */
  private playText(serial: number, cur: ReturnType<LeagueService['entriesOf']>[number] | undefined): string {
    if (!cur) return PLAY_TEXT.none;
    if (cur.suspendedReason) return cur.suspendedReason;
    if (this.d.ledger.isUnderReview(serial)) return this.d.ledger.isStopped(serial) ? PLAY_TEXT.reviewStopped : PLAY_TEXT.reviewAnchors;
    return cur.status === 'active' && !cur.benched ? PLAY_TEXT.active : PLAY_TEXT.resting;
  }

  /** 掲示用の順位表 (そのグループの参加者が見るのと同じ) */
  ranking(o: OrganizerRecord, group: unknown) {
    const id = this.requireGroup(o, group);
    return this.d.service.ranking({ viewer: { kind: 'participant', circle: id }, group: id });
  }

  /** 担当のグループの人が出た、最近の対戦 (名前は、そのグループの参加者に見せるもの) */
  pairs(o: OrganizerRecord, group: unknown) {
    const id = this.requireGroup(o, group);
    const ids = new Set<string>();
    for (const e of this.d.ledger.entriesInGroups(new Set([id]))) for (const x of this.d.service.entriesOf(userIdOf(e.serial))) ids.add(x.id);
    return this.d.service.recentPairs({ kind: 'participant', circle: id }, { entryIds: ids, limit: 100 });
  }

  /** 対戦の記録 (盤面だけ。Bot のログは出さない)。担当のグループの人が出た対戦だけ */
  pairDetail(o: OrganizerRecord, pairId: string) {
    const mine = this.approved(o);
    const p = this.d.service.storedPair(pairId);
    if (!p) throw new UserError('その対戦の記録はありません', 404);
    const groupOfEntry = (entryId: string): number | undefined => {
      const e = this.d.service.league.entry(entryId);
      const serial = e ? serialOfUserId(e.userId) : null;
      return serial === null ? undefined : this.d.ledger.groupOf(serial);
    };
    const circle = [p.a, p.b].map(groupOfEntry).find((g) => g !== undefined && mine.has(g));
    if (circle === undefined) throw new UserError('その対戦の記録はありません', 404);
    const viewer = { kind: 'participant' as const, circle };
    const names = Object.fromEntries(
      Object.entries(p.names).map(([entryId, n]) => {
        const e = this.d.service.league.entry(entryId);
        return [entryId, e ? this.d.service.names.nameFor(e.userId, n, viewer) : '(削除された参加者)'];
      }),
    );
    return { ...p, names, logs: {} };
  }

  // ---------------------------------------------------------------- グループ

  /**
   * 新しい講座 (グループ) を作る。主催者ごとの設定で、すぐ発行できる (G3) か、管理者の承認を待つ (G2)。
   * 作ったグループを返す。名前は、サーバー全体で重ならない
   */
  createGroup(o: OrganizerRecord, input: { name?: unknown; validityDays?: unknown; loginKeep?: unknown; showRanking?: unknown; visibility?: unknown; allowNickname?: unknown; candidates?: unknown }): { group: OrganizerGroupView; pending: boolean } {
    const { codes, ledger, registry } = this.d;
    codes.createGroup(input.name, input.validityDays === undefined ? undefined : input.validityDays, input.loginKeep === undefined ? undefined : input.loginKeep);
    const id = ledger.groupIdByName(String(input.name).normalize('NFC').replace(/\s+/g, ' ').trim());
    if (id === undefined) throw new Error('作ったグループが見つかりません');
    const rest = { showRanking: input.showRanking, visibility: input.visibility, allowNickname: input.allowNickname, candidates: input.candidates };
    try {
      if (Object.values(rest).some((v) => v !== undefined)) codes.updateGroup(id, rest);
    } catch (e) {
      codes.deleteGroup(id); // 設定が正しくなければ、作ったグループも消す (半端に残さない)
      throw e;
    }
    const pending = !o.settings.freeGroups;
    registry.assignGroup(o.id, id, pending);
    const g = ledger.groupList(this.d.config.codeDays).find((x) => x.id === id)!;
    return { group: this.groupView(g, pending), pending };
  }

  /** グループの名前と設定を変える。管理者が既定の有効日数を固定していたら、有効日数は変えられない */
  updateGroup(o: OrganizerRecord, raw: unknown, changes: { name?: unknown; validityDays?: unknown; loginKeep?: unknown; showRanking?: unknown; visibility?: unknown; allowNickname?: unknown; candidates?: unknown }): void {
    const id = this.requireGroup(o, raw, false);
    if (changes.validityDays !== undefined && this.d.ledger.groupById(id)?.expiryLocked) throw new UserError('この講座の期限は、管理者が決めています', 409);
    this.d.codes.updateGroup(id, changes);
  }

  /** メンバーのいないグループを消す */
  deleteGroup(o: OrganizerRecord, raw: unknown): void {
    const id = this.requireGroup(o, raw, false);
    this.d.codes.deleteGroup(id);
    this.d.registry.forgetGroup(id);
  }

  /** このグループの全員のログインを解除 */
  cutGroupSessions(o: OrganizerRecord, raw: unknown): void {
    this.d.codes.cutGroupSessions(this.requireGroup(o, raw));
  }

  // ---------------------------------------------------------------- 発行

  /** 上限を超えないか確かめる (adding: 新しく期限内になる人の数) */
  private checkCap(o: OrganizerRecord, adding: number): void {
    if (adding <= 0) return;
    const active = this.activeCount(o);
    if (active + adding > o.settings.issueCap) {
      throw new UserError(`発行できる人数の上限 (${o.settings.issueCap} 人) を超えます。いま ${active} 人です (期限の切れた人・停止した人は数えません)。増やしたいときは、管理者に相談してください`, 409);
    }
  }

  /** 一括発行・追加の発行 (上限の中だけ。1 人でも問題があれば、1 人も発行しない) */
  issue(o: OrganizerRecord, input: { group?: unknown; labels?: unknown; days?: unknown; noExpiry?: unknown; provisional?: unknown; provisionalDays?: unknown }): IssueResult {
    const group = this.requireGroup(o, input.group);
    if (!Array.isArray(input.labels)) throw new UserError('ニックネームの一覧を指定してください');
    this.checkCap(o, input.labels.length);
    const locked = this.d.ledger.groupById(group)?.expiryLocked === true;
    if (locked && (input.days !== undefined || input.noExpiry !== undefined)) throw new UserError('この講座の期限は、管理者が決めています (講座の既定の期限で発行します)', 409);
    return this.d.codes.issueBatch(input.labels, {
      group,
      ...(input.days !== undefined ? { days: input.days } : {}),
      ...(input.noExpiry !== undefined ? { noExpiry: input.noExpiry } : {}),
      ...(input.provisional !== undefined ? { provisional: input.provisional } : {}),
      ...(input.provisionalDays !== undefined ? { provisionalDays: input.provisionalDays } : {}),
    });
  }

  /** コードをもう一度見る (呼び出し側で、確かめ直しを確かめる) */
  codeOf(o: OrganizerRecord, serial: unknown) {
    return this.d.codes.codeOf(this.requireSerial(o, serial));
  }

  /** 参加カードの印刷に使う、選んだ人のコード (いま使えるコードだけ) */
  cards(o: OrganizerRecord, serials: unknown) {
    return this.requireSerials(o, serials)
      .map((s) => this.d.codes.codeOf(s))
      .filter((c) => c.status === 'active');
  }

  // ---------------------------------------------------------------- 期限・止める

  private refuseLocked(list: readonly number[]): void {
    if (list.some((s) => this.d.ledger.entry(s)?.expiryLocked)) throw new UserError('管理者が期限を決めている人が入っています (その人の期限は、変えられません)', 409);
  }

  /** いま期限が切れていて、操作で期限内になる人の数 */
  private reviving(list: readonly number[]): number {
    return list.filter((s) => {
      const e = this.d.ledger.entry(s);
      return e !== undefined && e.revokedAt === undefined && this.d.ledger.status(e) !== 'active';
    }).length;
  }

  /** 期限を延ばす (縮めない)。管理者が固定した人は断る。期限の切れた人を延ばすときは、上限の中か確かめる */
  extend(o: OrganizerRecord, input: { serials?: unknown; days?: unknown; noExpiry?: unknown }): number {
    const list = this.requireSerials(o, input.serials);
    this.refuseLocked(list);
    this.checkCap(o, this.reviving(list));
    return this.d.codes.extendCodes({ serials: list, ...(input.days !== undefined ? { days: input.days } : {}), ...(input.noExpiry !== undefined ? { noExpiry: input.noExpiry } : {}) }).entries.length;
  }

  /** このコードを止める (漏れたカードなど。戻せる)。管理者が期限を固定していても、止めることはできる */
  stop(o: OrganizerRecord, serials: unknown): number {
    return this.d.ledger.stopCodes(this.requireSerials(o, serials));
  }

  /** 止めたコードを戻す。固定と上限に従う */
  unstop(o: OrganizerRecord, serials: unknown): number {
    const list = this.requireSerials(o, serials);
    this.refuseLocked(list);
    const back = list.filter((s) => {
      const e = this.d.ledger.entry(s);
      if (!e?.stopped) return false;
      const end = e.stopped.expiryDay === null ? null : expiryEndMs(e.stopped.expiryDay);
      return end === null || end > this.d.now();
    }).length;
    this.checkCap(o, back);
    return this.d.ledger.unstopCodes(list);
  }

  // ---------------------------------------------------------------- 人

  cutSessions(o: OrganizerRecord, serials: unknown): number {
    return this.d.codes.cutSessions(this.requireSerials(o, serials));
  }

  setLoginKeep(o: OrganizerRecord, serials: unknown, keep: unknown): number {
    return this.d.codes.setLoginKeep(this.requireSerials(o, serials), keep);
  }

  setCandidates(o: OrganizerRecord, serials: unknown, n: unknown): number {
    return this.d.codes.setCandidates(this.requireSerials(o, serials), n);
  }

  /** 自分の担当のグループどうしで移す */
  move(o: OrganizerRecord, serials: unknown, group: unknown): number {
    const list = this.requireSerials(o, serials);
    return this.d.codes.moveCodes(list, this.requireGroup(o, group));
  }

  // ---------------------------------------------------------------- 名前

  /** ニックネームの申請を承認する (直して承認もできる。検査に通るものだけ) */
  approveName(o: OrganizerRecord, serial: unknown, nickname?: unknown): void {
    this.d.nameRequests.approve(this.requireSerial(o, serial), nickname);
  }

  rejectName(o: OrganizerRecord, serial: unknown, reason?: unknown): void {
    this.d.nameRequests.reject(this.requireSerial(o, serial), reason);
  }

  /** ニックネームを付け直す (検査に通るものだけ) */
  rename(o: OrganizerRecord, serial: unknown, nickname: unknown): void {
    this.d.participants.rename(userIdOf(this.requireSerial(o, serial)), nickname);
  }

  /** 担当のグループの、承認待ちの名前の申請の数 */
  nameRequestCount(o: OrganizerRecord): number {
    return this.d.ledger.entriesInGroups(this.approved(o)).filter((e) => e.revokedAt === undefined && e.nameRequest?.state === 'pending').length;
  }
}
