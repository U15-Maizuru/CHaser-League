/// <reference path="./js-interpreter.d.ts" />
// Blockly が生成した JavaScript を JS-Interpreter で1手ずつ実行する (旧版 encode_core.js の ObjInterpreter 相当)。
// 生成コードは get_ready() / move_player("top") のように同期で書かれているが、通信待ちはここで非同期関数として吸収する。
// JS-Interpreter を使うのは、停止・ブロックの強調・1ステップ実行・無限ループの打ち切りが確実にできるため。

import Interpreter from 'js-interpreter';
import type { Direction } from '@blockly-chaser/engine';
import { GameEnded, type EndReason, type GameApi, type RunnerHooks } from './types.js';

export interface RunnerOptions {
  /** true なら1ステップごとに少し待つ (低速モード)。強調表示を目で追える */
  stepMode?: boolean;
  /** 実行ステップ間の待ち時間 (ms) */
  tickMs?: number;
  /** 1回の実行で進める最大ステップ数。無限ループでも画面と停止ボタンが固まらないよう、区切って制御を返す */
  stepsPerTick?: number;
}

interface InterpreterLike {
  step(): boolean;
  setProperty(scope: unknown, name: string, value: unknown): void;
  createNativeFunction(fn: (...args: any[]) => unknown): unknown;
  createAsyncFunction(fn: (...args: any[]) => void): unknown;
}

const DIRECTIONS = new Set(['top', 'bottom', 'left', 'right']);

export class ProgramRunner {
  private interp: InterpreterLike | null = null;
  private timer: ReturnType<typeof setTimeout> | null = null;
  private stopped = false;
  private resolveEnd!: (reason: EndReason) => void;
  /** 実行が終わったとき (完了・停止・エラー) に解決する */
  readonly finished: Promise<EndReason>;

  constructor(
    private readonly code: string,
    private readonly api: GameApi,
    private readonly hooks: RunnerHooks,
    private readonly opt: RunnerOptions = {},
  ) {
    this.finished = new Promise((resolve) => {
      this.resolveEnd = resolve;
    });
  }

  start(): void {
    try {
      this.interp = new (Interpreter as unknown as new (code: string, init: (i: InterpreterLike, scope: unknown) => void) => InterpreterLike)(
        this.code,
        (i, scope) => this.bindApi(i, scope),
      );
    } catch (e) {
      this.hooks.print(`<< Error ${(e as Error).message} >>`);
      this.end('error');
      return;
    }
    this.tick();
  }

  /** 実行を止める。待機中の通信も打ち切る */
  stop(): void {
    if (this.interp === null) return;
    this.stopped = true;
    this.end('stopped');
  }

  private tick = (): void => {
    if (this.interp === null) return;
    this.timer = null;
    try {
      let more = true;
      const budget = this.opt.stepMode ? 1 : (this.opt.stepsPerTick ?? 5000);
      for (let i = 0; i < budget && more && this.interp; i++) more = this.interp.step();
      if (more) {
        this.timer = setTimeout(this.tick, this.opt.tickMs ?? 10);
      } else {
        this.end('complete');
      }
    } catch (e) {
      if (this.stopped) return;
      this.hooks.print(`\n<< Error ${e instanceof Error ? e.message : String(e)} >>`);
      this.end('error');
    }
  };

  private end(reason: EndReason): void {
    if (this.timer !== null) clearTimeout(this.timer);
    this.timer = null;
    this.interp = null;
    this.hooks.highlight?.(null);
    this.api.leave();
    if (reason === 'complete') this.hooks.print('\n\n<< Program complete >>');
    if (reason === 'stopped') this.hooks.print('\n\n<< Stop Program >>');
    this.resolveEnd(reason);
  }

  private bindApi(i: InterpreterLike, scope: unknown): void {
    const native = (name: string, fn: (...args: any[]) => unknown): void =>
      i.setProperty(scope, name, i.createNativeFunction(fn));

    // 非同期関数: 最後の引数が完了を知らせるコールバック。待っている間に停止されたら何もしない。
    // JS-Interpreter は関数の宣言上の引数の数 (fn.length) で呼び出しを組み立てるので、残余引数 (...args) は使えない
    const finish = (p: Promise<unknown>, callback: (v?: unknown) => void): void => {
      p.then(
        (v) => {
          if (!this.stopped) callback(v);
        },
        (e) => {
          if (this.stopped) return;
          if (e instanceof GameEnded) {
            // 勝敗が決まった等。エラーではなく、ここでプログラムを終える
            this.end('complete');
          } else {
            this.hooks.print(`\n<< Error ${e instanceof Error ? e.message : String(e)} >>`);
            this.end('error');
          }
        },
      );
    };
    const async0 = (name: string, fn: () => Promise<unknown>): void =>
      i.setProperty(scope, name, i.createAsyncFunction((callback: (v?: unknown) => void) => finish(fn(), callback)));
    const async1 = (name: string, fn: (a: unknown) => Promise<unknown>): void =>
      i.setProperty(scope, name, i.createAsyncFunction((a: unknown, callback: (v?: unknown) => void) => finish(fn(a), callback)));

    const dir = (v: unknown): Direction => {
      const s = v === undefined || v === null ? '' : String(v);
      if (!DIRECTIONS.has(s)) throw new Error(`方向が正しくありません: ${s}`);
      return s as Direction;
    };

    // 周辺情報の変数は、get_ready / look / search をする前から読めるように、全部 0 で始める (旧版と同じ)
    for (const name of ['map_info', 'look_info', 'search_info']) i.setProperty(scope, name, '000000000');

    native('alert', (text: unknown) => {
      this.hooks.print(String(text));
    });
    native('highlightBlock', (id: unknown) => {
      this.hooks.highlight?.(id ? String(id) : '');
    });
    native('valueNum', (text: unknown) => +(text ? String(text) : ''));
    native('join', (id: unknown, name: unknown) => {
      this.api.join(id ? String(id) : '', name ? String(name) : '');
    });
    async1('prompt', async (text: unknown) => (this.hooks.prompt ? this.hooks.prompt(text ? String(text) : '') : ''));
    async1('wait', (seconds: unknown) => new Promise((r) => setTimeout(r, Math.max(0, Number(seconds) || 0) * 1000)));
    async0('get_ready', () => this.api.getReady());
    async1('move_player', (d: unknown) => this.api.walk(dir(d)));
    async1('put_wall', (d: unknown) => this.api.put(dir(d)));
    async1('look', (d: unknown) => this.api.look(dir(d)));
    async1('search', (d: unknown) => this.api.search(dir(d)));
  }
}
