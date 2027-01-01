import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { startService } from './app.js';
import { claimRaw, Client, clock, fixture, harness, makeConfig, now, reportRaw, SECRET, TOKEN } from './test-harness.js';

describe('完全バックアップと復元', () => {
  const h = harness();

  /** 台帳に入っている人の数 (一般参加で増える) */
  const ledgerCount = (dataDir: string): number => (JSON.parse(fs.readFileSync(path.join(dataDir, 'invite-ledger.json'), 'utf8')) as { entries: unknown[] }).entries.length;

  it('backup: 置き場のファイルをまとめて返す (台帳と印を含む。棋譜は pairs=1 のときだけ)', async () => {
    const config = await h.start();
    await h.joinAs();
    fs.writeFileSync(path.join(config.dataDir, 'flags.json'), JSON.stringify({ u1: [] }));
    fs.writeFileSync(path.join(config.dataDir, 'pairs', 'p1.json'), JSON.stringify({ id: 'p1' }));
    const r = await h.admin().req('GET', '/api/admin/backup');
    expect(r.status).toBe(200);
    const b = r.json.backup;
    expect(b).toMatchObject({ format: 'league-backup', version: 1, includesPairs: false, createdAt: clock.ms });
    expect(b.files['invite-ledger.json'].entries.some((e: { selfJoined?: boolean }) => e.selfJoined)).toBe(true);
    expect(b.files['flags.json']).toEqual({ u1: [] });
    expect(Object.keys(b.files).some((k) => k.startsWith('pairs/'))).toBe(false);
    expect(JSON.stringify(b)).not.toContain(SECRET);
    const withPairs = (await h.admin().req('GET', '/api/admin/backup?pairs=1')).json.backup;
    expect(withPairs.files['pairs/p1.json']).toEqual({ id: 'p1' });
    expect((await h.anon().req('GET', '/api/admin/backup')).status).toBe(401);
  });

  it('backup: 圧縮して返す。gzip に対応していない相手には、そのまま返す。中身は同じ', async () => {
    await h.start();
    await h.joinAs();
    const zipped = await h.admin().req('GET', '/api/admin/backup', undefined, { 'Accept-Encoding': 'gzip' });
    const plain = await h.admin().req('GET', '/api/admin/backup', undefined, { 'Accept-Encoding': 'identity' });
    expect(zipped.headers.get('content-encoding')).toBe('gzip');
    expect(plain.headers.get('content-encoding')).toBeNull();
    expect(zipped.headers.get('content-type')).toContain('application/json');
    expect(zipped.headers.get('cache-control')).toBe('no-store');
    expect(zipped.json).toEqual(plain.json);
  });

  it('status.empty: 何もないとき true、だれかが参加すれば false', async () => {
    const config = makeConfig();
    fs.rmSync(path.join(config.dataDir, 'invite-ledger.json')); // テストの台帳 (発行済みの 4 人) を使わない
    h.s = await startService(config, { now });
    expect((await h.admin().req('GET', '/api/admin/status')).json.empty).toBe(true);
    await h.joinAs();
    expect((await h.admin().req('GET', '/api/admin/status')).json.empty).toBe(false);
  });

  it('restore: confirm なしは確認だけ。confirm ありで置き換えて、再起動の合図を出す。戻したあと起動し直すと、バックアップの状態', async () => {
    const config = await h.start();
    const before = ledgerCount(config.dataDir);
    await h.joinAs();
    const backup = (await h.admin().req('GET', '/api/admin/backup')).json.backup;
    await h.joinAs(); // バックアップのあとに増えた人 (戻すと、いなくなる)
    expect(ledgerCount(config.dataDir)).toBe(before + 2);

    const check = await h.admin().req('POST', '/api/admin/restore', { backup });
    expect(check.json).toMatchObject({ ok: true, restored: false });
    expect(ledgerCount(config.dataDir)).toBe(before + 2); // 何も変わらない

    const done = await h.admin().req('POST', '/api/admin/restore', { backup, confirm: true });
    expect(done.json).toMatchObject({ ok: true, restored: true });
    expect(ledgerCount(config.dataDir)).toBe(before + 1);
    expect(fs.existsSync(path.join(config.dataDir, 'pre-restore.json'))).toBe(true); // 戻す前の状態が残る
    const pre = JSON.parse(fs.readFileSync(path.join(config.dataDir, 'pre-restore.json'), 'utf8')) as { files: Record<string, { entries: unknown[] }> };
    expect(pre.files['invite-ledger.json']!.entries).toHaveLength(before + 2);

    await h.s!.close();
    h.s = await startService(config, { now });
    expect((await h.admin().req('GET', '/api/admin/reviews')).json.reviews).toHaveLength(1);
  });

  it('別のサーバー (空) に戻すと、10 文字のコードでログインできる (一般参加のコードも)。秘密鍵が違うと通らない', async () => {
    await h.start();
    const { code } = await h.joinAs(); // 一般参加のコード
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

    // 秘密鍵が違うサーバーでは、同じ台帳でも、コードが通らない
    await h.s!.close();
    h.s = await startService({ ...fresh, inviteSecret: Buffer.alloc(32, 7).toString('base64') }, { now });
    expect((await h.anon().req('POST', '/api/league/login', { code })).status).toBe(401);
  });

  it('restore: バックアップでないものは断る。何も変えない', async () => {
    const config = await h.start();
    await h.joinAs();
    const before = ledgerCount(config.dataDir);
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
    expect(ledgerCount(config.dataDir)).toBe(before);
    expect(fs.existsSync(path.join(config.dataDir, 'pre-restore.json'))).toBe(false);
  });

  it('restore: グループの記録がない古い形式の台帳が入ったバックアップは、戻す前に断る (自動では変換しない)。何も変えない。新しい形式は戻せる', async () => {
    const config = await h.start();
    await h.joinAs();
    const before = ledgerCount(config.dataDir);
    const ledgerOf = (ledger: unknown) => ({ format: 'league-backup', version: 1, createdAt: 1, includesPairs: false, files: { 'league.json': {}, 'invite-ledger.json': ledger } });
    // 古い形式: グループは数値だけで、記録 (名前) がない
    const old = ledgerOf({ version: 1, nextSerial: 100, entries: [{ serial: 1, label: 'x', group: 7, expiryDay: null, issuedAt: 1 }] });
    const r = await h.admin().req('POST', '/api/admin/restore', { backup: old, confirm: true });
    expect(r.status).toBe(400);
    expect(r.json.error).toContain('台帳の形式が古い');
    // 項目が、記録のないグループを指している台帳も、断る
    const dangling = ledgerOf({ version: 1, nextSerial: 100, nextGroupId: 1, groups: [{ id: 0, name: '公開申請', createdAt: 0, validityDays: null }], entries: [{ serial: 1, label: 'x', group: 7, expiryDay: null, issuedAt: 1 }] });
    expect((await h.admin().req('POST', '/api/admin/restore', { backup: dangling, confirm: true })).status).toBe(400);
    expect(ledgerCount(config.dataDir)).toBe(before); // 何も変わっていない
    expect(fs.existsSync(path.join(config.dataDir, 'pre-restore.json'))).toBe(false);

    // 新しい形式 (グループの記録つき) は、戻せる
    const ok = ledgerOf({
      version: 1,
      nextSerial: 100,
      nextGroupId: 2,
      groups: [
        { id: 0, name: '公開申請', createdAt: 0, validityDays: null },
        { id: 1, name: '講習会', createdAt: 5, validityDays: 14 },
      ],
      entries: [{ serial: 1, label: 'x', group: 1, expiryDay: null, issuedAt: 1 }],
    });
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
    await h.joinAs();
    const backup = (await h.admin().req('GET', '/api/admin/backup')).json.backup;
    const r = await h.admin().req('POST', '/api/admin/restore', { backup, confirm: true });
    expect(r.json.restarting).toBe(true);
    await new Promise((res) => setTimeout(res, 400));
    expect(called).toBe(1);
  });

  describe('戻したあと、読み直すまでのあいだ', () => {
    /** 2 人がエントリーして、試合が 1 つ渡された状態で、1 人だけのころのバックアップを用意する。読み直し (onRestored) は、数えるだけで、行わない */
    async function beforeRestore() {
      const config = makeConfig();
      h.s = await startService(config, { now, onRestored: () => undefined });
      const entry = async (serial: number) => {
        const c = h.anon();
        await c.login(serial);
        expect((await c.req('POST', '/api/league/submissions', { language: 'javascript', source: fixture('blockly_random.js') })).status).toBe(201);
        return c;
      };
      const first = await entry(101);
      const backup = (await h.admin().req('GET', '/api/admin/backup')).json.backup;
      await entry(202);
      const jobId = (await claimRaw(h.s)).json!.job!.jobId;
      const onDisk = (name: string): unknown => JSON.parse(fs.readFileSync(path.join(config.dataDir, name), 'utf8'));
      const restore = async () => expect((await h.admin().req('POST', '/api/admin/restore', { backup, confirm: true })).json).toMatchObject({ restored: true });
      return { config, backup, first, jobId, onDisk, restore };
    }

    it('試合の結果が届いても、戻したデータを、戻す前の記録で上書きしない', async () => {
      const t = await beforeRestore();
      await t.restore();
      const reply = await reportRaw(h.s!, t.jobId, { ok: false, error: '届いた結果' });
      expect(t.onDisk('league.json')).toEqual(t.backup.files['league.json']);
      expect(reply.status).toBe(503);
    });

    it('戻す前に受け付け始めて、途中だった要求も、上書きしない', async () => {
      const t = await beforeRestore();
      const body = JSON.stringify({ ok: false, error: '届いた結果' });
      let finish!: () => void;
      const status = new Promise<number>((resolve, reject) => {
        const req = http.request(
          `${h.url()}/api/runner/jobs/${t.jobId}/report`,
          { method: 'POST', headers: { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(body), Authorization: `Bearer ${TOKEN}` } },
          (res) => (res.resume(), resolve(res.statusCode!)),
        );
        req.on('error', reject);
        req.write(body.slice(0, 5));
        finish = () => void req.end(body.slice(5));
      });
      await new Promise((r) => setTimeout(r, 100)); // 前半だけ届いて、後半を待っている
      await t.restore();
      finish();
      const code = await status;
      expect(t.onDisk('league.json')).toEqual(t.backup.files['league.json']);
      expect(code).toBe(503);
    });

    it('試合の結果が届き続けていても、読み直したあとは、バックアップの状態になり、また書ける', async () => {
      const t = await beforeRestore();
      const old = h.s!;
      await old.close();
      // 本番 (index.ts) と同じに、同じプロセスの中で作り直す
      let reloaded!: () => void;
      const done = new Promise<void>((r) => (reloaded = r));
      h.s = await startService(t.config, {
        now,
        onRestored: () =>
          void (async () => {
            await h.s!.close();
            h.s = await startService(t.config, { now });
            reloaded();
          })(),
      });
      const jobId = (await claimRaw(h.s)).json!.job!.jobId;
      let sending = true;
      const sender = (async () => {
        while (sending) {
          await reportRaw(h.s!, jobId, { ok: false, error: '届いた結果' }).catch(() => undefined); // 作り直しのあいだは、つながらない
          await new Promise((r) => setTimeout(r, 5));
        }
      })();
      await t.restore();
      await done;
      await new Promise((r) => setTimeout(r, 50));
      sending = false;
      await sender;
      const ids = (v: unknown) => (v as { entries: { id: string }[] }).entries.map((e) => e.id);
      expect(ids(t.onDisk('league.json'))).toEqual(ids(t.backup.files['league.json']));
      const again = h.anon();
      await again.login(202);
      expect((await again.req('POST', '/api/league/submissions', { language: 'javascript', source: fixture('blockly_random.js') })).status).toBe(201);
    });

    it('参加者と管理の要求は、少し待つように断る。サーバーが動いているかの確かめ (/healthz) には答える', async () => {
      const t = await beforeRestore();
      await t.restore();
      const r = await t.first.req('POST', '/api/league/submissions', { language: 'javascript', source: fixture('blockly_random.js') });
      expect(r.status).toBe(503);
      expect(r.json.error).toContain('復元');
      expect((await h.admin().req('GET', '/api/admin/status')).status).toBe(503);
      expect((await h.anon().req('GET', '/healthz')).status).toBe(200);
      for (const name of ['league.json', 'invite-ledger.json', 'profiles.json']) if (t.backup.files[name]) expect(t.onDisk(name), name).toEqual(t.backup.files[name]);
    });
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
  const restore = (backup: unknown, latest?: boolean) => h.admin().req('POST', '/api/admin/restore', { backup, confirm: true, latest });

  it('バックアップに、登録したスマホと通知の鍵が入る。ディスクを失った (空の) サーバーに戻すと、同じスマホが、管理者の「再開」のあと、登録し直しも通知の登録し直しもなく使える', async () => {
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
    // 戻したスマホは、管理者が見直して再開するまで止めている (バックアップのあとで解除したスマホが混ざりうるため)。通知も送らない
    const held = await phoneWith(cookie).req('GET', '/api/mobile/me');
    expect(held.status).toBe(403);
    expect(held.json.error).toContain('再開');
    const list = (await h.admin().req('GET', '/api/admin/devices')).json.devices as { id: string; held: boolean }[];
    expect(list).toEqual([expect.objectContaining({ held: true })]);
    expect(h.s!.notifier).not.toBeNull();
    expect((await h.admin().req('POST', `/api/admin/devices/${list[0]!.id}/resume`, {})).json.devices).toEqual([expect.objectContaining({ held: false })]);
    expect((await h.admin().req('POST', '/api/admin/devices/nope/resume', {})).status).toBe(404);
    const after = await phoneWith(cookie).req('GET', '/api/mobile/me');
    expect(after.status).toBe(200);
    expect(after.json).toMatchObject({ device: { name: '先生のスマホ' }, pushEnabled: true, vapidPublicKey: original.vapidPublicKey });
  });

  it('いちばん新しいバックアップ (latest) で空のサーバーに戻すと、スマホも主催者も、再開しなくてもそのまま使える', async () => {
    await h.start();
    const cookie = await pairPhone('先生のスマホ');
    await h.admin().req('POST', '/api/admin/organizers', { name: '講習会の人' });
    const backup = await backupOf();
    await h.s!.close();
    const fresh = makeConfig();
    h.s = await startService(fresh, { now });
    expect((await restore(backup, true)).json).toMatchObject({ restored: true });
    await h.s!.close();
    h.s = await startService(fresh, { now });
    expect((await phoneWith(cookie).req('GET', '/api/mobile/me')).status).toBe(200);
    expect((await h.admin().req('GET', '/api/admin/devices')).json.devices).toEqual([expect.objectContaining({ held: false })]);
    const saved = JSON.parse(fs.readFileSync(path.join(fresh.dataDir, 'organizers.json'), 'utf8')) as { organizers: { heldAfterRestore?: number }[] };
    expect(saved.organizers).toHaveLength(1);
    expect(saved.organizers[0]!.heldAfterRestore).toBeUndefined();
  });

  it('スマホを解除すると、その時刻が状況に出る (保守プログラムが、すぐにバックアップを取り直すため)', async () => {
    await h.start();
    await pairPhone('なくしたスマホ');
    const removedAt = async () => (await h.admin().req('GET', '/api/admin/status')).json.accessRevokedAt as number | null;
    expect(await removedAt()).toBeNull();
    const id = ((await h.admin().req('GET', '/api/admin/devices')).json.devices as { id: string }[])[0]!.id;
    await h.admin().req('POST', `/api/admin/devices/${id}/delete`, {});
    expect(await removedAt()).toBeTypeOf('number');
    expect((await backupOf()).files['devices.json'].devices).toEqual([]);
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
