// スケジューラの負荷と収束を、シミュレーションで確かめる (実際の試合はせず、勝敗は隠れた強さから乱数で作る)。
import { describe, expect, it } from 'vitest';
import { DAY_MS, type LeagueConfig } from './index.js';
import { SIM_START, simulate, spearman } from './simulate.js';

/** 想定の設定: 実行環境は時間の 15% まで、1試合 10 秒 */
const CONFIG: Partial<LeagueConfig> = { dutyCycle: 0.15 };

describe('シミュレーション (60人、3日間)', () => {
  const sim = simulate({ players: 60, days: 3, seed: 1, config: CONFIG });
  const cfg = sim.league.config;

  it('稼働率は、設定 (dutyCycle) を守る: 1日に使う時間 ≦ 稼働率 × 24時間 + 貯められる分', () => {
    for (const d of sim.perDay) {
      expect(d.busySeconds, `day ${d.day}`).toBeLessThanOrEqual(cfg.dutyCycle * 86_400 + cfg.burstSeconds + 120);
    }
  });

  it('1日の試合数と、1人あたりの試合数の上限を守る', () => {
    for (const d of sim.perDay) {
      expect(d.games, `day ${d.day}`).toBeLessThanOrEqual(cfg.maxGamesPerDay);
      expect(d.maxPlayerGames, `day ${d.day}`).toBeLessThanOrEqual(cfg.maxGamesPerPlayerPerDay);
    }
  });

  it('レーティングの順位が、本当の強さの順位とよく一致する (スピアマン 0.9 以上)', () => {
    const entries = sim.league.allEntries().filter((e) => e.status === 'active');
    const rho = spearman(entries.map((e) => e.rating), entries.map((e) => sim.truth.get(e.id) ?? 0));
    expect(rho).toBeGreaterThanOrEqual(0.9);
  });

  it('全員が配置試合を終えて、通算ランキングに全員載る', () => {
    const all = sim.league.ranking(sim.endMs - 1);
    expect(all.ranked.length).toBe(60);
  });
});

describe('負荷が上がりすぎない工夫の効果', () => {
  it('収束したあとは、試合が減る (最初の日の負荷が一番高い)', () => {
    const sim = simulate({ players: 60, days: 6, seed: 2, config: CONFIG });
    const first = sim.perDay[0]!.games;
    const last = sim.perDay[5]!.games;
    expect(last).toBeLessThan(first * 0.6);
  });

  it('参加者が増えても、1人あたりの試合数は一定で、上限を守る (100人 → 200人)', () => {
    const small = simulate({ players: 100, days: 2, seed: 3, config: CONFIG });
    const big = simulate({ players: 200, days: 2, seed: 3, config: CONFIG });
    for (const s of [small, big]) {
      for (const d of s.perDay) expect(d.maxPlayerGames).toBeLessThanOrEqual(s.league.config.maxGamesPerPlayerPerDay);
    }
    // 総試合数は人数に比例して増えるが、稼働率の上限で頭打ちになる
    const busy = (s: typeof big) => s.perDay[1]!.busySeconds;
    expect(busy(big)).toBeLessThanOrEqual(big.league.config.dutyCycle * 86_400 + big.league.config.burstSeconds + 120);
  });

  it('途中から参加した新人は、すぐに配置試合をこなして、順位に載る', () => {
    const sim = simulate({ players: 40, days: 3, seed: 4, config: CONFIG, arrivals: [{ day: 1, count: 10 }] });
    const newcomers = sim.league.allEntries().filter((e) => e.createdAt >= SIM_START + DAY_MS);
    expect(newcomers.length).toBe(10);
    for (const e of newcomers) expect(e.games).toBeGreaterThanOrEqual(sim.league.config.placementGames);
  });

  it('同じ設定・同じシードなら、結果は完全に再現する', () => {
    const a = simulate({ players: 30, days: 2, seed: 9, config: CONFIG });
    const b = simulate({ players: 30, days: 2, seed: 9, config: CONFIG });
    expect(a.perDay).toEqual(b.perDay);
    expect(a.league.toJSON().entries).toEqual(b.league.toJSON().entries);
  });
});
