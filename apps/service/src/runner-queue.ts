// 試合の実行プログラムとのやりとり。HTTP には依存しない (routes-runner.ts が HTTP とつなぐ)。
//
//  - 実行プログラムが試合を問い合わせたら、League に次の対戦を聞いて渡す (問い合わせたときに決めるので、
//    実行プログラムが止まっていても、試合がたまり続けない)。同時に渡す試合は 1 つだけ
//  - 結果を受け取ったら、記録を自分の審判で再生し直して確かめてから、レーティングに入れる
//  - 渡した試合の途中で、同じ実行プログラムがまた問い合わせてきたら (PC を切って、つけ直したなど)、その試合は取り消して、すぐ次を渡す。
//    不具合には数えない。続けて何度も途中で終わるときだけ、不具合として扱う (その試合で落ち続けているかもしれないので)
//  - 実行プログラムが期限までに返さなかったら、実行環境の不具合として扱う (レーティングは動かさない)

import { randomBytes } from 'node:crypto';
import { DAY_MS, type GameOutcome, type League, type PairPlan } from '@league/league';
import { generateLeagueMap, replayMatch, toSerializableMap, type MatchRecord } from '@league/referee';
import { RUNNER_PROTOCOL, truncateLog, type ClaimResponse, type GameReport, type JobBot, type JobReport, type RunnerJob } from '@league/runner-protocol';
import type { ServiceConfig } from './config.js';
import { UserError } from './errors.js';
import type { FileStore, StoredGame, StoredPair } from './store.js';
import { MISSING_REASON } from './suspension.js';

/** 続けてこの回数、試合の途中で問い合わせ直してきたら、実行環境の不具合とみなす */
const ABANDON_LIMIT = 3;

interface InFlight {
  plan: PairPlan;
  job: RunnerJob;
  runnerId: string;
  leaseUntil: number;
}

export interface RunnerQueueDeps {
  league: League;
  store: FileStore;
  config: ServiceConfig;
  now: () => number;
  /** リーグの状態を保存する */
  save: () => void;
  /** 基準 Bot のプログラム (同梱のソースか、管理アプリから登録したソース)。基準 Bot でなければ null */
  anchorProgram: (entryId: string) => { language: JobBot['language']; source: string; name: string } | null;
  /** 試合を一時停止しているか (管理アプリ)。止めている間は、新しい試合を渡さない */
  isPaused: () => boolean;
  /** 記録を保存したあとに呼ぶ (プログラムの跡を確かめて、印を付けるため)。details: 各試合の、負けの詳しい内容 (実行プログラムが送ったもの) */
  onPair?: (pair: StoredPair, details: readonly [string | undefined, string | undefined]) => void;
}

export class RunnerQueue {
  private inFlight: InFlight | null = null;
  /** 結果を返さずに、問い合わせ直してきた回数 (続けて) */
  private abandoned = 0;
  /** 実行プログラムが最後に、試合を問い合わせた時刻と、その名前 (メモリだけ。再起動で消える) */
  private lastClaim: { at: number; runnerId: string } | null = null;
  private lastPrune = 0;

  constructor(private readonly d: RunnerQueueDeps) {}

  /** 状況に出す、実行プログラムの状態 */
  state() {
    return {
      inFlight: this.inFlight ? { jobId: this.inFlight.job.jobId, runnerId: this.inFlight.runnerId, leaseUntil: this.inFlight.leaseUntil } : null,
      runner: this.lastClaim,
    };
  }

  /** 期限を過ぎた試合を、実行環境の不具合として捨てる */
  expireLease(): void {
    const now = this.d.now();
    if (this.inFlight && now >= this.inFlight.leaseUntil) {
      console.warn(`[league] 実行プログラム ${this.inFlight.runnerId} が ${this.inFlight.job.jobId} を期限までに返さなかったので、取り消します`);
      this.inFlight = null;
      this.infraError(now);
    }
  }

