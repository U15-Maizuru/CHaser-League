import { Seen, Terrain, type Direction, type GameState, type SeenCode, type Side } from './types.js';

export const opponentOf = (side: Side): Side => (side === 'cool' ? 'hot' : 'cool');

/** 1マスをプレイヤーから見た値に分類する。範囲外はブロック扱い */
export function classifyCell(state: GameState, x: number, y: number, viewer: Side): SeenCode {
  if (x < 0 || x >= state.width || y < 0 || y >= state.height) return Seen.Block;
  const cell = state.grid[y]![x]!;
  // ブロックに埋まったプレイヤーは相手から見えない (旧版 server.js は map_data のブロックが敵を上書きする)
  if (cell === Terrain.Block) return Seen.Block;
  const foe = state.players[opponentOf(viewer)];
  if (!foe.fell && foe.x === x && foe.y === y) return Seen.Enemy;
  if (cell === Terrain.Item) return Seen.Item;
  return Seen.Floor;
}

/** 原点からの相対座標 (行優先: y が外側ループ、x が内側ループ) で走査する */
export function scanCells(
  state: GameState,
  viewer: Side,
  originX: number,
  originY: number,
  xRange: readonly number[],
  yRange: readonly number[],
): SeenCode[] {
  const out: SeenCode[] = [];
  for (const dy of yRange) {
    for (const dx of xRange) {
      out.push(classifyCell(state, originX + dx, originY + dy, viewer));
    }
  }
  return out;
}

const AROUND = [-1, 0, 1] as const;
const LINE = [1, 2, 3, 4, 5, 6, 7, 8, 9] as const;
const LINE_NEG = [-1, -2, -3, -4, -5, -6, -7, -8, -9] as const;

export function scanAround(state: GameState, side: Side): SeenCode[] {
  const p = state.players[side];
  return scanCells(state, side, p.x, p.y, AROUND, AROUND);
}

export function scanLook(state: GameState, side: Side, dir: Direction): SeenCode[] {
  const p = state.players[side];
  switch (dir) {
    case 'top':
      return scanCells(state, side, p.x, p.y, AROUND, [-3, -2, -1]);
    case 'bottom':
      return scanCells(state, side, p.x, p.y, AROUND, [1, 2, 3]);
    case 'left':
      return scanCells(state, side, p.x, p.y, [-3, -2, -1], AROUND);
    case 'right':
      return scanCells(state, side, p.x, p.y, [1, 2, 3], AROUND);
  }
}

export function scanSearch(state: GameState, side: Side, dir: Direction): SeenCode[] {
  const p = state.players[side];
  switch (dir) {
    case 'top':
      return scanCells(state, side, p.x, p.y, [0], LINE_NEG);
    case 'bottom':
      return scanCells(state, side, p.x, p.y, [0], LINE);
    case 'left':
      return scanCells(state, side, p.x, p.y, LINE_NEG, [0]);
    case 'right':
      return scanCells(state, side, p.x, p.y, LINE, [0]);
  }
}

/** look / search が見る範囲を、原点からの相対座標で返す (画面で見える範囲を強調するために使う) */
export function scanRange(kind: 'look' | 'search', dir: Direction): { xs: readonly number[]; ys: readonly number[] } {
  if (kind === 'look') {
    switch (dir) {
      case 'top':
        return { xs: AROUND, ys: [-3, -2, -1] };
      case 'bottom':
        return { xs: AROUND, ys: [1, 2, 3] };
      case 'left':
        return { xs: [-3, -2, -1], ys: AROUND };
      case 'right':
        return { xs: [1, 2, 3], ys: AROUND };
    }
  }
  switch (dir) {
    case 'top':
      return { xs: [0], ys: LINE_NEG };
    case 'bottom':
      return { xs: [0], ys: LINE };
    case 'left':
      return { xs: LINE_NEG, ys: [0] };
    case 'right':
      return { xs: LINE, ys: [0] };
  }
}
