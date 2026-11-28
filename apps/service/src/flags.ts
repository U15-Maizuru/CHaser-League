// プログラムに付ける印 (エラー・警告)。管理アプリの中だけで見る (参加者の画面には「エラー」「警告」とは出さない)。
//
//   エラー … 落ちる・時間切れ・反則・メモリを使い切った・出力が多すぎる。子どものプログラムでは、よくあること
//   警告   … 使えないこと (外との通信・別のプログラムを動かす・ファイルを書く) を試した跡、または、使えない部品がソースにある。
//            強いもの (hold) は、わざとでないと起きにくいので、その人の試合を全部止めて、運営の人の確認を待つ。
//            弱いもの (ファイルを書こうとした・os や eval がある) は、Python の入門でも出てくるので、印を付けるだけ
//
// 試合のプログラムは Docker の中で、外との通信なし・書き込みは小さな /tmp だけ・プロセス数の上限つきで動く (packages/driver/src/docker.ts)。
// ここで付ける印は、それを「試した」ことに運営の人が気づくためのもの (止めるのは Docker)。
// 実行中の跡は、プログラムが例外を自分で握りつぶすと出ないので、エントリーのときのソースの確かめが主になる。

import type { FlagKind, FlagLevel, FlagView } from '@league/invite';
import type { FileStore } from './store.js';

export interface Finding {
  level: FlagLevel;
  kind: FlagKind;
  detail: string;
  /** 試合を全部止めて、運営の人の確認を待つ (強い警告) */
  hold: boolean;
}

interface SourceRule {
  pattern: RegExp;
  detail: string;
  hold: boolean;
}

