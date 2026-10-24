// マップエディタの編集ロジック (旧版 public/javascripts/map_grid_ui.js と map-editor.js の移植)。
// すべて元のマップを書き換えず、新しいマップを返す (画面側で元に戻す機能を作りやすくするため)。

import { generateRandomMap, spawnPlayers } from './mapgen.js';
import { parseMapFile, serializeMapFile, type MapFile, type Pos } from './mapfile.js';
import { Terrain, type GameState, type TerrainCode } from './types.js';
import { MAP_SIZE_MAX, MAP_SIZE_MIN, TURN_MAX, TURN_MIN } from './validate-room.js';

export interface EditorMap {
  width: number;
  height: number;
  turns: number;
  cells: TerrainCode[][];
  cool: Pos | null;
  hot: Pos | null;
}

export type Tool = 'floor' | 'block' | 'item' | 'cool' | 'hot';
/** none: 通常 / mirror: 左右反転 / rotate: 180度回転 (点対称) */
export type Symmetry = 'none' | 'mirror' | 'rotate';

const TOOL_CELL: Record<'floor' | 'block' | 'item', TerrainCode> = {
  floor: Terrain.Floor,
  block: Terrain.Block,
  item: Terrain.Item,
};

const clamp = (v: number, lo: number, hi: number): number => Math.max(lo, Math.min(hi, v));

export function createEmptyMap(width: number, height: number, turns: number): EditorMap {
  const w = clamp(width, MAP_SIZE_MIN, MAP_SIZE_MAX);
  const h = clamp(height, MAP_SIZE_MIN, MAP_SIZE_MAX);
  return {
    width: w,
    height: h,
    turns: clamp(turns, TURN_MIN, TURN_MAX),
    cells: Array.from({ length: h }, () => new Array<TerrainCode>(w).fill(Terrain.Floor)),
    cool: null,
    hot: null,
  };
}

/** 大きさを変える。はみ出た部分は切り捨て、増えた部分は床にする。範囲外に出たプレイヤーは外す */
export function resizeMap(map: EditorMap, width: number, height: number): EditorMap {
  const w = clamp(width, MAP_SIZE_MIN, MAP_SIZE_MAX);
  const h = clamp(height, MAP_SIZE_MIN, MAP_SIZE_MAX);
  const cells = Array.from({ length: h }, (_, y) => Array.from({ length: w }, (_, x) => map.cells[y]?.[x] ?? Terrain.Floor));
  const inside = (p: Pos | null): Pos | null => (p && p.x < w && p.y < h ? p : null);
  return { ...map, width: w, height: h, cells, cool: inside(map.cool), hot: inside(map.hot) };
}

/** 対称のモードに応じた、対になるマス。対称でない、または軸の上で自分自身と同じなら null */
export function mirrorOf(map: EditorMap, x: number, y: number, sym: Symmetry): Pos | null {
  let mx = x;
  let my = y;
  if (sym === 'mirror') mx = map.width - 1 - x;
  else if (sym === 'rotate') {
    mx = map.width - 1 - x;
    my = map.height - 1 - y;
  } else return null;
  return mx === x && my === y ? null : { x: mx, y: my };
}

const same = (a: Pos | null, x: number, y: number): boolean => !!a && a.x === x && a.y === y;

/** 1マスを塗る。対称のモードなら、対のマスも同じように塗る */
export function paint(map: EditorMap, x: number, y: number, tool: Tool, sym: Symmetry = 'none'): EditorMap {
  if (x < 0 || x >= map.width || y < 0 || y >= map.height) return map;
  const next: EditorMap = { ...map, cells: map.cells.map((r) => r.slice()) };
  const targets: Pos[] = [{ x, y }];
  const m = mirrorOf(map, x, y, sym);
  if (m) targets.push(m);

  if (tool === 'cool' || tool === 'hot') {
    // クリックしたマスには選んだ側、対のマスには反対側を置く
    const [mine, theirs] = tool === 'cool' ? (['cool', 'hot'] as const) : (['hot', 'cool'] as const);
    const place = (key: 'cool' | 'hot', p: Pos): void => {
      const other = key === 'cool' ? 'hot' : 'cool';
      // 1マスに COOL と HOT は同時に置けない
      if (same(next[other], p.x, p.y)) next[other] = null;
      next[key] = p;
      // プレイヤーは床の上にしか置けない (サーバーの検証と同じ)
      next.cells[p.y]![p.x] = Terrain.Floor;
    };
    place(mine, targets[0]!);
    if (targets[1]) place(theirs, targets[1]);
    return next;
  }

  const value = TOOL_CELL[tool];
  for (const p of targets) {
    next.cells[p.y]![p.x] = value;
    // ブロックやアイテムを置いたマスにいたプレイヤーは外す
    if (value !== Terrain.Floor) {
      if (same(next.cool, p.x, p.y)) next.cool = null;
      if (same(next.hot, p.x, p.y)) next.hot = null;
    }
  }
  return next;
}

export interface RandomEditorOptions {
  width: number;
  height: number;
  turns: number;
  blocks?: number;
  items?: number;
  /** 点対称にするか (既定は true) */
  symmetric?: boolean;
}

/** 作り直す回数の上限。囲まれたアイテムが出るのは 1000 回に 1 回くらいなので、ふつうは 1 回目で決まる */
const RANDOM_MAP_TRIES = 20;

