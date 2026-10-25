// サーバーからのゲームの出来事 (参加・盤面・結果・エラー) を GameEvents に流す。
// プログラムを動かさずに盤面を見るだけの画面 (観戦・主催者) でも、プログラムを動かす側でも同じものを使う。

import type { Socket } from 'socket.io-client';
import { EVENTS, type GameResult, type UpdateBoard } from '@blockly-chaser/protocol';
import type { BoardUpdate, GameEvents } from './types.js';

const toBoard = (u: UpdateBoard | Omit<UpdateBoard, 'effect'>): BoardUpdate => ({
  mapData: u.map_data,
  coolScore: u.cool_score,
  hotScore: u.hot_score,
  turnsLeft: u.turn,
  ...('effect' in u && u.effect ? { effect: u.effect } : {}),
});

/** 購読を始める。戻り値の関数で購読をやめる */
export function attachGameFeed(socket: Socket, events: GameEvents): () => void {
  const subs: [string, (...args: any[]) => void][] = [
    [
      EVENTS.JOINED_ROOM,
      (m: { x_size: number; y_size: number; cool_name: string; hot_name: string }) =>
        events.joined?.({ width: m.x_size, height: m.y_size, coolName: m.cool_name, hotName: m.hot_name }),
    ],
    [EVENTS.NEW_BOARD, (m: Omit<UpdateBoard, 'effect'>) => events.board?.(toBoard(m), true)],
    [EVENTS.UPDATE_BOARD, (m: UpdateBoard) => events.board?.(toBoard(m), false)],
    [EVENTS.GAME_RESULT, (r: GameResult) => events.result?.(r)],
    [EVENTS.ERROR, (message: string) => events.error?.(message)],
  ];
  for (const [ev, fn] of subs) socket.on(ev, fn);
  return () => {
    for (const [ev, fn] of subs) socket.off(ev, fn);
  };
}
