// Glicko (Glickman 1999) のレーティング計算。勝敗だけでなく「不確かさ (RD)」も持つので、
// 「あと何試合すれば順位が決まるか」を、対戦の組み合わせを選ぶ材料にできる。
// 出典: Mark E. Glickman, "Parameter estimation in large dynamic paired comparison experiments" (1999)
//       および "The Glicko system" の式。

const Q = Math.LN10 / 400;

export const RD_MAX = 350;

/** 相手の不確かさ (RD) による、期待スコアの縮み */
export function g(rd: number): number {
  return 1 / Math.sqrt(1 + (3 * Q * Q * rd * rd) / (Math.PI * Math.PI));
}

/** rating の人が、(rj, rdj) の相手に取ると期待されるスコア (勝ち=1、引き分け=0.5、負け=0 の平均) */
export function expectedScore(rating: number, rj: number, rdj: number): number {
  return 1 / (1 + 10 ** ((-g(rdj) * (rating - rj)) / 400));
}

export interface GameResult {
  /** 相手のレーティングと RD (対戦前の値) */
  rj: number;
  rdj: number;
  /** 自分のスコア: 勝ち=1、引き分け=0.5、負け=0 */
  s: number;
}

/** 1回の「レーティング期間」(ここでは1ペア = 同じ相手との2試合) の結果で、レーティングと RD を更新する */
export function updateRating(rating: number, rd: number, results: GameResult[], rdMin: number): { rating: number; rd: number } {
  if (results.length === 0) return { rating, rd };
  let invD2 = 0;
  let sum = 0;
  for (const { rj, rdj, s } of results) {
    const gj = g(rdj);
    const e = expectedScore(rating, rj, rdj);
    invD2 += gj * gj * e * (1 - e);
    sum += gj * (s - e);
  }
  invD2 *= Q * Q;
  const denom = 1 / (rd * rd) + invD2;
  return { rating: rating + (Q / denom) * sum, rd: Math.max(rdMin, Math.sqrt(1 / denom)) };
}

/** 試合をしなかった期間に、不確かさが増える (days 日ぶん)。上限は RD_MAX */
export function inflateRd(rd: number, days: number, growthPerDay: number): number {
  if (days <= 0) return rd;
  return Math.min(RD_MAX, Math.sqrt(rd * rd + growthPerDay * growthPerDay * days));
}