// Python: ライブラリ (lib.pyCHaser) と、sys・time・random などはふつうに使う。ここに挙げるのは、ゲームに要らないもの
const PYTHON_RULES: SourceRule[] = [
  { pattern: /^\s*(?:import|from)\s+(socket|subprocess|multiprocessing|ctypes|urllib\d?|http|requests|ssl|ftplib|smtplib|telnetlib|pty|asyncio)\b/m, detail: 'ソースに $1 (外との通信・別のプログラムを動かす部品) が入っている', hold: true },
  { pattern: /\bos\.(system|popen|fork|forkpty|exec\w*|spawn\w*|kill)\s*\(/, detail: 'ソースに os.$1 (別のプログラムを動かす) が入っている', hold: true },
  { pattern: /\b(__league_channel__)\b/, detail: 'ソースが、試合の通信路 ($1) を直接使っている', hold: true },
  { pattern: /^\s*(?:import|from)\s+(os|shutil|pathlib|importlib|io)\b/m, detail: 'ソースに $1 (ファイルなどを扱う部品) が入っている', hold: false },
  { pattern: /\b(eval|exec|__import__|open)\s*\(/, detail: 'ソースに $1() が入っている', hold: false },
];

// JavaScript (Blockly のプログラム): JS-Interpreter の中で動き、require も process もない。使おうとしただけで、外に出ようとした跡
const JAVASCRIPT_RULES: SourceRule[] = [
  { pattern: /\b(require|process|child_process|globalThis)\b/, detail: 'ソースに $1 (サンドボックスの外に出ようとする部品) が入っている', hold: true },
  { pattern: /\.constructor\s*\.\s*constructor\b|\bconstructor\s*\(\s*['"]return/, detail: 'ソースが、関数の作り方 (constructor) から外に出ようとしている', hold: true },
  { pattern: /\b(eval|Function)\s*\(/, detail: 'ソースに $1() が入っている', hold: false },
];

/** コメントを外す (コメントの中の言葉で、印を付けないため。文字列の中までは見分けない) */
function stripComments(language: string, source: string): string {
  if (language === 'python') return source.replace(/#.*$/gm, '');
  return source.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/.*$/gm, '');
}

/** エントリーのときに、ソースを確かめる。同じ規則は 1 回だけ */
export function scanSource(language: string, source: string): Finding[] {
  const rules = language === 'python' ? PYTHON_RULES : JAVASCRIPT_RULES;
  const text = stripComments(language, source);
  const out: Finding[] = [];
  for (const r of rules) {
    const m = r.pattern.exec(text);
    if (m) out.push({ level: 'warning', kind: 'source', detail: r.detail.replace('$1', m[1] ?? ''), hold: r.hold });
  }
  return out;
}

// 実行中の跡 (標準エラーに出た、握りつぶされなかった例外)
const LOG_RULES: { pattern: RegExp; finding: Omit<Finding, 'level'> & { level: FlagLevel } }[] = [
  {
    pattern: /Network is unreachable|ENETUNREACH|gaierror|Temporary failure in name resolution|EAI_AGAIN|Name or service not known|ConnectionRefusedError|ECONNREFUSED/,
    finding: { level: 'warning', kind: 'network', detail: '外とつながろうとした', hold: true },
  },
  {
    pattern: /BlockingIOError|Resource temporarily unavailable|can't start new thread|EAGAIN/,
    finding: { level: 'warning', kind: 'spawn', detail: 'プログラム (プロセス) を増やそうとした', hold: true },
  },
  { pattern: /Read-only file system|EROFS|PermissionError|EACCES/, finding: { level: 'warning', kind: 'file-write', detail: 'ファイルを書こうとした', hold: false } },
  { pattern: /MemoryError|JavaScript heap out of memory/, finding: { level: 'error', kind: 'memory', detail: 'メモリを使い切った', hold: false } },
];

const REASON_TEXT: Record<string, string> = { timeout: '時間内に動かなかった', crash: 'プログラムが止まった', violation: '決まりにない命令を送った' };

/**
 * 1 試合の、片方のプログラムの跡を確かめる。lostBy: この側が負けた理由 (時間切れ・異常終了・反則のとき)。
 * detail: 実行プログラムが送ってきた、負けの詳しい内容 (「process exited (code 137)」など)。log: この側の標準エラー。
 * flooded: 命令を送りすぎて、実行プログラムが止めた (記録に、その印の命令が残る)
 */
export function scanGame(input: { lostBy: string | null; detail: string | undefined; log: string; flooded: boolean }): Finding[] {
  const out: Finding[] = [];
  const seen = new Set<FlagKind>();
  const add = (f: Finding): void => {
    if (seen.has(f.kind)) return;
    seen.add(f.kind);
    out.push(f);
  };
  for (const r of LOG_RULES) if (r.pattern.test(input.log)) add(r.finding);
  // 137 は、強制終了 (SIGKILL)。時間切れで止めたときを除くと、ほとんどがメモリの上限
  if (input.lostBy === 'crash' && /\bcode 137\b/.test(input.detail ?? '')) add({ level: 'error', kind: 'memory', detail: 'メモリを使い切った (強制終了)', hold: false });
  if (input.flooded) add({ level: 'error', kind: 'flood', detail: '命令を送りすぎた', hold: false });
  if (input.lostBy && REASON_TEXT[input.lostBy] && !seen.has('memory') && !seen.has('flood')) {
    add({ level: 'error', kind: input.lostBy as FlagKind, detail: `${REASON_TEXT[input.lostBy]}${input.detail ? ` (${input.detail.slice(0, 120)})` : ''}`, hold: false });
  }
  return out;
}

/** 1 人あたり残す印の数 (古いものから消す) */
const KEEP_PER_USER = 30;

/** 印の帳面 (flags.json)。参加者 (userId) ごとに、新しい順 */
export class FlagBook {
  private book: Record<string, FlagView[]>;

  constructor(private readonly store: FileStore) {
    this.book = store.loadFlags();
  }

  add(userId: string, flags: FlagView[]): void {
    if (flags.length === 0) return;
    this.book[userId] = [...flags, ...(this.book[userId] ?? [])].slice(0, KEEP_PER_USER);
    this.store.saveFlags(this.book);
  }

  of(userId: string): FlagView[] {
    return this.book[userId] ?? [];
  }

  /** 警告の数 (管理アプリの一覧の目印) */
  warningCount(userId: string): number {
    return this.of(userId).filter((f) => f.level === 'warning').length;
  }

  /** 参加者を消したとき (コードの失効) */
  forget(userId: string): void {
    if (!(userId in this.book)) return;
    delete this.book[userId];
    this.store.saveFlags(this.book);
  }
}
