// 順位表と名前を見せる範囲の統合テスト: 本人が選ぶ範囲 (順位表にのせる・ニックネームを見せる)、グループの最初の値と上限、
// 見る人 (同じグループ・ほかのグループ・ログインなし・管理者・掲示用) による違い

import fs from 'node:fs';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { startService, type RunningService } from './app.js';
import { isCodename } from './codename.js';
import type { ServiceConfig } from './config.js';
import { ADMIN, Client, fixture, makeConfig, now } from './test-harness.js';

type Row = { rank: number; name: string; overallRank?: number; visibility?: string };
const names = (r: { ranked: Row[]; provisional: Row[] }): string[] => [...r.ranked, ...r.provisional].map((x) => x.name);

describe('順位表と名前を見せる範囲', () => {
  let s: RunningService | null = null;
  let config: ServiceConfig;
  afterEach(async () => {
    await s?.close();
    s = null;
  });
  const url = (): string => `http://localhost:${s!.port}`;
  const admin = (): Client => new Client(url(), ADMIN);
  const anon = (): Client => new Client(url());

  async function issue(labels: string[], groupName?: string): Promise<{ serial: number; code: string }[]> {
    const r = await admin().req('POST', '/api/admin/issue', { labels, ...(groupName ? { groupName } : {}) });
    expect(r.status, JSON.stringify(r.json)).toBe(201);
    return r.json.entries;
  }

  /** ログインして提出し、成績を直接つける (rating が高いほど上。10 試合で順位がつく) */
  async function play(code: string, rating: number): Promise<{ player: Client; entryId: string; userId: string }> {
    const player = anon();
    expect((await player.req('POST', '/api/league/login', { code })).status).toBe(200);
    const r = await player.req('POST', '/api/league/submissions', { language: 'javascript', source: fixture('blockly_template.js') });
    expect(r.status, JSON.stringify(r.json)).toBe(201);
    const entryId = r.json.entry.id as string;
    Object.assign(s!.service.league.entry(entryId) as object, { games: 10, rating, rd: 50, ratedAt: now() });
    return { player, entryId, userId: entryId.split('.')[0]! };
  }

  /** 講習会 (A1・A2) と日ごろ (B1)。並びは A1 > B1 > A2 */
  async function setup() {
    config = makeConfig();
    s = await startService(config, { now });
    const [a1, a2] = await issue(['エーいち', 'エーに'], '講習会');
    const [b1] = await issue(['ビーいち'], '日ごろ');
    const groups = (await admin().req('GET', '/api/admin/groups')).json.groups as { id: number; name: string }[];
    return {
      a1: await play(a1!.code, 1900),
      b1: await play(b1!.code, 1800),
      a2: await play(a2!.code, 1700),
      groupA: groups.find((g) => g.name === '講習会')!.id,
    };
  }

  const ranking = async (c: Client, q = '') => (await c.req('GET', `/api/league/ranking${q}`)).json as { ranked: Row[]; provisional: Row[] };
  const setProfile = (c: Client, body: unknown) => c.req('POST', '/api/league/me/profile', body);

  it('既定: みんなの順位表にのり、ニックネームは同じグループの人だけ。ほかのグループの人には呼び名 (順位表・対戦の一覧・再生で同じ)', async () => {
    const { a1, b1 } = await setup();
    const fromB = await ranking(b1.player);
    expect(fromB.ranked.map((r) => r.rank)).toEqual([1, 2, 3]);
    const [first, self, third] = names(fromB);
    expect(self).toBe('ビーいち'); // 自分は、いつもニックネーム
    expect(isCodename(first!) && isCodename(third!)).toBe(true);
    expect(names(await ranking(a1.player))).toEqual(['エーいち', expect.any(String), 'エーに']);

    // 対戦の記録の名前も、同じ決め方
    fs.writeFileSync(path.join(config.dataDir, 'pairs', 'p1.json'), JSON.stringify({ id: 'p1', at: now(), a: a1.entryId, b: b1.entryId, names: { [a1.entryId]: 'エーいち', [b1.entryId]: 'ビーいち' }, seed: 1, games: [], logs: {} }));
    expect((await b1.player.req('GET', '/api/league/pairs/p1')).json.pair.names[a1.entryId]).toBe(first);

    // 「参加者みんな」にすると、ほかのグループの人にもニックネーム
    expect((await setProfile(a1.player, { nickname: 'all' })).status).toBe(200);
    expect(names(await ranking(b1.player))[0]).toBe('エーいち');
  });

  it('「のせない」: どの順位表にものらず、ほかの人の順位は詰めて付け直す。マイページには、のせていたら何位かが見える', async () => {
    const { a1, b1, a2 } = await setup();
    expect((await setProfile(a1.player, { ranking: 'none' })).json.profile.ranking).toBe('none');
    expect((await ranking(b1.player)).ranked.map((r) => r.rank)).toEqual([1, 2]);
    expect(names(await ranking(a2.player, '?scope=group'))).toEqual(['エーに']);
    const me = (await a1.player.req('GET', '/api/league/me')).json;
    expect(me.entries[0]).toMatchObject({ rank: 1, groupRank: 1 });
    // ほかの人の順位も、のっている人の中での順位
    expect((await b1.player.req('GET', '/api/league/me')).json.entries[0].rank).toBe(1);
    // 管理者には全員が見え、本人の選択が付く。掲示用は、参加者が見るのと同じ
    const all = (await admin().req('GET', '/api/admin/ranking')).json;
    expect(all.ranked.map((r: Row) => [r.rank, r.name, r.visibility])).toEqual([
      [1, 'エーいち', 'none'],
      [2, 'ビーいち', 'all'],
      [3, 'エーに', 'all'],
    ]);
    const posting = (await admin().req('GET', '/api/admin/ranking?posting=1')).json;
    expect(posting.ranked.map((r: Row) => r.rank)).toEqual([1, 2]);
    expect(posting.ranked.every((r: Row) => r.visibility === undefined && isCodename(r.name))).toBe(true);
  });

  it('「グループの順位表だけ」: グループの表にはのり、みんなの表にはのらない (グループの表の全体の順位は 0)', async () => {
    const { a1, b1, a2, groupA } = await setup();
    expect((await setProfile(a1.player, { ranking: 'group' })).status).toBe(200);
    expect((await ranking(b1.player)).ranked).toHaveLength(2);
    const group = await ranking(a2.player, '?scope=group');
    expect(group.ranked.map((r) => [r.rank, r.name, r.overallRank])).toEqual([
      [1, 'エーいち', 0],
      [2, 'エーに', 2],
    ]);
    // 掲示用のグループの表は、グループの人が見るのと同じ (名前はニックネーム)
    const posting = (await admin().req('GET', `/api/admin/ranking?group=${groupA}&posting=1`)).json;
    expect(posting.ranked.map((r: Row) => [r.rank, r.name])).toEqual([
      [1, 'エーいち'],
      [2, 'エーに'],
    ]);
  });

  it('グループの最初の値と上限: 選んでいない人には最初の値、上限より広いものは選べず、選んでいたものも上限で狭まる', async () => {
    const { a1, b1, groupA } = await setup();
    expect((await setProfile(a1.player, { ranking: 'public', nickname: 'all' })).status).toBe(200);
    const update = (visibility: unknown) => admin().req('POST', `/api/admin/groups/${groupA}`, { visibility });
    expect((await update({ rankingDefault: 'all', rankingMax: 'group' })).status).toBe(400); // 最初の値を、上限より広くはできない
    expect((await update({ rankingMax: 'wide' })).status).toBe(400);
    const r = await update({ rankingDefault: 'group', rankingMax: 'group', nicknameMax: 'group' });
    expect(r.status, JSON.stringify(r.json)).toBe(200);
    expect(r.json.groups.find((g: { id: number }) => g.id === groupA).visibility).toEqual({ rankingDefault: 'group', rankingMax: 'group', nicknameMax: 'group' });

    const me = (await a1.player.req('GET', '/api/league/me')).json.profile;
    expect(me).toMatchObject({ ranking: 'group', nickname: 'group', rankingChoices: ['none', 'group'], nicknameChoices: ['group'] });
    expect((await setProfile(a1.player, { ranking: 'all' })).status).toBe(400);
    expect(names(await ranking(b1.player))).toEqual(['ビーいち']);

    // 上限を外すと、本人が選んでいたものに戻る
    expect((await update({})).status).toBe(200);
    expect((await a1.player.req('GET', '/api/league/me')).json.profile).toMatchObject({ ranking: 'public', nickname: 'all' });
  });

  it('前の形の「公開ランキングに出してよい」は、順位表もニックネームも「だれでも」と読む', async () => {
    const { a1 } = await setup();
    await s!.close();
    const file = path.join(config.dataDir, 'profiles.json');
    const profiles = (fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, 'utf8')) : {}) as Record<string, { showNickname?: boolean }>;
    profiles[a1.userId] = { ...profiles[a1.userId], showNickname: true };
    fs.writeFileSync(file, JSON.stringify(profiles));
    s = await startService(config, { now });
    // 前のサーバーのログイン (クッキー) は、同じ秘密鍵なので、そのまま使える
    const player = anon();
    player.cookie = a1.player.cookie;
    expect((await player.req('GET', '/api/league/me')).json.profile).toMatchObject({ ranking: 'public', nickname: 'public' });
    // 片方を選び直すと、もう片方は「だれでも」のまま残る
    expect((await setProfile(player, { nickname: 'group' })).json.profile).toMatchObject({ ranking: 'public', nickname: 'group' });
  });
});
