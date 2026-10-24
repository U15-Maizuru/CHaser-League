import { describe, expect, it } from 'vitest';
import {
  createEmptyMap,
  editorMapFromFile,
  editorMapToFile,
  paint,
  randomEditorMap,
  resizeMap,
  validateRoom,
} from './index.js';

describe('マップエディタ', () => {
  it('空のマップは範囲内に丸められる', () => {
    const m = createEmptyMap(2, 99, 9999);
    expect([m.width, m.height, m.turns]).toEqual([5, 30, 500]);
  });

  it('塗っても元のマップは変わらない', () => {
    const m = createEmptyMap(7, 7, 50);
    const n = paint(m, 1, 1, 'block');
    expect(m.cells[1]![1]).toBe(0);
    expect(n.cells[1]![1]).toBe(2);
  });

  it('ミラー: 左右対称に塗る。中央の列は1マスだけ', () => {
    const m = paint(createEmptyMap(7, 7, 50), 1, 2, 'item', 'mirror');
    expect(m.cells[2]![1]).toBe(3);
    expect(m.cells[2]![5]).toBe(3);
    const c = paint(createEmptyMap(7, 7, 50), 3, 2, 'block', 'mirror');
    expect(c.cells.flat().filter((v) => v === 2)).toHaveLength(1);
  });

  it('回転対称: 180度回転した位置にも塗る', () => {
    const m = paint(createEmptyMap(7, 7, 50), 1, 2, 'block', 'rotate');
    expect(m.cells[2]![1]).toBe(2);
    expect(m.cells[4]![5]).toBe(2);
  });

  it('プレイヤー: 対称なら COOL を置くと対の位置に HOT が置かれる', () => {
    const m = paint(createEmptyMap(7, 7, 50), 1, 1, 'cool', 'rotate');
    expect(m.cool).toEqual({ x: 1, y: 1 });
    expect(m.hot).toEqual({ x: 5, y: 5 });
  });

  it('同じマスに COOL と HOT は置けない (後から置いた方が残る)', () => {
    let m = paint(createEmptyMap(7, 7, 50), 2, 2, 'cool');
    m = paint(m, 2, 2, 'hot');
    expect(m.hot).toEqual({ x: 2, y: 2 });
    expect(m.cool).toBeNull();
  });

  it('プレイヤーは床の上にだけ置け、ブロックを置くとそのマスのプレイヤーは外れる', () => {
    let m = paint(createEmptyMap(7, 7, 50), 2, 2, 'block');
    m = paint(m, 2, 2, 'cool');
    expect(m.cells[2]![2]).toBe(0);
    expect(m.cool).toEqual({ x: 2, y: 2 });
    m = paint(m, 2, 2, 'item');
    expect(m.cool).toBeNull();
  });

  it('大きさを変えると、はみ出たプレイヤーは外れ、増えた所は床になる', () => {
    let m = paint(createEmptyMap(10, 10, 50), 8, 8, 'cool');
    m = paint(m, 1, 1, 'block');
    const small = resizeMap(m, 6, 6);
    expect(small.cool).toBeNull();
    expect(small.cells[1]![1]).toBe(2);
    const big = resizeMap(small, 9, 9);
    expect(big.cells[8]![8]).toBe(0);
  });

  it('範囲外のマスを塗っても何も起きない', () => {
    const m = createEmptyMap(7, 7, 50);
    expect(paint(m, 9, 9, 'block')).toBe(m);
  });

  it('ランダム生成したマップは、そのままサーバーの検証を通る', () => {
    for (let i = 0; i < 30; i++) {
      const m = randomEditorMap({ width: 15, height: 17, turns: 100 });
      expect(m.cool && m.hot).toBeTruthy();
      const res = validateRoom({ name: 'r', map: editorMapToFile(m, 'r') });
      expect(res.ok, JSON.stringify(res)).toBe(true);
    }
  });

  it('保存形式への変換と読み込みが往復できる', () => {
    let m = createEmptyMap(8, 6, 77);
    m = paint(paint(paint(m, 1, 1, 'block'), 2, 2, 'item'), 3, 3, 'cool');
    const file = editorMapToFile(m, 'テスト');
    expect(file).toMatchObject({ name: 'テスト', turnMax: 77, width: 8, height: 6 });
    expect(editorMapFromFile(file)).toEqual(m);
  });
});

describe('古い保存形式', () => {
  it('数値のマップ (床0 ブロック1 アイテム2 COOL3 HOT4) を読み込める', async () => {
    const { editorMapFromLegacy, isLegacyMapJson } = await import('./index.js');
    const json = { map_size_x: 5, map_size_y: 5, turn: 30, map_data: [[3, 1, 0, 2, 0], [0, 0, 0, 0, 0], [0, 0, 0, 0, 0], [0, 0, 0, 0, 0], [0, 0, 0, 0, 4]] };
    expect(isLegacyMapJson(json)).toBe(true);
    const m = editorMapFromLegacy(json);
    expect(m.cool).toEqual({ x: 0, y: 0 });
    expect(m.hot).toEqual({ x: 4, y: 4 });
    expect(m.cells[0]).toEqual([0, 2, 0, 3, 0]);
    expect(m.turns).toBe(30);
  });

  it('map_data が空なら、位置だけを読む', async () => {
    const { editorMapFromLegacy } = await import('./index.js');
    const m = editorMapFromLegacy({ map_size_x: 7, map_size_y: 7, map_data: [], cool: { x: 1, y: 1 }, hot: { x: 9, y: 9 } });
    expect(m.cool).toEqual({ x: 1, y: 1 });
    expect(m.hot).toBeNull();
  });
});

describe('対戦の状態を作る', () => {
  it('位置が決まっていれば、そのまま使う', async () => {
    const { gameStateFromEditorMap } = await import('./index.js');
    let m = createEmptyMap(8, 8, 40);
    m = paint(paint(m, 1, 1, 'cool'), 6, 6, 'hot');
    const s = gameStateFromEditorMap(m)!;
    expect(s.players.cool).toMatchObject({ x: 1, y: 1 });
    expect(s.players.hot).toMatchObject({ x: 6, y: 6 });
    expect(s.turnsLeft).toBe(40);
  });

  it('決まっていなければ、床の上に乱数で置く。同じマスにはならない', async () => {
    const { gameStateFromEditorMap } = await import('./index.js');
    for (let i = 0; i < 50; i++) {
      const s = gameStateFromEditorMap(paint(createEmptyMap(8, 8, 40), 2, 2, 'cool'))!;
      expect(s.players.cool).toMatchObject({ x: 2, y: 2 });
      expect(s.players.hot.x === 2 && s.players.hot.y === 2).toBe(false);
      expect(s.grid[s.players.hot.y]![s.players.hot.x]).toBe(0);
    }
  });
});
