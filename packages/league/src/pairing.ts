// 次の対戦の組み合わせを選ぶ決まり: だれに、あとどれくらい試合が必要か・1日の上限・相手の選び方。
// 状態は変えない (状態は League が持ち、選ぶときに PairingInput として渡す)。設計の要点は docs/scheduling.md。

import type { LeagueConfig } from './config.js';
import { expectedScore, g, inflateRd, RD_MAX } from './glicko.js';
import { DAY_MS } from './time.js';
import type { Entry, EntryId } from './types.js';

export interface DailyCounters {
  day: number;
  total: number;
  busyMs: number;
  perEntry: Record<EntryId, { games: number; seconds: number }>;
  perPair: Record<string, number>;
  /** 組み込みの AI とだけ対戦する人の試合数 (前の版の保存には、ない) */
  anchorsOnly?: number;
  /** 控えの試合数 (全体)。前の版の保存には、ない */
  candidates?: number;
  /** 控えの試合数 (人ごと)。前の版の保存には、ない */
  candidatesByUser?: Record<string, number>;
}

/** 選ぶときに見る、League の状態 */
export interface PairingInput {
  readonly config: LeagueConfig;
  readonly daily: DailyCounters;
  readonly lastOpponent: ReadonlyMap<EntryId, EntryId>;
  /** 管理者が優先にした人 (userId) */
  readonly priority: ReadonlySet<string>;
  /** 組み込みの AI とだけ対戦するか */
  isAnchorsOnly(e: Readonly<Entry>): boolean;
  rng(): number;
}

export const pairKey = (a: EntryId, b: EntryId): string => (a < b ? `${a}|${b}` : `${b}|${a}`);
const clamp01 = (v: number): number => Math.min(1, Math.max(0, v));

export function rdNow(p: PairingInput, e: Readonly<Entry>, now: number): number {
  return inflateRd(e.rd, (now - e.ratedAt) / DAY_MS, p.config.rdGrowthPerDay);
}

function dailyOf(p: PairingInput, id: EntryId): { games: number; seconds: number } {
  return p.daily.perEntry[id] ?? { games: 0, seconds: 0 };
}

function gameCap(p: PairingInput, e: Entry): number {
  // 組み込みの AI は、新人の相手として何度も使われるので、上限を大きくする
  if (e.fixed) return p.config.maxGamesPerPlayerPerDay * 5;
  // 控えは、試しに動かすものなので、少なくする
  if (e.candidate) return Math.min(p.config.maxGamesPerPlayerPerDay, p.config.maxCandidateGamesPerEntryPerDay);
  // 組み込みの AI とだけ対戦する人 (許可待ち) は、まだ信用していないプログラムなので、動かす回数を少なくする
  if (p.isAnchorsOnly(e)) return Math.min(p.config.maxGamesPerPlayerPerDay, p.config.maxAnchorsOnlyGamesPerPlayerPerDay);
  return p.config.maxGamesPerPlayerPerDay;
}

function canPlay(p: PairingInput, e: Entry): boolean {
  const d = dailyOf(p, e.id);
  if (d.games + 2 > gameCap(p, e)) return false;
  if (e.candidate && (p.daily.candidatesByUser?.[e.userId] ?? 0) + 2 > p.config.maxCandidateGamesPerUserPerDay) return false;
  return e.fixed || d.seconds < p.config.maxSecondsPerPlayerPerDay;
}

/** この人に、あとどれくらい試合が必要か (0 なら足りている)。新人・不確か、の重み付きの合計 */
export function need(p: PairingInput, e: Readonly<Entry>, now: number): number {
  const c = p.config;
  const placement = e.games < c.placementGames ? 1 - e.games / c.placementGames : 0;
  const target = targetOf(p, e);
  const uncertainty = clamp01((rdNow(p, e, now) - target) / (RD_MAX - target));
  return c.weights.placement * placement + c.weights.uncertainty * uncertainty;
}

/** 落ち着いたとみなす RD。順位表にのらないもの (控え・許可待ち) は、ゆるくする */
export function targetOf(p: PairingInput, e: Readonly<Entry>): number {
  return p.isAnchorsOnly(e) ? p.config.trialRdTarget : p.config.rdTarget;
}

