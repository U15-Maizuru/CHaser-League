// 管理者による、参加者の操作: ニックネームの付け直し・公開で名前を出さない・対戦とランキングから外す・代理エントリー、と、参加者の一覧。HTTP には依存しない。
//
// ニックネームは、台帳のラベル (発行のときに決まったもの)。付け直すと、台帳・リーグの表示名・提出・棋譜の名前を、まとめて新しい名前にする。

import { serialOfUserId, type CandidateView, type ParticipantView } from '@league/invite';
import type { Entry } from '@league/league';
import type { LeagueService, PublicEntry } from './core.js';
import { UserError } from './errors.js';
import type { NicknameRules } from './nicknames.js';
import { EXCLUDE_TEXT_MAX } from './profiles.js';
import type { ServerLedger } from './server-ledger.js';
import type { FileStore } from './store.js';

import { EXCLUDED_REASON } from './suspension.js';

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

  /** 参加者の一覧: ユーザーごとに、いちばん新しい代表 (新しい順) と、やめていない控え */
  list(): ParticipantView[] {
    const profiles = this.service.profiles;
    const league = this.service.league;
    const latest = new Map<string, Readonly<Entry>>();
    for (const e of league.allEntries()) {
      if (e.fixed || e.candidate) continue; // 組み込みの AI は、参加者ではない。控えは、代表の行に添える
      const cur = latest.get(e.userId);
      if (!cur || e.createdAt > cur.createdAt) latest.set(e.userId, e);
    }
    const benched = league.benchedCandidates();
    const candidateViews = (userId: string): CandidateView[] =>
      league.activeCandidatesOf(userId).map((c) => ({
        id: c.id,
        rating: Math.round(c.rating),
        games: c.games,
        wins: c.wins,
        draws: c.draws,
        losses: c.losses,
        status: c.status,
        createdAt: c.createdAt,
        ...(benched.has(c.id) ? { benched: true as const } : {}),
      }));
    return [...latest.values()]
      .sort((a, b) => b.createdAt - a.createdAt)
      .map((e) => {
        const p = profiles.profileOf(e.userId);
        const v = this.service.names.visibilityOf(e.userId);
        return {
          userId: e.userId,
          nickname: e.name,
          codename: p.codename,
          rankingScope: v.ranking,
          nicknameScope: v.nickname,
          hidden: p.hidden,
          publicName: this.service.names.publicNameOf(e.userId, e.name),
          excluded: p.excluded === true,
          ...(p.excludedNote ? { excludedNote: p.excludedNote } : {}),
          ...(p.excludedMessage ? { excludedMessage: p.excludedMessage } : {}),
          underReview: this.service.isUnderReview(e.userId),
          rating: Math.round(e.rating),
          games: e.games,
          status: e.status,
          candidates: candidateViews(e.userId),
          candidateLimit: this.service.candidateLimitOf(e.userId),
          ...(league.isWaiting(e.userId, this.service.now()) ? { waiting: true as const } : {}),
          ...(league.isPriority(e.userId) ? { priority: true as const } : {}),
        };
      });
  }

  /**
   * ニックネームを付け直す (不適切な名前の直し)。検査 (形式・NG ワード・ほかの人との重複) を通ったものだけ。
   * 台帳と、リーグの表示名・提出・棋譜の名前を、まとめて新しい名前にする。まだ提出していない人も、付け直せる
   */
  rename(userId: string, raw: unknown, byRequest = false): void {
    const serial = this.serialOf(userId);
    const r = this.nicknames.vetFormat(raw);
    if (!r.ok) throw new UserError(r.message);
    if (this.nicknames.taken(r.label, { serial })) throw new UserError('そのニックネームは、もう使われています。別のニックネームにしてください', 409);
    this.ledger.rename(serial, r.label, byRequest);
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

  /**
   * 代理エントリー: 本人の許可を得て預かったプログラムを、その人の提出として登録する (ブラウザを使えない人など)。
   * 表示名は、その人のニックネーム。検査・頻度の制限・対戦から外している間は出せないことは、本人の提出と同じ。
   * 対象は、コードが発行されている人 (まだ提出していない人も)。失効したコードの人には、出せない
   */
  submitFor(userId: string, input: { language?: unknown; source?: unknown }): PublicEntry {
    const serial = this.serialOf(userId);
    if (this.ledger.isRevoked(serial)) throw new UserError('その人の参加コードは、失効しています', 409);
    const entry = this.service.submit(userId, input, this.ledger.labelOf(serial)!, { proxy: true });
    console.log(`[league] 管理 API で、${userId} のプログラムを、代わりにエントリーしました`);
    return entry;
  }

  /** 公開ランキングで、ニックネームを出さない (hidden = true。本人が許可していても、呼び名になる) / 出せるようにする (false) */
  setHidden(userId: string, hidden: unknown): void {
    if (typeof hidden !== 'boolean') throw new UserError('非表示にするかどうかの指定が正しくありません');
    this.serialOf(userId);
    this.service.profiles.setHidden(userId, hidden);
    console.log(`[league] 管理 API で、${userId} の名前を、公開で${hidden ? '出さない' : '出す'}ようにしました`);
  }

  /**
   * 対戦とランキングから外す (excluded = true) / 戻す (false)。外している間は、提出し直しもできない。
   * note: 管理者だけのメモ。message: 本人に見せる文 (ないときは、決まった文。理由は書かなくてよい)
   */
  setExcluded(userId: string, excluded: unknown, note?: unknown, message?: unknown): void {
    if (typeof excluded !== 'boolean') throw new UserError('対戦から外すかどうかの指定が正しくありません');
    const text = (v: unknown, what: string): string | undefined => {
      if (v === undefined || v === null) return undefined;
      if (typeof v !== 'string') throw new UserError(`${what}の指定が正しくありません`);
      const t = v.trim();
      if (t.length > EXCLUDE_TEXT_MAX) throw new UserError(`${what}は ${EXCLUDE_TEXT_MAX} 文字までです`);
      return t || undefined;
    };
    const texts = { note: text(note, 'メモ'), message: text(message, '本人に見せる文') };
    this.serialOf(userId);
    for (const e of this.entriesOf(userId)) {
      if (excluded) {
        if (e.status === 'active') this.service.league.suspend(e.id, EXCLUDED_REASON);
      } else if (e.status === 'suspended' && e.suspendedReason === EXCLUDED_REASON) {
        this.service.league.resume(e.id);
      }
    }
    this.service.save();
    this.service.profiles.setExcluded(userId, excluded, excluded ? texts : {});
    console.log(`[league] 管理 API で、${userId} を、対戦とランキングから${excluded ? '外し' : '戻し'}ました`);
  }
}
