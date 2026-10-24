import { describe, expect, it } from 'vitest';
import { isValidCpuLevel, LEVELS, MAX_LEVEL, MIN_LEVEL, pickCpuSpec } from './levels.js';
import { PROFILE_NAMES } from './strategies.js';

describe('levels', () => {
  it('段階は1〜5の5つ', () => {
    expect(MIN_LEVEL).toBe(1);
    expect(MAX_LEVEL).toBe(5);
    expect(Object.keys(LEVELS).map(Number)).toEqual([1, 2, 3, 4, 5]);
  });

  it('1段階目はランダム移動', () => {
    expect(pickCpuSpec(1)).toEqual({ kind: 'random' });
  });

  it('2・3段階目は、どの候補も action で、アイテムを取る間隔か攻撃の見送りに制限を掛ける', () => {
    for (const level of [2, 3]) {
      for (const spec of LEVELS[level]!) {
        if (spec.kind !== 'action') throw new Error('action ではない');
        expect(spec.params.item !== undefined || spec.params.holdAttack !== undefined).toBe(true);
      }
    }
  });

  it('候補が複数ある段階は、乱数に応じてそれぞれが選ばれる', () => {
    for (const level of [2, 3, 4, 5]) {
      const candidates = LEVELS[level]!;
      expect(candidates.length).toBeGreaterThan(1);
      candidates.forEach((candidate, index) => {
        expect(pickCpuSpec(level, () => (index + 0.5) / candidates.length)).toEqual(candidate);
      });
    }
  });

  it('4段階目は戦略と action (攻撃は見送らない)、5段階目は戦略だけ', () => {
    expect(LEVELS[4]!.some((s) => s.kind === 'strategy')).toBe(true);
    expect(LEVELS[4]!.some((s) => s.kind === 'action' && s.params.holdAttack === undefined)).toBe(true);
    expect(LEVELS[5]!.every((s) => s.kind === 'strategy')).toBe(true);
  });

  it('戦略の指定は、実在する戦略の設定名を指している', () => {
    for (const candidates of Object.values(LEVELS)) {
      for (const spec of candidates) {
        if (spec.kind === 'strategy') expect(PROFILE_NAMES).toContain(spec.profile);
      }
    }
  });

  it('返した spec を書き換えても、次に返す spec や定義は変わらない', () => {
    const first = pickCpuSpec(2, () => 0);
    if (first.kind !== 'action') throw new Error('action ではない');
    first.params.holdAttack = 0;
    const again = pickCpuSpec(2, () => 0);
    if (again.kind !== 'action') throw new Error('action ではない');
    expect(again.params.holdAttack).toBe(4);
  });

  it('範囲外・非整数・未指定のレベルは idle になる', () => {
    for (const level of [0, 6, -1, 2.5, NaN, undefined]) {
      expect(pickCpuSpec(level)).toEqual({ kind: 'idle' });
    }
  });

  it('旧形式のカスタム指定: 先頭の数字は段階ではなく種類を表す', () => {
    expect(pickCpuSpec('0')).toEqual({ kind: 'idle' });
    expect(pickCpuSpec('1')).toEqual({ kind: 'random' });
    expect(pickCpuSpec('2')).toEqual({ kind: 'action', params: {} });
    expect(pickCpuSpec('2?item=10&holdAttack=3')).toEqual({ kind: 'action', params: { item: 10, holdAttack: 3 } });
    expect(pickCpuSpec('9')).toEqual({ kind: 'idle' });
  });

  it('isValidCpuLevel: 1〜5の整数のみ有効', () => {
    for (const level of [1, 2, 3, 4, 5]) expect(isValidCpuLevel(level)).toBe(true);
    for (const level of [0, 6, 14, -1, 2.5, '3', undefined, null, NaN]) expect(isValidCpuLevel(level)).toBe(false);
  });
});
