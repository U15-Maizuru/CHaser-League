// マップの保存形式 (行文字列グリッドJSON) の読み書き。旧版 public/javascripts/map_format.js の移植。
// 例: { name, turnMax, width, height, legend: {".":"floor","#":"block","*":"item"}, rows: ["..#*", ...], cool: {x,y}, hot: {x,y} }

import { Terrain, type TerrainCode } from './types.js';

export interface Pos {
  x: number;
  y: number;
}

export type LegendType = 'floor' | 'block' | 'item';

export interface MapFile {
  name: string;
  turnMax: number;
  width: number;
  height: number;
  legend?: Record<string, LegendType>;
  rows: string[];
  cool?: Pos;
  hot?: Pos;
}

export interface ParsedMap {
  name: string | undefined;
  width: number;
  height: number;
  turnMax: number;
  cells: TerrainCode[][];
  cool: Pos | null;
  hot: Pos | null;
}

export const DEFAULT_LEGEND: Record<string, LegendType> = { '.': 'floor', '#': 'block', '*': 'item' };

const TYPE_TO_CELL: Record<LegendType, TerrainCode> = {
  floor: Terrain.Floor,
  block: Terrain.Block,
  item: Terrain.Item,
};

const CELL_TO_SYMBOL: Record<number, string> = { 0: '.', 2: '#', 3: '*' };

/** 保存形式 → 内部表現。legend に無い文字や不足した行は床として扱う (旧版と同じ) */
export function parseMapFile(map: Partial<MapFile>): ParsedMap {
  const width = Number.isInteger(map.width) ? map.width! : 15;
  const height = Number.isInteger(map.height) ? map.height! : 17;
  const turnMax = Number.isInteger(map.turnMax) ? map.turnMax! : 150;

  const legend = map.legend ?? DEFAULT_LEGEND;
  const symbolToCell = new Map<string, TerrainCode>();
  for (const [sym, type] of Object.entries(legend)) {
    symbolToCell.set(sym, TYPE_TO_CELL[type] ?? Terrain.Floor);
  }

  const rows = Array.isArray(map.rows) ? map.rows : [];
  const cells: TerrainCode[][] = [];
  for (let y = 0; y < height; y++) {
    const rowStr = rows[y] ?? '';
    const row: TerrainCode[] = [];
    for (let x = 0; x < width; x++) {
      const ch = rowStr[x];
      row.push((ch !== undefined ? symbolToCell.get(ch) : undefined) ?? Terrain.Floor);
    }
    cells.push(row);
  }

  return {
    name: map.name,
    width,
    height,
    turnMax,
    cells,
    cool: map.cool ? { x: map.cool.x, y: map.cool.y } : null,
    hot: map.hot ? { x: map.hot.x, y: map.hot.y } : null,
  };
}

/** 内部表現 → 保存形式 */
export function serializeMapFile(m: Omit<ParsedMap, 'name'> & { name?: string }): MapFile {
  const rows: string[] = [];
  for (let y = 0; y < m.height; y++) {
    let line = '';
    for (let x = 0; x < m.width; x++) line += CELL_TO_SYMBOL[m.cells[y]![x]!] ?? '.';
    rows.push(line);
  }
  const out: MapFile = {
    name: m.name || 'CustomMap',
    turnMax: m.turnMax,
    width: m.width,
    height: m.height,
    legend: DEFAULT_LEGEND,
    rows,
  };
  if (m.cool) out.cool = { x: m.cool.x, y: m.cool.y };
  if (m.hot) out.hot = { x: m.hot.x, y: m.hot.y };
  return out;
}
