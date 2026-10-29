import { describe, expect, it } from 'vitest';
import { keysToReset, resetData } from './dataReset';

class FakeStorage implements Storage {
  private m = new Map<string, string>();
  get length(): number {
    return this.m.size;
  }
  clear(): void {
    this.m.clear();
  }
  getItem(k: string): string | null {
    return this.m.get(k) ?? null;
  }
  key(i: number): string | null {
    return [...this.m.keys()][i] ?? null;
  }
  removeItem(k: string): void {
    this.m.delete(k);
  }
  setItem(k: string, v: string): void {
    this.m.set(k, v);
  }
}

function sample(): FakeStorage {
  const s = new FakeStorage();
  for (const k of ['blockly-chaser.settings.v1', 'SOUND_VOLUME', 'blockly-chaser.progress.v1', 'TUTORIAL_MODE', 'tutorial_1', 'py_tutorial_1', 'blockly-chaser.python.stage.tutorial_1', 'LastRun', 'blockly-chaser.python.code', 'blockly-chaser.maps.v1', 'ほかのアプリ']) s.setItem(k, 'x');
  return s;
}

describe('保存データのリセット', () => {
  const ids = ['tutorial_1', 'tutorial_2'];

  it('オプション: 設定と旧版のオプションだけ', () => {
    expect(keysToReset('options', sample(), ids).sort()).toEqual(['SOUND_VOLUME', 'blockly-chaser.settings.v1']);
  });

  it('チュートリアル: 進み具合・旧版のステージの保存 (ブロック/Python)・ステージごとのコード', () => {
    expect(keysToReset('tutorial', sample(), ids).sort()).toEqual(['TUTORIAL_MODE', 'blockly-chaser.progress.v1', 'blockly-chaser.python.stage.tutorial_1', 'py_tutorial_1', 'tutorial_1']);
  });

  it('プログラミング: 直前のプログラムと Python のコード', () => {
    expect(keysToReset('programs', sample(), ids).sort()).toEqual(['LastRun', 'blockly-chaser.python.code']);
  });

  it('マイマップ', () => {
    expect(keysToReset('maps', sample(), ids)).toEqual(['blockly-chaser.maps.v1']);
  });

  it('消すのは対象だけで、ほかのキーは残る。消した数を返す', () => {
    const s = sample();
    expect(resetData('programs', s, ids)).toBe(2);
    expect(s.getItem('LastRun')).toBeNull();
    expect(s.getItem('blockly-chaser.settings.v1')).toBe('x');
    expect(s.getItem('ほかのアプリ')).toBe('x');
  });
});