  /** 実行環境の不具合として記録する (レーティングは動かさず、次の対戦を遅らせる) */
  private infraError(now: number): void {
    this.d.league.recordInfraError(now);
    this.d.save();
  }

  claim(protocol: unknown, runnerId: string): ClaimResponse {
    if (protocol !== RUNNER_PROTOCOL) {
      throw new UserError(`実行プログラムの約束の版が違います (サーバー: ${RUNNER_PROTOCOL}、実行プログラム: ${String(protocol)})。どちらかを更新してください`, 409);
    }
    this.expireLease();
    const now = this.d.now();
    this.lastClaim = { at: now, runnerId };
    // 実行プログラムは1台を想定し、同時に渡す試合は1つだけにする (負荷の見積もりも、その前提)
    if (this.inFlight && this.inFlight.runnerId !== runnerId) return { job: null, retryAfterMs: 30_000, reason: 'busy' };
    if (this.inFlight) {
      console.log(`[league] 実行プログラム ${runnerId} が、${this.inFlight.job.jobId} の途中で問い合わせ直したので、その試合を取り消します`);
      this.inFlight = null;
      this.abandoned += 1;
      if (this.abandoned >= ABANDON_LIMIT) {
        this.abandoned = 0;
        this.infraError(now);
      }
    }
    if (this.d.isPaused()) return { job: null, retryAfterMs: 60_000, reason: 'paused' };

    for (;;) {
      const r = this.d.league.plan(now);
      if (r.kind === 'idle') return { job: null, retryAfterMs: Math.min(r.retryAfterMs, 5 * 60_000), reason: r.reason };
      const a = this.jobBot(r.plan.a);
      const b = this.jobBot(r.plan.b);
      if (!a || !b) {
        // プログラムが見つからない参加者は外して、選び直す (同じ組み合わせが選ばれ続けないように)
        for (const [id, bot] of [
          [r.plan.a, a],
          [r.plan.b, b],
        ] as const) {
          if (!bot) {
            console.error(`[league] ${id} のプログラムが見つからないので、対戦から外します`);
            this.d.league.suspend(id, MISSING_REASON);
          }
        }
        this.d.save();
        continue;
      }
      const job: RunnerJob = {
        protocol: RUNNER_PROTOCOL,
        // ペアの番号は、結果を反映するまで進まない (期限切れのあと、同じ番号がまた使われる)。
        // 期限切れの古い結果を、新しい試合の結果として受け取らないよう、試合ごとに別の ID にする
        jobId: `${r.plan.pairId}-${randomBytes(6).toString('hex')}`,
        map: generateLeagueMap(r.plan.seed),
        a,
        b,
        turnTimeoutMs: this.d.config.turnTimeoutMs,
        thinkBudgetMs: this.d.config.thinkBudgetMs,
      };
      this.inFlight = { plan: r.plan, job, runnerId, leaseUntil: now + this.d.config.leaseMs };
      return { job };
    }
  }

  private jobBot(entryId: string): JobBot | null {
    const anchor = this.d.anchorProgram(entryId);
    if (anchor) return { entryId, ...anchor };
    const s = this.d.store.submission(entryId);
    if (!s) return null;
    return { entryId, language: s.language, source: s.source, name: s.name };
  }

