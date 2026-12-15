// 許可待ち (組み込みの AI とだけ対戦している人) の、管理の操作。PC の管理アプリと、スマホの管理画面で共通。HTTP には依存しない。
//
//   一覧 (list) … 一般参加で入った人・強い警告で止めた人・運営の人が許可を取り消した人。プログラムと、AI との成績と、印を添える
//   許可   (ok)   … ほかの参加者とも対戦し、順位表にのる
//   取り消し (hold) … 組み込みの AI とだけ対戦する状態に戻す (許可のあとで、気になったとき)
//   自動の許可 (autoApprove) … 一般参加で入った人 (join) が、条件を満たしたら、運営の人を待たずに許可する。
//                人が一人ずつ読んでも、安全はほとんど増えない (プログラムは、読む前に AI との試合で動いている。
//                守りは、Docker と、試合を動かす PC を分けること)。運営の人が見るのは、強い警告で止めた人だけにする

import { SELF_JOIN, userIdOf, type ReviewView } from '@league/invite';
import type { LeagueService } from './core.js';
import { UserError } from './errors.js';
import type { ServerLedger } from './server-ledger.js';

/** 一覧に添える印の数 */
const FLAGS_IN_LIST = 10;

const HOUR_MS = 60 * 60 * 1000;

export class ReviewAdmin {
  constructor(
    private readonly ledger: ServerLedger,
    private readonly service: LeagueService,
    private readonly now: () => number,
  ) {}

  list(): ReviewView[] {
    return this.ledger.reviewEntries().map((e) => {
      const userId = userIdOf(e.serial);
      const all = this.service.entriesOf(userId);
      // いまのプログラムは、代表 (候補は、別に添える)
      const reps = all.filter((x) => !x.candidate);
      const current = reps.find((x) => x.status !== 'retired') ?? reps[0];
      const candidates = all.filter((x) => x.candidate && x.status !== 'retired');
      return {
        serial: e.serial,
        userId,
        codename: this.service.names.codenameOf(userId),
        nickname: e.provisional ? null : e.label,
        groupName: this.ledger.groupById(e.group)?.name ?? '',
        cause: e.review!.cause,
        since: e.review!.since,
        selfJoined: e.selfJoined === true,
        entry: current ? { id: current.id, language: current.language, createdAt: current.createdAt, rating: current.rating, games: current.games, wins: current.wins, draws: current.draws, losses: current.losses } : null,
        flags: this.service.flags.of(userId).slice(0, FLAGS_IN_LIST),
        candidates: candidates.map((c) => ({ id: c.id, language: c.language, createdAt: c.createdAt, games: c.games, wins: c.wins, draws: c.draws, losses: c.losses })),
      };
    });
  }

  private serialOf(raw: unknown): number {
    const serial = typeof raw === 'string' && /^[0-9]{1,12}$/.test(raw) ? Number(raw) : typeof raw === 'number' ? raw : Number.NaN;
    if (!Number.isSafeInteger(serial) || !this.ledger.entry(serial)) throw new UserError('その参加者はいません', 404);
    return serial;
  }

  /**
   * いまのプログラムの中身 (対戦を許可する前に、運営の人が読む)。まだエントリーしていなければ null。
   * entryId を渡すと、その人のそのプログラム (候補を読むとき)。渡さなければ、いちばん新しい代表
   */
  source(raw: unknown, entryId?: unknown): { entryId: string; language: string; source: string } | null {
    const userId = userIdOf(this.serialOf(raw));
    const current = typeof entryId === 'string' && entryId !== '' ? { id: entryId } : this.service.entriesOf(userId).find((x) => !x.candidate);
    const s = current ? this.service.sourceOf(userId, current.id) : null;
    return s ? { entryId: s.entryId, language: s.language, source: s.source } : null;
  }

  /** 対戦を許可する。もう許可待ちでなければ、何もしない */
  ok(raw: unknown): void {
    const serial = this.serialOf(raw);
    if (this.ledger.setReview(serial, null, this.now())) console.log(`[league] 通し番号 ${serial} の対戦を許可しました (ほかの参加者とも対戦します)`);
  }

  /**
   * 一般参加の許可待ち (join) の人のうち、条件 (入って SELF_JOIN.autoOkAfterHours 時間・いまのプログラムで SELF_JOIN.autoOkGames 試合) を満たした人に、対戦を許可する。
   * 強い警告が出た人は、理由が warning に変わるので、ここには来ない。弱い警告 (印だけ) は、止めない。
   * 運営の人が対戦から外した人には、出さない。許可した数を返す
   */
  autoApprove(): number {
    const now = this.now();
    let approved = 0;
    for (const e of this.ledger.reviewEntries()) {
      if (e.review!.cause !== 'join' || now - e.review!.since < SELF_JOIN.autoOkAfterHours * HOUR_MS) continue;
      const userId = userIdOf(e.serial);
      if (this.service.profiles.isExcluded(userId)) continue;
      const current = this.service.entriesOf(userId).find((x) => x.status === 'active' && !x.candidate);
      if (!current || current.games < SELF_JOIN.autoOkGames) continue;
      if (this.ledger.setReview(e.serial, null, now)) {
        approved += 1;
        console.log(`[league] 通し番号 ${e.serial} は、条件を満たしたので、自動で対戦を許可しました (ほかの参加者とも対戦します)`);
      }
    }
    return approved;
  }

  /** 対戦の許可を取り消す。もう許可待ちなら、何もしない */
  hold(raw: unknown): void {
    const serial = this.serialOf(raw);
    if (this.ledger.setReview(serial, 'manual', this.now())) console.log(`[league] 通し番号 ${serial} の対戦の許可を取り消しました`);
  }
}