/** 組み合わせを選ぶときの重み。優先の人の代表は、必要度を大きくみる */
function weightOf(p: PairingInput, e: Readonly<Entry>): number {
  return !e.candidate && !e.fixed && p.priority.has(e.userId) ? p.config.priorityWeight : 1;
}

/**
 * いちばん試合をする意味のある組み合わせ。なければ null。
 * kind: 'ranking' は順位表の試合 (許可待ちの人と AI の試合も含む)、'candidates' は控えの試合。ignoreLimits: 1日の上限を見ない
 */
export function bestPair(p: PairingInput, pool: readonly Entry[], now: number, kind: 'ranking' | 'candidates', ignoreLimits = false): { a: Entry; b: Entry; score: number } | null {
  // レーティングの近い順に並べ、近い相手だけを候補にする (人数が増えても計算量が増えすぎない)
  const sorted = pool
    .map((e) => ({ e, r: e.rating }))
    .sort((x, y) => x.r - y.r)
    .map((x) => x.e);
  const K = p.config.neighborWindow;
  let best: { a: Entry; b: Entry; score: number } | null = null;
  // 組み込みの AI とだけ対戦する人は、近い相手ではなく、組み込みの AI の全員を候補にする (近くに AI がいないこともあるので)
  const anchors = sorted.filter((e) => e.fixed);
  const reviewFull = (p.daily.anchorsOnly ?? 0) + 2 > p.config.maxAnchorsOnlyGamesPerDay;
  const candidatesFull = (p.daily.candidates ?? 0) + 2 > p.config.maxCandidateGamesPerDay;
  // 組み込みの AI とだけ対戦する人の、1日の合計の上限に届いたか (控えと、許可待ちなどの人は、別々に数える)
  const restrictedFull = (e: Entry): boolean => !ignoreLimits && (e.candidate ? candidatesFull : reviewFull);
  const available = (e: Entry): boolean => ignoreLimits || canPlay(p, e);

  for (let i = 0; i < sorted.length; i++) {
    const a = sorted[i]!;
    if (!available(a) || (kind === 'ranking' && a.candidate)) continue;
    const restrictedA = p.isAnchorsOnly(a);
    if (restrictedA && restrictedFull(a)) continue;
    const needA = need(p, a, now);
    const rdA = rdNow(p, a, now);
    const candidates = restrictedA ? anchors : sorted.slice(Math.max(0, i - K), Math.min(sorted.length, i + K + 1));
    for (const b of candidates) {
      if (b === a) continue;
      if (a.userId === b.userId || !available(b)) continue;
      if (kind === 'candidates' ? !a.candidate && !b.candidate : b.candidate) continue;
      const restrictedB = p.isAnchorsOnly(b);
      if (restrictedB && (restrictedFull(b) || !a.fixed)) continue;
      const needB = need(p, b, now);
      if (needA + needB <= 0) continue;
      const pairCount = p.daily.perPair[pairKey(a.id, b.id)] ?? 0;
      if (!ignoreLimits && pairCount >= p.config.maxPairsPerPairPerDay) continue;

      // 実力が近い (期待スコアが 0.5 に近い) ほど、1試合から得られる情報が多い
      const rdB = rdNow(p, b, now);
      const e = expectedScore(a.rating, b.rating, Math.sqrt(rdA * rdA + rdB * rdB));
      const quality = 4 * e * (1 - e);
      // 試合が必要な側 (軸) から見て、相手の強さがはっきりしているほど、1試合から得られる情報が多い。
      // 落ち着いた相手を優先し、新しいプログラムどうしは、ほかに相手がいないとき (リーグの始まり・講習会) に組む
      const certainty = g(needA >= needB ? rdB : rdA) ** 2 * (needA > 0 && needB > 0 ? 0.6 : 1);
      let factor = 1 / (1 + pairCount);
      if (pool.length > 2 && (p.lastOpponent.get(a.id) === b.id || p.lastOpponent.get(b.id) === a.id)) factor *= 0.5;
      if (kind === 'ranking' && (restrictedA || restrictedB)) factor *= p.config.anchorsOnlyPriority;
      const score = Math.max(needA * weightOf(p, a), needB * weightOf(p, b)) * (0.1 + 0.9 * quality) * certainty * factor * (1 + 0.05 * p.rng());
      if (!best || score > best.score) best = { a, b, score };
    }
  }
  return best;
}
