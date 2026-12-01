import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { startService } from './app.js';
import { Client, clock, harness, makeConfig, now, SECRET } from './test-harness.js';

describe('完全バックアップと復元', () => {
  const h = harness();

  it('backup: 置き場のファイルをまとめて返す (keyHash を含む。棋譜は pairs=1 のときだけ)', async () => {
    const config = await h.start();
    await h.applyFor('はやぶさ');
    fs.writeFileSync(path.join(config.dataDir, 'pairs', 'p1.json'), JSON.stringify({ id: 'p1' }));
    const r = await h.admin().req('GET', '/api/admin/backup');
    expect(r.status).toBe(200);
    const b = r.json.backup;
    expect(b).toMatchObject({ format: 'league-backup', version: 1, includesPairs: false, createdAt: clock.ms });
    const appKeys = Object.keys(b.files).filter((k) => k.startsWith('applications/'));
    expect(appKeys).toHaveLength(1);
    expect(b.files[appKeys[0]!].keyHash).toMatch(/^[0-9a-f]{64}$/);
    expect(Object.keys(b.files).some((k) => k.startsWith('pairs/'))).toBe(false);
    expect(JSON.stringify(b)).not.toContain(SECRET);
    const withPairs = (await h.admin().req('GET', '/api/admin/backup?pairs=1')).json.backup;
    expect(withPairs.files['pairs/p1.json']).toEqual({ id: 'p1' });
    expect((await h.anon().req('GET', '/api/admin/backup')).status).toBe(401);
  });

  it('status.empty: 何もないとき true、申請があれば false', async () => {
    const config = makeConfig();
    fs.rmSync(path.join(config.dataDir, 'invite-ledger.json')); // テストの台帳 (発行済みの 4 人) を使わない
    h.s = await startService(config, { now });
    expect((await h.admin().req('GET', '/api/admin/status')).json.empty).toBe(true);
    await h.applyFor('はやぶさ');
    expect((await h.admin().req('GET', '/api/admin/status')).json.empty).toBe(false);
  });

  it('restore: confirm なしは確認だけ。confirm ありで置き換えて、再起動の合図を出す。戻したあと起動し直すと、バックアップの状態', async () => {
    const config = await h.start();
    await h.applyFor('はやぶさ');
    const backup = (await h.admin().req('GET', '/api/admin/backup')).json.backup;
    await h.applyFor('つばめ'); // バックアップのあとに増えた申請 (戻すと、なくなる)
    expect(fs.readdirSync(path.join(config.dataDir, 'applications'))).toHaveLength(2);

    const check = await h.admin().req('POST', '/api/admin/restore', { backup });
    expect(check.json).toMatchObject({ ok: true, restored: false, summary: { applications: 1 } });
    expect(fs.readdirSync(path.join(config.dataDir, 'applications'))).toHaveLength(2); // 何も変わらない

    const done = await h.admin().req('POST', '/api/admin/restore', { backup, confirm: true });
    expect(done.json).toMatchObject({ ok: true, restored: true });
    expect(fs.readdirSync(path.join(config.dataDir, 'applications'))).toHaveLength(1);
    expect(fs.existsSync(path.join(config.dataDir, 'pre-restore.json'))).toBe(true); // 戻す前の状態が残る
    const pre = JSON.parse(fs.readFileSync(path.join(config.dataDir, 'pre-restore.json'), 'utf8')) as { files: Record<string, unknown> };
    expect(Object.keys(pre.files).filter((k) => k.startsWith('applications/'))).toHaveLength(2);

    await h.s!.close();
    h.s = await startService(config, { now });
    const apps = (await h.admin().req('GET', '/api/admin/applications')).json.applications as { nickname: string }[];
    expect(apps.map((a) => a.nickname)).toEqual(['はやぶさ']);
  });

  it('別のサーバー (空) に戻すと、10 文字のコードでログインでき、12 文字の受付キーで状態が見られる。秘密鍵が違うと通らない', async () => {
    await h.start();
    const key = await h.applyFor('はやぶさ');
    const app = (await h.admin().req('GET', '/api/admin/applications')).json.applications[0] as { id: string };
    await h.admin().req('POST', `/api/admin/applications/${app.id}/approve`, {});
    const code = (await h.statusOf(key)).json.code as string; // 公開申請のコード
    const bulk = await h.admin().req('POST', '/api/admin/issue', { labels: ['つばめ'], days: 10 });
    expect(bulk.status, JSON.stringify(bulk.json)).toBe(201);
    const bulkCode = bulk.json.entries[0].code as string;
    expect(code).toMatch(/^[0-9A-Z]{5}-[0-9A-Z]{5}$/);
    const backup = (await h.admin().req('GET', '/api/admin/backup')).json.backup;
    await h.s!.close();

    // 空のサーバー (同じ秘密鍵) に戻して、起動し直す
    const fresh = makeConfig();
    h.s = await startService(fresh, { now });
    expect((await h.anon().req('POST', '/api/league/login', { code })).status).toBe(401); // 戻す前は、台帳がない
    expect((await h.admin().req('POST', '/api/admin/restore', { backup, confirm: true })).json).toMatchObject({ restored: true });
    await h.s!.close();
    h.s = await startService(fresh, { now });
    expect((await h.anon().req('POST', '/api/league/login', { code })).status).toBe(200);
    expect((await h.anon().req('POST', '/api/league/login', { code: bulkCode.toLowerCase().replace('-', ' ') })).status).toBe(200);
    expect((await h.statusOf(key)).json).toMatchObject({ state: 'approved', nickname: 'はやぶさ', code });

    // 秘密鍵が違うサーバーでは、同じ台帳でも、コードも受付キーも通らない
    await h.s!.close();
    h.s = await startService({ ...fresh, inviteSecret: Buffer.alloc(32, 7).toString('base64') }, { now });
    expect((await h.anon().req('POST', '/api/league/login', { code })).status).toBe(401);
    expect((await h.statusOf(key)).status).toBe(404);
  });

  it('restore: バックアップでないものは断る。何も変えない', async () => {
    const config = await h.start();
    await h.applyFor('はやぶさ');
    const bad = [
      {},
      { format: 'league-backup', version: 2, createdAt: 1, includesPairs: false, files: {} },
      { format: 'league-backup', version: 1, createdAt: 1, includesPairs: false, files: { 'league.json': {}, '../evil.json': {} } },
      { format: 'league-backup', version: 1, createdAt: 1, includesPairs: false, files: {} }, // 空 (戻すと全部消える)
      { ledger: { entries: [] }, applications: [] }, // 古いバックアップ
    ];
    for (const backup of bad) {
      const r = await h.admin().req('POST', '/api/admin/restore', { backup, confirm: true });
      expect(r.status, JSON.stringify(backup)).toBe(400);
    }
    expect(fs.readdirSync(path.join(config.dataDir, 'applications'))).toHaveLength(1);
    expect(fs.existsSync(path.join(config.dataDir, 'pre-restore.json'))).toBe(false);
  });

  it('restore: グループの記録がない古い形式の台帳が入ったバックアップは、戻す前に断る (自動では変換しない)。何も変えない。新しい形式は戻せる', async () => {
    const config = await h.start();
    await h.applyFor('はやぶさ');
    const ledgerOf = (ledger: unknown) => ({ format: 'league-backup', version: 1, createdAt: 1, includesPairs: false, files: { 'league.json': {}, 'invite-ledger.json': ledger } });
    // 古い形式: グループは数値だけで、記録 (名前) がない
    const old = ledgerOf({ version: 1, nextSerial: 100, entries: [{ serial: 1, label: 'x', group: 7, expiryDay: null, issuedAt: 1 }] });
    const r = await h.admin().req('POST', '/api/admin/restore', { backup: old, confirm: true });
    expect(r.status).toBe(400);
    expect(r.json.error).toContain('台帳の形式が古い');
    // 項目が、記録のないグループを指している台帳も、断る
    const dangling = ledgerOf({ version: 1, nextSerial: 100, nextGroupId: 1, groups: [{ id: 0, name: '公開申請', createdAt: 0, validityDays: null }], entries: [{ serial: 1, label: 'x', group: 7, expiryDay: null, issuedAt: 1 }] });
    expect((await h.admin().req('POST', '/api/admin/restore', { backup: dangling, confirm: true })).status).toBe(400);
    expect(fs.readdirSync(path.join(config.dataDir, 'applications'))).toHaveLength(1); // 何も変わっていない
    expect(fs.existsSync(path.join(config.dataDir, 'pre-restore.json'))).toBe(false);

    // 新しい形式 (グループの記録つき) は、戻せる
    const ok = ledgerOf({ version: 1, nextSerial: 100, nextGroupId: 2, groups: [{ id: 0, name: '公開申請', createdAt: 0, validityDays: null }, { id: 1, name: '講習会', createdAt: 5, validityDays: 14 }], entries: [{ serial: 1, label: 'x', group: 1, expiryDay: null, issuedAt: 1 }] });
    expect((await h.admin().req('POST', '/api/admin/restore', { backup: ok, confirm: true })).status).toBe(200);
  });

  it('restore: 棋譜を含まないバックアップでは、棋譜を消さない', async () => {
    const config = await h.start();
    const backup = (await h.admin().req('GET', '/api/admin/backup')).json.backup;
    fs.writeFileSync(path.join(config.dataDir, 'pairs', 'p9.json'), '{}');
    await h.admin().req('POST', '/api/admin/restore', { backup, confirm: true });
    expect(fs.existsSync(path.join(config.dataDir, 'pairs', 'p9.json'))).toBe(true);
  });

  it('restore: onRestored を、応答のあとに呼ぶ', async () => {
    const config = makeConfig();
    let called = 0;
    h.s = await startService(config, { now, onRestored: () => void called++ });
    await h.applyFor('はやぶさ');
    const backup = (await h.admin().req('GET', '/api/admin/backup')).json.backup;
    const r = await h.admin().req('POST', '/api/admin/restore', { backup, confirm: true });
    expect(r.json.restarting).toBe(true);
    await new Promise((res) => setTimeout(res, 400));
    expect(called).toBe(1);
  });
});

