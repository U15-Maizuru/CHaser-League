// 保守プログラム (常設の PC) の設定と、保守プログラムからの報告・復元の依頼の統合テスト

import { describe, expect, it } from 'vitest';
import { AdminClient } from '@league/invite';
import { startService } from './app.js';
import { ADMIN, harness, now } from './test-harness.js';

describe('管理 API: 保守プログラムの設定', () => {
  const h = harness();
  const { url, admin, start } = h;

  it('まだ決めていなければ null。決めると保存されて、再起動しても残る。正しくない値は、断る', async () => {
    const config = await start();
    const c = new AdminClient({ baseUrl: url(), token: ADMIN });
    expect(await c.watchSettings()).toBeNull();
    const w = { backupHours: 12, backupKeep: 10, autoRestore: false };
    expect(await c.setWatchSettings(w)).toEqual(w);
    expect(await c.watchSettings()).toEqual(w);
    for (const bad of [{ ...w, backupHours: -1 }, { ...w, backupHours: 169 }, { ...w, backupHours: 1.5 }, { ...w, backupKeep: 0 }, { ...w, backupKeep: 201 }, { ...w, autoRestore: 'yes' }, { backupHours: 6 }]) {
      expect((await admin().req('POST', '/api/admin/watch', bad)).status, JSON.stringify(bad)).toBe(400);
    }
    expect(await c.watchSettings()).toEqual(w); // 断ったものは、何も変えない
    await h.s!.close();
    h.s = await startService(config, { now });
    expect(await new AdminClient({ baseUrl: url(), token: ADMIN }).watchSettings()).toEqual(w); // 再起動しても残る
  });

  it('合言葉がないと、使えない', async () => {
    await start();
    expect((await h.anon().req('GET', '/api/admin/watch')).status).toBe(401);
  });
});

describe('管理 API: 保守プログラムからの報告と、復元の依頼', () => {
  const h = harness();
  const { url, anon, admin, start } = h;
  const NAME = 'league-backup-20261123-120000.json';
  const report = (over: Record<string, unknown> = {}) => ({
    agentId: 'station-1',
    protocol: 1,
    backups: [{ name: NAME, bytes: 3000, at: 1_000, summary: { submissions: 2, applications: 1, codes: 3, pairs: 0, includesPairs: false } }],
    notes: [{ at: 1_000, message: '試合の実行プログラムとの通信が戻りました' }],
    lastRestore: null,
    ...over,
  });

  it('合言葉がないと、使えない', async () => {
    await start();
    expect((await anon().req('POST', '/api/admin/agent/report', report())).status).toBe(401);
    expect((await anon().req('GET', '/api/admin/agent')).status).toBe(401);
  });

  it('報告を受けると、管理アプリから見える。status にも、最後に来た時刻が出る', async () => {
    await start();
    const c = new AdminClient({ baseUrl: url(), token: ADMIN });
    expect(await c.agent()).toBeNull();
    expect((await c.status()).agent).toEqual({ lastSeenAt: null, agentId: null });
    expect(await c.reportAgent(report())).toEqual({ restoreRequest: null });
    expect(await c.agent()).toMatchObject({ agentId: 'station-1', backups: [{ name: NAME }], notes: [{ message: '試合の実行プログラムとの通信が戻りました' }], restoreRequest: null });
    expect((await c.status()).agent).toMatchObject({ agentId: 'station-1', lastSeenAt: expect.any(Number) });
  });

  it('正しくない報告は断る (版が違うと 409)。何も変えない', async () => {
    await start();
    const c = new AdminClient({ baseUrl: url(), token: ADMIN });
    await c.reportAgent(report());
    const bad = [
      report({ backups: [{ name: '../x.json', bytes: 1, at: 1, summary: null }] }),
      report({ notes: Array.from({ length: 21 }, () => ({ at: 1, message: 'x' })) }),
      report({ agentId: '' }),
      report({ lastRestore: { name: 'x', ok: true, message: '', at: 1, requestedAt: null } }),
    ];
    for (const b of bad) expect((await admin().req('POST', '/api/admin/agent/report', b)).status).toBe(400);
    expect((await admin().req('POST', '/api/admin/agent/report', report({ protocol: 99 }))).status).toBe(409);
    expect((await c.agent())?.backups).toHaveLength(1);
  });

  it('復元の依頼: 報告にあるバックアップだけ。次の報告の返事で渡し、結果が報告されたら消える', async () => {
    await start();
    const c = new AdminClient({ baseUrl: url(), token: ADMIN });
    await expect(c.requestAgentRestore(NAME)).rejects.toThrow('まだ報告がありません');
    await c.reportAgent(report());
    await expect(c.requestAgentRestore('league-backup-20200101-000000.json')).rejects.toThrow('そのバックアップはありません');
    await expect(c.requestAgentRestore('../x')).rejects.toThrow();

    await c.requestAgentRestore(NAME);
    expect((await c.agent())?.restoreRequest).toMatchObject({ name: NAME });
    const reply = await c.reportAgent(report()); // 結果がまだ入っていない報告には、依頼が返る
    expect(reply.restoreRequest).toMatchObject({ name: NAME });
    // 保守プログラムが戻して、結果を報告したら、依頼は済み
    const requestedAt = (await c.agent())!.restoreRequest!.requestedAt;
    const done = await c.reportAgent(report({ lastRestore: { name: NAME, ok: true, message: '戻しました', at: 5, requestedAt } }));
    expect(done.restoreRequest).toBeNull();
    expect(await c.agent()).toMatchObject({ restoreRequest: null, lastRestore: { ok: true } });
  });

  it('依頼したバックアップが、置き場から消えたら、依頼を取り下げる', async () => {
    await start();
    const c = new AdminClient({ baseUrl: url(), token: ADMIN });
    await c.reportAgent(report());
    await c.requestAgentRestore(NAME);
    expect((await c.reportAgent(report({ backups: [] }))).restoreRequest).toBeNull();
  });
});
