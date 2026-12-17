import { describe, expect, it } from 'vitest';
import { hasWarningFlag, needsAdminLook, splitReviews } from './review.ts';
import { entryLanguageText } from './texts.ts';

describe('許可待ちの分け方', () => {
  it('一般参加で入った人だけ、運営の人が見なくてよい', () => {
    expect(needsAdminLook('join')).toBe(false);
    expect(needsAdminLook('warning')).toBe(true);
    expect(needsAdminLook('manual')).toBe(true);
  });

  it('運営の人が見る人と、自動の許可を待つ人に、並びを保って分ける', () => {
    const list = [
      { id: 1, cause: 'join' as const },
      { id: 2, cause: 'warning' as const },
      { id: 3, cause: 'join' as const },
      { id: 4, cause: 'manual' as const },
    ];
    const { attention, waiting } = splitReviews(list);
    expect(attention.map((r) => r.id)).toEqual([2, 4]);
    expect(waiting.map((r) => r.id)).toEqual([1, 3]);
  });
});

describe('印に警告があるか', () => {
  it('警告が 1 つでもあれば true、エラーだけ・印なしなら false', () => {
    expect(hasWarningFlag([])).toBe(false);
    expect(hasWarningFlag([{ level: 'error' }])).toBe(false);
    expect(hasWarningFlag([{ level: 'error' }, { level: 'warning' }])).toBe(true);
  });
});

describe('プログラムの言語の表示', () => {
  it('Python・Blockly・まだない (—)・知らない言語はそのまま', () => {
    expect(entryLanguageText('python')).toBe('Python');
    expect(entryLanguageText('javascript')).toBe('Blockly');
    expect(entryLanguageText(null)).toBe('—');
    expect(entryLanguageText('ruby')).toBe('ruby');
  });
});
