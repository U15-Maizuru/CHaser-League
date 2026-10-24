import { describe, expect, it } from 'vitest';
import { analyzeMap, createEmptyMap, fillRegion, lineCells, paint, paintCells, randomEditorMap, rectCells } from './index.js';

describe('図形', () => {
  it('直線は端から端まで途切れない', () => {
    const cells = lineCells({ x: 0, y: 0 }, { x: 6, y: 3 });
    expect(cells[0]).toEqual({ x: 0, y: 0 });
    expect(cells.at(-1)).toEqual({ x: 6, y: 3 });
    for (let i = 1; i < cells.length; i++) {
      expect(Math.max(Math.abs(cells[i]!.x - cells[i - 1]!.x), Math.abs(cells[i]!.y - cells[i - 1]!.y))).toBe(1);
    }
  });

  it('1マスだけの直線と、向きを逆にした直線', () => {
    expect(lineCells({ x: 2, y: 2 }, { x: 2, y: 2 })).toEqual([{ x: 2, y: 2 }]);
    expect(lineCells({ x: 5, y: 0 }, { x: 0, y: 0 })).toHaveLength(6);
  });

  it('長方形は、ふちだけ・中まで、どちらも作れる (角の指定の順番は関係ない)', () => {
    expect(rectCells({ x: 1, y: 1 }, { x: 4, y: 3 })).toHaveLength(10);
    expect(rectCells({ x: 4, y: 3 }, { x: 1, y: 1 }, true)).toHaveLength(12);
  });

  it('まとめて塗ると、対称のモードでは反対側にも塗られる', () => {
    const m = paintCells(createEmptyMap(8, 8, 50), rectCells({ x: 0, y: 0 }, { x: 2, y: 0 }, true), 'block', 'mirror');
    expect(m.cells[0]).toEqual([2, 2, 2, 0, 0, 2, 2, 2]);
  });
});

describe('塗りつぶし', () => {
  const walled = () => {
    let m = createEmptyMap(7, 7, 50);
    for (let y = 0; y < 7; y++) m = paint(m, 3, y, 'block'); // 縦の壁で2つに分ける
    return m;
  };

  it('つながった同じ地形だけを塗る', () => {
    const f = fillRegion(walled(), 0, 0, 'item');
    expect(f.cells[0]![0]).toBe(3);
    expect(f.cells[6]![2]).toBe(3);
    expect(f.cells[0]![3]).toBe(2); // 壁は変わらない
    expect(f.cells[0]![4]).toBe(0); // 壁の向こうは塗られない
  });

  it('プレイヤーのマスは変えず、同じ地形なら何もしない', () => {
    const m = paint(createEmptyMap(6, 6, 50), 2, 2, 'cool');
    const f = fillRegion(m, 0, 0, 'block');
    expect(f.cells[2]![2]).toBe(0);
    expect(f.cool).toEqual({ x: 2, y: 2 });
    expect(f.cells[0]![0]).toBe(2);
    expect(fillRegion(createEmptyMap(6, 6, 50), 0, 0, 'floor').cells.flat().every((c) => c === 0)).toBe(true);
  });

  it('対称のモードなら、反対側も塗る', () => {
    expect(fillRegion(walled(), 0, 0, 'item', 'mirror').cells[0]![6]).toBe(3);
  });

  it('元のマップを書き換えない', () => {
    const m = walled();
    const before = JSON.stringify(m);
    fillRegion(m, 0, 0, 'item');
    expect(JSON.stringify(m)).toBe(before);
  });
});

describe('マップのチェック', () => {
  it('アイテムが無い・位置が未定、を教える', () => {
    const r = analyzeMap(createEmptyMap(8, 8, 50));
    expect(r.issues.some((i) => i.message.includes('アイテムが ひとつも'))).toBe(true);
    expect(r.issues.some((i) => i.message.includes('いちが きまっていません'))).toBe(true);
  });

  it('ブロックで囲まれて届かないアイテムを数える', () => {
    let m = paint(paint(createEmptyMap(8, 8, 50), 0, 0, 'cool'), 7, 7, 'hot');
    m = paintCells(m, rectCells({ x: 3, y: 3 }, { x: 5, y: 5 }), 'block');
    m = paint(m, 4, 4, 'item');
    const r = analyzeMap(m);
    expect(r.unreachableItems).toBe(1);
    expect(r.issues.some((i) => i.level === 'warn' && i.message.includes('とどかない'))).toBe(true);
  });

  it('COOL と HOT がブロックで分かれていることを教える', () => {
    let m = paint(paint(createEmptyMap(8, 8, 50), 0, 0, 'cool'), 7, 7, 'hot');
    for (let y = 0; y < 8; y++) m = paint(m, 4, y, 'block');
    expect(analyzeMap(m).issues.some((i) => i.message.includes('わかれています'))).toBe(true);
  });

  it('ランダム生成したマップには、警告が出ない', () => {
    for (let i = 0; i < 20; i++) {
      const m = randomEditorMap({ width: 15, height: 17, turns: 100 });
      expect(analyzeMap(m).issues.filter((x) => x.level === 'warn')).toEqual([]);
    }
  });
});
