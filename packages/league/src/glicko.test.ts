import { describe, expect, it } from 'vitest';
import { RD_MAX, expectedScore, g, inflateRd, updateRating } from './glicko.js';

describe('Glicko', () => {
  it('Glickman の論文の計算例と一致する (1500 / RD 200 が、3人の相手との結果で 1464 / RD 151.4 になる)', () => {
    const u = updateRating(
      1500,
      200,
      [
        { rj: 1400, rdj: 30, s: 1 },
        { rj: 1550, rdj: 100, s: 0 },
        { rj: 1700, rdj: 300, s: 0 },
      ],
      30,
    );
    expect(u.rating).toBeCloseTo(1464.1, 0);
    expect(u.rd).toBeCloseTo(151.4, 0);
  });

  it('g と期待スコア: 同じ実力なら 0.5、強いほど 1 に近づく。相手の不確かさが大きいと 0.5 に寄る', () => {
    expect(expectedScore(1500, 1500, 50)).toBeCloseTo(0.5, 10);
    expect(expectedScore(1700, 1500, 50)).toBeGreaterThan(0.7);
    expect(expectedScore(1700, 1500, 350)).toBeLessThan(expectedScore(1700, 1500, 50));
    expect(g(0)).toBe(1);
  });

  it('勝つと上がり、負けると下がり、試合をすると不確かさ (RD) が減る', () => {
    const win = updateRating(1500, 200, [{ rj: 1500, rdj: 100, s: 1 }], 30);
    const loss = updateRating(1500, 200, [{ rj: 1500, rdj: 100, s: 0 }], 30);
    expect(win.rating).toBeGreaterThan(1500);
    expect(loss.rating).toBeLessThan(1500);
    expect(win.rd).toBeLessThan(200);
  });

  it('RD は下限 (rdMin) より小さくならない。試合がなければ変わらない', () => {
    const many = Array.from({ length: 200 }, () => ({ rj: 1500, rdj: 30, s: 0.5 }));
    expect(updateRating(1500, 60, many, 30).rd).toBeGreaterThanOrEqual(30);
    expect(updateRating(1500, 60, [], 30)).toEqual({ rating: 1500, rd: 60 });
  });

  it('試合をしない間、RD は増え、上限 (350) で止まる', () => {
    expect(inflateRd(60, 0, 34.6)).toBe(60);
    expect(inflateRd(60, 7, 34.6)).toBeGreaterThan(60);
    expect(inflateRd(60, 10_000, 34.6)).toBe(RD_MAX);
  });
});
