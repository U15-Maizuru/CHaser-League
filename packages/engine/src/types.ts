// ゲーム規則で使う型。旧版 chaser/server.js の規則を正として移植している。

export type Side = 'cool' | 'hot';
export type Direction = 'top' | 'bottom' | 'left' | 'right';

/** グリッド上のマス種別。プレイヤーはグリッドに埋め込まず座標で別管理する */
export const Terrain = { Floor: 0, Block: 2, Item: 3 } as const;
export type TerrainCode = (typeof Terrain)[keyof typeof Terrain];

/** プレイヤーに返す周辺情報の値 (0=空き, 1=敵, 2=ブロック/範囲外, 3=アイテム) */
export const Seen = { Floor: 0, Enemy: 1, Block: 2, Item: 3 } as const;
export type SeenCode = (typeof Seen)[keyof typeof Seen];

export interface Player {
  x: number;
  y: number;
  score: number;
  /** 範囲外へ歩いて盤面から落ちたとき true (旧版ではブロック衝突と同じ負け) */
  fell: boolean;
}

export interface GameState {
  width: number;
  height: number;
  /** grid[y][x] */
  grid: TerrainCode[][];
  players: Record<Side, Player>;
  /** 残りターン数。hot の行動のたびに 1 減る (旧版 game_result_check と同じ) */
  turnsLeft: number;
}

export type WinReason = 'score' | 'attack' | 'block' | 'trapped';

export interface Verdict {
  winner: Side | 'draw';
  reason: WinReason;
}

export interface ActionOutcome {
  state: GameState;
  /** プレイヤーに返す周辺情報 */
  seen: SeenCode[];
  /** 勝敗が決まったとき */
  verdict: Verdict | null;
}

/** 決着の理由を表示用の文章にしたもの (旧版の GAME_RESULT の info と同じ) */
export const REASON_TEXT: Record<WinReason, string> = {
  score: 'スコアより',
  attack: 'アタックにより',
  block: 'ブロック衝突により',
  trapped: 'ブロック閉じ込めにより',
};
