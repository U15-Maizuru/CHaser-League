// 運営の操作の統合テスト: 試合の一時停止・お知らせ・連絡先・対戦から外すまでの日数

import { afterEach, describe, expect, it } from 'vitest';
import { startService, type RunningService } from './app.js';
import type { ServiceConfig } from './config.js';
import { ADMIN, Client, DAY_MS, claimRaw, clock, fixture, makeConfig, now } from './test-harness.js';

const HOUR = 3_600_000;

describe('運営の操作', () => {
  let s: RunningService | null = null;
  afterEach(async () => {
    await s?.close();
    s = null;
  });
  const url = (): string => `http://localhost:${s!.port}`;
  const admin = (): Client => new Client(url(), ADMIN);
  const settings = (body: unknown) => admin().req('POST', '/api/admin/settings', body);
  async function start(over: Partial<ServiceConfig> = {}): Promise<ServiceConfig> {
    const config = makeConfig(over);
    s = await startService(config, { now });
    return config;
  }
  async function submitAs(serial: number): Promise<void> {
    const player = new Client(url());
    expect((await player.login(serial)).status).toBe(200);
    expect((await player.req('POST', '/api/league/submissions', { language: 'javascript', source: fixture('blockly_template.js') })).status).toBe(201);
  }

  it('一時停止すると、実行プログラムに新しい試合を渡さない。再開すると、また渡す。再起動しても残る', async () => {
    const config = await start();
    await submitAs(101);
    await submitAs(202);
    const r = await settings({ paused: true });
    expect(r.json.paused).toBe(true);
    expect((await admin().req('GET', '/api/admin/status')).json.paused).toBe(true);
    expect((await claimRaw(s!)).json).toMatchObject({ job: null, reason: 'paused' });

    await s!.close();
    s = await startService(config, { now });
    expect((await claimRaw(s!)).json).toMatchObject({ job: null, reason: 'paused' });
    await settings({ paused: false });
    expect((await claimRaw(s!)).json!.job).not.toBeNull();
    expect((await settings({ paused: 'yes' })).status).toBe(400);
  });

  it('試合をする PC の動かし方: 既定は「いつも」。変えると状況・順位表に出て、再起動しても残る。最後のバックアップの時刻も出る (バックアップの中身は変えない)', async () => {
    const config = await start();
    const status = async () => (await admin().req('GET', '/api/admin/status')).json;
    expect(await status()).toMatchObject({ matchPc: 'always', lastBackupAt: null, matches: { state: 'done', waiting: 0, lastPairAt: null } });
    expect((await settings({ matchPc: 'whenever' })).json.matchPc).toBe('whenever');
    expect((await settings({ matchPc: 'x' })).status).toBe(400);
    await submitAs(101);
    await submitAs(202);
    expect((await status()).matches).toMatchObject({ state: 'ranking', waiting: 2 });

    const files = async () => (await admin().req('GET', '/api/admin/backup')).json.backup.files;
    const first = await files();
    expect(await files()).toEqual(first);
    expect(Object.keys(first)).not.toContain('ops-state.json');
    expect((await status()).lastBackupAt).toBe(now());

    await s!.close();
    s = await startService(config, { now });
    expect(await status()).toMatchObject({ matchPc: 'whenever', lastBackupAt: now() });
    const player = new Client(url());
    await player.login(101);
    expect((await player.req('GET', '/api/league/ranking')).json.batch).toBe(true);
    await settings({ matchPc: 'always' });
    expect((await status()).matchPc).toBe('always');
  });

  it('お知らせ: リーグの画面 (info) に出る。時間を決めると、過ぎたら消える。空で消す。長すぎ・時間が不正は断る', async () => {
    await start();
    const info = async () => (await new Client(url()).req('GET', '/api/league/info')).json.notice;
    expect(await info()).toBeNull();
    const r = await admin().req('POST', '/api/admin/notice', { text: '  今日の 15 時から、メンテナンスをします。\u0007 ', hours: 2 });
    expect(r.json.notice).toEqual({ text: '今日の 15 時から、メンテナンスをします。', until: now() + 2 * HOUR });
    expect(await info()).toBe('今日の 15 時から、メンテナンスをします。');
    const t0 = clock.ms;
    try {
      clock.ms = t0 + 2 * HOUR;
      expect(await info()).toBeNull();
    } finally {
      clock.ms = t0;
    }
    await admin().req('POST', '/api/admin/notice', { text: '消すまで出す' });
    expect((await admin().req('GET', '/api/admin/settings')).json.notice).toEqual({ text: '消すまで出す', until: null });
    await admin().req('POST', '/api/admin/notice', { text: '' });
    expect(await info()).toBeNull();
    expect((await admin().req('POST', '/api/admin/notice', { text: 'あ'.repeat(201) })).status).toBe(400);
    expect((await admin().req('POST', '/api/admin/notice', { text: 'x', hours: 0 })).status).toBe(400);
    expect((await admin().req('POST', '/api/admin/notice', { text: 5 })).status).toBe(400);
  });

  it('連絡先: ログインなしの info と、管理の設定に出る。空の項目は落とし、全部空で消す。再起動しても残る。形の違うものは断る', async () => {
    const config = await start();
    const info = async () => (await new Client(url()).req('GET', '/api/league/info')).json.contact;
    const set = (body: unknown) => admin().req('POST', '/api/admin/contact', body);
    expect(await info()).toBeNull();

    const r = await set({ operator: '  まいづる教室\u0007 ', email: 'league@example.org', formUrl: '' });
    expect(r.status).toBe(200);
    expect(r.json.contact).toEqual({ operator: 'まいづる教室', email: 'league@example.org' });
    expect(await info()).toEqual({ operator: 'まいづる教室', email: 'league@example.org' });

    // まるごと置き換える (送らなかった項目は消える)
    await set({ formUrl: 'https://forms.example.org/contact' });
    expect((await admin().req('GET', '/api/admin/settings')).json.contact).toEqual({ formUrl: 'https://forms.example.org/contact' });
    await s!.close();
    s = await startService(config, { now });
    expect(await info()).toEqual({ formUrl: 'https://forms.example.org/contact' });

    // 正しくなければ、何も変えない
    for (const bad of [
      { email: 'メール' },
      { email: 'a@b' },
      { formUrl: 'http://forms.example.org/' },
      { formUrl: 'javascript:alert(1)' },
      { formUrl: 'ふぉーむ' },
      { operator: 'あ'.repeat(61) },
      { operator: 5 },
    ]) {
      expect((await set(bad)).status).toBe(400);
    }
    expect(await info()).toEqual({ formUrl: 'https://forms.example.org/contact' });

    await set({ operator: ' ', email: '', formUrl: '' });
    expect(await info()).toBeNull();
    expect((await admin().req('GET', '/api/admin/settings')).json.contact).toBeNull();
  });

  it('対戦から外すまでの日数を変えられる。再起動しても残る。どれかが正しくなければ、何も変えない', async () => {
    const config = await start();
    expect((await admin().req('GET', '/api/admin/settings')).json).toMatchObject({ activeWithinDays: 30, defaultActiveWithinDays: 30 });
    await submitAs(101);
    await submitAs(202);
    const later = now() + 40 * DAY_MS;
    expect(s!.service.league.plan(later)).toMatchObject({ kind: 'idle' }); // 30 日で外れる
    expect((await settings({ activeWithinDays: 60 })).json.activeWithinDays).toBe(60);
    expect(s!.service.league.plan(later)).toMatchObject({ kind: 'pair' });

    await s!.close();
    s = await startService(config, { now });
    expect((await admin().req('GET', '/api/admin/settings')).json).toMatchObject({ activeWithinDays: 60, defaultActiveWithinDays: 30 });
    expect((await settings({ activeWithinDays: 0 })).status).toBe(400);
    expect((await settings({ activeWithinDays: 90, paused: 'x' })).status).toBe(400);
    expect((await admin().req('GET', '/api/admin/settings')).json.activeWithinDays).toBe(60);
  });
});
