// グループの中の順位の統合テスト: 全体の順位表を、本人のグループの人だけに絞って、順位を付け直す。
// 参加者は、自分のグループだけを見る (グループの名前は返さない)。公開申請のグループと、管理者が「見せない」にしたグループは、見られない

import { afterEach, describe, expect, it } from 'vitest';
import { startService, type RunningService } from './app.js';
import { ADMIN, Client, fixture, makeConfig, now } from './test-harness.js';

type Row = { rank: number; name: string; overallRank?: number };

describe('グループの中の順位', () => {
  let s: RunningService | null = null;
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

  /** ログインして提出し、成績を直接つける (rating が高いほど上。games: 10 以上で順位がつく) */
  async function play(code: string, rating: number, games = 10): Promise<Client> {
    const player = anon();
    expect((await player.req('POST', '/api/league/login', { code })).status).toBe(200);
    const r = await player.req('POST', '/api/league/submissions', { language: 'javascript', source: fixture('blockly_template.js') });
    expect(r.status, JSON.stringify(r.json)).toBe(201);
    const e = s!.service.league.entry(r.json.entry.id as string) as { games: number; rating: number; rd: number; ratedAt: number };
    Object.assign(e, { games, rating, rd: 50, ratedAt: now() });
    return player;
  }

  /** 講習会 (A・C) と日ごろ (B) と公開申請 (D)。全体の並びは A1 > B1 > A2 > D1、C1 は試合が足りない */
  async function setup() {
    s = await startService(makeConfig(), { now });
    const [a1, a2, c1] = await issue(['エーいち', 'エーに', 'シーいち'], '講習会');
    const [b1] = await issue(['ビーいち'], '日ごろ');
    const [d1] = await issue(['ディーいち']);
    return {
      a1: await play(a1!.code, 1900),
      b1: await play(b1!.code, 1800),
      a2: await play(a2!.code, 1700),
      d1: await play(d1!.code, 1600),
      c1: await play(c1!.code, 1500, 3),
      groupId: (await admin().req('GET', '/api/admin/groups')).json.groups.find((g: { name: string }) => g.name === '講習会').id as number,
    };
  }

  it('参加者は、自分のグループの人だけの順位を見る。順位は付け直し、全体の順位も付く。グループの名前は返さない', async () => {
    const { a2 } = await setup();
    expect((await a2.req('GET', '/api/league/me')).json.groupRanking).toBe(true);
    const r = await a2.req('GET', '/api/league/ranking?scope=group');
    expect(r.status).toBe(200);
    expect(r.json.ranked.map((x: Row) => [x.rank, x.name, x.overallRank])).toEqual([
      [1, 'エーいち', 1],
      [2, 'エーに', 3],
    ]);
    expect(r.json.provisional.map((x: Row) => [x.name, x.overallRank])).toEqual([['シーいち', 0]]);
    // AI はそのまま、グループの名前は入らない
    expect(Array.isArray(r.json.anchors)).toBe(true);
    expect(JSON.stringify(r.json)).not.toContain('講習会');
    // 全体の表は、いままでどおり (全体の順位の印は付かない)。ほかのグループの人は、既定では呼び名
    const all = await a2.req('GET', '/api/league/ranking');
    expect(all.json.ranked.map((x: Row) => x.name)).toEqual(['エーいち', expect.any(String), 'エーに', expect.any(String)]);
    expect(all.json.ranked[1].name).not.toBe('ビーいち');
    expect(all.json.ranked[0].overallRank).toBeUndefined();
  });

  it('マイページの参加者に、全体の順位とグループの中の順位が付く', async () => {
    const { a2, b1, d1, c1 } = await setup();
    expect((await a2.req('GET', '/api/league/me')).json.entries[0]).toMatchObject({ rank: 3, groupRank: 2 });
    // 1 人だけのグループでも、グループの中の順位は付く
    expect((await b1.req('GET', '/api/league/me')).json.entries[0]).toMatchObject({ rank: 2, groupRank: 1 });
    // 公開申請の人は、全体の順位だけ
    const d = (await d1.req('GET', '/api/league/me')).json.entries[0];
    expect(d.rank).toBe(4);
    expect(d.groupRank).toBeUndefined();
    // 試合が足りない人は、どちらも付かない
    const c = (await c1.req('GET', '/api/league/me')).json.entries[0];
    expect(c.rank).toBeUndefined();
    expect(c.groupRank).toBeUndefined();
  });

  it('公開申請のグループの人と、ログインしていない人は、グループの中の順位を見られない', async () => {
    const { d1 } = await setup();
    expect((await d1.req('GET', '/api/league/me')).json.groupRanking).toBe(false);
    expect((await d1.req('GET', '/api/league/ranking?scope=group')).status).toBe(403);
    expect((await admin().req('POST', '/api/admin/settings', { publicRankingHours: 1 })).status).toBe(200);
    expect((await anon().req('GET', '/api/league/ranking')).status).toBe(200);
    expect((await anon().req('GET', '/api/league/ranking?scope=group')).status).toBe(401);
  });

  it('管理者が「見せない」にしたグループは、見られない。戻すと、また見られる', async () => {
    const { a1, groupId } = await setup();
    const off = await admin().req('POST', `/api/admin/groups/${groupId}`, { showRanking: false });
    expect(off.status).toBe(200);
    expect(off.json.groups.find((g: { id: number }) => g.id === groupId).hideRanking).toBe(true);
    expect((await a1.req('GET', '/api/league/me')).json.groupRanking).toBe(false);
    expect((await a1.req('GET', '/api/league/me')).json.entries[0].groupRank).toBeUndefined();
    expect((await a1.req('GET', '/api/league/ranking?scope=group')).status).toBe(403);

    const on = await admin().req('POST', `/api/admin/groups/${groupId}`, { showRanking: true });
    expect(on.json.groups.find((g: { id: number }) => g.id === groupId).hideRanking).toBeUndefined();
    expect((await a1.req('GET', '/api/league/ranking?scope=group')).status).toBe(200);
    // 形が違うものは断る。公開申請のグループは変えられない
    expect((await admin().req('POST', `/api/admin/groups/${groupId}`, { showRanking: 'no' })).status).toBe(400);
    expect((await admin().req('POST', '/api/admin/groups/0', { showRanking: false })).status).toBe(409);
  });

  it('管理 API: グループを選んだ順位表 (見せない設定でも、公開申請のグループでも見られる)。ないグループは 404', async () => {
    const { groupId } = await setup();
    await admin().req('POST', `/api/admin/groups/${groupId}`, { showRanking: false });
    const r = await admin().req('GET', `/api/admin/ranking?group=${groupId}`);
    expect(r.status).toBe(200);
    expect(r.json.ranked.map((x: Row) => [x.rank, x.name, x.overallRank])).toEqual([
      [1, 'エーいち', 1],
      [2, 'エーに', 3],
    ]);
    const pub = await admin().req('GET', '/api/admin/ranking?group=0');
    expect(pub.json.ranked.map((x: Row) => [x.rank, x.name, x.overallRank])).toEqual([[1, 'ディーいち', 4]]);
    expect((await admin().req('GET', '/api/admin/ranking?group=999')).status).toBe(404);
    expect((await admin().req('GET', '/api/admin/ranking?group=x')).status).toBe(404);
    expect((await admin().req('GET', '/api/admin/ranking')).json.ranked).toHaveLength(4);
  });
});
