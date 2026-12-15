import { describe, expect, it } from 'vitest';
import {
  buildRequest,
  checkRequest,
  parseRequest,
  requestFileName,
  requestIsValid,
  requestLabels,
  serializeRequest,
  REQUEST_KIND,
  REQUEST_VERSION,
  type IssueRequestInput,
} from './request.ts';

const names = (labels: string[]): IssueRequestInput => ({
  requester: { name: '山田先生', contact: 'yamada@example.jp' },
  event: { title: '〇〇小 講習会', date: '2026-12-20', note: '' },
  group: { name: '〇〇小 12/20' },
  people: { mode: 'names', labels },
  codeDays: 30,
});

const temp = (count: number): IssueRequestInput => ({
  ...names([]),
  people: { mode: 'temp', prefix: 'A-', count, start: 1, provisionalDays: 7 },
});

describe('依頼の検査', () => {
  it('正しい依頼は通る', () => {
    expect(requestIsValid(checkRequest(names(['はやぶさ', 'つばめ'])))).toBe(true);
    expect(requestIsValid(checkRequest(temp(30)))).toBe(true);
  });

  it('実施者・連絡先・グループの名前がなければ止める', () => {
    const input = names(['はやぶさ']);
    const r = checkRequest({ ...input, requester: { name: ' ', contact: '' }, group: { name: '' } });
    expect(r.errors).toEqual(['実施者の名前を入れてください', '連絡先 (コードを返す先) を入れてください', 'グループの名前を入れてください']);
  });

  it('名前の行ごとの問題 (形式・依頼の中での重複) を返す', () => {
    const r = checkRequest(names(['はやぶさ', 'http://x.jp', 'ハヤブサ']));
    expect(r.lineErrors.map((l) => l.index)).toEqual([2, 3]);
    expect(r.lineErrors[1]!.message).toBe('1 行目と同じです');
  });

  it('本名らしいものは警告だけ (止めない)。仮IDは警告しない', () => {
    const r = checkRequest(names(['山田太郎', 'はやぶさ']));
    expect(requestIsValid(r)).toBe(true);
    expect(r.warnings).toHaveLength(1);
    expect(r.warnings[0]!.index).toBe(1);
    const t = checkRequest({ ...temp(2), people: { mode: 'temp', prefix: '山田', count: 2, start: 1, provisionalDays: null } });
    expect(t.warnings).toEqual([]);
  });

  it('人数は 500 まで', () => {
    expect(checkRequest(temp(500)).errors).toEqual([]);
    expect(checkRequest(temp(501)).errors).toContain('一度に頼めるのは 500 人までです');
  });

  it('空の一覧・正しくない期限・正しくないグループの設定を止める', () => {
    expect(checkRequest(names([])).errors).toContain('ニックネームを 1 行に 1 人ずつ入れてください');
    expect(checkRequest({ ...names(['a']), codeDays: 0 }).errors).toContain('コードの期限は 1〜3000 日にしてください');
    expect(checkRequest({ ...names(['a']), group: { name: 'g', visibility: { rankingDefault: 'public', rankingMax: 'group' } } }).errors).toHaveLength(1);
    expect(checkRequest({ ...names(['a']), group: { name: 'g', loginKeep: 99 } }).errors).toContain('ログインを残す長さの指定が正しくありません');
    expect(checkRequest({ ...names(['a']), group: { name: 'g', candidates: 6 } }).errors).toContain('候補の数は 0〜5 にしてください');
  });
});

describe('依頼ファイル', () => {
  it('作って、読むと、元に戻る', () => {
    const input: IssueRequestInput = {
      ...names([' はやぶさ ', '', 'つばめ']),
      group: { name: ' 〇〇小  12/20 ', loginKeep: 'browser', hideRanking: true, noNickname: true, visibility: { rankingMax: 'group' }, candidates: 2 },
    };
    const request = buildRequest(input, new Date('2026-12-05T01:00:00Z'));
    expect(request.kind).toBe(REQUEST_KIND);
    expect(request.version).toBe(REQUEST_VERSION);
    expect(request.group.name).toBe('〇〇小 12/20');
    expect(request.people).toEqual({ mode: 'names', labels: ['はやぶさ', 'つばめ'] });
    expect(request.event.note).toBeUndefined(); // 空のメモは入れない
    const parsed = parseRequest(serializeRequest(request));
    expect(parsed).toEqual({ ok: true, request, dropped: [] });
  });

  it('仮IDの依頼も、元に戻る', () => {
    const request = buildRequest({ ...temp(3), codeDays: null });
    const parsed = parseRequest(serializeRequest(request));
    expect(parsed.ok && parsed.request).toEqual(request);
    expect(parsed.ok && requestLabels(parsed.request.people)).toEqual(['A-01', 'A-02', 'A-03']);
  });

  it('BOM つきでも読む。知らない項目は無視する', () => {
    const request = buildRequest(names(['はやぶさ']));
    const text = `﻿${JSON.stringify({ ...request, extra: 1, group: { ...request.group, color: 'red' } })}`;
    const parsed = parseRequest(text);
    expect(parsed.ok && parsed.request.group).toEqual({ name: '〇〇小 12/20' });
  });

  it('壊れたファイル・違う種類・新しい版は読まない', () => {
    expect(parseRequest('{')).toEqual({ ok: false, message: '依頼ファイルとして読めません (JSON の形式ではありません)' });
    expect(parseRequest('{"kind":"other"}')).toEqual({ ok: false, message: '依頼ファイルではありません' });
    const newer = { ...buildRequest(names(['a'])), version: REQUEST_VERSION + 1 };
    expect(parseRequest(JSON.stringify(newer))).toEqual({ ok: false, message: 'この管理アプリより新しい版の依頼ファイルです。管理アプリを新しくしてください' });
    const noPeople = { ...buildRequest(names(['a'])), people: { mode: 'names', labels: [1] } };
    expect(parseRequest(JSON.stringify(noPeople))).toEqual({ ok: false, message: '依頼ファイルの「発行する人」が正しくありません' });
  });

  it('正しくないグループの設定は、読み飛ばして知らせる', () => {
    const request = buildRequest(names(['a']));
    const text = JSON.stringify({ ...request, group: { name: 'g', loginKeep: 99, visibility: { rankingMax: 'everyone' }, candidates: 9 } });
    const parsed = parseRequest(text);
    expect(parsed.ok && parsed.request.group).toEqual({ name: 'g' });
    expect(parsed.ok && parsed.dropped).toEqual(['ログインを残す長さ', '順位表と名前を見せる範囲', '候補の数']);
  });

  it('ファイル名: グループ名と実施日。使えない文字は _', () => {
    const request = buildRequest({ ...names(['a']), group: { name: 'A/B:講習会' } });
    expect(requestFileName(request)).toBe('発行の依頼_A_B_講習会_2026-12-20.chaser-request.json');
  });
});
