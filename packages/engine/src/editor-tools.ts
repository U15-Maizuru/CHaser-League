// マップエディタの道具 (直線・長方形・塗りつぶし) と、マップのチェック。
// editor.ts の基本の編集 (paint など) の上に作ってあり、元のマップは書き換えず新しいマップを返す。

import { mirrorOf, paint, type EditorMap, type Symmetry, type Tool } from './editor.js';
import type { Pos } from './mapfile.js';
import { Terrain, type TerrainCode } from './types.js';

const DIRS4: readonly [number, number][] = [
  [0, -1],
  [0, 1],
  [-1, 0],
  [1, 0],
];

const inside = (map: EditorMap, x: number, y: number): boolean => x >= 0 && x < map.width && y >= 0 && y < map.height;
const same = (a: Pos | null, x: number, y: number): boolean => !!a && a.x === x && a.y === y;

/** 2点を結ぶ直線のマス (ななめでも途切れない) */
export function lineCells(a: Pos, b: Pos): Pos[] {
  const out: Pos[] = [];
  const dx = Math.abs(b.x - a.x);
  const dy = Math.abs(b.y - a.y);
  const sx = a.x < b.x ? 1 : -1;
  const sy = a.y < b.y ? 1 : -1;
  let err = dx - dy;
  let x = a.x;
  let y = a.y;
  for (;;) {
    out.push({ x, y });
    if (x === b.x && y === b.y) break;
    const e2 = 2 * err;
    if (e2 > -dy) {
      err -= dy;
      x += sx;
    }
    if (e2 < dx) {
      err += dx;
      y += sy;
    }
  }
  return out;
}

/** 2点を角とする長方形のマス。filled でなければ「ふち」だけ */
export function rectCells(a: Pos, b: Pos, filled = false): Pos[] {
  const x0 = Math.min(a.x, b.x);
  const x1 = Math.max(a.x, b.x);
  const y0 = Math.min(a.y, b.y);
  const y1 = Math.max(a.y, b.y);
  const out: Pos[] = [];
  for (let y = y0; y <= y1; y++) {
    for (let x = x0; x <= x1; x++) {
      if (filled || x === x0 || x === x1 || y === y0 || y === y1) out.push({ x, y });
    }
  }
  return out;
}

/** 複数のマスをまとめて塗る。対称のモードなら、それぞれの対のマスも塗る */
export function paintCells(map: EditorMap, cells: Pos[], tool: Tool, sym: Symmetry = 'none'): EditorMap {
  let next = map;
  for (const c of cells) next = paint(next, c.x, c.y, tool, sym);
  return next;
}

const TERRAIN: Record<'floor' | 'block' | 'item', TerrainCode> = { floor: Terrain.Floor, block: Terrain.Block, item: Terrain.Item };

/**
 * つながった同じ地形のマス (上下左右) を、まとめて塗りつぶす。プレイヤーのいるマスは変えない。
 * 対称のモードなら、対のマスからも同じように塗りつぶす
 */
export function fillRegion(map: EditorMap, x: number, y: number, tool: 'floor' | 'block' | 'item', sym: Symmetry = 'none'): EditorMap {
  if (!inside(map, x, y)) return map;
  const target = TERRAIN[tool];
  const seeds: Pos[] = [{ x, y }];
  const m = mirrorOf(map, x, y, sym);
  if (m) seeds.push(m);

  const cells = map.cells.map((r) => r.slice());
  for (const seed of seeds) {
    const from = cells[seed.y]![seed.x]!;
    if (from === target) continue;
    const visited = Array.from({ length: map.height }, () => new Array<boolean>(map.width).fill(false));
    const stack: Pos[] = [seed];
    while (stack.length) {
      const p = stack.pop()!;
      if (!inside(map, p.x, p.y) || visited[p.y]![p.x] || cells[p.y]![p.x] !== from) continue;
      visited[p.y]![p.x] = true;
      // プレイヤーのいるマスは変えないが、そこを通って先へは広げる
      if (!same(map.cool, p.x, p.y) && !same(map.hot, p.x, p.y)) cells[p.y]![p.x] = target;
      for (const [dx, dy] of DIRS4) stack.push({ x: p.x + dx, y: p.y + dy });
    }
  }
  return { ...map, cells };
}

// ---- マップのチェック ----

export interface MapIssue {
  /** warn: 直したほうがよい / info: 知っておくとよい */
  level: 'warn' | 'info';
  /** 日本語の文。{n} などの穴は vars で埋める (画面側が言語に合わせて訳せるように分けてある) */
  message: string;
  vars?: Record<string, string | number>;
}

export interface MapReport {
  items: number;
  blocks: number;
  /** COOL / HOT のどちらからも行けない (ブロックで囲まれた) アイテムの数 */
  unreachableItems: number;
  issues: MapIssue[];
}

/** あるマスから、ブロックを通らずに行けるマス (ななめには進めない) */
function reachableFrom(map: EditorMap, from: Pos): boolean[][] {
  const seen = Array.from({ length: map.height }, () => new Array<boolean>(map.width).fill(false));
  const stack = [from];
  while (stack.length) {
    const p = stack.pop()!;
    if (!inside(map, p.x, p.y) || seen[p.y]![p.x] || map.cells[p.y]![p.x] === Terrain.Block) continue;
    seen[p.y]![p.x] = true;
    for (const [dx, dy] of DIRS4) stack.push({ x: p.x + dx, y: p.y + dy });
  }
  return seen;
}

/** マップの内容を調べて、気をつけたほうがよいことを知らせる (作れなくなるわけではない) */
export function analyzeMap(map: EditorMap): MapReport {
  const flat = map.cells.flat();
  const items = flat.filter((c) => c === Terrain.Item).length;
  const blocks = flat.filter((c) => c === Terrain.Block).length;
  const issues: MapIssue[] = [];

  if (!map.cool || !map.hot) {
    const who = [!map.cool && 'COOL', !map.hot && 'HOT'].filter(Boolean).join(' と ');
    issues.push({ level: 'info', message: '{who} の位置が決まっていません。対戦のたびにランダムに置かれます。', vars: { who } });
  }
  if (items === 0) issues.push({ level: 'warn', message: 'アイテムが1つもありません。' });

  let unreachable = 0;
  const fromCool = map.cool ? reachableFrom(map, map.cool) : null;
  const fromHot = map.hot ? reachableFrom(map, map.hot) : null;
  if (fromCool || fromHot) {
    for (let y = 0; y < map.height; y++) {
      for (let x = 0; x < map.width; x++) {
        if (map.cells[y]![x] === Terrain.Item && !(fromCool?.[y]![x] || fromHot?.[y]![x])) unreachable++;
      }
    }
    if (unreachable > 0) issues.push({ level: 'warn', message: 'ブロックで囲まれて、届かないアイテムが {n} 個あります。', vars: { n: unreachable } });
  }
  if (map.cool && map.hot && fromCool && !fromCool[map.hot.y]![map.hot.x]) {
    issues.push({ level: 'info', message: 'COOL と HOT がブロックで分かれています（アタックはできません）。' });
  }
  if (blocks > (map.width * map.height) / 2) issues.push({ level: 'info', message: 'ブロックが多くて、動ける場所が少ないです。' });
  return { items, blocks, unreachableItems: unreachable, issues };
}
