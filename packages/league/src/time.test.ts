import { describe, expect, it } from 'vitest';
import { dayIndex, dayStartMs } from './time.js';

const JST = 540;
/** 日本時間の年月日時分 → エポックからのミリ秒 */
const jst = (y: number, m: number, d: number, h = 0, min = 0): number => Date.UTC(y, m - 1, d, h, min) - JST * 60_000;

describe('日の区切り (日本時間)', () => {
  it('日本時間の0時で日が変わる', () => {
    const before = jst(2026, 11, 16, 23, 59);
    const after = jst(2026, 11, 17, 0, 0);
    expect(dayIndex(after, JST)).toBe(dayIndex(before, JST) + 1);
    expect(dayStartMs(dayIndex(before, JST), JST)).toBe(jst(2026, 11, 16));
  });
});
