// サーバーに socket.io でつなぐ GameApi。旧版 encode_core.js の join / get_ready / move_player などに相当する。
// サーバーは手番でないときに「中身のない応答」を返す(または何も返さない)ので、答えが来るまで一定間隔で聞き直す。
// ただし準備 (get_ready) の前の行動は、いくら聞き直してもサーバーが受け付けないので、送らずにエラーで止める。

import type { Socket } from 'socket.io-client';
import type { Direction, Side } from '@blockly-chaser/engine';
import { EVENTS } from '@blockly-chaser/protocol';
import { attachGameFeed } from './feed.js';
import { GameEnded, NOT_READY_MESSAGE, type GameApi, type GameEvents } from './types.js';

export interface NetOptions {
  /** 聞き直す間隔 (ms) */
  pollMs?: number;
  /**
   * マッチ(主催者がルームを確保している対戦)の席に座る。指定すると join() は、プログラムが指定した部屋ではなく
   * この部屋・席に参加する (旧版の PLAYER_JOIN_MATCH)
   */
  match?: { roomId: string; key: string; chara: Side };
}

interface Pending {
  reject: (e: Error) => void;
  cleanup: () => void;
}

export class NetGameApi implements GameApi {
  private joined = false;
  /** get_ready の答えを受け取り、まだ行動していない (このターンに1回だけ行動できる) */
  private readied = false;
  private ended = false;
  private pending = new Set<Pending>();
  private readonly pollMs: number;
  private readonly match: NetOptions["match"];
  private readonly offs: (() => void)[] = [];

  constructor(
    private readonly socket: Socket,
    private readonly events: GameEvents = {},
    opt: NetOptions = {},
  ) {
    this.pollMs = opt.pollMs ?? 100;
    this.match = opt.match;
    this.offs.push(
      attachGameFeed(socket, {
        ...events,
        result: (r) => {
          this.ended = true;
          events.result?.(r);
          this.failPending(new GameEnded());
        },
      }),
    );
  }

  join(roomId: string, name: string): void {
    this.joined = true;
    if (this.match) {
      this.socket.emit(EVENTS.PLAYER_JOIN_MATCH, { room_id: this.match.roomId, name, chara: this.match.chara, key: this.match.key });
    } else {
      this.socket.emit(EVENTS.PLAYER_JOIN, { room_id: roomId, name });
    }
  }

  async getReady(): Promise<string> {
    const view = await this.ask(() => this.socket.emit(EVENTS.GET_READY), EVENTS.GET_READY_REC);
    this.readied = true;
    return view;
  }
  walk(dir: Direction): Promise<string> {
    return this.act(() => this.socket.emit(EVENTS.MOVE_PLAYER, dir), EVENTS.MOVE_REC);
  }
  put(dir: Direction): Promise<string> {
    return this.act(() => this.socket.emit(EVENTS.PUT_WALL, dir), EVENTS.PUT_REC);
  }
  look(dir: Direction): Promise<string> {
    return this.act(() => this.socket.emit(EVENTS.LOOK, dir), EVENTS.LOOK_REC);
  }
  search(dir: Direction): Promise<string> {
    return this.act(() => this.socket.emit(EVENTS.SEARCH, dir), EVENTS.SEARCH_REC);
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

  /** 行動 (1ターンに1回)。準備前なら送らずに止める (送り続けると、答えが来ないまま固まる) */
  private act(send: () => void, recEvent: string): Promise<string> {
    if (this.ended) return Promise.reject(new GameEnded());
    if (!this.readied) return Promise.reject(new Error(NOT_READY_MESSAGE));
    this.readied = false;
    return this.ask(send, recEvent);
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
