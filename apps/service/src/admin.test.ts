// 管理 API の土台の統合テスト: 状況・コードの再表示・写し・失効でプログラムを消す

import fs from 'node:fs';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { runRemote } from '../../../packages/invite/src/remote.ts';
import { startService, type RunningService } from './app.js';
import type { ServiceConfig } from './config.js';
import { ADMIN, Client, LABELS, SECRET, code, fixture, makeConfig, now } from './test-harness.js';

describe('管理 API の土台', () => {
  let s: RunningService | null = null;
  afterEach(async () => {
    await s?.close();
    s = null;
  });
  const url = (): string => `http://localhost:${s!.port}`;
  const admin = (): Client => new Client(url(), ADMIN);
  async function start(over: Partial<ServiceConfig> = {}): Promise<ServiceConfig> {
    const config = makeConfig(over);
    s = await startService(config, { now });
    return config;
  }
  /** 通し番号の人としてログインして、提出する */
  async function submitAs(serial: number): Promise<{ player: Client; entryId: string }> {
    const player = new Client(url());
    expect((await player.login(serial)).status).toBe(200);
    const r = await player.req('POST', '/api/league/submissions', { language: 'javascript', source: fixture('blockly_template.js') });
    expect(r.status, JSON.stringify(r.json)).toBe(201);
    return { player, entryId: r.json.entry.id as string };
  }

  it('状況: 確認待ち・発行数・申請の受付・実行プログラム・負荷・言語を返す。合言葉がなければ使えない', async () => {
    await start();
    await new Client(url()).req('POST', '/api/league/apply', { nickname: 'はやぶさ' });
    const r = await admin().req('GET', '/api/admin/status');
    expect(r.status).toBe(200);
    expect(r.json).toMatchObject({
      ok: true,
      now: now(),
      pendingCount: 1,
      issuedCount: 4, // テストの台帳に入っている 4 人
      applyOpen: true,
      runner: { lastSeenAt: null, runnerId: null, busy: false },
      languages: ['javascript'],
    });
    expect(r.json.load).toHaveProperty('gamesToday', 0);
    expect(typeof r.json.diskBytes).toBe('number');
    expect((await new Client(url()).req('GET', '/api/admin/status')).status).toBe(401);
  });

  it('コードの再表示: 通し番号から、コード・ニックネーム・状態を返す。発行していない番号は 404', async () => {
    await start();
    const r = await admin().req('GET', '/api/admin/codes/101');
    expect(r.json.code).toEqual({ serial: 101, nickname: LABELS[101], code: code(101), expiresAt: null, status: 'active' });
    expect((await admin().req('GET', '/api/admin/codes/999')).status).toBe(404);
    expect((await admin().req('GET', '/api/admin/codes/abc')).status).toBe(404);
  });

  it('写し: 台帳と申請が入る。受付キーのハッシュ・秘密鍵・コードは入らない', async () => {
    const config = await start();
    await new Client(url()).req('POST', '/api/league/apply', { nickname: 'はやぶさ' });
    const r = await admin().req('GET', '/api/admin/export');
    expect(r.json.ledger.entries).toHaveLength(4);
    expect(r.json.applications).toHaveLength(1);
    expect(r.json.applications[0]).toMatchObject({ nickname: 'はやぶさ', state: 'pending' });
    const [file] = fs.readdirSync(path.join(config.dataDir, 'applications'));
    const stored = JSON.parse(fs.readFileSync(path.join(config.dataDir, 'applications', file!), 'utf8')) as { keyHash: string };
    const text = JSON.stringify(r.json);
    expect(text).not.toContain(stored.keyHash);
    expect(text).not.toContain(SECRET);
    expect(text).not.toContain(code(101));
  });

  it('失効させると、その人のプログラムと、棋譜の中の Bot のログが消え、対戦とランキングから外れる。成績と試合の動きは残る', async () => {
    const config = await start();
    const { player, entryId } = await submitAs(101);
    const other = await submitAs(202);
    // 2 人の棋譜を置く (ログは、それぞれの人のもの)
    const pairFile = path.join(config.dataDir, 'pairs', 'p1.json');
    const pair = { id: 'p1', at: now(), a: entryId, b: other.entryId, names: {}, seed: 1, games: [], logs: { [entryId]: ['a1', 'a2'], [other.entryId]: ['b1', 'b2'] } };
    fs.writeFileSync(pairFile, JSON.stringify(pair));
    const old = new Date(now() - 3_600_000);
    fs.utimesSync(pairFile, old, old);
    expect((await admin().req('GET', '/api/admin/issued')).json.issued.find((v: { serial: number }) => v.serial === 101).hasProgram).toBe(true);

    const r = await admin().req('POST', '/api/admin/revoke', { serial: 101 });
    expect(r.json).toEqual({ ok: true, erasedPrograms: 1 });
    expect(fs.existsSync(path.join(config.dataDir, 'submissions', `${entryId}.json`))).toBe(false);
    const after = JSON.parse(fs.readFileSync(pairFile, 'utf8')) as typeof pair;
    expect(Object.keys(after.logs)).toEqual([other.entryId]); // 相手のログは残る
    expect(fs.statSync(pairFile).mtimeMs).toBe(old.getTime()); // 棋譜の古さは変わらない (消える日が延びない)
    expect(s!.service.league.entry(entryId)?.status).toBe('retired');
    expect((await admin().req('GET', '/api/admin/issued')).json.issued.find((v: { serial: number }) => v.serial === 101).hasProgram).toBe(false);
    // ランキングにも出ない
    const ranking = (await other.player.req('GET', '/api/league/ranking')).json;
    expect([...ranking.ranked, ...ranking.provisional].map((e: { id: string }) => e.id)).not.toContain(entryId);
    expect((await player.req('GET', '/api/league/me')).status).toBe(401);
  });

  it('順位表: 参加者どうしに見せるものと同じ (ニックネーム)。公開ランキングの設定とは関係なく見られる', async () => {
    await start();
    const { entryId } = await submitAs(101);
    (s!.service.league.entry(entryId) as { games: number }).games = 1;
    const r = await admin().req('GET', '/api/admin/ranking');
    expect(r.json.provisional.map((e: { name: string }) => e.name)).toEqual([LABELS[101]]);
    expect(JSON.stringify(r.json)).not.toContain('userId');
  });

  it('CLI: revoke で消したプログラムの数を出す。export を保存できる', async () => {
    const config = await start();
    await submitAs(101);
    let out = '';
    let err = '';
    const ctx = { out: (t: string) => (out += t), err: (t: string) => (err += t), env: { LEAGUE_URL: url(), LEAGUE_ADMIN_TOKEN: ADMIN }, now: 0 };
    expect(await runRemote(['revoke', '--serial', '101'], ctx)).toBe(0);
    expect(out).toContain('プログラム 1 件を消しました');
    const file = path.join(config.dataDir, 'export.json');
    expect(await runRemote(['export', '--out', file], ctx)).toBe(0);
    expect(err).toContain('リポジトリには入れない');
    expect(JSON.parse(fs.readFileSync(file, 'utf8')).ledger.entries).toHaveLength(4);
  });
});
