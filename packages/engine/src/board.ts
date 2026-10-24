import { Terrain, type GameState, type TerrainCode } from './types.js';

/** 旧版の map_data 上の数値 (cool=4, hot=5, 重なり=45)。表示・通信の互換用 */
export const LEGACY_CELL = { Cool: 4, Hot: 5, Both: 45 } as const;

/** 旧版 map_data からの変換。プレイヤー位置を取り出し、グリッドは床に戻す */
export function fromLegacyMap(mapData: number[][], turns: number): GameState {
  const height = mapData.length;
  const width = mapData[0]?.length ?? 0;
  const pos: { cool?: [number, number]; hot?: [number, number] } = {};
  const grid: TerrainCode[][] = mapData.map((row, y) =>
    row.map((v, x) => {
      if (v === LEGACY_CELL.Cool) pos.cool = [x, y];
      else if (v === LEGACY_CELL.Hot) pos.hot = [x, y];
      else if (v === LEGACY_CELL.Both) {
        pos.cool = [x, y];
        pos.hot = [x, y];
      }
      return v === Terrain.Block ? Terrain.Block : v === Terrain.Item ? Terrain.Item : Terrain.Floor;
    }),
  );
  if (!pos.cool || !pos.hot) throw new Error('cool と hot の初期位置が必要です');
  return {
    width,
    height,
    grid,
    turnsLeft: turns,
    players: {
      cool: { x: pos.cool[0], y: pos.cool[1], score: 0, fell: false },
      hot: { x: pos.hot[0], y: pos.hot[1], score: 0, fell: false },
    },
  };
}

/** 旧版 map_data 形式 (cool=4, hot=5, 重なり=45) へ書き出す。クライアント表示用 */
export function toLegacyMap(state: GameState): number[][] {
  const out: number[][] = state.grid.map((row) => row.slice());
  const { cool, hot } = state.players;
  if (!cool.fell && !hot.fell && cool.x === hot.x && cool.y === hot.y) {
    out[cool.y]![cool.x] = LEGACY_CELL.Both;
  } else {
    if (!cool.fell) out[cool.y]![cool.x] = LEGACY_CELL.Cool;
    if (!hot.fell) out[hot.y]![hot.x] = LEGACY_CELL.Hot;
  }
  return out;
}
