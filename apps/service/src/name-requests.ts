// ニックネームの申請: 本人が、自分のニックネームを決めて (最初の 1 回) や、付け直したくて、申し込む。管理者が、承認・直して承認・却下をする。
// HTTP には依存しない (routes-league.ts と routes-admin.ts が、それぞれ HTTP とつなぐ)。
//
// 申請は、台帳の項目に 1 人 1 件だけ持つ (承認待ち、または却下されたもの)。承認すると、既存の付け直し (ParticipantAdmin.rename) を呼ぶ:
// 台帳・リーグの表示名・提出・棋譜の名前が、まとめて新しい名前になり、仮ID の印と仮IDの期限が外れる。
// 承認までは、いまの名前 (仮IDのままの人は、呼び名) のまま。回数の制限はしない (回数は、管理者に見える)。

import { WARNING_TEXT, userIdOf, type NameRequestBulkResult, type NameRequestView } from '@league/invite';
import { UserError } from './errors.js';
import type { LeagueService } from './core.js';
import type { NicknameRules } from './nicknames.js';
import type { ParticipantAdmin } from './participants.js';
import type { ServerLedger } from './server-ledger.js';

/** 本人に見せる、申請の状態 */
export type OwnNameRequest = { nickname: string; state: 'pending' } | { nickname: string; state: 'rejected'; reason: string | null };

export class NameRequests {
  constructor(
    private readonly ledger: ServerLedger,
    private readonly nicknames: NicknameRules,
    private readonly participants: ParticipantAdmin,
    private readonly service: LeagueService,
    private readonly now: () => number,
  ) {}

  // ---------------------------------------------------------------- 本人

  /** この人の申請 (承認待ち・却下)。なければ null */
  stateOf(serial: number): OwnNameRequest | null {
    const r = this.ledger.nameRequestOf(serial);
    if (!r) return null;
    return r.state === 'pending' ? { nickname: r.nickname, state: 'pending' } : { nickname: r.nickname, state: 'rejected', reason: r.reason ?? null };
  }

  /**
   * ニックネームを申し込む。検査 (形・NG ワード・ほかの人との重複) を通ったものだけ。承認待ちの前の申請は、置き換わる (入れ間違いを直せる)。
   * 本人は、承認されるまで、いまの名前 (仮IDのままなら、呼び名) のまま
   */
  request(serial: number, raw: unknown): OwnNameRequest {
    const entry = this.ledger.entry(serial);
    if (!entry || entry.revokedAt !== undefined) throw new UserError('ログインしなおしてください', 401);
    // ニックネームは、講習会などのグループの人だけ (一般参加の人と、管理者が「使わない」にしたグループの人は、呼び名だけ)
    if (!this.ledger.nicknameAllowed(serial)) throw new UserError('ニックネームは、いまは使えません。呼び名を選んでください', 403);
    const r = this.nicknames.vetFormat(raw);
    if (!r.ok) throw new UserError(r.message);
    if (!entry.provisional && r.label === entry.label) throw new UserError('いまのニックネームと同じです');
    if (this.nicknames.taken(r.label, { serial })) throw new UserError('そのニックネームは、もう使われています。別のニックネームにしてください', 409);
    this.ledger.requestName(serial, r.label, r.warnings, this.now());
    console.log(`[league] ${userIdOf(serial)} が、ニックネームを申し込みました`);
    return { nickname: r.label, state: 'pending' };
  }

  /** 申請を取り下げる (承認待ち・却下の、どちらも消す) */
  cancel(serial: number): void {
    this.ledger.clearNameRequest(serial);
  }

  // ---------------------------------------------------------------- 管理者

  /** 名前の申請を主催者にまかせているグループ (organizers.ts の delegatedGroups)。管理者の「確認待ち」から外す */
  private delegated: () => ReadonlySet<number> = () => new Set();

  useDelegation(f: () => ReadonlySet<number>): void {
    this.delegated = f;
  }

  /** 管理者が見る承認待ち (主催者にまかせているグループのものを除く) */
  private forAdmin() {
    const skip = this.delegated();
    return this.ledger.pendingNameRequests().filter((e) => !skip.has(e.group));
  }

