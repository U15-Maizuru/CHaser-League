import { describe, expect, it } from 'vitest';
import { parseMapFile, type ParsedMap, type Side } from '@blockly-chaser/engine';
import { Match, createRng, generateLeagueMap, parseCommand, replayMatch } from './index.js';

/** 文字列の盤面からマップを作る ('.'=床 '#'=ブロック '*'=アイテム) */
function mapOf(rows: string[], cool: [number, number], hot: [number, number], turnMax = 10): ParsedMap {
  return parseMapFile({
    width: rows[0]!.length,
    height: rows.length,
    turnMax,
    rows,
    cool: { x: cool[0], y: cool[1] },
    hot: { x: hot[0], y: hot[1] },
  });
}

const OPEN = ['.....', '.....', '.....', '.....', '.....'];

/** side が get_ready のあと cmd を送る */
function turn(m: Match, side: Side, cmd: string) {
  expect(m.step(side, 'gr').ok).toBe(true);
  return m.step(side, cmd);
}

describe('parseCommand', () => {
  it('正しい形だけ受け付ける', () => {
    expect(parseCommand('gr')).toEqual({ kind: 'ready' });
    expect(parseCommand('wu')).toEqual({ kind: 'walk', dir: 'top' });
    expect(parseCommand('ld')).toEqual({ kind: 'look', dir: 'bottom' });
    expect(parseCommand('sl')).toEqual({ kind: 'search', dir: 'left' });
    expect(parseCommand('pr')).toEqual({ kind: 'put', dir: 'right' });
  });

  it('それ以外は null', () => {
    for (const bad of ['', 'g', 'GR', 'wx', 'xu', 'wu\n', ' wu', 'wuu', 'gr\r\n', 'constructor', '__proto__', null, undefined, 1, {}, ['wu']]) {
      expect(parseCommand(bad)).toBeNull();
    }
    expect(parseCommand('w'.repeat(1000))).toBeNull();
  });
});

describe('順序と反則', () => {
  it('cool から始まり、get_ready → 行動 → 相手の番', () => {
    const m = new Match(mapOf(OPEN, [0, 2], [4, 2]));
    expect(m.status()).toEqual({ current: 'cool', expect: 'ready', over: false });
    expect(m.step('cool', 'gr').ok).toBe(true);
    expect(m.status()).toEqual({ current: 'cool', expect: 'action', over: false });
    expect(m.step('cool', 'wr').ok).toBe(true);
    expect(m.status()).toEqual({ current: 'hot', expect: 'ready', over: false });
  });

  it('応答は [継続フラグ, 9マス] の10個', () => {
    const m = new Match(mapOf(OPEN, [0, 2], [4, 2]));
    const r = m.step('cool', 'gr');
    expect(r).toEqual({ ok: true, over: false, values: [1, 2, 0, 0, 2, 0, 0, 2, 0, 0] });
  });

  it.each([
    ['自分の番ではない', (m: Match) => m.step('hot', 'gr'), 'not your turn'],
    ['get_ready の前の行動', (m: Match) => m.step('cool', 'wr'), 'action before get_ready'],
    ['不正なコマンド', (m: Match) => m.step('cool', 'xx'), 'invalid command'],
    ['文字列でない入力', (m: Match) => m.step('cool', 42), 'invalid command'],
    [
      'get_ready を2回',
      (m: Match) => {
        m.step('cool', 'gr');
        return m.step('cool', 'gr');
      },
      'get_ready twice',
    ],
  ])('%s は送った側の反則負け', (_name, act, error) => {
    const m = new Match(mapOf(OPEN, [0, 2], [4, 2]));
    const side: Side = error === 'not your turn' ? 'hot' : 'cool';
    const r = act(m);
    expect(r).toEqual({ ok: false, error, over: true });
    expect(m.result()).toMatchObject({ winner: side === 'cool' ? 'hot' : 'cool', reason: 'violation', detail: error });
  });

  it('終了後のコマンドは結果を変えない', () => {
    const m = new Match(mapOf(OPEN, [0, 2], [4, 2]));
    m.step('cool', 'xx');
    const before = m.result();
    expect(m.step('hot', 'gr')).toEqual({ ok: false, error: 'game already over', over: true });
    expect(m.result()).toEqual(before);
  });
});

