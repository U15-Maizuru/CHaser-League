// 子プロセス (保守プログラム・実行プログラム) を見張る。落ちたら、間をあけて起こし直す。
// Electron に依存しない (起動は Spawner で受け取る) ので、テストできる。

import type { ServiceState, ServiceStatus } from '../shared/ipc.js';

export interface ChildLike {
  stdout: { on(event: 'data', cb: (chunk: Buffer | string) => void): unknown } | null;
  stderr: { on(event: 'data', cb: (chunk: Buffer | string) => void): unknown } | null;
  on(event: 'exit', cb: (code: number | null) => void): unknown;
  on(event: 'error', cb: (error: Error) => void): unknown;
  kill(): boolean;
}

/** スクリプトを、環境変数つきで起動する */
export type Spawner = (script: string, env: Record<string, string>) => ChildLike;

/** 起こし直しの待ち時間 (連続で落ちた回数から)。5 秒から、倍々で、最大 1 分 */
export function restartDelayMs(failures: number): number {
  return Math.min(60_000, 5_000 * 2 ** Math.max(0, failures - 1));
}

const STABLE_AFTER_MS = 5_000; // これだけ生きていたら「動いている」
const RESET_AFTER_MS = 60_000; // これだけ生きていたら、失敗の数え直し

/** 出力の 1 行から、人に見せる理由を引く (見つからなければ null) */
function reasonFrom(lines: string[]): { text: string; retry: boolean } | null {
  const tail = lines.slice(-20);
  if (tail.some((l) => l.includes('[設定]'))) {
    const l = [...tail].reverse().find((x) => x.includes('[設定]'))!;
    return { text: l.replace(/^.*\[設定\]\s*/, '設定: '), retry: false };
  }
  if (tail.some((l) => l.includes('Docker が動いていません'))) {
    return { text: 'Docker が動いていません。Docker Desktop を起動してください', retry: true };
  }
  return null;
}

export interface ServiceOptions {
  spawn: Spawner;
  script: string;
  /** 起動のたびに、そのときの環境変数を作る (設定を変えたあとの起こし直しで、新しい値になるように) */
  env: () => Record<string, string>;
  onStatus: (status: ServiceStatus) => void;
  onLine: (text: string) => void;
  setTimer?: (fn: () => void, ms: number) => unknown;
  clearTimer?: (t: unknown) => void;
  now?: () => number;
}

export class Service {
  private child: ChildLike | null = null;
  private wanted = false;
  private failures = 0;
  private startedAt = 0;
  private recent: string[] = [];
  private timer: unknown = null;
  private stableTimer: unknown = null;
  private waitingStop: (() => void) | null = null;
  private current: ServiceStatus = { state: 'stopped', message: '止まっています' };
  private readonly setTimer: (fn: () => void, ms: number) => unknown;
  private readonly clearTimer: (t: unknown) => void;
  private readonly now: () => number;

  constructor(private readonly opts: ServiceOptions) {
    this.setTimer = opts.setTimer ?? ((fn, ms) => setTimeout(fn, ms));
    this.clearTimer = opts.clearTimer ?? ((t) => clearTimeout(t as ReturnType<typeof setTimeout>));
    this.now = opts.now ?? Date.now;
  }

  get status(): ServiceStatus {
    return this.current;
  }

  private set(state: ServiceState, message: string): void {
    this.current = { state, message };
    this.opts.onStatus(this.current);
  }

  /** 動かす (すでに動いていれば、何もしない) */
  start(): void {
    if (this.wanted) return;
    this.wanted = true;
    this.failures = 0;
    this.launch();
  }

  /** 止める。子プロセスが終わるまで待つ (最大 5 秒。それでも終わらなければ、待つのをやめる) */
  async stop(): Promise<void> {
    this.wanted = false;
    if (this.timer !== null) this.clearTimer(this.timer);
    this.timer = null;
    if (this.stableTimer !== null) this.clearTimer(this.stableTimer);
    this.stableTimer = null;
    const child = this.child;
    if (!child) {
      this.set('stopped', '止まっています');
      return;
    }
    await new Promise<void>((resolve) => {
      const t = this.setTimer(resolve, 5_000);
      this.waitingStop = () => {
        this.clearTimer(t);
        resolve();
      };
      child.kill();
    });
    this.waitingStop = null;
    this.set('stopped', '止まっています');
  }

  /** 設定を変えたあとなど。止めて、もう一度動かす */
  async restart(): Promise<void> {
    await this.stop();
    this.start();
  }

  private launch(): void {
    this.timer = null;
    this.recent = [];
    this.startedAt = this.now();
    this.set('starting', '起動しています…');
    let child: ChildLike;
    try {
      child = this.opts.spawn(this.opts.script, this.opts.env());
    } catch (e) {
      this.onExit(null, e instanceof Error ? e.message : String(e));
      return;
    }
    this.child = child;
    const feed = (chunk: Buffer | string): void => {
      for (const raw of String(chunk).split(/\r?\n/)) {
        const line = raw.trimEnd();
        if (!line) continue;
        this.recent.push(line);
        if (this.recent.length > 50) this.recent.shift();
        this.opts.onLine(line);
      }
    };
    child.stdout?.on('data', feed);
    child.stderr?.on('data', feed);
    child.on('error', (e) => {
      if (this.child === child) this.onExit(null, e.message);
    });
    child.on('exit', (code) => {
      if (this.child === child) this.onExit(code);
      this.waitingStop?.();
    });
    this.stableTimer = this.setTimer(() => {
      this.stableTimer = null;
      if (this.child === child) this.set('running', '動いています');
    }, STABLE_AFTER_MS);
  }

  private onExit(code: number | null, spawnError?: string): void {
    this.child = null;
    if (this.stableTimer !== null) this.clearTimer(this.stableTimer);
    this.stableTimer = null;
    if (!this.wanted) return;
    if (this.now() - this.startedAt >= RESET_AFTER_MS) this.failures = 0;
    this.failures += 1;
    const reason = reasonFrom(this.recent);
    if (reason && !reason.retry) {
      // 設定の間違いは、待っても直らない。直してもらう
      this.wanted = false;
      this.set('error', reason.text);
      return;
    }
    const delay = restartDelayMs(this.failures);
    const why = reason?.text ?? spawnError ?? `止まりました (終了コード ${code ?? '?'})`;
    this.set('waiting', `${why}。${Math.round(delay / 1000)} 秒後に、もう一度試します`);
    this.timer = this.setTimer(() => this.launch(), delay);
  }
}

/** 1 回だけ動かして、終わるのを待つ (Bot のイメージを作るときなど)。終了コードを返す */
export function runOnce(spawn: Spawner, script: string, env: Record<string, string>, onLine: (text: string) => void): Promise<number> {
  return new Promise((resolve) => {
    let child: ChildLike;
    try {
      child = spawn(script, env);
    } catch (e) {
      onLine(e instanceof Error ? e.message : String(e));
      resolve(-1);
      return;
    }
    const feed = (chunk: Buffer | string): void => {
      for (const raw of String(chunk).split(/\r?\n/)) if (raw.trim()) onLine(raw.trimEnd());
    };
    child.stdout?.on('data', feed);
    child.stderr?.on('data', feed);
    child.on('error', (e) => {
      onLine(e.message);
      resolve(-1);
    });
    child.on('exit', (code) => resolve(code ?? -1));
  });
}
