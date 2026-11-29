// 管理者による、参加者の操作: ニックネームの付け直し・公開で名前を出さない・対戦とランキングから外す、と、参加者の一覧。HTTP には依存しない。
//
// ニックネームは、台帳のラベル (発行のときに決まったもの)。付け直すと、台帳・リーグの表示名・提出・棋譜の名前を、まとめて新しい名前にする。

import { serialOfUserId, type ParticipantView } from '@league/invite';
import type { Entry } from '@league/league';
import type { LeagueService } from './core.js';
import { UserError } from './errors.js';
import type { NicknameRules } from './nicknames.js';
import type { ServerLedger } from './server-ledger.js';
import type { FileStore } from './store.js';

/** 管理者が対戦から外した参加者の、停止の理由 (戻すとき、この理由のものだけ戻す) */
export const EXCLUDED_REASON = '管理者が、対戦から外しました';

export class ParticipantAdmin {
  constructor(
    private readonly service: LeagueService,
    private readonly ledger: ServerLedger,
    private readonly nicknames: NicknameRules,
    private readonly store: FileStore,
  ) {}

  private entriesOf(userId: string): Readonly<Entry>[] {
    return this.service.league.allEntries().filter((e) => e.userId === userId);
  }

  /** 台帳にコードがある人の通し番号。いなければ 404 */
  private serialOf(userId: string): number {
    const serial = serialOfUserId(userId);
    if (serial === null || !this.ledger.isIssued(serial)) throw new UserError('その参加者はいません', 404);
    return serial;
  }

  /** 参加者の一覧: ユーザーごとに、いちばん新しい提出 (新しい順) */
  list(): ParticipantView[] {
    const profiles = this.service.profiles;
    const latest = new Map<string, Readonly<Entry>>();
    for (const e of this.service.league.allEntries()) {
      const cur = latest.get(e.userId);
      if (!cur || e.createdAt > cur.createdAt) latest.set(e.userId, e);
    }
    return [...latest.values()]
      .sort((a, b) => b.createdAt - a.createdAt)
      .map((e) => {
        const p = profiles.profileOf(e.userId);
        return {
          userId: e.userId,
          nickname: e.name,
          codename: p.codename,
          showNickname: p.showNickname,
          hidden: p.hidden,
          publicName: profiles.publicNameOf(e.userId, e.name),
          excluded: p.excluded === true,
          rating: Math.round(e.rating),
          games: e.games,
          status: e.status,
        };
      });
  }

  /**
   * ニックネームを付け直す (不適切な名前の直し)。検査 (形式・NG ワード・ほかの人との重複) を通ったものだけ。
   * 台帳と、リーグの表示名・提出・棋譜の名前を、まとめて新しい名前にする。まだ提出していない人も、付け直せる
   */
  rename(userId: string, raw: unknown): void {
    const serial = this.serialOf(userId);
    const r = this.nicknames.vetFormat(raw);
    if (!r.ok) throw new UserError(r.message);
    if (this.nicknames.taken(r.label, { serial })) throw new UserError('そのニックネームは、もう使われています。別のニックネームにしてください', 409);
    this.ledger.rename(serial, r.label);
    const names = new Map<string, string>();
    for (const e of this.entriesOf(userId)) {
      this.service.league.renameEntry(e.id, r.label);
      this.store.renameSubmission(e.id, r.label);
      names.set(e.id, r.label);
    }
    if (names.size > 0) {
      this.service.save();
      this.store.renamePairNames(names);
    }
    console.log(`[league] 管理 API で、${userId} のニックネームを付け直しました`);
  }

  /** 公開ランキングで、ニックネームを出さない (hidden = true。本人が許可していても、呼び名になる) / 出せるようにする (false) */
  setHidden(userId: string, hidden: unknown): void {
    if (typeof hidden !== 'boolean') throw new UserError('非表示にするかどうかの指定が正しくありません');
    this.serialOf(userId);
    this.service.profiles.setHidden(userId, hidden);
    console.log(`[league] 管理 API で、${userId} の名前を、公開で${hidden ? '出さない' : '出す'}ようにしました`);
  }

  /** 対戦とランキングから外す (excluded = true) / 戻す (false)。外している間は、提出し直しもできない */
  setExcluded(userId: string, excluded: unknown): void {
    if (typeof excluded !== 'boolean') throw new UserError('対戦から外すかどうかの指定が正しくありません');
    this.serialOf(userId);
    for (const e of this.entriesOf(userId)) {
      if (excluded) {
        if (e.status === 'active') this.service.league.suspend(e.id, EXCLUDED_REASON);
      } else if (e.status === 'suspended' && e.suspendedReason === EXCLUDED_REASON) {
        this.service.league.resume(e.id);
      }
    }
    this.service.save();
    this.service.profiles.setExcluded(userId, excluded);
    console.log(`[league] 管理 API で、${userId} を、対戦とランキングから${excluded ? '外し' : '戻し'}ました`);
  }
}
