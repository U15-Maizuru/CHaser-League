// ランダムマップの生成とプレイヤーの初期配置。
// 旧版は chaser/server.js と tool/server_data_load.js に同じ create_map が2つあったので、ここに1つにまとめた。
// 乱数は引数で差し替えられる (テストで再現するため)。プレイヤーはグリッドに埋め込まず座標で返す。

import type { Pos } from './mapfile.js';
import { Terrain, type TerrainCode } from './types.js';

export interface RandomMapOptions {
  width: number;
  height: number;
  /** ブロックの数 */
  blocks: number;
  /** アイテムの数 */
  items: number;
  /** 点対称にするか */
  symmetric?: boolean;
}

export interface GeneratedMap {
  cells: TerrainCode[][];
  cool: Pos;
  hot: Pos;
}

type Rng = () => number;
type Cand = [number, number];

const emptyCells = (width: number, height: number): TerrainCode[][] =>
  Array.from({ length: height }, () => new Array<TerrainCode>(width).fill(Terrain.Floor));

/** 乱数で1つ取り出して候補から取り除く */
function takeRandom(list: Cand[], rng: Rng): Cand {
  return list.splice(Math.floor(rng() * list.length), 1)[0]!;
}

/**
 * ランダムマップを作る (旧版 create_map の移植)。配置先が足りなければ置けるだけ置いて打ち切る。
 * プレイヤーを置ける場所がない (極端に小さい盤面) 場合は null。
 *
 * 旧版との違い: 点対称の配置でプレイヤーのマスにアイテムやブロックが重なりうる実装だったので、
 * プレイヤーのマスは避けるようにした。
 */
export function generateRandomMap(opt: RandomMapOptions, rng: Rng = Math.random): GeneratedMap | null {
  const { width, height } = opt;
  const symmetric = opt.symmetric === true;
  let items = opt.items;
  let blocks = opt.blocks;
  const cells = emptyCells(width, height);

  const tx = Math.floor((width - 1) / 2);
  const ty = Math.floor((height - 1) / 2);
  const hw = Math.floor(width / 2);
  const hh = Math.floor(height / 2);

  // cool の点対称の位置に hot を置く。対称点が盤面内に収まる位置だけを候補にする
  // (偶数サイズでは盤外になる組み合わせがある)
  const mirror = (x: number, y: number): Cand => [tx + (tx - x), ty + (ty - y)];
  const mirrorInside = (x: number, y: number): boolean => {
    const [mx, my] = mirror(x, y);
    return mx >= 0 && mx < width && my >= 0 && my < height;
  };

  let list: Cand[] = [];
  for (let x = 0; x < hw + 1; x++) {
    for (let y = 0; y < height; y++) {
      if (y === hh - 1 && x === hw) break;
      if (x === hw - 1 && y <= hh + 1 && y >= hh - 1) continue;
      if (!mirrorInside(x, y)) continue;
      list.push([x, y]);
    }
  }
  if (list.length === 0) return null;

  const [cx, cy] = takeRandom(list, rng);
  const [hx, hy] = mirror(cx, cy);
  const isPlayer = (x: number, y: number): boolean => (x === cx && y === cy) || (x === hx && y === hy);

  if (symmetric) {
    for (let k = 0; k < 3; k++) list.push([hw - 1, hh - 1 + k]);
    // cool の周囲 3x3 は避ける
    list = list.filter(([x, y]) => !(x >= cx - 1 && x <= cx + 1 && y >= cy - 1 && y <= cy + 1));
    // 点対称は中央に1つ置き、残りを2個1組で置くので、個数の偶奇をそろえる
    if (items % 2 === 0) items = items === 1 ? items + 1 : items - 1;
    if (blocks % 2 === 1) blocks = blocks === 1 ? blocks + 1 : blocks - 1;
    cells[ty]![tx] = Terrain.Item;
    items -= 1;
  } else {
    // 両者の周囲 3x3 以外すべて
    list = [];
    for (let x = 0; x < width; x++) {
      for (let y = 0; y < height; y++) {
        const nearCool = x >= cx - 1 && x <= cx + 1 && y >= cy - 1 && y <= cy + 1;
        const nearHot = x >= hx - 1 && x <= hx + 1 && y >= hy - 1 && y <= hy + 1;
        if (!nearCool && !nearHot) list.push([x, y]);
      }
    }
  }

  const place = (value: TerrainCode, count: number): void => {
    if (symmetric) {
      for (let i = 0; i < count / 2; i++) {
        if (list.length === 0) break;
        const [x, y] = takeRandom(list, rng);
        if (!isPlayer(x, y)) cells[y]![x] = value;
        if (mirrorInside(x, y)) {
          const [mx, my] = mirror(x, y);
          if (!isPlayer(mx, my)) cells[my]![mx] = value;
        }
      }
    } else {
      for (let i = 0; i < count; i++) {
        if (list.length === 0) break;
        const [x, y] = takeRandom(list, rng);
        if (!isPlayer(x, y)) cells[y]![x] = value;
      }
    }
  };

  place(Terrain.Item, items);

  // ブロックは外周と、プレイヤーの縦9マス先を避ける (旧版の条件をそのまま残している)
  list = list.filter(([x, y]) => {
    if (x < 1 || x > width - 2 || y < 1 || y > height - 2) return false;
    if (x === cx && (y === cy + 9 || y === cy - 9)) return false;
    if (x === hx && (y === hy + 9 || y === hy - 9)) return false;
    return true;
  });
  place(Terrain.Block, blocks);

  return { cells, cool: { x: cx, y: cy }, hot: { x: hx, y: hy } };
}

/**
 * 配置済みのマップに、プレイヤーの初期位置だけを乱数で決める (旧版 player_spon の移植)。
 * cool は左半分、hot は右半分の床から選ぶ。点対称のときは cool の対称位置。
 * 旧版は点対称で (幅 - x) としており盤外になりうる不具合があったため、(幅 - 1 - x) に直している。
 */
export function spawnPlayers(
  cells: TerrainCode[][],
  symmetric: boolean,
  rng: Rng = Math.random,
): { cool: Pos; hot: Pos } | null {
  const height = cells.length;
  const width = cells[0]?.length ?? 0;
  const hw = Math.floor(width / 2);
  const hh = Math.floor(height / 2);

  const left: Cand[] = [];
  for (let x = 0; x < hw + 1; x++) {
    for (let y = 0; y < height; y++) {
      if (cells[y]![x] === Terrain.Floor && !(x === hw && y >= hh)) left.push([x, y]);
    }
  }
  if (left.length === 0) return null;
  const [cx, cy] = takeRandom(left, rng);

  if (symmetric) {
    return { cool: { x: cx, y: cy }, hot: { x: width - 1 - cx, y: height - 1 - cy } };
  }
  const right: Cand[] = [];
  for (let x = hw + 1; x < width; x++) {
    for (let y = 0; y < height; y++) {
      if (cells[y]![x] === Terrain.Floor) right.push([x, y]);
    }
  }
  if (right.length === 0) return null;
  const [hx, hy] = takeRandom(right, rng);
  return { cool: { x: cx, y: cy }, hot: { x: hx, y: hy } };
}