describe('決着', () => {
  it('盤面の外へ歩くと負け (ブロック衝突扱い)', () => {
    const m = new Match(mapOf(OPEN, [0, 2], [4, 2]));
    const r = turn(m, 'cool', 'wl');
    expect(r).toMatchObject({ ok: true, over: true });
    if (r.ok) expect(r.values[0]).toBe(0);
    expect(m.result()).toMatchObject({ winner: 'hot', reason: 'block' });
  });

  it('相手の隣のマスに put してもそれだけでは決着しない / 相手のマスに put すると勝ち (アタック)', () => {
    const m = new Match(mapOf(OPEN, [1, 2], [2, 2]));
    turn(m, 'cool', 'pr'); // 右隣 = hot のマスにブロック
    expect(m.result()).toMatchObject({ winner: 'cool', reason: 'attack' });
  });

  it('アイテムを取るとスコア +1、元のマスがブロックになる', () => {
    const m = new Match(mapOf(['.....', '.*...', '.....', '.....', '.....'], [0, 1], [4, 4]));
    turn(m, 'cool', 'wr');
    expect(m.view().players.cool.score).toBe(1);
    expect(m.view().grid[1]![0]).toBe(2);
    expect(m.view().grid[1]![1]).toBe(0);
  });

  it('ターンが尽きるとスコアで決まる。hot が動き終えるごとに1ターン', () => {
    const rows = ['.....', '.*...', '.....', '.....', '....*'];
    const m = new Match(mapOf(rows, [0, 1], [4, 3], 2));
    turn(m, 'cool', 'wr'); // cool がアイテム (+1)
    turn(m, 'hot', 'lu');
    expect(m.result()).toBeNull();
    turn(m, 'cool', 'ld');
    expect(m.result()).toBeNull();
    turn(m, 'hot', 'ld');
    expect(m.result()).toEqual({ winner: 'cool', reason: 'score', score: { cool: 1, hot: 0 }, turnsPlayed: 2 });
  });

  it('同点なら引き分け', () => {
    const m = new Match(mapOf(OPEN, [0, 2], [4, 2], 1));
    turn(m, 'cool', 'lr');
    turn(m, 'hot', 'll');
    expect(m.result()).toMatchObject({ winner: 'draw', reason: 'score' });
  });

  it('四方を囲まれると負け (閉じ込め)', () => {
    // hot は右上の角 (4,0)。盤面の外が2方向なので、左 (3,0) と下 (4,1) をブロックにされると囲まれる
    const m = new Match(mapOf(OPEN, [3, 1], [4, 0]));
    turn(m, 'cool', 'pu'); // (3,0) をブロックに
    expect(m.result()).toBeNull();
    turn(m, 'hot', 'll'); // hot は何もしない (Look)
    turn(m, 'cool', 'pr'); // (4,1) をブロックに → hot が囲まれる
    expect(m.result()).toMatchObject({ winner: 'cool', reason: 'trapped' });
  });

  it('forfeit は相手の勝ち。終了後は無視', () => {
    const m = new Match(mapOf(OPEN, [0, 2], [4, 2]));
    m.forfeit('hot', 'timeout', 'no reply in 1s');
    expect(m.result()).toMatchObject({ winner: 'cool', reason: 'timeout', detail: 'no reply in 1s' });
    m.forfeit('cool', 'crash');
    expect(m.result()).toMatchObject({ winner: 'cool', reason: 'timeout' });
  });
});

describe('マップの検証', () => {
  it('不正なマップは例外 (運営側が作るものなので)', () => {
    expect(() => new Match(mapOf(OPEN, [0, 2], [0, 2]))).toThrow('別のマス');
    expect(() => new Match(mapOf(['#....', '.....', '.....', '.....', '.....'], [0, 0], [4, 4]))).toThrow('床');
    expect(() => new Match(mapOf(OPEN, [0, 2], [4, 2], 0))).toThrow('ターン数');
    expect(() => new Match({ ...mapOf(OPEN, [0, 2], [4, 2]), cool: null })).toThrow('初期位置');
  });
});

describe('記録と再現', () => {
  /** 合法手をランダムに選ぶ Bot 同士で最後まで遊ぶ */
  function playRandomGame(seed: number): Match {
    const rng = createRng(seed);
    const m = new Match(generateLeagueMap(seed));
    const actions = ['w', 'w', 'w', 'l', 's', 'p'];
    const dirs = ['u', 'd', 'l', 'r'];
    let side: Side = 'cool';
    for (let i = 0; i < 2000 && !m.status().over; i++) {
      m.step(side, 'gr');
      const a = actions[Math.floor(rng() * actions.length)]!;
      const d = dirs[Math.floor(rng() * dirs.length)]!;
      m.step(side, a + d);
      side = side === 'cool' ? 'hot' : 'cool';
    }
    return m;
  }

  it('同じシードのマップは同じ、違うシードは違う', () => {
    expect(generateLeagueMap(1)).toEqual(generateLeagueMap(1));
    expect(generateLeagueMap(1)).not.toEqual(generateLeagueMap(2));
  });

  it('ランダム対戦は必ず終わり、記録から同じ結果を再現できる', () => {
    for (let seed = 1; seed <= 40; seed++) {
      const m = playRandomGame(seed);
      expect(m.result(), `seed ${seed}`).not.toBeNull();
      const record = JSON.parse(JSON.stringify(m.record()));
      expect(replayMatch(record).result(), `seed ${seed}`).toEqual(m.result());
    }
  });

  it('でたらめな入力を送り続けても例外を投げず、必ず終わる', () => {
    const rng = createRng(99);
    const pool: unknown[] = ['gr', 'wu', 'xx', '', null, undefined, 7, {}, [], 'a'.repeat(10000), '__proto__', '\u0000'];
    for (let g = 0; g < 200; g++) {
      const m = new Match(generateLeagueMap(g + 1));
      for (let i = 0; i < 20; i++) {
        const side: Side = rng() < 0.5 ? 'cool' : 'hot';
        expect(() => m.step(side, pool[Math.floor(rng() * pool.length)])).not.toThrow();
      }
      expect(m.result(), `game ${g}`).not.toBeNull();
    }
  });
});
