// 2体の Bot を審判 (@league/referee) とつないで、1試合を最後まで進める。
//
// 審判とドライバは、Bot とは別の信頼できる側 (このプロセス) で動く。Bot とは標準入出力の1行ずつでやり取りする。

import fs from 'node:fs/promises';
import type { ParsedMap, Side } from '@blockly-chaser/engine';
import { Match, type MatchRecord, type MatchResult } from '@league/referee';
import { BotProcess } from './bot-process.js';
import { BotSourceError, checkBotSource, type BotSpec, type PreparedBot } from './bot.js';
import { prepareDocker, type DockerLimits } from './docker.js';
import { prepareLocal } from './local.js';

export interface PlayOptions {
  map: ParsedMap;
  cool: BotSpec;
  hot: BotSpec;
  /**
   * 'none'   隔離なし。この PC の Python をそのまま起動する。自分で書いたプログラムの動作確認用。
   *          **他人の提出コードは、絶対にこちらで動かさないこと。**
   * 'docker' Bot ごとにコンテナで動かす。ネットなし・読み取り専用・メモリ/プロセス数/CPU の上限つき。
   *          他人のコードを動かすのは、こちらだけ。
   */
  sandbox?: 'none' | 'docker';
  /** 言語ごとの既定の制限を上書きする (両方の言語に効く) */
  docker?: Partial<DockerLimits>;
  /** 最初の1行を待つ時間。Python やコンテナの起動を含む */
  startupTimeoutMs?: number;
  /** 1手ごとに待つ時間。CHaser のルール (10秒以内に次の手を送らないと負け) の既定値 */
  turnTimeoutMs?: number;
  /**
   * 1試合あたり、各プレイヤーが「次の手を考えるのに使える時間」の合計 (持ち時間)。超えたら負け。
   * CHaser のルールにはない、リーグ固有の安全対策。1手10秒の制限だけだと、毎回9秒かけるプログラムで
   * 1試合が最大50分になり、実行環境を長く占有できてしまうため。普通のプログラムは1手あたり数ミリ秒〜数百ミリ秒。
   */
  thinkBudgetMs?: number;
  /** 隔離なしのときに使う Python の実行ファイル (JavaScript は、このプロセスと同じ Node で動かす)。省略時は Windows で python、それ以外で python3 */
  pythonCommand?: string;
}

export interface PlayResult {
  result: MatchResult;
  record: MatchRecord;
  /** 各 Bot の標準エラー (print() の出力や、エラーのトレースバック) */
  logs: Record<Side, string>;
}

const DEFAULT_STARTUP_MS = 5000;
/** コンテナの起動は、Python 単体より遅い */
const DEFAULT_DOCKER_STARTUP_MS = 15_000;
/** CHaser のルール: 10秒以内に次の手を送らないと負け */
export const DEFAULT_TURN_MS = 10_000;
/** 持ち時間の既定値。1試合300回ほどの応答の合計で、1回あたり平均0.7秒まで */
export const DEFAULT_THINK_BUDGET_MS = 200_000;

export async function playMatch(options: PlayOptions): Promise<PlayResult> {
  const sandbox = options.sandbox ?? 'none';
  const startupMs = options.startupTimeoutMs ?? (sandbox === 'docker' ? DEFAULT_DOCKER_STARTUP_MS : DEFAULT_STARTUP_MS);
  const turnMs = options.turnTimeoutMs ?? DEFAULT_TURN_MS;
  const budgetMs = options.thinkBudgetMs ?? DEFAULT_THINK_BUDGET_MS;

  // 提出時に検査しているはずだが、ここでも必ず確かめる (外部から来た値を信頼しない)
  for (const spec of [options.cool, options.hot]) {
    const problem = checkBotSource(spec);
    if (problem) throw new BotSourceError(problem);
  }

  const prepare = (spec: BotSpec): Promise<PreparedBot> =>
    sandbox === 'docker' ? prepareDocker(spec, options.docker) : prepareLocal(spec, { ...(options.pythonCommand ? { python: options.pythonCommand } : {}) });

  const match = new Match(options.map);
  const prepared: Record<Side, PreparedBot> = { cool: await prepare(options.cool), hot: await prepare(options.hot) };
  const bots: Record<Side, BotProcess> = {
    cool: new BotProcess(prepared.cool.launch),
    hot: new BotProcess(prepared.hot.launch),
  };
  const firstRead: Record<Side, boolean> = { cool: true, hot: true };
  const used: Record<Side, number> = { cool: 0, hot: 0 }; // 使った持ち時間 (起動にかかった時間は含めない)

  try {
    while (!match.status().over) {
      const side = match.status().current;
      const bot = bots[side];
      const isFirst = firstRead[side];
      firstRead[side] = false;
      const remaining = budgetMs - used[side];
      // 1手の制限と、残りの持ち時間の短い方まで待つ
      const limitMs = isFirst ? startupMs : Math.max(1, Math.min(turnMs, remaining));
      const startedAt = performance.now();
      const read = await bot.readLine(limitMs);
      if (!isFirst) used[side] += performance.now() - startedAt;

      if (read.kind === 'timeout') {
        const budgetLimited = !isFirst && remaining < turnMs;
        match.forfeit(side, 'timeout', budgetLimited ? `thinking budget exhausted (${budgetMs}ms)` : `no command within ${limitMs}ms`);
        break;
      }
      if (read.kind === 'exit') {
        match.forfeit(side, 'crash', `process exited (code ${String(read.code)})`);
        break;
      }
      const step = match.step(side, read.line);
      // 反則のときは試合が終わっている。正しい応答のときだけ Bot に返す (最後の応答は、Bot を終了させる合図になる)
      if (step.ok) bot.send(step.values.join(' '));
    }
  } finally {
    for (const side of ['cool', 'hot'] as const) bots[side].kill();
    await Promise.all([bots.cool.waitExit(), bots.hot.waitExit()]);
  }

  const logs: Record<Side, string> = { cool: bots.cool.stderr(), hot: bots.hot.stderr() };
  await Promise.all([
    fs.rm(prepared.cool.dir, { recursive: true, force: true }),
    fs.rm(prepared.hot.dir, { recursive: true, force: true }),
  ]);

  const result = match.result();
  if (!result) throw new Error('試合が終わっていません (ドライバの不具合)');
  return { result, record: match.record(), logs };
}
