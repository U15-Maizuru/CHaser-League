import { describe, expect, it } from 'vitest';
import { userIdOfSerial } from '@league/invite/client';
import type { IssuedView, ParticipantView } from '../../shared/ipc';
import { battleText, filterPeople, joinPeople, type PeopleFilter } from './peopleLogic';

const code = (serial: number, over: Partial<IssuedView> = {}): IssuedView => ({
  serial,
  nickname: `n${serial}`,
  group: 1,
  groupName: '講習会',
  issuedAt: 0,
  expiresAt: null,
  status: 'active',
  hasProgram: false,
  ...over,
});
const person = (serial: number, over: Partial<ParticipantView> = {}): ParticipantView => ({
  userId: userIdOfSerial(serial),
  nickname: `n${serial}`,
  codename: 'ミントのタコ',
  rankingScope: 'all',
  nicknameScope: 'group',
  hidden: false,
  publicName: 'ミントのタコ',
  excluded: false,
  underReview: false,
  rating: 1500,
  games: 0,
  status: 'active',
  ...over,
});
const none: PeopleFilter = { query: '', group: '', code: 'all', program: 'all' };

it('試合を待っている人・優先にしている人で絞れる', () => {
  const rows = joinPeople([code(1), code(2), code(3)], [person(1, { waiting: true }), person(2, { waiting: true, priority: true })]);
  const names = (program: PeopleFilter['program']) => filterPeople(rows, { ...none, program }).map((r) => r.nickname);
  expect(names('waiting')).toEqual(['n1', 'n2']);
  expect(names('priority')).toEqual(['n2']);
});

describe('参加者の一覧: 突き合わせ', () => {
  it('コードとエントリーを、ユーザー ID で突き合わせて、1 人 1 行にする。コードだけの人・エントリーだけの人も、行になる', () => {
    const issued = [code(30), code(20), code(10)];
    const rows = joinPeople(issued, [person(20), person(99)]);
    // コードの一覧の順。コードの記録がない人 (99) は、最後
    expect(rows.map((r) => [r.userId, r.code?.serial ?? null, r.participant !== null])).toEqual([
      [userIdOfSerial(30), 30, false],
      [userIdOfSerial(20), 20, true],
      [userIdOfSerial(10), 10, false],
      [userIdOfSerial(99), null, true],
    ]);
  });

  it('違う通し番号の人を、取り違えない (ユーザー ID は、通し番号から決まる)', () => {
    const rows = joinPeople([code(1), code(2)], [person(2, { rating: 1700 })]);
    expect(rows[0]!.participant).toBeNull();
    expect(rows[1]!.participant?.rating).toBe(1700);
  });

  it('空の一覧でも、動く', () => {
    expect(joinPeople([], [])).toEqual([]);
    expect(joinPeople([], [person(5)])).toHaveLength(1);
  });
});

describe('参加者の一覧: 絞り込み', () => {
  const rows = joinPeople(
    [
      code(1, { nickname: 'あきら', group: 1, groupName: '舞鶴の講習会', hasProgram: true }),
      code(2, { nickname: 'いずみ', group: 2, groupName: '運営', status: 'revoked', hasProgram: false }),
      code(3, { nickname: 'うらら', group: 1, groupName: '舞鶴の講習会', status: 'expired', hasProgram: true }),
    ],
    [person(1, { nickname: 'あきら' }), person(99, { nickname: 'おとは' })],
  );
  const names = (f: Partial<PeopleFilter>) => filterPeople(rows, { ...none, ...f }).map((r) => r.nickname);

  it('条件がなければ、全員', () => {
    expect(names({})).toEqual(['あきら', 'いずみ', 'うらら', 'おとは']);
  });

  it('文字で探す: ニックネーム・グループの名前・通し番号。前後の空白は無視する', () => {
    expect(names({ query: 'いず' })).toEqual(['いずみ']);
    expect(names({ query: '舞鶴' })).toEqual(['あきら', 'うらら']);
    expect(names({ query: '  いずみ  ' })).toEqual(['いずみ']);
    expect(names({ query: '3' })).toEqual(['うらら']);
    expect(names({ query: 'ない' })).toEqual([]);
  });

  it('グループで絞る: コードの記録がない人は、どのグループにも入らない', () => {
    expect(names({ group: '1' })).toEqual(['あきら', 'うらら']);
    expect(names({ group: '2' })).toEqual(['いずみ']);
  });

  it('コードの状態で絞る: 有効・期限切れ・失効・コードなし', () => {
    expect(names({ code: 'active' })).toEqual(['あきら']);
    expect(names({ code: 'expired' })).toEqual(['うらら']);
    expect(names({ code: 'revoked' })).toEqual(['いずみ']);
    expect(names({ code: 'none' })).toEqual(['おとは']);
  });

  it('プログラムの有無で絞る: 分からない人 (コードの記録がない) は、どちらにも入らない', () => {
    expect(names({ program: 'yes' })).toEqual(['あきら', 'うらら']);
    expect(names({ program: 'no' })).toEqual(['いずみ']);
  });

  it('条件は、すべて満たすものだけ', () => {
    expect(names({ group: '1', code: 'active', program: 'yes' })).toEqual(['あきら']);
    expect(names({ query: '舞鶴', code: 'expired' })).toEqual(['うらら']);
  });
});

describe('対戦の状態の文', () => {
  it('エントリーしていない人・外している人・対戦中・停止中・終了', () => {
    expect(battleText(null)).toBe('未エントリー');
    expect(battleText(person(1, { excluded: true }))).toBe('対戦から外しています');
    expect(battleText(person(1))).toBe('対戦中');
    expect(battleText(person(1, { underReview: true }))).toContain('許可待ち');
    expect(battleText(person(1, { status: 'suspended' }))).toContain('停止中');
    expect(battleText(person(1, { status: 'retired' }))).toContain('対戦終了');
  });
});
