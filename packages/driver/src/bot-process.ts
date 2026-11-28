// Bot (子プロセス) との1行ずつのやり取り。
// 審判 → Bot: 応答の1行 (例: "1 0 0 2 0 0 0 0 0 3")
// Bot → 審判: 命令コードの1行 (例: "gr")
//
// Bot は信頼できないので、1行の長さ・待ち時間・標準エラーの量に上限をつけ、
// 異常終了も、呼び出し側が判断できる形で返す。このファイルは隔離そのものはしない (隔離は実行環境の役目)。

import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process';

export interface BotLaunch {
  command: string;
  args: string[];
  cwd: string;
  /** 子プロセスに渡す環境変数 (親の環境は引き継がない) */
  env: Record<string, string>;
  /** kill のあとに呼ぶ後始末 (コンテナの削除など)。子プロセスを殺すだけでは残るものがあるとき用 */
  onKill?: () => void;
}

export type ReadResult =
  | { kind: 'line'; line: string }
  | { kind: 'timeout' }
  | { kind: 'exit'; code: number | null };

/** これより長い1行は、そこまでを1行として返す (正しい命令コードは2文字なので、不正として扱われる) */
const MAX_LINE_LENGTH = 64;
/**
 * 審判がまだ読んでいない行の上限。普通の Bot は、応答を待ってから次を送るので、溜まるのは1行まで。
 * これを超えたら、応答を待たずに送り続けている (ドライバのメモリを食わせる攻撃) とみなして、Bot を止める。
 */
const MAX_PENDING_LINES = 4;
/** 溜まりすぎたときに、審判へ渡す印 (正しいコマンドではないので、反則負けになる) */
export const FLOOD_MARKER = '<flood>';
/** 標準エラー (print() のデバッグ出力など) を保存する上限。超えた分は読み捨てる */
const MAX_STDERR_BYTES = 16 * 1024;

export class BotProcess {
  private readonly child: ChildProcessWithoutNullStreams;
  private buffer = '';
  private readonly lines: string[] = [];
  private waiter: ((r: ReadResult) => void) | null = null;
  private timer: NodeJS.Timeout | null = null;
  private exited = false;
  private overflowed = false;
  private exitCode: number | null = null;
  private stderrText = '';

  private readonly launch: BotLaunch;

  constructor(launch: BotLaunch) {
    this.launch = launch;
    this.child = spawn(launch.command, launch.args, {
      cwd: launch.cwd,
      env: launch.env,
      stdio: ['pipe', 'pipe', 'pipe'],
      windowsHide: true,
    });
    this.child.stdout.setEncoding('utf8');
    this.child.stdout.on('data', (chunk: string) => this.onData(chunk));
    // 標準エラーを読まないと、Bot が大量に出力したときにパイプが詰まって止まってしまう
    this.child.stderr.setEncoding('utf8');
    this.child.stderr.on('data', (chunk: string) => {
      if (this.stderrText.length < MAX_STDERR_BYTES) this.stderrText += chunk.slice(0, MAX_STDERR_BYTES - this.stderrText.length);
    });
    this.child.stdin.on('error', () => undefined); // Bot がすでに終わっているときの書き込みエラーは無視する
    this.child.on('error', () => this.onExit(null));
    this.child.on('close', (code) => this.onExit(code));
  }

  private onData(chunk: string): void {
    if (this.overflowed) return; // 溜まりすぎた後のデータは、読み捨てる
    this.buffer += chunk;
    for (;;) {
      const nl = this.buffer.indexOf('\n');
      if (nl >= 0) {
        this.lines.push(this.buffer.slice(0, nl).replace(/\r$/, ''));
        this.buffer = this.buffer.slice(nl + 1);
      } else if (this.buffer.length > MAX_LINE_LENGTH) {
        this.lines.push(this.buffer.slice(0, MAX_LINE_LENGTH));
        this.buffer = '';
      } else {
        break;
      }
      if (this.lines.length > MAX_PENDING_LINES) {
        this.overflowed = true;
        this.lines.length = MAX_PENDING_LINES;
        this.lines.push(FLOOD_MARKER);
        this.buffer = '';
        this.kill(); // 送り続けるのを止める (すでに溜まった行は、そのまま審判が読める)
        break;
      }
    }
    this.deliver();
  }

  private onExit(code: number | null): void {
    if (this.exited) return;
    this.exited = true;
    this.exitCode = code;
    this.deliver();
  }

  private deliver(): void {
    if (!this.waiter) return;
    let result: ReadResult | null = null;
    const line = this.lines.shift();
    if (line !== undefined) result = { kind: 'line', line };
    else if (this.exited) result = { kind: 'exit', code: this.exitCode };
    if (!result) return;
    const done = this.waiter;
    this.waiter = null;
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
    done(result);
  }

  /** 1行送る。Bot が終わっていても例外にしない */
  send(line: string): void {
    if (this.exited) return;
    this.child.stdin.write(line + '\n');
  }

  /** 次の1行を待つ。同時に待てるのは1つだけ */
  readLine(timeoutMs: number): Promise<ReadResult> {
    return new Promise((resolve) => {
      this.waiter = resolve;
      this.timer = setTimeout(() => {
        if (this.waiter === resolve) {
          this.waiter = null;
          resolve({ kind: 'timeout' });
        }
      }, timeoutMs);
      this.deliver();
    });
  }

  /** 標準エラーの内容 (print() などのデバッグ出力や、例外のトレースバック) */
  stderr(): string {
    return this.stderrText;
  }

  kill(): void {
    if (!this.exited) this.child.kill('SIGKILL');
    // 子プロセス (docker のコマンド) を殺しても、コンテナ自体は残ることがあるので、後始末は必ず呼ぶ
    this.launch.onKill?.();
  }

  /** 終了するまで待つ (kill のあと、作業ディレクトリを消す前に使う) */
  async waitExit(timeoutMs = 2000): Promise<void> {
    if (this.exited) return;
    await new Promise<void>((resolve) => {
      const t = setTimeout(resolve, timeoutMs);
      this.child.once('close', () => {
        clearTimeout(t);
        resolve();
      });
    });
  }
}
