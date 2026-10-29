// チュートリアルの進み具合 (クリアしたステージと、そのときのプログラム)。
// 旧版は localStorage に「ステージID → プログラムのJSON」(Python は py_ステージID) で保存していたので、
// それも「クリア済み」として読み取る。新しい保存は専用のキーにまとめる。

const KEY = 'blockly-chaser.progress.v1';
const PYTHON_PREFIX = 'py_';

export type TutorialMode = 'blocks' | 'python';

interface Entry {
  clearedAt: string;
  /** 目標のブロック数以内でクリアしたか */
  withinLimit: boolean;
  /** そのときのプログラム (ブロック: Blockly の JSON 文字列 / Python: コード) */
  program?: string;
}

type Store = Record<TutorialMode, Record<string, Entry>>;

function read(): Store {
  try {
    const raw = localStorage.getItem(KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as Partial<Store>;
      return { blocks: parsed.blocks ?? {}, python: parsed.python ?? {} };
    }
  } catch {
    /* 読めなければ空から始める */
  }
  return { blocks: {}, python: {} };
}

function write(store: Store): void {
  try {
    localStorage.setItem(KEY, JSON.stringify(store));
  } catch {
    /* 保存できなくても動作は続ける */
  }
}

function legacy(stageId: string, mode: TutorialMode): string | null {
  try {
    return localStorage.getItem(mode === 'python' ? PYTHON_PREFIX + stageId : stageId);
  } catch {
    return null;
  }
}

export function isCleared(stageId: string, mode: TutorialMode = 'blocks'): boolean {
  return !!read()[mode][stageId] || !!legacy(stageId, mode);
}

/** 保存してあるプログラム (新しい保存を優先し、なければ旧版の保存) */
export function savedProgram(stageId: string, mode: TutorialMode = 'blocks'): string | null {
  return read()[mode][stageId]?.program ?? legacy(stageId, mode);
}

export function markCleared(stageId: string, opt: { mode?: TutorialMode; withinLimit: boolean; program?: string }): void {
  const mode = opt.mode ?? 'blocks';
  const store = read();
  const prev = store[mode][stageId];
  // 目標のブロック数以内の記録を、そうでない記録で上書きしない
  if (prev?.withinLimit && !opt.withinLimit) return;
  store[mode][stageId] = { clearedAt: new Date().toISOString(), withinLimit: opt.withinLimit, ...(opt.program ? { program: opt.program } : {}) };
  write(store);
}

export function clearedCount(mode: TutorialMode, ids: string[]): number {
  return ids.filter((id) => isCleared(id, mode)).length;
}

const MODE_KEY = 'TUTORIAL_MODE';

/** ブロックで解くか Python で解くか (旧版と同じキー) */
export function readMode(): TutorialMode {
  try {
    return localStorage.getItem(MODE_KEY) === 'python' ? 'python' : 'blocks';
  } catch {
    return 'blocks';
  }
}

export function writeMode(mode: TutorialMode): void {
  try {
    localStorage.setItem(MODE_KEY, mode === 'python' ? 'python' : 'blockly');
  } catch {
    /* 保存できなくても切り替えは有効 */
  }
}
