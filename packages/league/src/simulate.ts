// スケジューラの負荷と収束を確かめるためのシミュレーション (テストと、設計メモの数値の測定に使う)。
// 実際の試合はせず、「隠れた本当の強さ」から勝敗を乱数で作る。時間はこの中だけで進める。

import { createRng } from '@league/referee';
import type { LeagueConfig } from './config.js';
import { League } from './league.js';
import { DAY_MS } from './time.js';
import type { GameOutcome, PairPlan } from './types.js';

export interface SimOptions {
  players: number;
  days: number;
  seed: number;
  config?: Partial<LeagueConfig>;
  /** 途中から参加する人 (day 日目の0時) */
  arrivals?: { day: number; count: number }[];
  /** 1試合の所要時間の平均 (秒)。実際は ±25% でばらつく */
  gameSeconds?: number;
  /** 引き分けになる確率 */
  drawRate?: number;
}

export interface DayStat {
  day: number;
  games: number;
  busySeconds: number;
  maxPlayerGames: number;
}

export interface SimResult {
  league: League;
  /** 隠れた本当の強さ (Elo 尺度) */
  truth: Map<string, number>;
  perDay: DayStat[];
  startMs: number;
  endMs: number;
}

/** 日本時間の 2026-11-16 (月曜) 0時 */
export const SIM_START = Date.UTC(2026, 10, 16, 0, 0) - 9 * 3_600_000;

export function simulate(options: SimOptions): SimResult {
  const rng = createRng(options.seed);
  const gauss = (): number => Math.sqrt(-2 * Math.log(1 - rng())) * Math.cos(2 * Math.PI * rng());
  const league = new League(options.config, rng);
  const truth = new Map<string, number>();
  const gameSeconds = options.gameSeconds ?? 10;
  const drawRate = options.drawRate ?? 0.1;

  let created = 0;
  const addPlayers = (count: number, now: number): void => {
    for (let i = 0; i < count; i++) {
      const id = `e${created++}`;
      truth.set(id, 1500 + 200 * gauss());
      league.submit({ id, userId: `u${id}`, name: id, now });
    }
  };
  addPlayers(options.players, SIM_START);

  const endMs = SIM_START + options.days * DAY_MS;
  const perDay: DayStat[] = Array.from({ length: options.days }, (_, day) => ({ day, games: 0, busySeconds: 0, maxPlayerGames: 0 }));
  const perPlayerDay = new Map<string, number>();
  let currentDay = -1;
  let t = SIM_START;

  const playGame = (cool: string, hot: string): GameOutcome => {
    const tc = truth.get(cool) ?? 1500;
    const th = truth.get(hot) ?? 1500;
    const pCool = 1 / (1 + 10 ** ((th - tc) / 400));
    const u = rng();
    const winner = u < drawRate ? 'draw' : rng() < pCool ? 'cool' : 'hot';
    return { cool, hot, winner, reason: 'score', durationMs: Math.round(gameSeconds * 1000 * (0.75 + 0.5 * rng())) };
  };

  while (t < endMs) {
    const day = Math.floor((t - SIM_START) / DAY_MS);
    if (day !== currentDay) {
      currentDay = day;
      perPlayerDay.clear();
      for (const a of options.arrivals ?? []) if (a.day === day) addPlayers(a.count, t);
      for (const e of league.allEntries()) if (e.status === 'active') league.touch(e.id, t); // 参加者は毎日来る
    }
    const r = league.plan(t);
    if (r.kind === 'idle') {
      t += Math.min(r.retryAfterMs, 5 * 60_000);
      continue;
    }
    const plan: PairPlan = r.plan;
    const games: [GameOutcome, GameOutcome] = [playGame(plan.a, plan.b), playGame(plan.b, plan.a)];
    t += games[0].durationMs + games[1].durationMs;
    league.applyPairResult(plan, games, t);

    const d = perDay[Math.min(options.days - 1, Math.floor((t - SIM_START) / DAY_MS))]!;
    d.games += 2;
    d.busySeconds += (games[0].durationMs + games[1].durationMs) / 1000;
    for (const id of [plan.a, plan.b]) {
      const n = (perPlayerDay.get(id) ?? 0) + 2;
      perPlayerDay.set(id, n);
      d.maxPlayerGames = Math.max(d.maxPlayerGames, n);
    }
  }
  return { league, truth, perDay, startMs: SIM_START, endMs };
}

/** スピアマンの順位相関 (-1〜1)。レーティングの順位が、本当の強さの順位とどれだけ一致するか */
export function spearman(xs: number[], ys: number[]): number {
  const rank = (v: number[]): number[] => {
    const idx = v.map((x, i) => ({ x, i })).sort((a, b) => a.x - b.x);
    const r = new Array<number>(v.length).fill(0);
    idx.forEach((o, k) => (r[o.i] = k));
    return r;
  };
  const rx = rank(xs);
  const ry = rank(ys);
  const n = xs.length;
  const mean = (n - 1) / 2;
  let num = 0;
  let dx = 0;
  let dy = 0;
  for (let i = 0; i < n; i++) {
    num += (rx[i]! - mean) * (ry[i]! - mean);
    dx += (rx[i]! - mean) ** 2;
    dy += (ry[i]! - mean) ** 2;
  }
  return num / Math.sqrt(dx * dy);
}
