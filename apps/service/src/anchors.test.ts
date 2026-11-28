// 基準 Bot (組み込みの AI) を、リーグの対戦に入れる統合テスト

import { afterEach, describe, expect, it } from 'vitest';
import { ANCHORS, anchorEntryId, anchorSource } from '@league/anchors';
import { runOnce } from '@league/runner';
import { startService, type RunningService } from './app.js';
import { loadConfig, type ServiceConfig } from './config.js';
import { ADMIN, Client, SECRET, claimRaw, fixture, makeConfig, now, runnerOpts } from './test-harness.js';

describe('基準 Bot (組み込みの AI)', () => {
  let s: RunningService | null = null;
  afterEach(async () => {
    await s?.close();
    s = null;
  });
  const url = (): string => `http://localhost:${s!.port}`;
  const wallhug = ANCHORS.find((a) => a.id === 'wallhug')!;
  async function start(over: Partial<ServiceConfig> = {}): Promise<ServiceConfig> {
    const config = makeConfig({ anchors: [wallhug], anchorsEnabled: true, ...over });
    s = await startService(config, { now });
    return config;
  }
  async function submitAs(serial: number): Promise<void> {
    const player = new Client(url());
    expect((await player.login(serial)).status).toBe(200);
    expect((await player.req('POST', '/api/league/submissions', { language: 'javascript', source: fixture('blockly_template.js') })).status).toBe(201);
  }

  it('起動すると、定義のレーティングで登録される。参加者が 1 人でも、基準 Bot と対戦する (プログラムは同梱の Python)', async () => {
    await start();
    const id = anchorEntryId('wallhug');
    expect(s!.service.league.entry(id)).toMatchObject({ name: wallhug.name, rating: wallhug.rating, fixed: true, status: 'active' });
    await submitAs(101);
    const r = await claimRaw(s!);
    const job = r.json!.job!;
    expect(job).not.toBeNull();
    const ai = job.a.entryId === id ? job.a : job.b;
    expect(ai).toEqual({ entryId: id, language: 'python', source: anchorSource('wallhug'), name: wallhug.name });
    // 参加者の一覧には出ない
    expect((await new Client(url(), ADMIN).req('GET', '/api/admin/participants')).json.participants.map((p: { userId: string }) => p.userId)).not.toContain(`anchor:${id}`);
  });

  it('実行プログラムで、基準 Bot と参加者の試合を最後まで通せる。レーティングは、参加者と同じように動く', async () => {
    await start();
    await submitAs(101);
    expect((await runOnce(runnerOpts(s!))).ran).not.toBeNull();
    const ai = s!.service.league.entry(anchorEntryId('wallhug'))!;
    expect(ai.games).toBe(2);
    expect(ai.rating).not.toBe(wallhug.rating);
  }, 60_000);

  it('再起動しても、試合で動いたレーティングを、定義の値に戻さない。使わない設定にすると、退役する (成績は残る)', async () => {
    const config = await start();
    const id = anchorEntryId('wallhug');
    (s!.service.league.entry(id) as { rating: number }).rating = 1234;
    s!.service.save();
    await s!.close();
    s = await startService(config, { now });
    expect(s!.service.league.entry(id)?.rating).toBe(1234);
    await s!.close();
    s = await startService({ ...config, anchorsEnabled: false }, { now });
    expect(s!.service.league.entry(id)).toMatchObject({ status: 'retired', rating: 1234 });
  });

  it('ランキングには、別枠 (anchors) で、段階・戦い方・説明つきで並ぶ。公開ランキングでも名前はそのまま。参加者がいなくても出る', async () => {
    await start();
    const admin = new Client(url(), ADMIN);
    await admin.req('POST', '/api/admin/settings', { publicRankingHours: 1 });
    const r = (await new Client(url()).req('GET', '/api/league/ranking')).json;
    expect(r.ranked).toEqual([]);
    expect(r.anchors).toEqual([expect.objectContaining({ id: anchorEntryId('wallhug'), name: wallhug.name, rank: 0, level: 1, style: wallhug.style, summary: wallhug.summary })]);
    expect(JSON.stringify(r)).not.toContain('userId');
    expect((await admin.req('GET', '/api/admin/ranking')).json.anchors).toHaveLength(1);
  });

  it('管理アプリで、使う・使わないを切り替えられる (環境変数より優先し、再起動しても残る)。定義と成績を見られる', async () => {
    const config = await start();
    const admin = new Client(url(), ADMIN);
    const st = (await admin.req('GET', '/api/admin/settings')).json.anchors;
    expect(st).toMatchObject({ enabled: true, defaultEnabled: true });
    expect(st.list).toEqual([
      { id: anchorEntryId('wallhug'), name: wallhug.name, level: 1, style: wallhug.style, summary: wallhug.summary, rating: wallhug.rating, initialRating: wallhug.rating, games: 0, wins: 0, draws: 0, losses: 0 },
    ]);
    const off = await admin.req('POST', '/api/admin/settings', { anchorsEnabled: false });
    expect(off.json.anchors.enabled).toBe(false);
    expect(s!.service.league.entry(anchorEntryId('wallhug'))?.status).toBe('retired');
    await s!.close();
    s = await startService(config, { now });
    expect(s!.service.league.entry(anchorEntryId('wallhug'))?.status).toBe('retired'); // 環境変数 (使う) より、管理アプリの値
    await new Client(url(), ADMIN).req('POST', '/api/admin/settings', { anchorsEnabled: true });
    expect(s!.service.league.entry(anchorEntryId('wallhug'))?.status).toBe('active');
    expect((await new Client(url(), ADMIN).req('POST', '/api/admin/settings', { anchorsEnabled: 'no' })).status).toBe(400);
  });

  it('設定: 既定は 5 体とも使う。LEAGUE_ANCHORS=off で使わない', () => {
    const base = { LEAGUE_INVITE_SECRET: SECRET };
    expect(loadConfig(base)).toMatchObject({ anchorsEnabled: true });
    expect(loadConfig(base).anchors).toHaveLength(5);
    expect(loadConfig({ ...base, LEAGUE_ANCHORS: 'off' }).anchorsEnabled).toBe(false);
  });
});
