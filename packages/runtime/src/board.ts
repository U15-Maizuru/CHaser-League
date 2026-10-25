// ゲームの状態を、画面の盤面の部品が受け取る形 (BoardUpdate) にする

import { toLegacyMap, type GameState } from '@blockly-chaser/engine';
import type { BoardUpdate } from './types.js';

/** 盤面・得点・残りのターン (と、あれば、いまの行動の効果) */
export function boardOf(s: GameState, effect?: BoardUpdate['effect']): BoardUpdate {
  return {
    mapData: toLegacyMap(s),
    coolScore: s.players.cool.score,
    hotScore: s.players.hot.score,
    turnsLeft: s.turnsLeft,
    ...(effect ? { effect } : {}),
  };
}
