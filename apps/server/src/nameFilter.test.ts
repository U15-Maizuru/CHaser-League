import { describe, expect, it } from 'vitest';
import { FALLBACK_NAME, NAME_MAX_LENGTH, filterPlayerName } from './nameFilter';

describe('filterPlayerName', () => {
  it('ふつうの名前は、そのまま', () => {
    expect(filterPlayerName(' たろう ')).toBe('たろう');
  });

  it('文字列でない・空は、代わりの名前', () => {
    expect(filterPlayerName(42)).toBe(FALLBACK_NAME);
    expect(filterPlayerName('\u0000 ')).toBe(FALLBACK_NAME);
  });

  it('NG ワードは、表記をゆらしても代わりの名前になる (カタカナ・全角・区切り・半角カナの濁点)', () => {
    for (const name of ['うざい', 'ウザイ', 'う・ざ・い', 'ｳｻﾞｲ']) expect(filterPlayerName(name)).toBe(FALLBACK_NAME);
  });

  it('長い名前は切る', () => {
    expect(filterPlayerName('あ'.repeat(NAME_MAX_LENGTH + 5))).toHaveLength(NAME_MAX_LENGTH);
  });
});
