// 保存データの互換: 旧版のクリア記録 (localStorage の stage_id → プログラム、py_stage_id → Python のコード) を引き継ぐこと。
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

class FakeStorage {
  private m = new Map<string, string>();
  getItem(k: string): string | null {
    return this.m.get(k) ?? null;
  }
  setItem(k: string, v: string): void {
    this.m.set(k, v);
  }
  removeItem(k: string): void {
    this.m.delete(k);
  }
}

let store: FakeStorage;
beforeEach(() => {
  store = new FakeStorage();
  vi.stubGlobal('localStorage', store);
});
afterEach(() => vi.unstubAllGlobals());

async function progress() {
  return await import('./progress');
}

describe('保存データの互換 (クリア記録)', () => {
  it('旧版のブロック版の記録 (stage_id → プログラム) を、クリア済みとして読む', async () => {
    store.setItem('tutorial_1', '{"blocks":{}}');
    const p = await progress();
    expect(p.isCleared('tutorial_1')).toBe(true);
    expect(p.savedProgram('tutorial_1')).toBe('{"blocks":{}}');
    expect(p.isCleared('tutorial_02')).toBe(false);
    // Python 版は別の記録
    expect(p.isCleared('tutorial_1', 'python')).toBe(false);
  });

  it('旧版の Python 版の記録 (py_stage_id → コード) を読む', async () => {
    store.setItem('py_tutorial_1', 'walk(Up)');
    const p = await progress();
    expect(p.isCleared('tutorial_1', 'python')).toBe(true);
    expect(p.savedProgram('tutorial_1', 'python')).toBe('walk(Up)');
    expect(p.isCleared('tutorial_1')).toBe(false);
  });

  it('新しい記録を優先し、目標以内の記録をそうでない記録で上書きしない', async () => {
    store.setItem('tutorial_1', 'legacy');
    const p = await progress();
    p.markCleared('tutorial_1', { withinLimit: true, program: 'new' });
    expect(p.savedProgram('tutorial_1')).toBe('new');
    p.markCleared('tutorial_1', { withinLimit: false, program: 'over' });
    expect(p.savedProgram('tutorial_1')).toBe('new');
  });

  it('クリアした数を、旧版の記録も含めて数える', async () => {
    store.setItem('tutorial_1', 'x');
    store.setItem('py_tutorial_02', 'y');
    const p = await progress();
    p.markCleared('tutorial_03', { withinLimit: true });
    expect(p.clearedCount('blocks', ['tutorial_1', 'tutorial_02', 'tutorial_03'])).toBe(2);
    expect(p.clearedCount('python', ['tutorial_1', 'tutorial_02', 'tutorial_03'])).toBe(1);
  });

  it('「ブロックで解く / Python で解く」の選択は、旧版と同じキー TUTORIAL_MODE で読み書きする', async () => {
    const p = await progress();
    expect(p.readMode()).toBe('blocks');
    store.setItem('TUTORIAL_MODE', 'python');
    expect(p.readMode()).toBe('python');
    p.writeMode('blocks');
    // 旧版は 'blockly' と書いていた
    expect(store.getItem('TUTORIAL_MODE')).toBe('blockly');
    expect(p.readMode()).toBe('blocks');
  });

  it('壊れた保存でも、空から始められる', async () => {
    store.setItem('blockly-chaser.progress.v1', '{こわれている');
    const p = await progress();
    expect(p.isCleared('tutorial_1')).toBe(false);
    p.markCleared('tutorial_1', { withinLimit: true });
    expect(p.isCleared('tutorial_1')).toBe(true);
  });
});
