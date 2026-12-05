// 仮のニックネーム (仮ID) の統合テスト: 講習会の前に、仮IDでコードを作って配る。名前が決まるまで、仮IDはどの画面にも出さず、呼び名で出す

import fs from 'node:fs';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { userIdOf } from '@league/invite';
import { startService, type RunningService } from './app.js';
import type { ServiceConfig } from './config.js';
import { ADMIN, Client, DAY_MS, clock, fixture, makeConfig, now } from './test-harness.js';

describe('仮のニックネーム (仮ID)', () => {
  let s: RunningService | null = null;
  afterEach(async () => {
    await s?.close();
    s = null;
  });
  const url = (): string => `http://localhost:${s!.port}`;
  const admin = (): Client => new Client(url(), ADMIN);
  const anon = (): Client => new Client(url());
  async function start(): Promise<ServiceConfig> {
    const config = makeConfig();
    s = await startService(config, { now });
    return config;
  }
  async function issueTemp(labels: string[]): Promise<{ serial: number; code: string; provisional?: boolean }[]> {
    const r = await admin().req('POST', '/api/admin/issue', { labels, groupName: '講習会', provisional: true });
    expect(r.status, JSON.stringify(r.json)).toBe(201);
    return r.json.entries;
  }
  async function submit(code: string): Promise<{ player: Client; entryId: string; userId: string }> {
    const player = anon();
    expect((await player.req('POST', '/api/league/login', { code })).status).toBe(200);
    const r = await player.req('POST', '/api/league/submissions', { language: 'javascript', source: fixture('blockly_template.js') });
    expect(r.status, JSON.stringify(r.json)).toBe(201);
    const entryId = r.json.entry.id as string;
    // 順位表には、1 試合以上した人だけが出る。試合の代わりに、成績を直接つける
    (s!.service.league.entry(entryId) as { games: number }).games = 1;
    return { player, entryId, userId: entryId.split('.')[0]! };
  }

  it('仮IDで発行すると、印がつく。一覧とカードの元の値にも出る。ふつうの発行は、印がつかない', async () => {
    await start();
    const entries = await issueTemp(['A-01', 'A-02']);
    expect(entries.map((e) => e.provisional)).toEqual([true, true]);
    const normal = await admin().req('POST', '/api/admin/issue', { labels: ['はやぶさ'], groupName: '日ごろ' });
    expect(normal.json.entries[0].provisional).toBeUndefined();

    const issued = (await admin().req('GET', '/api/admin/issued')).json.issued as { nickname: string; provisional?: boolean }[];
    expect(issued.find((v) => v.nickname === 'A-01')!.provisional).toBe(true);
    expect(issued.find((v) => v.nickname === 'はやぶさ')!.provisional).toBeUndefined();
    expect((await admin().req('GET', `/api/admin/codes/${entries[0]!.serial}`)).json.code.provisional).toBe(true);
    // 指定の形が正しくなければ断る
    expect((await admin().req('POST', '/api/admin/issue', { labels: ['B-01'], groupName: '講習会', provisional: 'yes' })).status).toBe(400);
  });

  it('名前が決まるまで、仮IDは、ログインした本人にも、ランキング・提出・棋譜にも出ない (呼び名で出る)', async () => {
    const config = await start();
    const [a] = await issueTemp(['A-01', 'A-02']);
    const { player, entryId, userId } = await submit(a!.code);
    const me = (await player.req('GET', '/api/league/me')).json;
    const codename = me.profile.codename as string;
    expect(me.provisional).toBe(true);
    expect(me.nickname).toBe(codename);
    expect(me.entries[0].name).toBe(codename);
    expect((await player.req('GET', `/api/league/me/entries/${entryId}/source`)).json.name).toBe(codename);

    // ランキング: ログインしている人の表示も、公開の表示も、呼び名
    const ranking = await player.req('GET', '/api/league/ranking');
    expect(JSON.stringify(ranking.json)).not.toContain('A-01');
    expect([...ranking.json.ranked, ...ranking.json.provisional].map((r: { name: string }) => r.name)).toContain(codename);
    expect((await admin().req('POST', '/api/admin/settings', { publicRankingHours: 1 })).status).toBe(200);
    const publicRanking = await anon().req('GET', '/api/league/ranking');
    expect(publicRanking.status).toBe(200);
    expect(JSON.stringify(publicRanking.json)).not.toContain('A-01');
    expect(JSON.stringify((await admin().req('GET', '/api/admin/ranking')).json)).not.toContain('A-01');

    // 棋譜の名前 (保存してあるのは、台帳のニックネームのまま)
    fs.writeFileSync(path.join(config.dataDir, 'pairs', 'p1.json'), JSON.stringify({ id: 'p1', at: now(), a: entryId, b: 'x', names: { [entryId]: 'A-01', x: 'x' }, seed: 1, games: [], logs: {} }));
    const pair = await player.req('GET', '/api/league/pairs/p1');
    expect(pair.json.pair.names[entryId]).toBe(codename);

    // 管理者には、仮ID (台帳のニックネーム) と、呼び名の両方が見える
    const row = (await admin().req('GET', '/api/admin/participants')).json.participants.find((p: { userId: string }) => p.userId === userId);
    expect(row.nickname).toBe('A-01');
    expect(row.publicName).toBe(codename);
  });

  it('管理者が名前を付け直すと、仮IDの印が外れ、新しい名前が出る (ログインした人どうしの表示)。公開は、本人が許可するまで呼び名のまま', async () => {
    await start();
    const [a, b] = await issueTemp(['A-01', 'A-02']);
    const { player, userId } = await submit(a!.code);
    const other = await submit(b!.code);
    const codename = (await player.req('GET', '/api/league/me')).json.profile.codename as string;

    expect((await admin().req('POST', `/api/admin/participants/${userId}/nickname`, { nickname: 'はやぶさ' })).status).toBe(200);
    const me = (await player.req('GET', '/api/league/me')).json;
    expect(me.provisional).toBe(false);
    expect(me.nickname).toBe('はやぶさ');
    expect((await admin().req('GET', '/api/admin/issued')).json.issued.find((v: { serial: number }) => v.serial === a!.serial).provisional).toBeUndefined();

    const names = (r: { json: { ranked: { name: string }[]; provisional: { name: string }[] } }): string[] => [...r.json.ranked, ...r.json.provisional].map((x) => x.name);
    const inside = await other.player.req('GET', '/api/league/ranking');
    expect(names(inside)).toContain('はやぶさ');
    expect(JSON.stringify(inside.json)).not.toContain('A-02');

    expect((await admin().req('POST', '/api/admin/settings', { publicRankingHours: 1 })).status).toBe(200);
    // 公開の順位表には、本人が「だれでも」にするまで、のらない。のせても、ニックネームを「だれでも」にするまで、呼び名
    expect(names(await anon().req('GET', '/api/league/ranking'))).toEqual([]);
    expect((await player.req('POST', '/api/league/me/profile', { ranking: 'public' })).status).toBe(200);
    expect(names(await anon().req('GET', '/api/league/ranking'))).toEqual([codename]);
    expect((await player.req('POST', '/api/league/me/profile', { nickname: 'public' })).status).toBe(200);
    expect(names(await anon().req('GET', '/api/league/ranking'))).toEqual(['はやぶさ']);
  });

  it('ログインしている人にも、仮IDはニックネームとして出ない。ふつうの発行の人は、これまでどおり', async () => {
    await start();
    const [a] = await issueTemp(['A-01']);
    const r = await admin().req('POST', '/api/admin/issue', { labels: ['つばめ'], groupName: '日ごろ' });
    const plain = await submit(r.json.entries[0].code);
    const temp = await submit(a!.code);
    expect((await plain.player.req('GET', '/api/league/me')).json).toMatchObject({ nickname: 'つばめ', provisional: false });
    expect((await temp.player.req('GET', '/api/league/me')).json.nickname).not.toBe('A-01');
    const ranking = (await plain.player.req('GET', '/api/league/ranking')).json as { ranked: { name: string }[]; provisional: { name: string }[] };
    const names = [...ranking.ranked, ...ranking.provisional].map((x) => x.name);
    expect(names).toContain('つばめ');
    expect(names).not.toContain('A-01');
  });

  describe('仮IDの期限 (コードの期限とは別)', () => {
    type Row = { serial: number; status: string; expiresAt: number | null; provisionalExpiresAt?: number; provisional?: boolean };
    const rowOf = async (serial: number): Promise<Row> => ((await admin().req('GET', '/api/admin/issued')).json.issued as Row[]).find((v) => v.serial === serial)!;
    const issue = (body: Record<string, unknown>) => admin().req('POST', '/api/admin/issue', { labels: ['A-01'], groupName: '講習会', provisional: true, ...body });
    const login = (code: string) => anon().req('POST', '/api/league/login', { code });

    it('コードが無期限でも、仮IDは 7 日 (既定)。過ぎると使えなくなり、名前が決まると、コードの期限だけになる', async () => {
      await start();
      const r = await issue({ noExpiry: true });
      expect(r.status, JSON.stringify(r.json)).toBe(201);
      const [a] = r.json.entries as { serial: number; code: string; expiresAt: number | null }[];
      const row = await rowOf(a!.serial);
      expect(row.expiresAt).toBeNull(); // コードは無期限
      expect(row.provisionalExpiresAt).toBeGreaterThan(now() + 6 * DAY_MS);
      expect(row.provisionalExpiresAt).toBeLessThanOrEqual(now() + 8 * DAY_MS);
      expect(a!.expiresAt).toBe(row.provisionalExpiresAt); // カードに出る期限は、効くほう

      const player = anon();
      expect((await player.req('POST', '/api/league/login', { code: a!.code })).status).toBe(200);
      clock.ms += 8 * DAY_MS;
      expect((await player.req('GET', '/api/league/me')).status).toBe(401); // すでにあるログインも、期限まで
      const denied = await login(a!.code);
      expect(denied.status).toBe(401);
      expect(denied.json.error).toContain('仮のID');
      expect((await rowOf(a!.serial)).status).toBe('expired');

      // 名前が決まると、仮IDの期限はなくなり、コードの期限 (無期限) だけが残る
      const userId = userIdOf(a!.serial);
      expect((await admin().req('POST', `/api/admin/participants/${userId}/nickname`, { nickname: 'はやぶさ' })).status).toBe(200);
      const after = await rowOf(a!.serial);
      expect(after.status).toBe('active');
      expect(after.provisionalExpiresAt).toBeUndefined();
      expect((await login(a!.code)).status).toBe(200);
    });

    it('期限が切れた仮IDの人も、期限を延ばせば、また使える (復活)。失効した人は、戻らない', async () => {
      await start();
      const [a, b] = (await issue({ labels: ['A-01', 'A-02'], noExpiry: true })).json.entries as { serial: number; code: string }[];
      clock.ms += 8 * DAY_MS;
      expect((await login(a!.code)).status).toBe(401);
      expect((await rowOf(a!.serial)).status).toBe('expired');

      const extended = await admin().req('POST', '/api/admin/codes/extend', { serials: [a!.serial], days: 7 });
      expect(extended.status, JSON.stringify(extended.json)).toBe(200);
      expect(extended.json.entries).toHaveLength(1);
      expect((await rowOf(a!.serial)).status).toBe('active');
      expect((await login(a!.code)).status).toBe(200);
      expect((await rowOf(a!.serial)).provisionalExpiresAt).toBeGreaterThan(now());

      // 縮めない: いまより短い日数では、変わらない
      const before = (await rowOf(a!.serial)).provisionalExpiresAt;
      expect((await admin().req('POST', '/api/admin/codes/extend', { serials: [a!.serial], days: 1 })).json.entries).toHaveLength(0);
      expect((await rowOf(a!.serial)).provisionalExpiresAt).toBe(before);
      // 期限なしにすると、仮IDの期限もなくなる
      expect((await admin().req('POST', '/api/admin/codes/extend', { serials: [a!.serial], noExpiry: true })).json.entries).toHaveLength(1);
      expect((await rowOf(a!.serial)).provisionalExpiresAt).toBeUndefined();

      // 失効した人は、延ばしても戻らない
      await admin().req('POST', '/api/admin/revoke', { serial: b!.serial });
      expect((await admin().req('POST', '/api/admin/codes/extend', { serials: [b!.serial], days: 7 })).json.entries).toHaveLength(0);
      expect((await login(b!.code)).status).toBe(401);
    });

    it('日数を決められる。null は、仮IDの期限なし。コードの期限が先に来れば、そちらが効く。不正な指定は断る', async () => {
      await start();
      const [short] = (await issue({ labels: ['A-01'], noExpiry: true, provisionalDays: 3 })).json.entries as { serial: number; code: string }[];
      const [forever] = (await issue({ labels: ['A-02'], noExpiry: true, provisionalDays: null })).json.entries as { serial: number; code: string }[];
      const [codeFirst] = (await issue({ labels: ['A-03'], days: 2 })).json.entries as { serial: number; code: string }[];
      expect((await rowOf(forever!.serial)).provisionalExpiresAt).toBeUndefined();
      clock.ms += 4 * DAY_MS;
      expect((await login(short!.code)).status).toBe(401);
      expect((await login(forever!.code)).status).toBe(200);
      const denied = await login(codeFirst!.code);
      expect(denied.status).toBe(401);
      expect(denied.json.error).toContain('参加コードの期限'); // コードの期限が先に切れた

      for (const bad of [0, -1, 1.5, 'x', true, 3001]) {
        expect((await issue({ labels: ['B-01'], provisionalDays: bad })).status, String(bad)).toBe(400);
      }
      // 仮IDでないときは、指定できない
      expect((await admin().req('POST', '/api/admin/issue', { labels: ['はと'], groupName: '日ごろ', provisionalDays: 3 })).status).toBe(400);
    });

    it('ふつうの発行は、これまでどおり (仮IDの期限はつかない)', async () => {
      await start();
      const r = await admin().req('POST', '/api/admin/issue', { labels: ['つばめ'], groupName: '日ごろ', days: 30 });
      const row = await rowOf(r.json.entries[0].serial);
      expect(row.provisionalExpiresAt).toBeUndefined();
      expect(row.expiresAt).toBe(r.json.entries[0].expiresAt);
    });
  });
});
