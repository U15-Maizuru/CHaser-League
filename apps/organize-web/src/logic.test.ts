import { describe, expect, it } from 'vitest';
import { NICKNAME_SCOPE_TEXT, RANKING_SCOPE_TEXT } from '@league/invite/client';
import { codesCsv, loginKeepText, openedByOtherPage, parseDays, parseLabels, settingsImpact, sortGroups } from './logic';

describe('主催者の画面の決まり', () => {
  it('発行の一覧は 1 行 1 人で、空の行と前後の空白を除く', () => {
    expect(parseLabels(' たろう \r\n\nはな\n  \n')).toEqual(['たろう', 'はな']);
  });

  it('ほかのページから開かれたら、ログインさせない', () => {
    expect(openedByOtherPage({ opener: null })).toBe(false);
    expect(openedByOtherPage({ opener: {} })).toBe(true);
  });

  it('有効日数: 空・0 は期限なし、数字でないものは断る', () => {
    expect(parseDays('')).toBeNull();
    expect(parseDays('0')).toBeNull();
    expect(parseDays('30')).toBe(30);
    expect(parseDays('3x')).toBe('bad');
  });

  it('CSV は BOM つきで、ニックネームのカンマを囲む', () => {
    const csv = codesCsv([{ serial: 5, nickname: 'a,b', code: 'ABCD-EFGH-IJ', expiresAt: null }]);
    expect(csv.startsWith('\uFEFF通し番号')).toBe(true);
    expect(csv).toContain('5,"a,b",ABCD-EFGH-IJ,期限なし');
  });

  it('ログインを残す長さの表示', () => {
    expect(loginKeepText(null)).toBe('決めない');
    expect(loginKeepText('browser')).toBe('ブラウザを閉じるまで');
    expect(loginKeepText(7)).toBe('7 日');
  });
});

describe('sortGroups', () => {
  it('名前の申請がある講座を先に、あとは新しい順', () => {
    const g = (id: number, nameRequests: number, createdAt: number) => ({ id, nameRequests, createdAt });
    expect(sortGroups([g(1, 0, 10), g(2, 0, 30), g(3, 2, 5), g(4, 1, 20)]).map((x) => x.id)).toEqual([4, 3, 2, 1]);
  });
});

describe('settingsImpact', () => {
  const p = (rankingScope: 'none' | 'group' | 'all' | 'public', nicknameScope: 'group' | 'all' | 'public', status: 'active' | 'revoked' = 'active') => ({ status, rankingScope, nicknameScope });
  const people = [p('public', 'public'), p('all', 'group'), p('group', 'group'), p('public', 'all', 'revoked')];
  const base = { showRanking: true, visibility: {} };

  it('上限を下げると、範囲が狭まる人を数える (失効した人は数えない)', () => {
    expect(settingsImpact(people, base, { showRanking: true, visibility: { rankingMax: 'group' } })).toEqual([`2 人の順位表にのせる範囲が、「${RANKING_SCOPE_TEXT.group}」までに狭まります。`]);
    expect(settingsImpact(people, base, { showRanking: true, visibility: { rankingMax: 'none' } })).toEqual(['順位表から、3 人が見えなくなります。']);
    expect(settingsImpact(people, base, { showRanking: true, visibility: { nicknameMax: 'group' } })).toEqual([`1 人のニックネームを見せる人が、「${NICKNAME_SCOPE_TEXT.group}」までに狭まります。`]);
  });

  it('変えていない・広げたときは何も出さない。順位を見せなくすると一言', () => {
    expect(settingsImpact(people, base, base)).toEqual([]);
    expect(settingsImpact(people, { showRanking: true, visibility: { rankingMax: 'group' } }, { showRanking: true, visibility: { rankingMax: 'public' } })).toEqual([]);
    expect(settingsImpact(people, base, { showRanking: false, visibility: {} })).toEqual(['参加者の画面に、講座の中の順位が出なくなります。']);
  });
});
