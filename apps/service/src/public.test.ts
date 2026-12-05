// 期限つきの切り替え (ランキングの公開・公開申請の受付) と、公開ランキングでの名前 (呼び名・本人の許可・管理者の非表示) の統合テスト

import { afterEach, describe, expect, it } from 'vitest';
import { isCodename } from './codename.js';
import { startService, type RunningService } from './app.js';
import type { ServiceConfig } from './config.js';
import { ADMIN, Client, LABELS, SERIALS, clock, fixture, makeConfig, now } from './test-harness.js';
import { ACTIVITY_MIN_PLAYERS } from './core.js';

const HOUR = 3_600_000;

describe('期限つきの切り替えと、公開ランキングでの名前', () => {
  let s: RunningService | null = null;
  afterEach(async () => {
    await s?.close();
    s = null;
  });
  const url = (): string => `http://localhost:${s!.port}`;
  const anon = (): Client => new Client(url());
  const admin = (): Client => new Client(url(), ADMIN);
  const settings = (body: unknown) => admin().req('POST', '/api/admin/settings', body);
  async function start(over: Partial<ServiceConfig> = {}): Promise<ServiceConfig> {
    const config = makeConfig(over);
    s = await startService(config, { now });
    return config;
  }
  async function submitAs(serial: number): Promise<Client> {
    const player = new Client(url());
    expect((await player.login(serial)).status).toBe(200);
    expect((await player.req('POST', '/api/league/submissions', { language: 'javascript', source: fixture('blockly_template.js') })).status).toBe(201);
    return player;
  }

  it('ランキングは、公開している間だけ、ログインなしで見られる。時間が来ると、自動でやめる。再起動しても残る', async () => {
    const config = await start();
    await submitAs(101);
    expect((await anon().req('GET', '/api/league/ranking')).status).toBe(401);
    expect((await anon().req('GET', '/api/league/info')).json.publicRanking).toBe(false);

    const r = await settings({ publicRankingHours: 3 });
    expect(r.json.publicRanking).toEqual({ always: false, until: now() + 3 * HOUR, active: true });
    expect((await anon().req('GET', '/api/league/info')).json.publicRanking).toBe(true);
    expect((await anon().req('GET', '/api/league/ranking')).status).toBe(200);
    expect((await admin().req('GET', '/api/admin/status')).json.expires).toEqual({ publicRanking: now() + 3 * HOUR, join: null });

    await s!.close();
    s = await startService(config, { now });
    expect((await anon().req('GET', '/api/league/ranking')).status).toBe(200);
    const t0 = clock.ms;
    try {
      clock.ms = t0 + 3 * HOUR;
      expect((await anon().req('GET', '/api/league/ranking')).status).toBe(401);
      expect((await admin().req('GET', '/api/admin/settings')).json.publicRanking).toEqual({ always: false, until: null, active: false });
    } finally {
      clock.ms = t0;
    }
    await settings({ publicRankingHours: 0 });
    expect((await anon().req('GET', '/api/league/ranking')).status).toBe(401);
  });

  it('一般参加の受付も、時間を決めて始められる (環境変数で常に受け付けているときは、常に有効)', async () => {
    await start({ applyMode: 'off' });
    expect((await anon().req('POST', '/api/league/join', {})).status).toBe(403);
    const r = await settings({ joinHours: 24 });
    expect(r.json.join).toMatchObject({ always: false, active: true });
    expect((await anon().req('POST', '/api/league/join', {})).status).toBe(201);
    expect((await admin().req('GET', '/api/admin/status')).json.expires.join).toBe(now() + 24 * HOUR);
    await settings({ joinHours: 0 });
    expect((await anon().req('GET', '/api/league/info')).json.joinOpen).toBe(false);
    await s!.close();

    await start({ applyMode: 'manual' });
    expect((await admin().req('GET', '/api/admin/settings')).json.join).toEqual({ always: true, until: null, active: true });
    expect((await admin().req('GET', '/api/admin/status')).json.expires.join).toBeNull(); // 常時は、期限の知らせの対象ではない
  });

  it('時間が正しくなければ、何も変えない (どちらかが正しくなければ、両方とも変えない)', async () => {
    await start({ applyMode: 'off' });
    for (const bad of [-1, 721, 1.5, '3']) expect((await settings({ publicRankingHours: bad })).status, String(bad)).toBe(400);
    expect((await settings({ publicRankingHours: 3, joinHours: 9999 })).status).toBe(400);
    expect((await admin().req('GET', '/api/admin/settings')).json.publicRanking.active).toBe(false);
    expect((await settings({})).status).toBe(400);
  });

  it('公開の順位表には、本人が「だれでも」にした人だけがのる。ニックネームも「だれでも」にした人だけニックネーム。管理者の非表示は、本人の選択より優先する', async () => {
    await start();
    const taro = await submitAs(101);
    await submitAs(202);
    // 順位表には、1 試合以上した参加者だけがのる
    for (const e of s!.service.league.allEntries()) (e as { games: number }).games = 1;
    await settings({ publicRankingHours: 1 });
    const publicNames = async (): Promise<string[]> => {
      const r = (await anon().req('GET', '/api/league/ranking')).json;
      return [...r.ranked, ...r.provisional].map((e: { name: string }) => e.name).sort();
    };
    // 既定は、参加者みんなの順位表まで (公開の順位表には、だれものらない)
    expect(await publicNames()).toEqual([]);
    // ログインしている同じグループの人には、ニックネーム
    const inside = (await taro.req('GET', '/api/league/ranking')).json;
    expect([...inside.ranked, ...inside.provisional].map((e: { name: string }) => e.name).sort()).toEqual([LABELS[101], LABELS[202]].sort());

    const me = (await taro.req('GET', '/api/league/me')).json;
    expect(me.profile).toMatchObject({ ranking: 'all', nickname: 'group', hidden: false, inGroup: true, rankingChoices: ['none', 'group', 'all', 'public'], nicknameChoices: ['group', 'all', 'public'] });
    expect(isCodename(me.profile.codename)).toBe(true);
    // 順位表を「だれでも」にすると、呼び名でのる。ニックネームも「だれでも」にすると、ニックネーム
    expect((await taro.req('POST', '/api/league/me/profile', { ranking: 'public' })).json.profile.ranking).toBe('public');
    expect(await publicNames()).toEqual([me.profile.codename]);
    expect((await taro.req('POST', '/api/league/me/profile', { nickname: 'public' })).json.profile).toMatchObject({ ranking: 'public', nickname: 'public' });
    expect(await publicNames()).toEqual([LABELS[101]]);
    expect((await taro.req('POST', '/api/league/me/profile', { ranking: 'everyone' })).status).toBe(400);

    // 管理者が非表示にすると、本人が選んでいても呼び名
    const userId = me.userId as string;
    const hidden = await admin().req('POST', `/api/admin/participants/${userId}/hidden`, { hidden: true });
    expect(hidden.json.participants.find((p: { userId: string }) => p.userId === userId)).toMatchObject({ hidden: true, publicName: me.profile.codename });
    expect(await publicNames()).toEqual([me.profile.codename]);
    expect((await admin().req('POST', `/api/admin/participants/${userId}/hidden`, { hidden: 'x' })).status).toBe(400);
  });

  it('呼び名は、候補 (使われていないもの) から選び直せる。表にないもの・ほかの人のものは選べない', async () => {
    await start();
    const taro = await submitAs(101);
    const hana = await submitAs(202);
    const candidates = (await taro.req('GET', '/api/league/me/codenames')).json.candidates as string[];
    expect(candidates).toHaveLength(4);
    expect(candidates.every((c) => isCodename(c))).toBe(true);
    expect((await taro.req('POST', '/api/league/me/profile', { codename: candidates[0] })).json.profile.codename).toBe(candidates[0]);
    expect((await hana.req('POST', '/api/league/me/profile', { codename: candidates[0] })).status).toBe(409);
    expect((await hana.req('POST', '/api/league/me/profile', { codename: 'すきななまえ' })).status).toBe(400);
    expect((await hana.req('POST', '/api/league/me/profile', {})).status).toBe(400);
    expect((await anon().req('GET', '/api/league/me/codenames')).status).toBe(401);
  });

  it('入口のにぎわい (参加者の数と今日の試合の数) は、ログインなしで見られる。参加者が少ないうちは見せない', async () => {
    await start();
    // テストの招待コードは 4 人ぶんなので、見せはじめる人数は、直接呼んで確かめる
    for (const serial of SERIALS) await submitAs(serial);
    expect(SERIALS.length).toBeLessThan(ACTIVITY_MIN_PLAYERS);
    expect((await anon().req('GET', '/api/league/info')).json.activity).toBeNull();
    expect(s!.service.activity(SERIALS.length)).toEqual({ players: SERIALS.length, gamesToday: 0 });
    expect(s!.service.activity(SERIALS.length + 1)).toBeNull();
  });
});
