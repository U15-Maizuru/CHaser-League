import { userIdOfSerial } from '@league/invite/client';
import { describe, expect, it } from 'vitest';
import type { IssuedView, ParticipantView } from '../../shared/ipc';
import { buildCandidates, candidateGroups, filterCandidates, guessLanguage, parseSerial, previewOf, sourceStats } from './proxyLogic';

const issued = (serial: number, nickname: string, status: IssuedView['status'] = 'active'): IssuedView => ({ serial, nickname, group: 1, groupName: '講習会', issuedAt: 0, expiresAt: null, status, hasProgram: false });
const person = (serial: number, nickname: string, over: Partial<ParticipantView> = {}): ParticipantView => ({
  userId: userIdOfSerial(serial),
  nickname,
  codename: 'あおいねこ',
  rankingScope: 'all',
  nicknameScope: 'group',
  hidden: false,
  publicName: 'あおいねこ',
  excluded: false,
  underReview: false,
  rating: 1500,
  games: 4,
  status: 'active',
  ...over,
});

describe('候補', () => {
  it('発行済みのコード (まだエントリーしていない人) と、エントリーのある参加者を、1 人 1 行にまとめる', () => {
    const list = buildCandidates([issued(1, 'たろう'), issued(2, 'はなこ')], [person(1, 'たろう'), person(99, 'CLI の人')]);
    expect(list.map((c) => [c.nickname, c.serial, c.participant !== null])).toEqual([
      ['CLI の人', null, true], // 発行済み一覧にない人も、エントリーがあれば出る
      ['たろう', 1, true],
      ['はなこ', 2, false], // まだエントリーしていない人
    ]);
  });

  it('管理者が付け直したニックネームを使う。失効・対戦から外している人は、理由つきで、あとに並ぶ', () => {
    const list = buildCandidates([issued(1, 'old'), issued(2, 'はなこ', 'revoked'), issued(3, 'じろう'), issued(4, 'さぶろう', 'expired')], [person(1, 'new'), person(3, 'じろう', { excluded: true })]);
    expect(list.find((c) => c.serial === 1)!.nickname).toBe('new');
    expect(list.find((c) => c.serial === 2)!.blocked).toContain('失効');
    expect(list.find((c) => c.serial === 3)!.blocked).toContain('外しています');
    expect(list.find((c) => c.serial === 4)).toMatchObject({ blocked: null, note: expect.stringContaining('期限は切れています') });
    const blocked = list.map((c) => c.blocked !== null);
    expect(blocked).toEqual([...blocked].sort((a, b) => Number(a) - Number(b))); // エントリーできる人が先
  });

  it('絞り込み: 名前の一部・通し番号 (12・#12・No.12)', () => {
    const list = buildCandidates([issued(12, 'たろう'), issued(3, 'はなこ'), issued(120, 'じろう')], []);
    expect(
      filterCandidates(list, 'ろう')
        .map((c) => c.nickname)
        .sort(),
    ).toEqual(['じろう', 'たろう']);
    expect(
      filterCandidates(list, '#12')
        .map((c) => c.serial)
        .sort(),
    ).toEqual([12, 120]);
    expect(filterCandidates(list, ' No.3 ').map((c) => c.serial)).toEqual([3]);
    expect(filterCandidates(list, '')).toHaveLength(3);
  });

  it('グループで絞る: 発行済みのコードのグループ。名前の検索は、グループ名にも当たる。一覧にない人 (エントリーだけの人) は「すべて」にだけ出る', () => {
    const inGroup = (serial: number, nickname: string, group: number, groupName: string): IssuedView => ({ ...issued(serial, nickname), group, groupName });
    const list = buildCandidates([inGroup(1, 'たろう', 1, '冬の講習会'), inGroup(2, 'はなこ', 2, '一般参加'), inGroup(3, 'じろう', 1, '冬の講習会')], [person(99, 'CLI の人')]);
    expect(candidateGroups(list)).toEqual([
      { id: 2, name: '一般参加', count: 1 },
      { id: 1, name: '冬の講習会', count: 2 },
    ]);
    expect(filterCandidates(list, '', 1).map((c) => c.nickname).sort()).toEqual(['じろう', 'たろう']);
    expect(filterCandidates(list, 'ろう', 2)).toEqual([]);
    expect(filterCandidates(list, '冬').map((c) => c.serial).sort()).toEqual([1, 3]);
    expect(filterCandidates(list, '')).toHaveLength(4);
  });

  it('parseSerial', () => {
    expect([parseSerial('12'), parseSerial('#12'), parseSerial(' No.7 '), parseSerial('ab'), parseSerial(''), parseSerial('1.5')]).toEqual([12, 12, 7, null, null, null]);
  });
});

describe('プログラム', () => {
  const both = ['python', 'javascript'];
  it('言語の見当: 拡張子が先。なければ中身から。確かでなければ undefined', () => {
    expect(guessLanguage('bot.py', '', both)).toBe('python');
    expect(guessLanguage('bot.js', '', both)).toBe('javascript');
    expect(guessLanguage('bot.blch', '', both)).toBe('javascript'); // ブロックのファイルは、JavaScript に変換して出す
    expect(guessLanguage('bot.blch', '', ['python'])).toBeUndefined();
    expect(guessLanguage('bot.py', '', ['javascript'])).toBeUndefined(); // 受け付けていない言語は選ばない
    expect(guessLanguage('x.txt', 'import chaser\ndef play():\n    pass\n', both)).toBe('python');
    expect(guessLanguage('x.txt', 'function play() {\n  return 1;\n}\n', both)).toBe('javascript');
    expect(guessLanguage('x.txt', 'hello', both)).toBeUndefined();
  });

  it('大きさと、先頭の数行', () => {
    expect(sourceStats('a\nb\nc\n')).toEqual({ lines: 3, chars: 6 });
    expect(sourceStats('')).toEqual({ lines: 0, chars: 0 });
    const long = Array.from({ length: 12 }, (_, i) => `line${i + 1}`).join('\n');
    expect(previewOf(long, 3)).toBe('line1\nline2\nline3\n… (あと 9 行)');
    expect(previewOf('a\nb')).toBe('a\nb');
  });
});