describe('完全バックアップと、スマホの管理', () => {
  const h = harness();
  const SUB = { endpoint: 'https://push.example.com/abc', keys: { p256dh: 'p256', auth: 'auth' } };

  /** スマホを 1 台登録して、そのクッキーを返す */
  async function pairPhone(name: string): Promise<string> {
    const code = (await h.admin().req('POST', '/api/admin/devices/pair-code', {})).json.code as string;
    const phone = h.anon();
    expect((await phone.req('POST', '/api/mobile/pair', { code, name })).status).toBe(201);
    return phone.cookie;
  }
  /** 起動し直したサーバー (ポートが変わる) で、このクッキーのスマホとして呼ぶ */
  const phoneWith = (cookie: string): Client => {
    const c = h.anon();
    c.cookie = cookie;
    return c;
  };
  const backupOf = async () => (await h.admin().req('GET', '/api/admin/backup')).json.backup as { files: Record<string, any> };
  const restore = (backup: unknown) => h.admin().req('POST', '/api/admin/restore', { backup, confirm: true });

  it('バックアップに、登録したスマホと通知の鍵が入る。ディスクを失った (空の) サーバーに戻すと、同じスマホが、登録し直しも通知の登録し直しもなく使える', async () => {
    await h.start();
    const cookie = await pairPhone('先生のスマホ');
    const phone = phoneWith(cookie);
    expect((await phone.req('POST', '/api/mobile/push/subscribe', { subscription: SUB })).status).toBe(200);
    const original = (await phone.req('GET', '/api/mobile/me')).json;
    const backup = await backupOf();
    expect(backup.files['devices.json'].devices).toHaveLength(1);
    expect(backup.files['vapid.json'].publicKey).toBe(original.vapidPublicKey);
    expect(JSON.stringify(backup)).not.toContain(cookie.split('=')[1]!.split('.')[1]!); // クッキーの秘密そのものは入らない
    await h.s!.close();

    // ディスクを失った: 空のサーバー (同じ秘密鍵)。通知の鍵は、起動のときに作り直されている
    const fresh = makeConfig();
    h.s = await startService(fresh, { now });
    expect((await phoneWith(cookie).req('GET', '/api/mobile/me')).status).toBe(401);
    expect((await h.anon().req('GET', '/api/mobile/me')).status).toBe(401);
    const newKey = JSON.parse(fs.readFileSync(path.join(fresh.dataDir, 'vapid.json'), 'utf8')).publicKey as string;
    expect(newKey).not.toBe(original.vapidPublicKey);

    expect((await restore(backup)).json).toMatchObject({ restored: true });
    await h.s!.close();
    h.s = await startService(fresh, { now });
    const after = await phoneWith(cookie).req('GET', '/api/mobile/me');
    expect(after.status).toBe(200);
    expect(after.json).toMatchObject({ device: { name: '先生のスマホ' }, pushEnabled: true, vapidPublicKey: original.vapidPublicKey });
  });

  it('登録したスマホがあるサーバーでは、古いバックアップで戻しても、いまの登録と通知の鍵を変えない (解除したスマホは復活しない)', async () => {
    await h.start();
    const lost = await pairPhone('なくしたスマホ');
    const backup = await backupOf(); // なくしたスマホが入っている
    const devices = (await h.admin().req('GET', '/api/admin/devices')).json.devices as { id: string }[];
    expect((await h.admin().req('POST', `/api/admin/devices/${devices[0]!.id}/delete`, {})).status).toBe(200);
    const current = await pairPhone('いまのスマホ');
    const key = (await phoneWith(current).req('GET', '/api/mobile/me')).json.vapidPublicKey as string;

    expect((await restore(backup)).json).toMatchObject({ restored: true });
    expect((await phoneWith(lost).req('GET', '/api/mobile/me')).status).toBe(401); // 解除したスマホは、使えないまま
    const now1 = await phoneWith(current).req('GET', '/api/mobile/me');
    expect(now1.status).toBe(200);
    expect(now1.json.vapidPublicKey).toBe(key);
    expect((await h.admin().req('GET', '/api/admin/devices')).json.devices).toHaveLength(1);
  });

  it('スマホの登録を全部解除したあと (台帳は、空であるだけ) でも、古いバックアップで、解除したスマホは復活しない', async () => {
    await h.start();
    const lost = await pairPhone('なくしたスマホ');
    const backup = await backupOf();
    const id = ((await h.admin().req('GET', '/api/admin/devices')).json.devices as { id: string }[])[0]!.id;
    await h.admin().req('POST', `/api/admin/devices/${id}/delete`, {});
    expect((await restore(backup)).json).toMatchObject({ restored: true });
    expect((await phoneWith(lost).req('GET', '/api/mobile/me')).status).toBe(401);
    expect((await h.admin().req('GET', '/api/admin/devices')).json.devices).toEqual([]);
  });

  it('スマホの管理のファイルが入っていない (古い) バックアップで戻しても、いまのスマホの登録を消さない', async () => {
    await h.start();
    const cookie = await pairPhone('先生のスマホ');
    const backup = await backupOf();
    delete backup.files['devices.json'];
    delete backup.files['vapid.json'];
    expect((await restore(backup)).json).toMatchObject({ restored: true });
    expect((await phoneWith(cookie).req('GET', '/api/mobile/me')).status).toBe(200);
  });

  it('restore: スマホの台帳・通知の鍵・通知の宛先の形が正しくないバックアップは、戻す前に断る。何も変えない', async () => {
    await h.start();
    const cookie = await pairPhone('先生のスマホ');
    const good = await backupOf();
    const device = good.files['devices.json'].devices[0];
    const bad: Record<string, unknown>[] = [
      { 'devices.json': { version: 2, devices: [] } },
      { 'devices.json': { version: 1, devices: 'x' } },
      { 'devices.json': { version: 1, devices: [{ ...device, secretHash: 5 }] } },
      { 'devices.json': { version: 1, devices: [{ ...device, push: { endpoint: 'http://push.example.com/x', keys: { p256dh: 'a', auth: 'b' } } }] } },
      { 'devices.json': { version: 1, devices: [{ ...device, push: { endpoint: 'https://push.example.com/x', keys: { p256dh: 'a' } } }] } },
      { 'vapid.json': { publicKey: 'a' } },
      { 'vapid.json': { publicKey: 5, privateKey: 'b' } },
    ];
    for (const files of bad) {
      const r = await restore({ ...good, files: { ...good.files, ...files } });
      expect(r.status, JSON.stringify(files).slice(0, 80)).toBe(400);
    }
    expect((await phoneWith(cookie).req('GET', '/api/mobile/me')).status).toBe(200); // 何も変わっていない
  });
});