/**
 * ランダムなマップを作る (旧版のエディタの「ランダムマップ生成」)。置き場所がなければ空のマップ。
 * 旧版の作り方では、まれにアイテムがブロックで囲まれる (エディタが警告を出すマップになる) ので、
 * そのときは作り直す。作り方 (mapgen) は対戦のマップと共通なので、そちらは変えない
 */
export function randomEditorMap(opt: RandomEditorOptions, rng: () => number = Math.random): EditorMap {
  const base = createEmptyMap(opt.width, opt.height, opt.turns);
  let map = base;
  for (let i = 0; i < RANDOM_MAP_TRIES; i++) {
    const g = generateRandomMap({ width: base.width, height: base.height, blocks: opt.blocks ?? 20, items: opt.items ?? 35, symmetric: opt.symmetric !== false }, rng);
    if (!g) return base;
    map = { ...base, cells: g.cells, cool: g.cool, hot: g.hot };
    if (!hasEnclosedItem(map)) break;
  }
  return map;
}

/** COOL からも HOT からも、ブロックを通らずに行けないアイテムがあるか */
function hasEnclosedItem(map: EditorMap): boolean {
  const seen = map.cells.map((row) => row.map(() => false));
  const stack = [map.cool, map.hot].filter((p): p is Pos => p !== null);
  while (stack.length) {
    const p = stack.pop()!;
    if (p.x < 0 || p.y < 0 || p.x >= map.width || p.y >= map.height || seen[p.y]![p.x] || map.cells[p.y]![p.x] === Terrain.Block) continue;
    seen[p.y]![p.x] = true;
    stack.push({ x: p.x + 1, y: p.y }, { x: p.x - 1, y: p.y }, { x: p.x, y: p.y + 1 }, { x: p.x, y: p.y - 1 });
  }
  return map.cells.some((row, y) => row.some((c, x) => c === Terrain.Item && !seen[y]![x]));
}

/** 保存形式 (行文字列グリッド) から編集用のマップにする */
export function editorMapFromFile(file: Partial<MapFile>): EditorMap {
  const p = parseMapFile(file);
  return {
    width: clamp(p.width, MAP_SIZE_MIN, MAP_SIZE_MAX),
    height: clamp(p.height, MAP_SIZE_MIN, MAP_SIZE_MAX),
    turns: clamp(p.turnMax, TURN_MIN, TURN_MAX),
    cells: p.cells,
    cool: p.cool,
    hot: p.hot,
  };
}

export function editorMapToFile(map: EditorMap, name: string): MapFile {
  return serializeMapFile({ name, width: map.width, height: map.height, turnMax: map.turns, cells: map.cells, cool: map.cool, hot: map.hot });
}

/** マップエディタ導入前の古い保存形式かどうか ({ map_data, map_size_x, ... }) */
export function isLegacyMapJson(json: unknown): json is Record<string, unknown> {
  return !!json && typeof json === 'object' && (Array.isArray((json as any).map_data) || Number.isInteger((json as any).map_size_x));
}

/**
 * 古い保存形式を読み込む。セルの数値が今と違う (床=0 ブロック=1 アイテム=2 COOL=3 HOT=4)。
 * map_data が空なら、cool / hot の位置だけを持つ空のマップにする
 */
export function editorMapFromLegacy(json: Record<string, unknown>): EditorMap {
  const num = (v: unknown, d: number): number => (Number.isInteger(v) ? (v as number) : d);
  const base = createEmptyMap(num(json.map_size_x, 15), num(json.map_size_y, 17), num(json.turn, 150));
  const src = json.map_data;
  if (Array.isArray(src) && src.length > 0) {
    const toCell: Record<number, TerrainCode> = { 0: Terrain.Floor, 1: Terrain.Block, 2: Terrain.Item };
    let cool: Pos | null = null;
    let hot: Pos | null = null;
    const cells = base.cells.map((row, y) =>
      row.map((_, x): TerrainCode => {
        const v = (src[y] as number[] | undefined)?.[x];
        if (v === 3) cool = { x, y };
        else if (v === 4) hot = { x, y };
        return (v !== undefined ? toCell[v] : undefined) ?? Terrain.Floor;
      }),
    );
    return { ...base, cells, cool, hot };
  }
  const pos = (p: unknown): Pos | null => {
    const q = p as { x?: number; y?: number } | undefined;
    return q && Number.isInteger(q.x) && Number.isInteger(q.y) && q.x! >= 0 && q.x! < base.width && q.y! >= 0 && q.y! < base.height ? { x: q.x!, y: q.y! } : null;
  };
  return { ...base, cool: pos(json.cool), hot: pos(json.hot) };
}

/**
 * 編集用のマップから、対戦できる状態を作る。cool / hot の位置が決まっていなければ、乱数で決める
 * (旧版の player_spon)。置ける場所がなければ null
 */
export function gameStateFromEditorMap(map: EditorMap, rng: () => number = Math.random): GameState | null {
  let { cool, hot } = map;
  if (!cool || !hot) {
    const p = spawnPlayers(map.cells, false, rng);
    if (!p) return null;
    cool = cool ?? p.cool;
    hot = hot ?? p.hot;
    if (cool.x === hot.x && cool.y === hot.y) hot = p.hot;
  }
  return {
    width: map.width,
    height: map.height,
    grid: map.cells.map((r) => r.slice()),
    turnsLeft: map.turns,
    players: {
      cool: { x: cool.x, y: cool.y, score: 0, fell: false },
      hot: { x: hot.x, y: hot.y, score: 0, fell: false },
    },
  };
}
