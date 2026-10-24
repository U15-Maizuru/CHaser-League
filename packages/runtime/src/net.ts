// サーバーに socket.io でつなぐ GameApi。旧版 encode_core.js の join / get_ready / move_player などに相当する。
// サーバーは手番でないときに「中身のない応答」を返す(または何も返さない)ので、答えが来るまで一定間隔で聞き直す。

import type { Socket } from 'socket.io-client';
import type { Direction } from '@blockly-chaser/engine';
import { EVENTS, type GameResult, type UpdateBoard } from '@blockly-chaser/protocol';
import { GameEnded, type BoardUpdate, type GameApi, type GameEvents } from './types.js';

export interface NetOptions {
  /** 聞き直す間隔 (ms) */
  pollMs?: number;
}

interface Pending {
  reject: (e: Error) => void;
  cleanup: () => void;
}

const toBoard = (u: UpdateBoard | Omit<UpdateBoard, 'effect'>): BoardUpdate => ({
  mapData: u.map_data,
  coolScore: u.cool_score,
  hotScore: u.hot_score,
  turnsLeft: u.turn,
  ...('effect' in u && u.effect ? { effect: u.effect } : {}),
});

export class NetGameApi implements GameApi {
  private joined = false;
  private ended = false;
  private pending = new Set<Pending>();
  private readonly pollMs: number;
  private readonly offs: (() => void)[] = [];

  constructor(
    private readonly socket: Socket,
    private readonly events: GameEvents = {},
    opt: NetOptions = {},
  ) {
    this.pollMs = opt.pollMs ?? 100;
    const on = <T>(event: string, handler: (arg: T) => void): void => {
      socket.on(event, handler as (...args: any[]) => void);
      this.offs.push(() => socket.off(event, handler as (...args: any[]) => void));
    };
    on(EVENTS.JOINED_ROOM, (m: { x_size: number; y_size: number; cool_name: string; hot_name: string }) =>
      this.events.joined?.({ width: m.x_size, height: m.y_size, coolName: m.cool_name, hotName: m.hot_name }),
    );
    on(EVENTS.NEW_BOARD, (m: Omit<UpdateBoard, 'effect'>) => this.events.board?.(toBoard(m), true));
    on(EVENTS.UPDATE_BOARD, (m: UpdateBoard) => this.events.board?.(toBoard(m), false));
    on(EVENTS.GAME_RESULT, (r: GameResult) => {
      this.ended = true;
      this.events.result?.(r);
      this.failPending(new GameEnded());
    });
    on(EVENTS.ERROR, (message: string) => this.events.error?.(message));
  }

  join(roomId: string, name: string): void {
    this.joined = true;
    this.socket.emit(EVENTS.PLAYER_JOIN, { room_id: roomId, name });
  }

  getReady(): Promise<string> {
    return this.ask(() => this.socket.emit(EVENTS.GET_READY), EVENTS.GET_READY_REC);
  }
  walk(dir: Direction): Promise<string> {
    return this.ask(() => this.socket.emit(EVENTS.MOVE_PLAYER, dir), EVENTS.MOVE_REC);
  }
  put(dir: Direction): Promise<string> {
    return this.ask(() => this.socket.emit(EVENTS.PUT_WALL, dir), EVENTS.PUT_REC);
  }
  look(dir: Direction): Promise<string> {
    return this.ask(() => this.socket.emit(EVENTS.LOOK, dir), EVENTS.LOOK_REC);
  }
  search(dir: Direction): Promise<string> {
    return this.ask(() => this.socket.emit(EVENTS.SEARCH, dir), EVENTS.SEARCH_REC);
  }

  leave(): void {
    if (this.joined && !this.ended) this.socket.emit(EVENTS.LEAVE_ROOM);
    this.joined = false;
    this.failPending(new GameEnded());
  }

  /** イベントの購読を外す (画面を閉じるとき) */
  dispose(): void {
    this.failPending(new GameEnded());
    for (const off of this.offs) off();
    this.offs.length = 0;
  }

  private failPending(e: Error): void {
    for (const p of [...this.pending]) {
      p.cleanup();
      p.reject(e);
    }
    this.pending.clear();
  }

  /** 答え(rec_data)が来るまで、一定間隔で同じ要求を送り直す */
  private ask(send: () => void, recEvent: string): Promise<string> {
    if (this.ended) return Promise.reject(new GameEnded());
    return new Promise<string>((resolve, reject) => {
      let timer: ReturnType<typeof setTimeout> | undefined;
      const onRec = (r: { rec_data?: number[] }): void => {
        if (!Array.isArray(r?.rec_data)) return;
        cleanup();
        this.pending.delete(entry);
        resolve(r.rec_data.join(''));
      };
      const cleanup = (): void => {
        clearTimeout(timer);
        this.socket.off(recEvent, onRec);
      };
      const entry: Pending = { reject, cleanup };
      this.pending.add(entry);
      this.socket.on(recEvent, onRec);
      const attempt = (): void => {
        send();
        timer = setTimeout(attempt, this.pollMs);
      };
      attempt();
    });
  }
}
