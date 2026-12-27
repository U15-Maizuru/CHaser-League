// 試合の順番の優先 (管理者だけ) の統合テスト

import { afterEach, describe, expect, it } from 'vitest';
import { startService, type RunningService } from './app.js';
import { ADMIN, Client, claimRaw, clock, fixture, makeConfig, now } from './test-harness.js';

describe('試合の順番の優先', () => {
  let s: RunningService | null = null;
  afterEach(async () => {
    await s?.close();
    s = null;
  });
  const url = (): string => `http://localhost:${s!.port}`;
  const admin = (): Client => new Client(url(), ADMIN);
  const post = (path: string, body: unknown, who = admin()) => who.req('POST', `/api/admin${path}`, body);

  /** 発行して、ログインし、プログラムを出す */
  async function join(labels: string[], groupName: string, submit = true) {
    const { entries } = (await post('/issue', { labels, groupName })).json as { entries: { serial: number; code: string }[] };
    for (const e of submit ? entries : []) {
      const c = new Client(url());
      await c.req('POST', '/api/league/login', { code: e.code });
      expect((await c.req('POST', '/api/league/submissions', { language: 'javascript', source: fixture('blockly_template.js') })).status).toBe(201);
    }
    return entries.map((e) => e.serial);
  }
  const group = async (name: string) => ((await admin().req('GET', '/api/admin/groups')).json.groups as { id: number; name: string; waiting?: number; priority?: number }[]).find((g) => g.name === name)!;
  const prioritized = async () => ((await admin().req('GET', '/api/admin/participants')).json.participants as { nickname: string; priority?: true }[]).filter((p) => p.priority).map((p) => p.nickname);

  it('選んだ人・グループを優先にして、やめられる。再起動しても残る。エントリーしていない人は数えない', async () => {
    const config = makeConfig();
    s = await startService(config, { now });
    const [a] = await join(['あか', 'あお', 'きいろ', 'しろ'], '日ごろ');
    await join(['みどり', 'むらさき'], '講習会');
    const [late] = await join(['くろ'], '講習会', false);

    expect((await post('/codes/priority', { serials: [a, late], priority: true })).json.changed).toBe(1);
    expect(await prioritized()).toEqual(['あか']);
    expect(await group('日ごろ')).toMatchObject({ waiting: 4, priority: 1 });
    expect((await admin().req('GET', '/api/admin/status')).json.matches.priority).toBe(1);

    // 次の試合は、優先の人から
    clock.ms += 60_000;
    const job = (await claimRaw(s)).json!.job!;
    expect(JSON.stringify(job)).toContain('あか');

    const g = await group('講習会');
    expect((await post(`/groups/${g.id}/priority`, { priority: true })).json.changed).toBe(2);
    await s.close();
    s = await startService(config, { now });
    expect((await prioritized()).sort()).toEqual(['あか', 'みどり', 'むらさき'].sort());

    expect((await post(`/groups/${g.id}/priority`, { priority: false })).json.changed).toBe(2);
    expect(await prioritized()).toEqual(['あか']);
    expect((await post('/codes/priority', { serials: [a], priority: false })).json.changed).toBe(1);
    expect(await group('日ごろ')).not.toHaveProperty('priority');
  });

  it('正しくない指定・合言葉のない人は、断る', async () => {
    s = await startService(makeConfig(), { now });
    const [a] = await join(['あか'], '日ごろ');
    const g = await group('日ごろ');
    expect((await post('/codes/priority', { serials: [a] })).status).toBe(400);
    expect((await post('/codes/priority', { serials: [], priority: true })).status).toBe(400);
    expect((await post('/codes/priority', { serials: [999], priority: true })).status).toBe(404);
    expect((await post(`/groups/${g.id}/priority`, { priority: 1 })).status).toBe(400);
    expect((await post('/groups/9999/priority', { priority: true })).status).toBe(404);
    expect((await post('/codes/priority', { serials: [a], priority: true }, new Client(url()))).status).toBe(401);
    expect(await prioritized()).toEqual([]);
  });
});
