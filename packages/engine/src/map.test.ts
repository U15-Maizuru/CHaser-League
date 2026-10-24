import { describe, expect, it } from 'vitest';
import { generateRandomMap, parseMapFile, serializeMapFile, spawnPlayers, validateRoom } from './index.js';

function seeded(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

const count = (cells: number[][], v: number): number => cells.flat().filter((c) => c === v).length;

describe('mapfile', () => {
  it('保存形式を読み書きしても同じになる', () => {
    const file = {
      name: 'テスト',
      turnMax: 30,
      width: 5,
      height: 5,
      legend: { '.': 'floor', '#': 'block', '*': 'item' } as const,
      rows: ['..#..', '.*...', '.....', '...*.', '#....'],
      cool: { x: 0, y: 0 },
      hot: { x: 4, y: 4 },
    };
    const parsed = parseMapFile(file);
    expect(parsed.cells[0]).toEqual([0, 0, 2, 0, 0]);
    expect(serializeMapFile(parsed)).toEqual(file);
  });

  it('legend にない文字や足りない行は床になる', () => {
    const parsed = parseMapFile({ width: 3, height: 2, rows: ['#?'] });
    expect(parsed.cells).toEqual([
      [2, 0, 0],
      [0, 0, 0],
    ]);
  });
});

describe('generateRandomMap', () => {
  it('指定した数のアイテムとブロックを置き、プレイヤーのマスには置かない', () => {
    for (let seed = 1; seed <= 50; seed++) {
      const m = generateRandomMap({ width: 15, height: 17, blocks: 24, items: 35 }, seeded(seed))!;
      expect(count(m.cells, 3)).toBe(35);
      expect(count(m.cells, 2)).toBe(24);
      expect(m.cells[m.cool.y]![m.cool.x]).toBe(0);
      expect(m.cells[m.hot.y]![m.hot.x]).toBe(0);
    }
  });

  it('hot は cool の点対称の位置に置かれる', () => {
    const m = generateRandomMap({ width: 15, height: 17, blocks: 10, items: 10 }, seeded(3))!;
    expect(m.cool.x + m.hot.x).toBe(14);
    expect(m.cool.y + m.hot.y).toBe(16);
  });

  it('点対称の指定ではマップも点対称になる', () => {
    for (let seed = 1; seed <= 20; seed++) {
      const m = generateRandomMap({ width: 15, height: 17, blocks: 24, items: 35, symmetric: true }, seeded(seed))!;
      for (let y = 0; y < 17; y++) {
        for (let x = 0; x < 15; x++) {
          expect(m.cells[y]![x]).toBe(m.cells[16 - y]![14 - x]);
        }
      }
    }
  });

  it('配置先が足りなくても落ちない', () => {
    const m = generateRandomMap({ width: 5, height: 5, blocks: 1000, items: 1000 }, seeded(1));
    expect(m).not.toBeNull();
  });
});

describe('spawnPlayers', () => {
  it('cool は左半分、hot は右半分の床に置かれる', () => {
    const cells = Array.from({ length: 9 }, () => new Array<0>(9).fill(0));
    const p = spawnPlayers(cells, false, seeded(5))!;
    expect(p.cool.x).toBeLessThanOrEqual(4);
    expect(p.hot.x).toBeGreaterThanOrEqual(5);
  });

  it('点対称では盤外にならない (旧版の不具合の回帰)', () => {
    const cells = Array.from({ length: 9 }, () => new Array<0>(9).fill(0));
    for (let seed = 1; seed <= 100; seed++) {
      const p = spawnPlayers(cells, true, seeded(seed))!;
      expect(p.hot.x).toBeGreaterThanOrEqual(0);
      expect(p.hot.x).toBeLessThan(9);
      expect(p.hot.y).toBeLessThan(9);
    }
  });
});

describe('validateRoom', () => {
  const base = { name: 'room', map_size_x: 15, map_size_y: 17, turn: 100 };

  it('自動生成ルームの正常系', () => {
    const r = validateRoom(base);
    expect(r.ok).toBe(true);
    if (r.ok) expect(r.value).toMatchObject({ name: 'room', auto_block: 20, auto_point: 30, auto_symmetry: false, turn: 100 });
  });

  it('オブジェクト以外は拒否する', () => {
    for (const v of [null, undefined, 1, 'x', []]) expect(validateRoom(v).ok).toBe(false);
  });

  it('範囲外・型違いを拒否し、未知のキーは取り込まない', () => {
    expect(validateRoom({ ...base, map_size_x: 4 }).ok).toBe(false);
    expect(validateRoom({ ...base, map_size_x: '15' }).ok).toBe(false);
    expect(validateRoom({ ...base, turn: 501 }).ok).toBe(false);
    expect(validateRoom({ ...base, auto_block: 1000 }).ok).toBe(false);
    const r = validateRoom({ ...base, room_id: 'evil', cool: { x: 1 } });
    expect(r.ok && 'room_id' in r.value).toBe(false);
  });

  it('具体的なマップを検証する', () => {
    const map = { name: 'm', turnMax: 10, width: 5, height: 5, rows: ['.....', '.....', '.....', '.....', '.....'], cool: { x: 0, y: 0 }, hot: { x: 4, y: 4 } };
    expect(validateRoom({ name: 'm', map }).ok).toBe(true);
    expect(validateRoom({ name: 'm', map: { ...map, hot: { x: 0, y: 0 } } }).ok).toBe(false);
    expect(validateRoom({ name: 'm', map: { ...map, rows: ['.....'] } }).ok).toBe(false);
    expect(validateRoom({ name: 'm', map: { ...map, cool: { x: 9, y: 0 } } }).ok).toBe(false);
    expect(validateRoom({ name: 'm', map: { ...map, legend: { x: 'cool' } } }).ok).toBe(false);
  });
});
