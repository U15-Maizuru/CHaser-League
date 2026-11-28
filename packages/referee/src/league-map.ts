// リーグ用のマップ生成。シードが同じなら必ず同じマップになる (対戦の再現と、先手・後手の入れ替えのため)。
// 点対称にして、cool と hot の盤面上の条件をそろえる。マップの作り方そのものは @blockly-chaser/engine の
// generateRandomMap を使う (Blockly CHaser 由来)。

import { generateRandomMap, type ParsedMap } from '@blockly-chaser/engine';

export interface LeagueMapOptions {
  width?: number;
  height?: number;
  blocks?: number;
  items?: number;
  turnMax?: number;
}

/** 同じシードなら同じ列を返す小さな乱数 (mulberry32) */
export function createRng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** 既定は旧版の「ランダムマップ」(15×17、ブロック24、アイテム35、150ターン) と同じ */
export function generateLeagueMap(seed: number, options: LeagueMapOptions = {}): ParsedMap {
  const width = options.width ?? 15;
  const height = options.height ?? 17;
  const generated = generateRandomMap(
    { width, height, blocks: options.blocks ?? 24, items: options.items ?? 35, symmetric: true },
    createRng(seed),
  );
  if (!generated) throw new Error('マップを作れませんでした (盤面が小さすぎます)');
  return {
    name: `league-${seed}`,
    width,
    height,
    turnMax: options.turnMax ?? 150,
    cells: generated.cells,
    cool: generated.cool,
    hot: generated.hot,
  };
}
