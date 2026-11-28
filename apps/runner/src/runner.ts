// 試合の実行プログラム。Web サービスに試合を取りに行き、先手・後手を入れ替えた2試合を動かして、結果を返す。
// 他人の提出プログラムを動かすので、本番は必ず Docker (sandbox: 'docker') で動かす。

import { playMatch, type BotSpec, type PlayOptions, type PlayResult } from '@league/driver';
import {
  RUNNER_PROTOCOL,
  truncateLog,
  type ClaimResponse,
  type GameReport,
  type JobBot,
  type JobReport,
  type RunnerJob,
} from '@league/runner-protocol';

export interface RunnerOptions {
  /** Web サービスの URL (例: https://example.onrender.com) */
  serviceUrl: string;
  token: string;
  runnerId: string;
  sandbox: 'docker' | 'none';
  /** テスト用: 試合を動かす関数 */
  play?: (options: PlayOptions) => Promise<PlayResult>;
  log?: (message: string) => void;
}

export class ServiceError extends Error {
  constructor(
    message: string,
    readonly status: number,
  ) {
    super(message);
  }
}

async function post<T>(opts: RunnerOptions, pathname: string, body: unknown): Promise<T> {
  const res = await fetch(new URL(pathname, opts.serviceUrl), {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${opts.token}` },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(60_000),
  });
  const text = await res.text();
  if (!res.ok) throw new ServiceError(`${pathname}: ${res.status} ${text.slice(0, 300)}`, res.status);
  return JSON.parse(text) as T;
}

const spec = (bot: JobBot): BotSpec => ({ language: bot.language, source: bot.source, name: bot.name });

/** 1ペア (2試合) を動かす。実行環境の不具合 (Docker が動かない等) は ok: false で返す */
export async function runJob(job: RunnerJob, opts: RunnerOptions): Promise<JobReport> {
  const play = opts.play ?? playMatch;
  const games: GameReport[] = [];
  try {
    for (const [cool, hot] of [
      [job.a, job.b],
      [job.b, job.a],
    ] as const) {
      const started = performance.now();
      const r = await play({
        map: job.map,
        cool: spec(cool),
        hot: spec(hot),
        sandbox: opts.sandbox,
        turnTimeoutMs: job.turnTimeoutMs,
        thinkBudgetMs: job.thinkBudgetMs,
      });
      games.push({
        result: r.result,
        record: r.record,
        durationMs: Math.round(performance.now() - started),
        logs: { cool: truncateLog(r.logs.cool), hot: truncateLog(r.logs.hot) },
      });
    }
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : String(e) };
  }
  return { ok: true, games: [games[0]!, games[1]!] };
}

/** 1回だけ取りに行く。試合があれば動かして返す。次に取りに行くまでの待ち時間 (ms) を返す */
export async function runOnce(opts: RunnerOptions): Promise<{ ran: string | null; retryAfterMs: number }> {
  const log = opts.log ?? ((m: string) => console.log(m));
  const claim = await post<ClaimResponse>(opts, '/api/runner/claim', { protocol: RUNNER_PROTOCOL, runnerId: opts.runnerId });
  if (!claim.job) return { ran: null, retryAfterMs: claim.retryAfterMs };
  const job = claim.job;
  log(`[runner] ${job.jobId}: ${job.a.entryId} (${job.a.language}) 対 ${job.b.entryId} (${job.b.language})`);
  const report = await runJob(job, opts);
  if (!report.ok) log(`[runner] ${job.jobId}: 実行できませんでした: ${report.error}`);
  await post(opts, `/api/runner/jobs/${encodeURIComponent(job.jobId)}/report`, report);
  // 続けて次の試合があるかもしれないので、すぐにもう一度聞く (負荷の調整は Web サービス側がする)
  return { ran: job.jobId, retryAfterMs: 0 };
}

/** 止められるまで繰り返す。Web サービスに届かないときは、待ち時間を伸ばして再試行する */
export async function runLoop(opts: RunnerOptions, signal: AbortSignal): Promise<void> {
  const log = opts.log ?? ((m: string) => console.log(m));
  let failures = 0;
  while (!signal.aborted) {
    let wait: number;
    try {
      wait = (await runOnce(opts)).retryAfterMs;
      failures = 0;
    } catch (e) {
      failures += 1;
      wait = Math.min(5 * 60_000, 5_000 * 2 ** Math.min(failures - 1, 6));
      log(`[runner] Web サービスとのやり取りに失敗しました (${failures} 回目、${Math.round(wait / 1000)} 秒後に再試行): ${(e as Error).message}`);
      // 約束の版違いや合言葉の誤りは、待っても直らない
      if (e instanceof ServiceError && (e.status === 401 || e.status === 409)) wait = 5 * 60_000;
    }
    await new Promise<void>((resolve) => {
      const t = setTimeout(resolve, Math.max(wait, 1_000));
      signal.addEventListener('abort', () => (clearTimeout(t), resolve()), { once: true });
    });
  }
}