  /** 実行プログラムからの結果。受け付けられないときは UserError */
  report(jobId: string, body: unknown): void {
    this.expireLease();
    const f = this.inFlight;
    if (!f || f.job.jobId !== jobId) throw new UserError('この試合は、もう受け付けていません (期限切れか、知らない試合)', 409);
    this.inFlight = null;
    this.abandoned = 0;
    const now = this.d.now();

    const report = body as JobReport;
    if (!report || typeof report !== 'object' || typeof report.ok !== 'boolean') {
      this.infraError(now);
      throw new UserError('結果の形が違います');
    }
    if (!report.ok) {
      console.warn(`[league] 実行プログラム ${f.runnerId} が ${jobId} を実行できませんでした: ${String(report.error).slice(0, 500)}`);
      this.infraError(now);
      return;
    }

    let games: [StoredGame, StoredGame];
    try {
      games = [this.checkGame(f, report.games?.[0], 0), this.checkGame(f, report.games?.[1], 1)];
    } catch (e) {
      // 結果が合わないのは、実行プログラムの不具合かバージョン違い。レーティングには入れない
      console.error(`[league] ${jobId} の結果を確かめられませんでした: ${(e as Error).message}`);
      this.infraError(now);
      throw new UserError(`結果を確かめられませんでした: ${(e as Error).message}`);
    }

    const outcomes = games.map((g): GameOutcome => ({ cool: g.cool, hot: g.hot, winner: g.result.winner, reason: g.result.reason, durationMs: g.durationMs })) as [GameOutcome, GameOutcome];
    const record = this.d.league.applyPairResult(f.plan, outcomes, now);

    const logsOf = (i: 0 | 1, side: 'cool' | 'hot'): string => truncateLog(String(report.games[i].logs?.[side] ?? ''));
    const pair: StoredPair = {
      id: record.id,
      at: record.at,
      a: f.plan.a,
      b: f.plan.b,
      names: { [f.plan.a]: f.job.a.name, [f.plan.b]: f.job.b.name },
      seed: f.plan.seed,
      games,
      logs: {
        [f.plan.a]: [logsOf(0, 'cool'), logsOf(1, 'hot')],
        [f.plan.b]: [logsOf(0, 'hot'), logsOf(1, 'cool')],
      },
    };
    this.d.store.savePair(pair);
    this.d.save();
    const detailOf = (i: 0 | 1): string | undefined => {
      const d = (report.games[i].result as { detail?: unknown } | undefined)?.detail;
      return typeof d === 'string' ? d.slice(0, 300) : undefined;
    };
    try {
      this.d.onPair?.(pair, [detailOf(0), detailOf(1)]);
    } catch (e) {
      console.error(`[league] ${record.id} の跡を確かめられませんでした: ${(e as Error).message}`); // 結果の反映は済んでいるので、止めない
    }
    this.prune(now);
  }

  /** 1試合の結果を、自分の審判で再生し直して確かめる */
  private checkGame(f: InFlight, g: GameReport | undefined, index: 0 | 1): StoredGame {
    if (!g || typeof g !== 'object' || !g.record || !g.result) throw new Error(`${index + 1}試合目の結果がありません`);
    const [cool, hot] = index === 0 ? [f.plan.a, f.plan.b] : [f.plan.b, f.plan.a];
    const expectedMap = JSON.stringify(toSerializableMap(f.job.map));
    if (JSON.stringify(g.record.map) !== expectedMap) throw new Error(`${index + 1}試合目のマップが、渡したものと違います`);
    let replayed;
    try {
      replayed = replayMatch(g.record as MatchRecord).result();
    } catch (e) {
      throw new Error(`${index + 1}試合目の記録を再生できません (${(e as Error).message})`);
    }
    if (!replayed) throw new Error(`${index + 1}試合目の記録が、試合の終わりまでありません`);
    if (replayed.winner !== g.result.winner || replayed.reason !== g.result.reason) {
      throw new Error(`${index + 1}試合目の結果が、記録を再生したものと違います`);
    }
    const durationMs = Number(g.durationMs);
    if (!Number.isFinite(durationMs) || durationMs < 0 || durationMs > 3_600_000) throw new Error(`${index + 1}試合目の所要時間がおかしいです`);
    // 結果は、再生し直した側 (このサーバーの審判) のものを使う
    return { cool, hot, result: replayed, record: g.record, durationMs };
  }

  private prune(now: number): void {
    if (now - this.lastPrune < 3_600_000) return;
    this.lastPrune = now;
    this.d.store.prunePairs(now - this.d.league.config.retentionDays * DAY_MS);
  }
}
