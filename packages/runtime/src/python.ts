// Python で書いたプログラムを動かす。
// 生徒のコードは Python 側で「行動のたびに命令コードを yield するジェネレータ」に変換される (pylib/py/host.py)。
// ここでは、そのジェネレータを1歩ずつ進め、命令コードを GameApi の呼び出しに対応づけ、結果を送り返す。
// Python の実行そのもの (Pyodide) は PyHost の向こう側にあり、ブラウザでは Web Worker、テストでは CPython。

import type { Direction } from '@blockly-chaser/engine';
import { GameEnded, type EndReason, type GameApi } from './types.js';

/** Python の実行環境。呼び出しは1つずつ順番に行う */
export interface PyHost {
  /** timeoutMs を超えたら、環境ごと止めて 'timeout' で失敗する */
  call<T = unknown>(cmd: 'load' | 'newTurn' | 'step', payload: Record<string, unknown>, timeoutMs?: number): Promise<T>;
  terminate(): void;
}

export type PythonMode = 'net' | 'tutorial';

export interface PythonSources {
  /** transformer.py の中身 */
  transformer: string;
  /** host.py の中身 */
  host: string;
  /** モードに合う pyCHaser のライブラリ (net は pyCHaser.net.py、tutorial は pyCHaser.tutorial.py) */
  lib: string;
}

export interface PythonProgramOptions {
  code: string;
  mode: PythonMode;
  api: GameApi;
  host: PyHost;
  sources: PythonSources;
  /** net: 参加する部屋とプレイヤー名。最初の行動の前に api.join を呼ぶ */
  join?: { roomId: string; name: string };
  /** tutorial: 最初から map_info に入れておく周辺情報 (9桁の数字列) */
  initialView?: string;
  print(text: string): void;
  /** 1回の呼び出し (読み込み・1歩の実行) に許す時間 (ms)。サーバーの1手番の制限に合わせる */
  callTimeoutMs?: number;
}

const DIRS: Record<string, Direction> = { r: 'right', u: 'top', l: 'left', d: 'bottom' };

type StepResult = [done: false, code: string] | [done: true, payload: { continue?: boolean; finished?: boolean; error?: string }];

export class PythonProgram {
  private stopped = false;
  private ended = false;
  private resolveEnd!: (r: EndReason) => void;
  readonly finished: Promise<EndReason>;

  constructor(private readonly opt: PythonProgramOptions) {
    this.finished = new Promise((resolve) => {
      this.resolveEnd = resolve;
    });
  }

  start(): void {
    void this.run().catch((e) => {
      if (!this.stopped) this.fail(e);
    });
  }

  stop(): void {
    if (this.ended) return;
    this.stopped = true;
    this.opt.host.terminate();
    this.end('stopped');
  }

  // ---- 内部 ----

  private end(reason: EndReason): void {
    if (this.ended) return;
    this.ended = true;
    this.opt.api.leave();
    if (reason === 'complete') this.opt.print('\n<< Program complete >>');
    if (reason === 'stopped') this.opt.print('\n<< Stop Program >>');
    this.resolveEnd(reason);
  }

  private fail(e: unknown): void {
    const code = (e as { code?: string })?.code;
    this.opt.print(code === 'timeout' ? '実行に時間がかかりすぎたため停止しました' : `エラー: ${e instanceof Error ? e.message : String(e)}`);
    this.opt.host.terminate();
    this.end('error');
  }

  private get timeout(): number {
    return this.opt.callTimeoutMs ?? 10_000;
  }

  private async run(): Promise<void> {
    const { host, sources, mode } = this.opt;
    const loaded = await host.call<{ ok: boolean; message?: string }>(
      'load',
      {
        mode,
        code: this.opt.code,
        lib: sources.lib,
        transformer: sources.transformer,
        hostCode: sources.host,
        initialMapInfo: this.opt.initialView ? [...this.opt.initialView].map(Number) : null,
      },
      this.timeout,
    );
    if (this.stopped) return;
    if (!loaded.ok) {
      this.opt.print(loaded.message ?? 'プログラムを読み込めませんでした');
      this.end('error');
      return;
    }

    if (this.opt.join) this.opt.api.join(this.opt.join.roomId, this.opt.join.name);

    // net は while True の1周ぶんを1ターンとして繰り返す。tutorial は全体を1回だけ動かす
    for (;;) {
      await host.call('newTurn', {}, this.timeout);
      let value: number[] | null = null;
      for (;;) {
        if (this.stopped) return;
        const r = await host.call<StepResult>('step', { value }, this.timeout);
        if (this.stopped) return;
        if (!r[0]) {
          try {
            value = await this.perform(r[1]);
          } catch (e) {
            if (e instanceof GameEnded) {
              // 勝敗が決まった等。エラーではなく、ここで終える
              this.end('complete');
              return;
            }
            throw e;
          }
          continue;
        }
        const payload = r[1];
        if (payload.error) {
          this.opt.print(payload.error);
          this.end('error');
          return;
        }
        if (payload.finished || payload.continue === false) {
          this.end('complete');
          return;
        }
        break; // continue === true: 次のターンへ
      }
    }
  }

  /** 命令コードを GameApi の呼び出しにして、結果の周辺情報 (9個の数字) を返す */
  private async perform(code: string): Promise<number[]> {
    const { api } = this.opt;
    let view: string;
    if (code === 'gr') {
      view = await api.getReady();
    } else {
      const dir = DIRS[code[1] ?? ''];
      if (!dir) throw new Error(`知らない命令です: ${code}`);
      switch (code[0]) {
        case 'w':
          view = await api.walk(dir);
          break;
        case 'p':
          view = await api.put(dir);
          break;
        case 'l':
          view = await api.look(dir);
          break;
        case 's':
          view = await api.search(dir);
          break;
        default:
          throw new Error(`知らない命令です: ${code}`);
      }
    }
    return [...view].map(Number);
  }
}
