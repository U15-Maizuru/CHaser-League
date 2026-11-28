// 管理 API による、招待コードの一括発行・失効・一覧の統合テスト

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
// 管理者の CLI (サーバー側のパッケージの入口には出していない)
import { runRemote } from '../../../packages/invite/src/remote.ts';
import { startService, type RunningService } from './app.js';
import type { ServiceConfig } from './config.js';
import { ADMIN, Client, DAY_MS, fixture, makeConfig, now, tmpDirs } from './test-harness.js';

describe('招待コードの一括発行', () => {
  let s: RunningService | null = null;
  afterEach(async () => {
    await s?.close();
    s = null;
  });
  const url = (): string => `http://localhost:${s!.port}`;
  const anon = (): Client => new Client(url());
  const admin = (): Client => new Client(url(), ADMIN);
  const issue = (body: unknown, client = admin()) => client.req('POST', '/api/admin/issue', body);
  const issued = async () => (await admin().req('GET', '/api/admin/issued')).json.issued as { serial: number; nickname: string; groupName: string; status: string }[];
  async function start(over: Partial<ServiceConfig> = {}): Promise<ServiceConfig> {
    const config = makeConfig(over);
    s = await startService(config, { now });
    return config;
  }

  it('ニックネームを登録しながら、コードを発行する。参加者は名前を付けずに提出できる', async () => {
    await start();
    const r = await issue({ labels: ['たろう2', 'はなこ', 'じろう2'], groupName: '講習会A', days: 14 });
    expect(r.status, JSON.stringify(r.json)).toBe(201);
    expect(r.json.entries.map((e: { nickname: string }) => e.nickname)).toEqual(['たろう2', 'はなこ', 'じろう2']);
    expect(new Set(r.json.entries.map((e: { serial: number }) => e.serial)).size).toBe(3);

    const [taro] = r.json.entries as { serial: number; code: string; expiresAt: number }[];
    expect(taro!.code).toMatch(/^[0-9A-Z]{5}-[0-9A-Z]{5}$/);
    expect(taro!.expiresAt - now()).toBeGreaterThan(13 * DAY_MS);
    expect(taro!.expiresAt - now()).toBeLessThan(15 * DAY_MS);

    const player = anon();
    expect((await player.req('POST', '/api/league/login', { code: taro!.code })).status).toBe(200);
    expect((await player.req('GET', '/api/league/me')).json.nickname).toBe('たろう2');
    const sub = await player.req('POST', '/api/league/submissions', { language: 'javascript', source: fixture('blockly_template.js'), name: '本名' });
    expect(sub.json.entry.name).toBe('たろう2');

    // 一覧には、コードそのものは入らない
    const list = await issued();
    expect(
      list
        .filter((v) => v.groupName === '講習会A')
        .map((v) => v.nickname)
        .sort(),
    ).toEqual(['じろう2', 'たろう2', 'はなこ']);
    expect(JSON.stringify(list)).not.toContain(taro!.code);
  });

  it('合言葉がないと使えない。応答にコードが入るので、キャッシュさせない。合言葉を設定しなければ開かない', async () => {
    await start();
    expect((await issue({ labels: ['あお'], groupName: 'A' }, anon())).status).toBe(401);
    expect((await issue({ labels: ['あお'], groupName: 'A' }, new Client(url(), 'x'.repeat(48)))).status).toBe(401);
    const r = await fetch(`${url()}/api/admin/issue`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${ADMIN}` },
      body: JSON.stringify({ labels: ['あお'], groupName: 'A' }),
    });
    expect(r.headers.get('cache-control')).toBe('no-store');
    await s!.close();

    await start({ adminToken: null });
    expect((await issue({ labels: ['あお'], groupName: 'A' })).status).toBe(404);
  });

  it('1つでも検査に通らなければ、1つも発行しない。問題は行ごとに返す', async () => {
    await start();
    const before = (await issued()).length;
    const bad = await issue({ labels: ['あおい', 'うざい', 'ｳｻﾞｲ', 'アオイ', 'x0901234567y', 'みどり'], groupName: 'A' });
    expect(bad.status).toBe(400);
    expect(bad.json.error).toContain('2 人目「うざい」');
    expect(bad.json.error).toContain('3 人目「ｳｻﾞｲ」');
    expect(bad.json.error).toContain('4 人目「アオイ」: この一覧の中に、同じニックネームがあります');
    expect(bad.json.error).toContain('5 人目');
    expect(bad.json.error).not.toContain('6 人目'); // 問題のない人は出ない
    expect(await issued()).toHaveLength(before); // 「あおい」も発行されていない
  });

  it('すでに発行したニックネームとは、ぶつからない (表記ゆれも同じとみなす)', async () => {
    await start();
    // 'たろう' はテストの台帳にある
    const dup = await issue({ labels: ['タロウ', 'みどり'], groupName: 'A' });
    expect(dup.status).toBe(400);
    expect(dup.json.error).toContain('1 人目「タロウ」: もう使われているニックネームです');
  });

  it('本名らしいもの (漢字2〜4文字) は、発行するが、警告を返す', async () => {
    await start();
    const r = await issue({ labels: ['山田太郎', 'みどり'], groupName: 'A' });
    expect(r.status).toBe(201);
    expect(r.json.warnings).toEqual([{ index: 1, nickname: '山田太郎', message: expect.stringContaining('本名') }]);
  });

  it('グループは名前で選ぶ (なければ作り、その有効日数が既定になる)。期限なし・日数を指定できる', async () => {
    await start({ codeDays: 10 });
    const first = await issue({ labels: ['あか'], groupName: '講習会B' });
    expect(first.json.entries[0].expiresAt - now()).toBeLessThan(11 * DAY_MS); // 新しいグループは、サーバーの既定
    const none = await issue({ labels: ['あお'], groupName: '講習会C', noExpiry: true });
    expect(none.json.entries[0].expiresAt).toBeNull();
    // 同じ名前 (表記ゆれも) のグループには、そのグループの既定で入る
    const again = await issue({ labels: ['きいろ'], groupName: ' 講習会Ｃ ' });
    expect(again.json.entries[0].expiresAt).toBeNull();
    const list = await issued();
    expect(list.find((v) => v.nickname === 'きいろ')!.groupName).toBe('講習会C');
    expect((await issue({ labels: ['みどり'], groupName: '講習会B', days: 100 })).json.entries[0].expiresAt - now()).toBeGreaterThan(99 * DAY_MS);
    expect((await anon().req('POST', '/api/league/login', { code: none.json.entries[0].code })).status).toBe(200);
  });

  it('不正な値・多すぎる人数・空・空のグループ名は断る。500 人までは一度に発行できる', async () => {
    await start();
    expect((await issue({ labels: ['あか'], groupName: 'A', days: 0 })).status).toBe(400);
    expect((await issue({ labels: ['あか'], groupName: 'A', days: 1.5 })).status).toBe(400);
    expect((await issue({ labels: ['あか'], groupName: '   ' })).status).toBe(400);
    expect((await issue({ labels: ['あか'], groupName: 'あ'.repeat(21) })).status).toBe(400);
    expect((await issue({ labels: [], groupName: 'A' })).status).toBe(400);
    expect((await issue({ groupName: 'A' })).status).toBe(400);
    expect((await issue({ labels: 'たろう', groupName: 'A' })).status).toBe(400);
    expect((await issue({ labels: Array.from({ length: 501 }, (_, i) => `n${i}`), groupName: 'A' })).status).toBe(400);
    const big = await issue({ labels: Array.from({ length: 500 }, (_, i) => `ゆうしゃ${i}`), groupName: 'A' });
    expect(big.status, big.json.error).toBe(201);
    expect(big.json.entries).toHaveLength(500);
  });

  it('グループを指定しないと、一般参加のグループに入る (有効日数は、サーバーの既定)', async () => {
    await start({ codeDays: 20 });
    const r = await issue({ labels: ['あか'] });
    expect(r.status, JSON.stringify(r.json)).toBe(201);
    expect(r.json.entries[0].expiresAt - now()).toBeGreaterThan(19 * DAY_MS);
    expect(r.json.entries[0].expiresAt - now()).toBeLessThan(21 * DAY_MS);
    expect((await issued()).find((v) => v.nickname === 'あか')!.groupName).toBe('一般参加');
  });

  it('台帳の一般参加のグループが前の名前 (公開申請・すぐ参加) なら、読むときに、いまの名前に直す', async () => {
    for (const old of ['公開申請', 'すぐ参加']) {
      const config = makeConfig();
      const file = path.join(config.dataDir, 'invite-ledger.json');
      const ledger = JSON.parse(fs.readFileSync(file, 'utf8')) as { groups: { id: number; name: string }[] };
      ledger.groups.find((g) => g.id === 0)!.name = old;
      fs.writeFileSync(file, JSON.stringify(ledger));
      s = await startService(config, { now });
      const groups = (await admin().req('GET', '/api/admin/groups')).json.groups as { id: number; name: string }[];
      expect(groups[0], old).toMatchObject({ id: 0, name: '一般参加' });
      await s.close();
      s = null;
    }
  });

  it('グループの一覧 (一般参加のグループが先頭、人数つき)。グループは ID でも選べる (ID と名前の両方は断る)', async () => {
    await start({ codeDays: 20 });
    await issue({ labels: ['あか', 'あお'], groupName: '講習会E', days: 5 });
    const groups = (await admin().req('GET', '/api/admin/groups')).json.groups as { id: number; name: string; validityDays: number | null; total: number; active: number; fixed: boolean }[];
    expect(groups[0]).toMatchObject({ id: 0, name: '一般参加', validityDays: 20, fixed: true });
    const e = groups.find((g) => g.name === '講習会E')!;
    expect(e).toMatchObject({ validityDays: 5, total: 2, active: 2, fixed: false });

    const byId = await issue({ labels: ['きいろ'], group: e.id });
    expect(byId.status, JSON.stringify(byId.json)).toBe(201);
    expect(byId.json.entries[0].expiresAt - now()).toBeLessThan(6 * DAY_MS); // グループの既定 (5 日)
    expect((await issued()).find((v) => v.nickname === 'きいろ')!.groupName).toBe('講習会E');
    expect((await issue({ labels: ['みどり'], group: 999 })).status).toBe(404);
    expect((await issue({ labels: ['みどり'], group: e.id, groupName: '講習会E' })).status).toBe(400);
  });

  it('グループを作る・名前と有効日数を変える・消す・コードを移す。一般参加のグループは変えられない', async () => {
    await start({ codeDays: 20 });
    type G = { id: number; name: string; validityDays: number | null; total: number; active: number };
    const post = (p: string, body: unknown) => admin().req('POST', `/api/admin${p}`, body);
    const created = await post('/groups', { name: '講習会F', validityDays: 7 });
    expect(created.status).toBe(201);
    const f = (created.json.groups as G[]).find((g) => g.name === '講習会F')!;
    expect(f).toMatchObject({ validityDays: 7, total: 0 });
    expect((await post('/groups', { name: '講習会Ｆ' })).status).toBe(409); // 表記ゆれも、同じ名前
    expect(((await post('/groups', { name: '講習会G' })).json.groups as G[]).find((g) => g.name === '講習会G')!.validityDays).toBe(20); // 省略はサーバーの既定
    expect((await post('/groups', { name: '講習会H', validityDays: null })).json.groups.find((g: G) => g.name === '講習会H').validityDays).toBeNull();
    expect((await post('/groups', { name: '講習会I', validityDays: 0 })).status).toBe(400);

    const renamed = await post(`/groups/${f.id}`, { name: '講習会F2', validityDays: null });
    expect((renamed.json.groups as G[]).find((g) => g.id === f.id)).toMatchObject({ name: '講習会F2', validityDays: null });
    expect((await post(`/groups/${f.id}`, { name: '講習会G' })).status).toBe(409);
    expect((await post('/groups/0', { name: 'x' })).status).toBe(409);
    expect((await post('/groups/999', { name: 'x' })).status).toBe(404);
    expect((await post(`/groups/${f.id}`, {})).status).toBe(400);

    // 移す: 一般参加のグループへは移せない。発行していない番号が入っていたら、何もしない
    const r = await issue({ labels: ['あか'], groupName: '講習会G' });
    const serial = r.json.entries[0].serial as number;
    expect((await post('/codes/move', { serials: [serial], group: f.id })).json.moved).toBe(1);
    expect((await issued()).find((v) => v.serial === serial)!.groupName).toBe('講習会F2');
    expect((await post('/codes/move', { serials: [serial], group: 0 })).status).toBe(409);
    expect((await post('/codes/move', { serials: [serial, 999999], group: f.id })).status).toBe(404);
    expect((await post('/codes/move', { serials: [], group: f.id })).status).toBe(400);

    // 消す: メンバーがいれば消せない (先に移す)。一般参加のグループは消せない
    expect((await post(`/groups/${f.id}/delete`, {})).status).toBe(409);
    const g = ((await admin().req('GET', '/api/admin/groups')).json.groups as G[]).find((x) => x.name === '講習会G')!;
    expect((await post('/codes/move', { serials: [serial], group: g.id })).json.moved).toBe(1);
    expect(((await post(`/groups/${f.id}/delete`, {})).json.groups as G[]).some((x) => x.id === f.id)).toBe(false);
    expect((await post('/groups/0/delete', {})).status).toBe(409);
  });

  it('管理者の CLI (invite remote) で、発行・一覧・失効ができる', async () => {
    await start();
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'league-remote-'));
    tmpDirs.push(dir);
    const names = path.join(dir, 'names.txt');
    fs.writeFileSync(names, 'ももこ\nさくらこ\n');
    let out = '';
    const ctx = { out: (t: string) => void (out += t), err: () => undefined, env: { LEAGUE_URL: url(), LEAGUE_ADMIN_TOKEN: ADMIN }, now: now() };
    expect(await runRemote(['issue', '--labels', names, '--group', '講習会D', '--out', path.join(dir, 'codes.csv')], ctx)).toBe(0);
    const csv = fs.readFileSync(path.join(dir, 'codes.csv'), 'utf8');
    const code = /ももこ,([0-9A-Z]{5}-[0-9A-Z]{5}),/.exec(csv)![1]!;
    expect((await anon().req('POST', '/api/league/login', { code })).status).toBe(200);

    out = '';
    expect(await runRemote(['list'], ctx)).toBe(0);
    expect(out).toContain('講習会D');
    const serial = (await issued()).find((v) => v.nickname === 'ももこ')!.serial;
    expect(await runRemote(['revoke', '--serial', String(serial)], ctx)).toBe(0);
    expect((await anon().req('POST', '/api/league/login', { code })).status).toBe(401);
  });

  it('失効させると、ログインもセッションも使えなくなる。再起動しても、台帳とニックネームが残る', async () => {
    const config = await start();
    const r = await issue({ labels: ['あか', 'あお'], groupName: 'A' });
    const [aka, ao] = r.json.entries as { serial: number; code: string }[];
    const player = anon();
    await player.req('POST', '/api/league/login', { code: aka!.code });

    expect((await admin().req('POST', '/api/admin/revoke', { serial: aka!.serial })).status).toBe(200);
    expect((await player.req('GET', '/api/league/me')).status).toBe(401);
    expect((await anon().req('POST', '/api/league/login', { code: aka!.code })).status).toBe(401);
    expect((await issued()).find((v) => v.serial === aka!.serial)!.status).toBe('revoked');
    expect((await admin().req('POST', '/api/admin/revoke', { serial: aka!.serial })).status).toBe(409);
    expect((await admin().req('POST', '/api/admin/revoke', { serial: 1 })).status).toBe(404);
    expect((await admin().req('POST', '/api/admin/revoke', { serial: 'x' })).status).toBe(400);

    await s!.close();
    s = await startService(config, { now });
    const again = anon();
    expect((await again.req('POST', '/api/league/login', { code: ao!.code })).status).toBe(200);
    expect((await again.req('GET', '/api/league/me')).json.nickname).toBe('あお');
    expect((await issue({ labels: ['あお'], groupName: 'A' })).status).toBe(400); // 再起動のあとも、ニックネームは使用済み
  });
});
