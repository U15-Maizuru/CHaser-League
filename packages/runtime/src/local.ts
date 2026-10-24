// ブラウザ内で @blockly-chaser/engine を動かして、CPU と対戦する GameApi。チュートリアルや練習(オフライン)で使う。
// サーバーと同じ規則・同じ CPU (@blockly-chaser/cpu) を使うので、オンラインの対戦と挙動がそろう。

import { createCpuPlayer } from '@blockly-chaser/cpu';
import type { CpuPlayer, CpuSpec } from '@blockly-chaser/cpu';
import {
  getReady,
  look,
  put,
  REASON_TEXT,
  search,
  toLegacyMap,
  walk,
  type ActionOutcome,
  type Direction,
  type GameState,
  type Side,
} from '@blockly-chaser/engine';
import { GameEnded, type BoardUpdate, type GameApi, type GameEvents } from './types.js';

export interface LocalGameOptions {
  state: GameState;
  /** プログラムを動かす側 (既定は cool で、先手) */
  me?: Side;
  /** 相手の CPU。null なら何もしない相手 (上を見るだけ) */
  opponent?: CpuSpec | null;
  /** CPU が手を指すまでの待ち (ms)。画面で動きを追えるようにする */
  cpuDelayMs?: number;
  events?: GameEvents;
  random?: () => number;
}

type Kind = 'walk' | 'put' | 'look' | 'search';
const APPLY: Record<Kind, (s: GameState, side: Side, dir: Direction) => ActionOutcome> = { walk, put, look, search };

const NOT_READY = '先に「自分のターンを待つ」ブロックを使ってください';

export class LocalGame implements GameApi {
  state: GameState;
  private turn: Side = 'cool';
  private readied = false;
  private ended = false;
  private waiters: { resolve: () => void; reject: (e: Error) => void }[] = [];
  private cpu: CpuPlayer;
  private timer: ReturnType<typeof setTimeout> | undefined;
  private readonly me: Side;
  private readonly foe: Side;

  constructor(private readonly opt: LocalGameOptions) {
    this.state = opt.state;
    this.me = opt.me ?? 'cool';
    this.foe = this.me === 'cool' ? 'hot' : 'cool';
    this.cpu = createCpuPlayer(opt.opponent ?? { kind: 'idle' }, opt.random);
  }

  get finished(): boolean {
    return this.ended;
  }

  /** 対戦を始める。盤面を配り、相手が先手なら CPU から動かす */
  start(): void {
    this.emitBoard(true);
    if (this.turn === this.foe) this.scheduleCpu();
  }

  // ---- GameApi ----

  join(): void {
    // ローカルでは参加の手続きは要らない
  }

  async getReady(): Promise<string> {
    await this.waitForMyTurn();
    this.readied = true;
    return getReady(this.state, this.me).join('');
  }

  walk(dir: Direction): Promise<string> {
    return this.act('walk', dir);
  }
  put(dir: Direction): Promise<string> {
    return this.act('put', dir);
  }
  look(dir: Direction): Promise<string> {
    return this.act('look', dir);
  }
  search(dir: Direction): Promise<string> {
    return this.act('search', dir);
  }

  leave(): void {
    clearTimeout(this.timer);
    this.ended = true;
    this.flushWaiters(new GameEnded());
  }

  // ---- 内部 ----

  private waitForMyTurn(): Promise<void> {
    if (this.ended) return Promise.reject(new GameEnded());
    if (this.turn === this.me) return Promise.resolve();
    return new Promise((resolve, reject) => this.waiters.push({ resolve, reject }));
  }

  private flushWaiters(error?: Error): void {
    const list = this.waiters;
    this.waiters = [];
    for (const w of list) error ? w.reject(error) : w.resolve();
  }

  private async act(kind: Kind, dir: Direction): Promise<string> {
    if (this.ended) throw new GameEnded();
    if (this.turn !== this.me || !this.readied) throw new Error(NOT_READY);
    this.readied = false;
    const out = this.apply(kind, this.me, dir);
    return out.seen.join('');
  }

  /** 1手指して、盤面を配り、決着か手番交代を処理する */
  private apply(kind: Kind, side: Side, dir: Direction): ActionOutcome {
    const out = APPLY[kind](this.state, side, dir);
    this.state = out.state;
    const effect = kind === 'look' ? { t: 'l' as const, p: side, d: dir } : kind === 'search' ? { t: 's' as const, p: side, d: dir } : { t: 'r' as const, p: side };
    this.emitBoard(false, effect);

    if (out.verdict) {
      this.ended = true;
      clearTimeout(this.timer);
      this.opt.events?.result?.({ winner: out.verdict.winner, info: REASON_TEXT[out.verdict.reason] });
      this.flushWaiters(new GameEnded());
      return out;
    }
    this.turn = side === 'cool' ? 'hot' : 'cool';
    if (this.turn === this.foe) this.scheduleCpu();
    else this.flushWaiters();
    return out;
  }

  private scheduleCpu(): void {
    this.timer = setTimeout(() => {
      if (this.ended) return;
      const view = getReady(this.state, this.foe);
      const move = this.cpu.decide(view);
      const out = this.apply(move.kind, this.foe, move.dir);
      if (move.kind === 'look') move.onResult?.(out.seen);
    }, this.opt.cpuDelayMs ?? 200);
  }

  private emitBoard(isNew: boolean, effect?: BoardUpdate['effect']): void {
    const s = this.state;
    this.opt.events?.board?.(
      {
        mapData: toLegacyMap(s),
        coolScore: s.players.cool.score,
        hotScore: s.players.hot.score,
        turnsLeft: s.turnsLeft,
        ...(effect ? { effect } : {}),
      },
      isNew,
    );
  }
}
