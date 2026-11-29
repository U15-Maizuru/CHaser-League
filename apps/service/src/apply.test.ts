// 公開申請の統合テスト: 申請 → 管理者の承認 → 受付キーでコードを受け取る → ログイン → 提出。失効・期限・再起動・CLI

import fs from 'node:fs';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
// 管理者の CLI (サーバー側のパッケージの入口には出していない)
import { runRemote } from '../../../packages/invite/src/remote.ts';
import { startService, type RunningService } from './app.js';
import { ConfigError, loadConfig, type ServiceConfig } from './config.js';
import { ADMIN, Client, DAY_MS, SECRET, clock, fixture, makeConfig, now } from './test-harness.js';

describe('公開申請', () => {
  let s: RunningService | null = null;
  afterEach(async () => {
    await s?.close();
    s = null;
  });
  const url = (): string => `http://localhost:${s!.port}`;
  const anon = (): Client => new Client(url());
  const admin = (): Client => new Client(url(), ADMIN);
  async function start(over: Partial<ServiceConfig> = {}, applyLimit = 100): Promise<ServiceConfig> {
    const config = makeConfig(over);
    s = await startService(config, { now, applyLimit });
    return config;
  }
  /** 申請して、受付キーを返す */
  async function applyFor(nickname: string): Promise<string> {
    const r = await anon().req('POST', '/api/league/apply', { nickname });
    expect(r.status, JSON.stringify(r.json)).toBe(201);
    return r.json.receiptKey as string;
  }
  const statusOf = (receiptKey: unknown) => anon().req('POST', '/api/league/apply/status', { receiptKey });
  /** 確認待ちの申請の ID (1件目) */
  const firstPending = async (): Promise<string> => (await admin().req('GET', '/api/admin/applications?state=pending')).json.applications[0].id as string;
  const approve = (id: string, body: unknown = {}) => admin().req('POST', `/api/admin/applications/${id}/approve`, body);

  it('受け付けていないとき (既定) は、申請できない。画面には、受け付けていないと伝わる', async () => {
    await start({ applyMode: 'off' });
    const c = anon();
    expect((await c.req('GET', '/api/league/info')).json).toEqual({ ok: true, publicRanking: false, applyOpen: false, notice: null });
    const r = await c.req('POST', '/api/league/apply', { nickname: 'はやぶさ' });
    expect(r.status).toBe(403);
    expect(r.json.error).toContain('受け付けていません');
  });

  it('申請すると受付キーが出て、承認されるまでは確認待ち。受付キーの打ち間違い (小文字・ハイフン) は吸収する', async () => {
    await start();
    expect((await anon().req('GET', '/api/league/info')).json).toMatchObject({ applyOpen: true });
    const key = await applyFor('はやぶさ');
    expect(key).toMatch(/^[0-9A-Z]{4}(-[0-9A-Z]{4}){2}$/); // 12 文字

    expect((await statusOf(key)).json).toMatchObject({ ok: true, state: 'pending', nickname: 'はやぶさ' });
    expect((await statusOf(key.toLowerCase().replace(/-/g, ' '))).json).toMatchObject({ state: 'pending' });
    // 違う受付キーは、確認待ちの申請の存在も教えない
    const wrong = await statusOf(key.slice(0, -1) + (key.endsWith('0') ? '1' : '0'));
    expect(wrong.status).toBe(404);
    expect((await statusOf('')).status).toBe(404);
    expect((await statusOf(undefined)).status).toBe(404);
  });

  it('サーバーに残るのは受付キーのハッシュだけ (ファイルに受付キーそのものがない)', async () => {
    const config = await start();
    const key = await applyFor('はやぶさ');
    const dir = path.join(config.dataDir, 'applications');
    const files = fs.readdirSync(dir);
    expect(files).toHaveLength(1);
    const text = fs.readFileSync(path.join(dir, files[0]!), 'utf8');
    expect(text).not.toContain(key.replace(/-/g, ''));
    expect(text).toContain('はやぶさ');
  });

  it('使えないニックネームは、その場で断る (NG ワード・半角カナの濁点・連絡先・長さ・記号・重複)', async () => {
    await start();
    const bad = async (nickname: unknown, status = 400) => {
      const r = await anon().req('POST', '/api/league/apply', { nickname });
      expect(r.status, String(nickname)).toBe(status);
      expect(r.json.ok).toBe(false);
      return r.json.error as string;
    };
    await bad('うざい');
    await bad('ウザイ');
    await bad('ｳｻﾞｲ'); // 半角カナの濁点 (Blockly CHaser の規則だけだと、すり抜ける)
    await bad('x0901234567y');
    await bad('あ'.repeat(17));
    await bad('たろう😀');
    await bad('');
    await bad(123);
    await applyFor('はやぶさ');
    expect(await bad('ハヤブサ', 409)).toContain('もう使われています'); // 表記ゆれがあっても、重複とみなす
    expect(await bad('タロウ', 409)).toContain('もう使われています'); // 発行済みのコード (台帳) のニックネームとも、ぶつからない
  });

  it('確認待ちの申請と同じニックネームは、一括発行でも使えない', async () => {
    await start();
    await applyFor('はやぶさ');
    const r = await admin().req('POST', '/api/admin/issue', { labels: ['ハヤブサ'], groupName: 'A' });
    expect(r.status).toBe(400);
    expect(r.json.error).toContain('もう使われている');
  });

  it('罠の項目 (website) が埋まっていたら、受け付けた振りをして、何も保存しない', async () => {
    await start();
    const r = await anon().req('POST', '/api/league/apply', { nickname: 'ボット', website: 'http://spam' });
    expect(r.status).toBe(201);
    expect(r.json.receiptKey).toBeTruthy();
    expect((await admin().req('GET', '/api/admin/applications')).json.applications).toEqual([]);
    expect((await statusOf(r.json.receiptKey)).status).toBe(404);
  });

  it('申請は、IP ごとの回数と、確認待ちの上限で制限する', async () => {
    await start({}, 2);
    const c = anon();
    expect((await c.req('POST', '/api/league/apply', { nickname: 'あお' })).status).toBe(201);
    expect((await c.req('POST', '/api/league/apply', { nickname: 'あか' })).status).toBe(201);
    expect((await c.req('POST', '/api/league/apply', { nickname: 'きいろ' })).status).toBe(429);
    await s!.close();

    await start({ applyMaxPending: 1 });
    await applyFor('あお');
    expect((await anon().req('POST', '/api/league/apply', { nickname: 'あか' })).status).toBe(503);
  });

  it('申請の管理 API は、合言葉がないと使えない', async () => {
    await start();
    expect((await anon().req('GET', '/api/admin/applications')).status).toBe(401);
    expect((await new Client(url(), 'x'.repeat(40)).req('GET', '/api/admin/applications')).status).toBe(401);
  });

  it('承認 → 受付キーでコードを受け取る → ログイン → 提出 (名前は承認したニックネームになる)', async () => {
    await start();
    const key = await applyFor('はやぶさ');
    const pending = (await admin().req('GET', '/api/admin/applications?state=pending')).json.applications;
    expect(pending).toHaveLength(1);
    expect(pending[0]).toMatchObject({ nickname: 'はやぶさ', state: 'pending', warnings: [] });
    expect(JSON.stringify(pending)).not.toContain(key.replace(/-/g, '')); // 管理者にも、受付キーは見えない

    const ok = await approve(pending[0].id);
    expect(ok.status).toBe(200);
    expect(ok.json.application).toMatchObject({ state: 'approved' });

    const st = (await statusOf(key)).json;
    expect(st).toMatchObject({ state: 'approved', nickname: 'はやぶさ' });
    // コードは 10 文字 (台帳で引く)。期限は、今日 + LEAGUE_CODE_DAYS (30 日)
    expect(st.code).toMatch(/^[0-9A-Z]{5}-[0-9A-Z]{5}$/);
    expect(st.expiresAt - now()).toBeGreaterThan(29 * DAY_MS);
    // 何度見ても同じコード (台帳から作り直している)
    expect((await statusOf(key)).json.code).toBe(st.code);
    // 発行済みのコードの一覧では、公開申請のグループに入っている
    const issued = (await admin().req('GET', '/api/admin/issued')).json.issued as { serial: number; groupName: string }[];
    expect(issued.find((v) => v.serial === ok.json.application.serial)!.groupName).toBe('公開申請');

    const player = anon();
    expect((await player.req('POST', '/api/league/login', { code: st.code })).status).toBe(200);
    expect((await player.req('GET', '/api/league/me')).json.nickname).toBe('はやぶさ');
    // 送ってきた名前は使わない (本名などを入れられても、表示名は承認したニックネーム)
    const sub = await player.req('POST', '/api/league/submissions', { language: 'javascript', source: fixture('blockly_template.js'), name: '山田太郎' });
    expect(sub.status).toBe(201);
    expect(sub.json.entry.name).toBe('はやぶさ');
  });

  it('承認のとき、ニックネームを直せる (直したものも検査する)。承認済み・却下済みは、もう動かせない', async () => {
    await start();
    const key = await applyFor('はやぶさ');
    const id = await firstPending();
    expect((await approve(id, { nickname: 'うざい' })).status).toBe(400);
    expect((await statusOf(key)).json.state).toBe('pending'); // 失敗しても、承認されない

    expect((await approve(id, { nickname: 'はやぶさ2号' })).status).toBe(200);
    expect((await statusOf(key)).json.nickname).toBe('はやぶさ2号');
    expect((await approve(id)).status).toBe(409);
    expect((await admin().req('POST', `/api/admin/applications/${id}/reject`, {})).status).toBe(409);
    expect((await approve('NOTEXIST')).status).toBe(404);
  });

  it('却下すると、理由が申請した人に見える。却下されたニックネームは、また申請できる', async () => {
    await start();
    const key = await applyFor('へんななまえ');
    const id = await firstPending();
    expect((await admin().req('POST', `/api/admin/applications/${id}/reject`, { reason: '別の名前にしてください' })).status).toBe(200);
    expect((await statusOf(key)).json).toMatchObject({ state: 'rejected', reason: '別の名前にしてください' });
    await applyFor('へんななまえ');
  });

  it('コードを失効させると、ログイン済みのセッションも使えなくなり、状態は「失効」になる', async () => {
    await start();
    const key = await applyFor('はやぶさ');
    const serial = (await approve(await firstPending())).json.application.serial as number;
    const player = anon();
    await player.req('POST', '/api/league/login', { code: (await statusOf(key)).json.code });
    expect((await player.req('GET', '/api/league/me')).status).toBe(200);

    expect((await admin().req('POST', '/api/admin/revoke', { serial })).status).toBe(200);
    expect((await player.req('GET', '/api/league/me')).status).toBe(401);
    expect((await statusOf(key)).json.state).toBe('revoked');
  });

  it('コードを見られる期間 (7 日) を過ぎると、コードは出ない。コード自体の期限が切れたら、そう伝える', async () => {
    await start({ applyRevealDays: 7, codeDays: 10 });
    const key = await applyFor('はやぶさ');
    await approve(await firstPending());
    const t0 = clock.ms;
    try {
      clock.ms = t0 + 6 * DAY_MS;
      expect((await statusOf(key)).json.state).toBe('approved');
      clock.ms = t0 + 8 * DAY_MS;
      expect((await statusOf(key)).json).toMatchObject({ state: 'reveal-ended' });
      expect((await statusOf(key)).json).not.toHaveProperty('code');
      clock.ms = t0 + 12 * DAY_MS;
      expect((await statusOf(key)).json.state).toBe('expired');
    } finally {
      clock.ms = t0;
    }
  });

  it('再起動しても、申請・台帳・受付キーが残る', async () => {
    const config = await start();
    const key = await applyFor('はやぶさ');
    const first = (await approve(await firstPending())).json.application.serial as number;
    const code = (await statusOf(key)).json.code as string;
    await s!.close();

    s = await startService(config, { now });
    expect((await statusOf(key)).json).toMatchObject({ state: 'approved', code });
    // 同じニックネームは、再起動のあとも使えない。通し番号もかぶらない
    expect((await anon().req('POST', '/api/league/apply', { nickname: 'はやぶさ' })).status).toBe(409);
    const key2 = await applyFor('つばめ');
    const second = (await approve(await firstPending())).json.application.serial as number;
    expect(second).not.toBe(first);
    expect((await statusOf(key2)).json.code).not.toBe(code);
  });

  it('管理者の CLI (invite remote) を、実際のサーバーにつないで、承認まで通せる', async () => {
    await start();
    const key = await applyFor('はやぶさ');
    let out = '';
    let err = '';
    const run = (args: string[], token = ADMIN) =>
      runRemote(args, { out: (t) => (out += t), err: (t) => (err += t), env: { LEAGUE_URL: url(), LEAGUE_ADMIN_TOKEN: token }, now: 0 });

    expect(await run(['pending'])).toBe(0);
    expect(out).toContain('はやぶさ');
    const id = /^([0-9A-Z]{8})\s/m.exec(out.split('\n').slice(1).join('\n'))![1]!;

    out = '';
    expect(await run(['approve', '--id', `${id.slice(0, 4)}-${id.slice(4).toLowerCase()}`, '--nickname', 'はやぶさ2'])).toBe(0); // ハイフン・小文字を吸収する
    expect(out).toContain('承認しました');
    expect((await statusOf(key)).json).toMatchObject({ state: 'approved', nickname: 'はやぶさ2' });

    out = '';
    expect(await run(['pending'])).toBe(0);
    expect(out).toContain('ありません');
    expect(await run(['applications', '--state', 'approved'])).toBe(0);
    expect(out).toContain('はやぶさ2');

    expect(await run(['approve', '--id', id])).toBe(1); // もう承認済み
    expect(err).toContain('もう承認しています');
    err = '';
    expect(await run(['pending'], 'x'.repeat(40))).toBe(1);
    expect(err).toContain('合言葉が違います');
  });

  it('古い申請は、時間がたつと消える (却下は 14 日、確認待ちは 30 日)', async () => {
    const config = await start();
    const keyA = await applyFor('あお');
    const keyB = await applyFor('あか');
    const apps = (await admin().req('GET', '/api/admin/applications')).json.applications as { id: string; nickname: string }[];
    await admin().req('POST', `/api/admin/applications/${apps.find((x) => x.nickname === 'あお')!.id}/reject`, {});
    const t0 = clock.ms;
    try {
      clock.ms = t0 + 15 * DAY_MS;
      s!.apply.prune();
      expect((await statusOf(keyA)).status).toBe(404); // 却下から 15 日: 消えた
      expect((await statusOf(keyB)).status).toBe(200); // 確認待ちは、まだ残る
      clock.ms = t0 + 31 * DAY_MS + 3_600_000;
      s!.apply.prune();
      expect((await statusOf(keyB)).status).toBe(404);
      expect(fs.readdirSync(path.join(config.dataDir, 'applications'))).toEqual([]);
    } finally {
      clock.ms = t0;
    }
  });
});

describe('公開申請の設定', () => {
  const base = { LEAGUE_INVITE_SECRET: SECRET };

  it('既定は受け付けない。受け付けるには、管理 API の合言葉が要る', () => {
    expect(loadConfig(base)).toMatchObject({ applyMode: 'off', adminToken: null, applyMaxPending: 200, applyRevealDays: 7 });
    expect(() => loadConfig({ ...base, LEAGUE_APPLY_MODE: 'manual' })).toThrow(ConfigError);
    expect(loadConfig({ ...base, LEAGUE_APPLY_MODE: 'manual', LEAGUE_ADMIN_TOKEN: ADMIN }).applyMode).toBe('manual');
  });

  it('モードが不正・数が不正なときは、起動しない', () => {
    expect(() => loadConfig({ ...base, LEAGUE_APPLY_MODE: 'auto', LEAGUE_ADMIN_TOKEN: ADMIN })).toThrow(/off か manual/);
    expect(() => loadConfig({ ...base, LEAGUE_APPLY_MAX_PENDING: '0' })).toThrow(ConfigError);
    expect(() => loadConfig({ ...base, LEAGUE_APPLY_REVEAL_DAYS: 'x' })).toThrow(ConfigError);
  });
});
