import { describe, expect, it } from 'vitest';
import { fromLegacyMap, getReady, look, put, walk, type GameState, type Side } from '@blockly-chaser/engine';
import { createStrategy, PROFILE_NAMES, type ProfileName } from './strategies.js';

const SIZE_X = 17;
const SIZE_Y = 15;
const MAX_TURN = 100;

// 決まった乱数列を返す (マップ生成の再現用)
function seeded(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

function makeState(rand: () => number): GameState {
  const map: number[][] = [];
  for (let y = 0; y < SIZE_Y; y++) {
    const row: number[] = [];
    for (let x = 0; x < SIZE_X; x++) {
      const r = rand();
      row.push(r < 0.12 ? 2 : r < 0.3 ? 3 : 0);
    }
    map.push(row);
  }
  map[1]![1] = 4;
  map[SIZE_Y - 2]![SIZE_X - 2] = 5;
  return fromLegacyMap(map, MAX_TURN);
}

interface Result {
  winner: Side | 'draw';
  reason: string;
  /** 決着の手を指した側が、自分の手で負けたか (壁への自滅・自縛) */
  selfInflicted: boolean;
}

// 同じ規則 (@blockly-chaser/engine) で、2つの戦略を自己対戦させる
function playGame(profiles: [ProfileName, ProfileName], seed: number): Result {
  let state = makeState(seeded(seed));
  const bots = { cool: createStrategy(profiles[0]), hot: createStrategy(profiles[1]) };
  for (let turn = 0; turn < MAX_TURN; turn++) {
    for (const who of ['cool', 'hot'] as Side[]) {
      const act = bots[who].decide(getReady(state, who));
      const out =
        act.type === 'move'
          ? walk(state, who, act.dir)
          : act.type === 'attack'
            ? put(state, who, act.dir)
            : look(state, who, act.dir);
      if (act.type === 'look') act.onResult?.(out.seen);
      state = out.state;
      if (out.verdict) {
        const { winner, reason } = out.verdict;
        const loser = winner === 'draw' ? null : winner === 'cool' ? 'hot' : 'cool';
        return { winner, reason, selfInflicted: loser === who && (reason === 'block' || reason === 'trapped') };
      }
    }
  }
  return { winner: 'draw', reason: 'score', selfInflicted: false };
}

const DEAD_END = [2, 0, 2, 0, 0, 0, 2, 3, 2];
const ALL_WALL = [2, 2, 2, 2, 2, 2, 2, 2, 2];

describe('strategies', () => {
  it('設定名は p1〜p3、未知の名前は作成時にエラー', () => {
    expect(PROFILE_NAMES).toEqual(['p1', 'p2', 'p3']);
    expect(() => createStrategy('none' as ProfileName)).toThrow();
  });

  for (const name of PROFILE_NAMES) {
    it(`${name}: 隣接する敵には必ずアタックする`, () => {
      const act = createStrategy(name).decide([0, 0, 0, 0, 0, 1, 0, 0, 0]);
      expect({ type: act.type, dir: act.dir }).toEqual({ type: 'attack', dir: 'right' });
    });

    it(`${name}: 斜めの敵からは壁でない方向へ逃げる`, () => {
      const act = createStrategy(name).decide([1, 0, 0, 0, 0, 0, 0, 0, 0]);
      expect(act.type).toBe('move');
      expect(['bottom', 'right']).toContain(act.dir);
    });

    it(`${name}: 見えているアイテムを取りに行く`, () => {
      const act = createStrategy(name).decide([0, 0, 0, 0, 0, 0, 0, 3, 0]);
      expect({ type: act.type, dir: act.dir }).toEqual({ type: 'move', dir: 'bottom' });
    });
  }

  it('取得ゲート: 両隣が壁で先が不明なアイテムは、先を look で確かめてから取る', () => {
    for (const name of ['p2', 'p3'] as const) {
      const act = createStrategy(name).decide(DEAD_END);
      expect(act.type).toBe('look');
      expect(act.dir).toBe('bottom');
    }
  });

  it('取得ゲート: 反対側の袋小路を look した直後でも、別方向のアイテムは確かめ直す', () => {
    const strategy = createStrategy('p2');
    const view = [2, 3, 2, 2, 0, 0, 2, 3, 2];
    const first = strategy.decide(view);
    expect({ type: first.type, dir: first.dir }).toEqual({ type: 'look', dir: 'top' });
    if (first.type === 'look') first.onResult?.(ALL_WALL);
    const second = strategy.decide(view);
    expect({ type: second.type, dir: second.dir }).toEqual({ type: 'look', dir: 'bottom' });
  });

  it('取得ゲート: 先が壁と分かっている袋小路のアイテムは見送る', () => {
    for (const name of ['p2', 'p3'] as const) {
      const strategy = createStrategy(name);
      const first = strategy.decide(DEAD_END);
      expect(first.type).toBe('look');
      if (first.type === 'look') first.onResult?.(ALL_WALL);
      const second = strategy.decide(DEAD_END);
      expect({ type: second.type, dir: second.dir }).not.toEqual({ type: 'move', dir: 'bottom' });
    }
  });

  it('取得ゲート: 見送った袋小路のアイテムへ、近づいては離れる往復をしない', () => {
    let upRuns = 0;
    for (let i = 0; i < 80; i++) {
      const strategy = createStrategy('p3');
      const view = [0, 0, 0, 0, 0, 0, 2, 3, 2];
      const first = strategy.decide(view);
      expect(first.type).toBe('look');
      if (first.type === 'look') first.onResult?.(ALL_WALL);
      const second = strategy.decide(view);
      expect(second.type).toBe('move');
      expect(second.dir).not.toBe('bottom');
      if (second.dir === 'top') {
        upRuns += 1;
        // 上へ動いた直後、見送ったアイテム(2マス下)へ引き返してはいけない
        const third = strategy.decide([0, 0, 0, 0, 0, 0, 0, 0, 0]);
        expect({ type: third.type, dir: third.dir }).not.toEqual({ type: 'move', dir: 'bottom' });
      }
    }
    expect(upRuns).toBeGreaterThan(0);
  });

  it('自己対戦: 例外なく終了し、gate 付き戦略は壁への自滅・自縛をしない', () => {
    for (const a of PROFILE_NAMES) {
      for (const b of PROFILE_NAMES) {
        for (let seed = 1; seed <= 40; seed++) {
          const r = playGame([a, b], seed);
          expect(['cool', 'hot', 'draw']).toContain(r.winner);
          if (r.selfInflicted) {
            const loser = r.winner === 'cool' ? b : a;
            expect(loser, `${a} vs ${b} seed=${seed} ${r.reason}`).toBe('p1');
          }
        }
      }
    }
  });
});
