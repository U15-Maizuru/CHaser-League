import { describe, expect, it } from 'vitest';
import { fromLegacyMap, getReady, judge, look, put, search, toLegacyMap, walk } from './index.js';

// 旧版の map_data 表記: 0=床 2=ブロック 3=アイテム 4=cool 5=hot
const make = (rows: number[][], turns = 10) => fromLegacyMap(rows, turns);

describe('scan', () => {
  it('get_ready は周辺3x3を返し、範囲外はブロック、敵は1', () => {
    const s = make([
      [4, 5, 0],
      [0, 3, 2],
      [0, 0, 0],
    ]);
    expect(getReady(s, 'cool')).toEqual([2, 2, 2, 2, 0, 1, 2, 0, 3]);
  });

  it('look は進行方向の1〜3マス先の3x3', () => {
    const s = make([
      [0, 0, 0, 0, 0],
      [0, 0, 0, 0, 0],
      [0, 0, 4, 0, 0],
      [0, 0, 0, 0, 0],
      [0, 3, 0, 0, 5],
    ]);
    const r = look(s, 'cool', 'bottom').seen;
    expect(r).toHaveLength(9);
    expect(r.slice(0, 3)).toEqual([0, 0, 0]); // 1マス先
    expect(r.slice(3, 6)).toEqual([3, 0, 0]); // 2マス先 (左端にアイテム)
    expect(r.slice(6, 9)).toEqual([2, 2, 2]); // 範囲外
  });

  it('search は進行方向の直線9マス', () => {
    const s = make([
      [4, 0, 3, 0, 5],
      [0, 0, 0, 0, 0],
    ]);
    expect(search(s, 'cool', 'right').seen).toEqual([0, 3, 0, 1, 2, 2, 2, 2, 2]);
  });
});

describe('walk', () => {
  it('アイテムを取ると加点し、移動元がブロックになる', () => {
    const s = make([[4, 3, 0, 5]]);
    const { state } = walk(s, 'cool', 'right');
    expect(state.players.cool.score).toBe(1);
    expect(state.grid[0]).toEqual([2, 0, 0, 0]);
  });

  it('ブロックへ入ると負け (ブロック衝突)', () => {
    const s = make([[4, 2, 0, 5]]);
    expect(walk(s, 'cool', 'right').verdict).toEqual({ winner: 'hot', reason: 'block' });
  });

  it('範囲外へ出ると負け', () => {
    const s = make([[4, 0, 0, 5]]);
    expect(walk(s, 'cool', 'left').verdict).toEqual({ winner: 'hot', reason: 'block' });
  });

  it('相手のマスに重なれる (旧版の 45)', () => {
    const s = make([[4, 5, 0]]);
    const { state, verdict } = walk(s, 'cool', 'right');
    expect(verdict).toBeNull();
    expect(toLegacyMap(state)[0]).toEqual([0, 45, 0]);
  });

  it('元の状態を変更しない', () => {
    const s = make([[4, 3, 0, 5]]);
    const before = JSON.stringify(s);
    walk(s, 'cool', 'right');
    expect(JSON.stringify(s)).toBe(before);
  });
});

describe('put', () => {
  it('隣にブロックを置く', () => {
    const s = make([[4, 0, 0, 5]]);
    expect(put(s, 'cool', 'right').state.grid[0]![1]).toBe(2);
  });

  it('相手のマスに置くと相手が埋まりアタックで勝つ', () => {
    const s = make([[4, 5, 0]]);
    expect(put(s, 'cool', 'right').verdict).toEqual({ winner: 'cool', reason: 'attack' });
  });

  it('埋めた直後、相手のマスはブロックとして返る (旧版との差分テストで判明)', () => {
    const s = make([[4, 5, 0]]);
    expect(put(s, 'cool', 'right').seen).toEqual([2, 2, 2, 2, 0, 2, 2, 2, 2]);
  });

  it('範囲外には置けない (何も起きない)', () => {
    const s = make([[4, 0, 5]]);
    const r = put(s, 'cool', 'left');
    expect(r.state.grid).toEqual(s.grid);
    expect(r.verdict).toBeNull();
  });
});

describe('judge', () => {
  it('四方が壁なら閉じ込めで負け', () => {
    const s = make([
      [0, 2, 0, 0],
      [2, 4, 2, 5],
      [0, 2, 0, 0],
    ]);
    expect(judge(s, false)).toEqual({ winner: 'hot', reason: 'trapped' });
  });

  it('アイテムや敵は壁ではない', () => {
    const s = make([
      [0, 3, 0, 0],
      [2, 4, 5, 0],
      [0, 2, 0, 0],
    ]);
    expect(judge(s, false)).toBeNull();
  });

  it('残りターン0ではスコアで決まり、同時の衝突は見ない (旧版の挙動)', () => {
    const s = make([[4, 0, 5]], 0);
    s.players.cool.score = 2;
    s.players.hot.score = 1;
    s.players.hot.fell = true;
    expect(judge(s, false)).toEqual({ winner: 'cool', reason: 'score' });
  });

  it('hot が行動するとターンが1減り、0 でスコア比較される', () => {
    const s = make([[4, 0, 0, 5]], 1);
    const r = walk(s, 'hot', 'left');
    expect(r.state.turnsLeft).toBe(0);
    expect(r.verdict).toEqual({ winner: 'draw', reason: 'score' });
  });

  it('cool の行動ではターンは減らない', () => {
    const s = make([[4, 0, 0, 5]], 1);
    expect(walk(s, 'cool', 'right').state.turnsLeft).toBe(1);
  });
});
