import { describe, expect, it } from 'vitest';
import { checkGroupVisibility, effectiveVisibility, nicknameChoices, rankingChoices } from './visibility.ts';

describe('順位表と名前を見せる範囲', () => {
  it('本人の選択 → グループの最初の値 → 既定の順に決まり、上限で狭まる', () => {
    expect(effectiveVisibility({}, undefined)).toEqual({ ranking: 'all', nickname: 'group' });
    expect(effectiveVisibility({}, { rankingDefault: 'group', nicknameDefault: 'all' })).toEqual({ ranking: 'group', nickname: 'all' });
    expect(effectiveVisibility({ ranking: 'public' }, { rankingDefault: 'group' })).toEqual({ ranking: 'public', nickname: 'group' });
    expect(effectiveVisibility({ ranking: 'public', nickname: 'public' }, { rankingMax: 'group', nicknameMax: 'all' })).toEqual({ ranking: 'group', nickname: 'all' });
    expect(effectiveVisibility({ ranking: 'none' }, { rankingMax: 'group' })).toEqual({ ranking: 'none', nickname: 'group' });
  });

  it('選べるのは、上限まで', () => {
    expect(rankingChoices(undefined)).toEqual(['none', 'group', 'all', 'public']);
    expect(rankingChoices({ rankingMax: 'all' })).toEqual(['none', 'group', 'all']);
    expect(nicknameChoices({ nicknameMax: 'group' })).toEqual(['group']);
  });

  it('グループの決まりの検査: 知らない値・知らない項目・上限より広い最初の値は断る', () => {
    expect(checkGroupVisibility({})).toBeNull();
    expect(checkGroupVisibility({ rankingDefault: 'group', rankingMax: 'all', nicknameDefault: 'group', nicknameMax: 'group' })).toBeNull();
    expect(checkGroupVisibility({ rankingMax: 'everyone' })).not.toBeNull();
    expect(checkGroupVisibility({ nicknameDefault: 'none' })).not.toBeNull();
    expect(checkGroupVisibility({ other: 1 })).not.toBeNull();
    expect(checkGroupVisibility({ rankingDefault: 'public', rankingMax: 'all' })).not.toBeNull();
    expect(checkGroupVisibility(null)).not.toBeNull();
    expect(checkGroupVisibility([])).not.toBeNull();
  });
});
