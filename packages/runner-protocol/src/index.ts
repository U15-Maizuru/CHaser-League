// Web サービス (apps/service) と試合の実行プログラム (apps/runner) のあいだの約束。
//
// 実行プログラムは Docker の使える別のマシン (Google Cloud の e2-micro など) で動き、Web サービスに試合を取りに行く。
// Web サービスは外から接続を受けるだけで、試合を動かすマシンにはポートを開けなくてよい。
//
//   実行プログラム                              Web サービス
//   POST /api/runner/claim       →     次の試合 (2体の Bot とマップ) か、「いまはない」と待ち時間
//   (先手・後手を入れ替えて2試合)
//   POST /api/runner/jobs/:id/report → 2試合の結果と記録 (または、実行できなかった理由)
//
// Web サービスは、受け取った記録を自分の審判で再生し直して、結果が合うことを確かめる
// (実行プログラムのバージョン違いや不具合で、間違った結果がレーティングに入らないように)。

import type { ParsedMap } from '@blockly-chaser/engine';
import type { BotLanguage } from '@league/driver';
import type { MatchRecord, MatchResult } from '@league/referee';

/** 約束の版。合わないときは、Web サービスが試合を渡さない (どちらかを更新する) */
export const RUNNER_PROTOCOL = 1;

/** Bot のログ (標準エラー) を返す長さの上限 (文字)。1試合・1体あたり */
export const MAX_LOG_CHARS = 8000;

export interface JobBot {
  entryId: string;
  language: BotLanguage;
  source: string;
  /** Client(name=...) に渡す表示名 */
  name: string;
}

/** 1ペア = 同じマップで、先手と後手を入れ替えた2試合。games[0] は a が先手 (cool)、games[1] は b が先手 */
export interface RunnerJob {
  protocol: typeof RUNNER_PROTOCOL;
  jobId: string;
  map: ParsedMap;
  a: JobBot;
  b: JobBot;
  turnTimeoutMs: number;
  thinkBudgetMs: number;
}

export interface ClaimRequest {
  protocol: number;
  /** ログ用の名前 (どの実行プログラムか) */
  runnerId: string;
}

export type ClaimResponse = { job: RunnerJob } | { job: null; retryAfterMs: number; reason: string };

export interface GameReport {
  result: MatchResult;
  record: MatchRecord;
  /** 試合にかかった時間 (Bot の起動を含む) */
  durationMs: number;
  /** 各 Bot の標準エラー。MAX_LOG_CHARS までに切り詰める */
  logs: { cool: string; hot: string };
}

export type JobReport =
  | { ok: true; games: [GameReport, GameReport] }
  /** 実行環境の不具合 (Docker が動かない等)。レーティングは動かさない */
  | { ok: false; error: string };

/** ログを上限まで切り詰める (後ろを残す。エラーのトレースバックは最後に出るため) */
export function truncateLog(text: string, max = MAX_LOG_CHARS): string {
  if (text.length <= max) return text;
  const marker = '…(前略)…\n';
  return marker + text.slice(text.length - (max - marker.length));
}
