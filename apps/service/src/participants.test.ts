// 管理者による参加者の操作の統合テスト: 一覧・ニックネームの付け直し・対戦から外す・まとめての失効・期限の延長

import fs from 'node:fs';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { userIdOf } from '@league/invite';
import { startService, type RunningService } from './app.js';
import type { ServiceConfig } from './config.js';
import { ADMIN, Client, DAY_MS, LABELS, clock, fixture, makeConfig, now } from './test-harness.js';

describe('参加者の操作', () => {
  let s: RunningService | null = null;
  afterEach(async () => {
    await s?.close();
    s = null;
  });
  const url = (): string => `http://localhost:${s!.port}`;
  const admin = (): Client => new Client(url(), ADMIN);
  const post = (p: string, body: unknown) => admin().req('POST', `/api/admin${p}`, body);
  async function start(over: Partial<ServiceConfig> = {}): Promise<ServiceConfig> {
    const config = makeConfig(over);
    s = await startService(config, { now });
    return config;
  }
  async function submitAs(serial: number): Promise<{ player: Client; entryId: string }> {
    const player = new Client(url());
    expect((await player.login(serial)).status).toBe(200);
    const r = await player.req('POST', '/api/league/submissions', { language: 'javascript', source: fixture('blockly_template.js') });
    expect(r.status, JSON.stringify(r.json)).toBe(201);
    return { player, entryId: r.json.entry.id as string };
  }

  it('一覧: 提出した人だけ、いちばん新しい提出で出る', async () => {
    await start();
    expect((await admin().req('GET', '/api/admin/participants')).json.participants).toEqual([]);
    const { entryId } = await submitAs(101);
    const list = (await admin().req('GET', '/api/admin/participants')).json.participants;
    expect(list).toEqual([
      {
        userId: entryId.split('.')[0],
        nickname: LABELS[101],
        codename: expect.any(String),
        rankingScope: 'all',
        nicknameScope: 'group',
        hidden: false,
        publicName: list[0].codename,
        excluded: false,
        underReview: false,
        rating: 1500,
        games: 0,
        status: 'active',
        candidates: [],
        candidateLimit: 0,
        waiting: true,
      },
    ]);
  });

  it('ニックネームを付け直すと、台帳・ログイン中の表示・提出・棋譜の名前が変わる。検査と重複も見る', async () => {
    const config = await start();
    const { player, entryId } = await submitAs(101);
    const userId = entryId.split('.')[0]!;
    const pairFile = path.join(config.dataDir, 'pairs', 'p1.json');
    fs.writeFileSync(pairFile, JSON.stringify({ id: 'p1', at: now(), a: entryId, b: 'x', names: { [entryId]: LABELS[101], x: 'x' }, seed: 1, games: [], logs: {} }));

    const r = await post(`/participants/${userId}/nickname`, { nickname: 'はやぶさ' });
    expect(r.status, JSON.stringify(r.json)).toBe(200);
    expect(r.json.participants[0].nickname).toBe('はやぶさ');
    expect((await player.req('GET', '/api/league/me')).json.nickname).toBe('はやぶさ');
    expect(JSON.parse(fs.readFileSync(path.join(config.dataDir, 'submissions', `${entryId}.json`), 'utf8')).name).toBe('はやぶさ');
    expect(JSON.parse(fs.readFileSync(pairFile, 'utf8')).names[entryId]).toBe('はやぶさ');
    expect((await admin().req('GET', '/api/admin/issued')).json.issued.find((v: { serial: number }) => v.serial === 101).nickname).toBe('はやぶさ');

    expect((await post(`/participants/${userId}/nickname`, { nickname: 'ハヤブサ' })).status).toBe(200); // 自分の名前の表記を変えるだけなら、重複ではない
    expect((await post(`/participants/${userId}/nickname`, { nickname: LABELS[202] })).status).toBe(409); // ほかの人の名前
    expect((await post(`/participants/${userId}/nickname`, { nickname: 'うざい' })).status).toBe(400);
    expect((await post('/participants/u99999/nickname', { nickname: 'あ' })).status).toBe(404);
    // まだ提出していない人も、付け直せる (台帳だけ変わる)
    const u303 = userIdOf(303);
    expect((await post(`/participants/${u303}/nickname`, { nickname: 'つばめ' })).status).toBe(200);
    expect((await admin().req('GET', '/api/admin/codes/303')).json.code.nickname).toBe('つばめ');
  });

  it('対戦から外すと、ランキングから消え、提出し直しもできない。戻すと、対戦に戻る', async () => {
    await start();
    const { player, entryId } = await submitAs(101);
    const userId = entryId.split('.')[0]!;
    expect((await post(`/participants/${userId}/excluded`, { excluded: true })).json.participants[0]).toMatchObject({ excluded: true, status: 'suspended' });
    clock.ms += 60_000;
    const again = await player.req('POST', '/api/league/submissions', { language: 'javascript', source: fixture('blockly_template.js') });
    expect(again.status).toBe(403);
    expect((await post(`/participants/${userId}/excluded`, { excluded: false })).json.participants[0]).toMatchObject({ excluded: false, status: 'active' });
    expect((await player.req('POST', '/api/league/submissions', { language: 'javascript', source: fixture('blockly_template.js') })).status).toBe(201);
    expect((await post(`/participants/${userId}/excluded`, { excluded: 'yes' })).status).toBe(400);
  });

  it('外すときのメモは管理者だけに、本人には決めた文 (なければ決まった文) だけを見せる', async () => {
    await start();
    const { player, entryId } = await submitAs(101);
    const userId = entryId.split('.')[0]!;
    const mine = async () => (await player.req('GET', '/api/league/me')).json.entries[0] as { status: string; suspendedReason?: string };
    // 決まった文 (理由は言わない)
    await post(`/participants/${userId}/excluded`, { excluded: true, note: '名前がふざけている' });
    expect(await mine()).toMatchObject({ status: 'suspended', suspendedReason: '管理者が、対戦をお休みにしています' });
    expect(JSON.stringify((await player.req('GET', '/api/league/me')).json)).not.toContain('ふざけている');
    expect((await admin().req('GET', '/api/admin/participants')).json.participants[0]).toMatchObject({ excluded: true, excludedNote: '名前がふざけている' });
    // 本人に見せる文を決めたとき
    await post(`/participants/${userId}/excluded`, { excluded: false });
    const list = (await post(`/participants/${userId}/excluded`, { excluded: true, message: '名前を変えたら戻すね' })).json.participants[0];
    expect(list).toMatchObject({ excluded: true, excludedMessage: '名前を変えたら戻すね' });
    expect(list.excludedNote).toBeUndefined(); // 外し直すと、前のメモは消える
    expect((await mine()).suspendedReason).toBe('名前を変えたら戻すね');
    // 戻すと、メモも文も消える
    expect((await post(`/participants/${userId}/excluded`, { excluded: false })).json.participants[0].excludedMessage).toBeUndefined();
    expect((await post(`/participants/${userId}/excluded`, { excluded: true, note: 'あ'.repeat(201) })).status).toBe(400);
  });

  it('まとめて失効: プログラムも消す。すでに失効している人は、残りのプログラムだけ消す。発行していない番号があれば、何もしない', async () => {
    await start();
    await submitAs(101);
    await submitAs(202);
    expect((await post('/codes/revoke', { serials: [101, 999999] })).status).toBe(404);
    expect((await post('/codes/revoke', { serials: [101, 202, 303] })).json).toEqual({ ok: true, revoked: 3, erasedPrograms: 2 });
    expect((await post('/codes/revoke', { serials: [101] })).json).toEqual({ ok: true, revoked: 0, erasedPrograms: 0 });
    expect((await post('/codes/revoke', { serials: [] })).status).toBe(400);
  });

  it('代理エントリー: その人のニックネームで、印つきで出る。まだ提出していない人にも出せる。失効・外している人・大きなプログラムの扱い', async () => {
    await start();
    const u303 = userIdOf(303);
    const src = fixture('blockly_template.js');
    const r = await post(`/participants/${u303}/submission`, { language: 'javascript', source: src });
    expect(r.status, JSON.stringify(r.json)).toBe(201);
    expect(r.json.entry).toMatchObject({ name: LABELS[303], proxy: true });
    // 本人のマイページにも、印が出る
    const player = new Client(url());
    await player.login(303);
    expect((await player.req('GET', '/api/league/me')).json.entries[0]).toMatchObject({ proxy: true });
    // 本人の提出と同じ頻度の制限
    expect((await post(`/participants/${u303}/submission`, { language: 'javascript', source: src })).status).toBe(429);
    // 64KB を超えるプログラムも、上限 (100KB) までは受け付ける (本文の大きさで断らない)
    const padded = src + '\n'.repeat(70_000);
    clock.ms += 60_000;
    expect((await post(`/participants/${u303}/submission`, { language: 'javascript', source: padded })).status).toBe(201);
    // 失効した人・外している人・いない人には出せない
    await post('/revoke', { serial: 202 });
    expect((await post(`/participants/${userIdOf(202)}/submission`, { language: 'javascript', source: src })).status).toBe(409);
    await post(`/participants/${u303}/excluded`, { excluded: true });
    clock.ms += 60_000;
    expect((await post(`/participants/${u303}/submission`, { language: 'javascript', source: src })).status).toBe(403);
    expect((await post('/participants/u99999/submission', { language: 'javascript', source: src })).status).toBe(404);
  });

  it('期限の延長: 日数・期限なし・グループの既定で延ばす。縮めない。失効したものは延ばさない。コードは変わらない', async () => {
    await start({ codeDays: 20 });
    const r = await post('/issue', { labels: ['あか', 'あお', 'きいろ'], groupName: '講習会', days: 3 });
    const [aka, ao, kiiro] = r.json.entries as { serial: number; code: string; expiresAt: number }[];
    await post('/groups/' + (await admin().req('GET', '/api/admin/groups')).json.groups.find((g: { name: string }) => g.name === '講習会').id, { validityDays: 10 });

    const byDays = await post('/codes/extend', { serials: [aka!.serial], days: 7 });
    expect(byDays.json.entries[0].expiresAt - now()).toBeGreaterThan(6 * DAY_MS);
    expect(byDays.json.entries[0].code).toBe(aka!.code);
    expect((await post('/codes/extend', { serials: [aka!.serial], days: 2 })).json.entries).toEqual([]); // 縮めない
    const byGroup = await post('/codes/extend', { serials: [ao!.serial] }); // グループの既定 (10 日)
    expect(byGroup.json.entries[0].expiresAt - now()).toBeGreaterThan(9 * DAY_MS);
    await post('/revoke', { serial: kiiro!.serial });
    const none = await post('/codes/extend', { serials: [kiiro!.serial, aka!.serial], noExpiry: true });
    expect(none.json.entries).toEqual([expect.objectContaining({ serial: aka!.serial, expiresAt: null })]);
    expect((await post('/codes/extend', { serials: [aka!.serial], days: 0 })).status).toBe(400);
  });
});
