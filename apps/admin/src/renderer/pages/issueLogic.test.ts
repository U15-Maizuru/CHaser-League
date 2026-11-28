import { describe, expect, it } from 'vitest';
import { parseLabels, tempLabels } from './issueLogic';

describe('一括発行の並び', () => {
  it('1行1人のニックネームを、空行と前後の空白を除いて並べる', () => {
    expect(parseLabels(' はやぶさ \r\n\nつばめ\n  \nひばり')).toEqual(['はやぶさ', 'つばめ', 'ひばり']);
  });

  it('仮ID: 頭文字 + 番号 (2 桁以上で 0 をそろえる)', () => {
    expect(tempLabels('A-', 3, 1)).toEqual(['A-01', 'A-02', 'A-03']);
    expect(tempLabels('A-', 3, 8)).toEqual(['A-08', 'A-09', 'A-10']);
    expect(tempLabels('', 2, 0)).toEqual(['00', '01']);
    const many = tempLabels('講-', 120, 1);
    expect(many[0]).toBe('講-001');
    expect(many[119]).toBe('講-120');
    expect(new Set(many).size).toBe(120);
  });

  it('人数・番号が正しくなければ、空', () => {
    expect(tempLabels('A-', 0, 1)).toEqual([]);
    expect(tempLabels('A-', 1.5, 1)).toEqual([]);
    expect(tempLabels('A-', Number.NaN, 1)).toEqual([]);
    expect(tempLabels('A-', 3, -1)).toEqual([]);
    expect(tempLabels('A-', 3, Number.NaN)).toEqual([]);
  });
});
