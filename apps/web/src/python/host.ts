// Pyodide (ブラウザの中の Python) を Web Worker で動かすための窓口。
// 初期化に時間がかかるので、使い回す。止めたとき・時間切れのときだけ作り直す。

import type { PyHost, PythonMode, PythonSources } from '@blockly-chaser/runtime';
import { keepOffline } from '../offline';
import transformer from '@py/transformer.py?raw';
import hostCode from '@py/host.py?raw';
import netLib from '@py/pyCHaser.net.py?raw';
import tutorialLib from '@py/pyCHaser.tutorial.py?raw';

export function pythonSources(mode: PythonMode): PythonSources {
  return { transformer, host: hostCode, lib: mode === 'net' ? netLib : tutorialLib };
}

const WORKER_URL = '/pyodide/worker.js';

class PyError extends Error {
  constructor(
    readonly code: string,
    message: string,
  ) {
    super(message);
  }
}

type Sink = (text: string) => void;
let sink: Sink = () => {};

/** Python の print() の出力先を切り替える (いま動かしている画面のコンソール) */
export function setPythonConsole(fn: Sink | null): void {
  sink = fn ?? (() => {});
}

export class PyodideHost implements PyHost {
  private worker: Worker;
  private seq = 0;
  private pending = new Map<number, { resolve: (v: any) => void; reject: (e: Error) => void; timer?: ReturnType<typeof setTimeout> }>();
  alive = true;
  /** 初期化 (Pyodide の読み込み) が終わったら解決する */
  readonly ready: Promise<void>;

  constructor() {
    this.worker = new Worker(WORKER_URL);
    this.worker.onmessage = (event: MessageEvent) => {
      const d = event.data as { type?: string; text?: string; id?: number; ok?: boolean; result?: unknown; error?: string } | null;
      if (!d || typeof d !== 'object') return;
      if (d.type === 'console') {
        sink(String(d.text));
        return;
      }
      if (typeof d.id === 'number') {
        const p = this.pending.get(d.id);
        if (!p) return;
        this.pending.delete(d.id);
        clearTimeout(p.timer);
        if (d.ok) p.resolve(d.result);
        else p.reject(new PyError('python', String(d.error)));
      }
    };
    this.worker.onerror = () => this.kill('worker-error');
    // はじめて使うときは、ここで実行環境 (約 14MB) を読み込む。遅い回線でも終わるよう、長めに待つ
    this.ready = this.send('init', {}, 180_000).then(() => keepOffline('/pyodide/'));
    // 読み込みに失敗しても、使う側が呼び出すまで未処理の拒否にしない
    this.ready.catch(() => undefined);
  }

  call<T = unknown>(cmd: 'load' | 'newTurn' | 'step', payload: Record<string, unknown>, timeoutMs?: number): Promise<T> {
    return this.ready.then(() => this.send(cmd, payload, timeoutMs) as Promise<T>);
  }

  terminate(): void {
    this.kill('terminated');
  }

  private send(cmd: string, payload: Record<string, unknown>, timeoutMs?: number): Promise<unknown> {
    if (!this.alive) return Promise.reject(new PyError('terminated', 'worker terminated'));
    return new Promise((resolve, reject) => {
      const id = ++this.seq;
      const entry: { resolve: (v: any) => void; reject: (e: Error) => void; timer?: ReturnType<typeof setTimeout> } = { resolve, reject };
      if (timeoutMs) entry.timer = setTimeout(() => this.kill('timeout'), timeoutMs);
      this.pending.set(id, entry);
      this.worker.postMessage({ id, cmd, payload });
    });
  }

  private kill(code: string): void {
    if (!this.alive) return;
    this.alive = false;
    this.worker.terminate();
    for (const [, p] of this.pending) {
      clearTimeout(p.timer);
      p.reject(new PyError(code, 'worker terminated'));
    }
    this.pending.clear();
    if (current === this) current = null;
  }
}

let current: PyodideHost | null = null;

/** いま使える Python の実行環境。止められていたら作り直す */
export function getPythonHost(): PyodideHost {
  if (!current || !current.alive) current = new PyodideHost();
  return current;
}

/** ページを開いたときに先に初期化を始めておき、実行ボタンを押してから待たなくて済むようにする */
export function warmUpPython(): void {
  getPythonHost();
}