  pendingCount(): number {
    return this.forAdmin().length;
  }

  /** 承認待ちの申請の一覧 (古い順)。主催者にまかせているグループのものは入らない (管理者は「参加者」からは承認できる) */
  list(): NameRequestView[] {
    return this.forAdmin().map((e) => {
      const userId = userIdOf(e.serial);
      return {
        serial: e.serial,
        userId,
        current: e.label,
        provisional: e.provisional === true,
        codename: this.service.profiles.profileOf(userId).codename,
        groupName: this.ledger.groupById(e.group)?.name ?? '',
        requested: e.nameRequest!.nickname,
        warnings: e.nameRequest!.warnings.map((w) => WARNING_TEXT[w]),
        createdAt: e.nameRequest!.at,
        renameCount: e.renameCount ?? 0,
      };
    });
  }

  private pending(serial: unknown): { serial: number; nickname: string } {
    if (typeof serial !== 'number' || !Number.isInteger(serial)) throw new UserError('通し番号を指定してください');
    const r = this.ledger.nameRequestOf(serial);
    if (!r || r.state !== 'pending') throw new UserError('承認待ちの申請ではありません', 404);
    return { serial, nickname: r.nickname };
  }

  /** 承認する。nickname を渡すと、直して承認する (検査を通ったものだけ)。名前が決まる (仮ID の印と仮IDの期限が外れる) */
  approve(serial: unknown, nickname?: unknown): void {
    const p = this.pending(serial);
    const label = nickname === undefined ? p.nickname : nickname;
    this.participants.rename(userIdOf(p.serial), label, true);
    console.log(`[league] 管理 API で、${userIdOf(p.serial)} のニックネームの申請を承認しました`);
  }

  /** 却下する。理由は、本人に見える */
  reject(serial: unknown, reason?: unknown): void {
    const p = this.pending(serial);
    const text = typeof reason === 'string' ? reason.replace(/[\x00-\x1F\x7F]/g, '').trim().slice(0, 100) : '';
    this.ledger.rejectNameRequest(p.serial, text || undefined);
    console.log(`[league] 管理 API で、${userIdOf(p.serial)} のニックネームの申請を却下しました`);
  }

  /**
   * 警告のない申請を、まとめて承認する。serials があれば、その中のものだけ (なければ、承認待ち全部)。
   * 警告のあるもの (本名らしい、など) は、承認しない (1 件ずつ確かめる)。承認の時点で、もう使われているものも、承認しない。承認した数と、しなかったものを返す
   */
  approveAll(serials?: unknown): NameRequestBulkResult {
    // 全部を対象にするときは、管理者の一覧に出ているものだけ。選んだときは、選んだものを
    let targets = serials === undefined ? this.forAdmin() : this.ledger.pendingNameRequests();
    if (serials !== undefined) {
      if (!Array.isArray(serials) || serials.some((s) => typeof s !== 'number' || !Number.isInteger(s))) throw new UserError('通し番号の一覧が正しくありません');
      const want = new Set(serials as number[]);
      targets = targets.filter((e) => want.has(e.serial));
    }
    let approved = 0;
    const skipped: NameRequestBulkResult['skipped'] = [];
    for (const e of targets) {
      const requested = e.nameRequest!.nickname;
      if (e.nameRequest!.warnings.length > 0) {
        // 一覧の全部を対象にしたときは、警告のあるものは、静かに残す (件数は、画面の確認待ちに残る)。選んだものに入っていたら、伝える
        if (serials !== undefined) skipped.push({ serial: e.serial, requested, reason: '警告があります。1 件ずつ確かめてください' });
        continue;
      }
      try {
        this.participants.rename(userIdOf(e.serial), requested, true);
        approved += 1;
      } catch (err) {
        if (!(err instanceof UserError)) throw err;
        skipped.push({ serial: e.serial, requested, reason: err.message });
      }
    }
    console.log(`[league] 管理 API で、ニックネームの申請を ${approved} 件、まとめて承認しました (対象 ${targets.length} 件)`);
    return { approved, skipped };
  }
}
