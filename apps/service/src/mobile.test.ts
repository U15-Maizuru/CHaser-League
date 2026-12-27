// スマホの管理画面 (/api/mobile) の統合テスト: 登録 (ペアリング)・許可リスト・解除・操作の記録・通知

import fs from 'node:fs';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { startService, type RunningService } from './app.js';
import type { ServiceConfig } from './config.js';
import { MAX_DEVICES, PAIR_TTL_MS } from './devices.js';
import { createWebPushSender, type PushPayload, type PushResult, type PushSender, type PushTarget } from './push.js';
import { FileStore } from './store.js';
import { ADMIN, Client, claimRaw, fixture, clock, makeConfig, now } from './test-harness.js';

/** 送った通知を覚えておく、偽の送り手 */
class FakeSender implements PushSender {
  publicKey = 'fake-public-key';
  sent: { target: PushTarget; payload: PushPayload; urgent: boolean }[] = [];
  result: PushResult = 'ok';
  async send(target: PushTarget, payload: PushPayload, urgent: boolean): Promise<PushResult> {
    this.sent.push({ target, payload, urgent });
    return this.result;
  }
}

const SUB = { endpoint: 'https://push.example.com/abc', keys: { p256dh: 'p256', auth: 'auth' } };

describe('スマホの管理画面', () => {
  let s: RunningService | null = null;
  let sender = new FakeSender();
  afterEach(async () => {
    await s?.close();
    s = null;
  });
  const url = (): string => `http://localhost:${s!.port}`;
  const admin = (): Client => new Client(url(), ADMIN);
  const phone = (): Client => new Client(url());
  async function start(over: Partial<ServiceConfig> = {}, pairLimit = 100): Promise<ServiceConfig> {
    sender = new FakeSender();
    const config = makeConfig(over);
    s = await startService(config, { now, pairLimit, push: sender });
    return config;
  }
  const pairCode = async (): Promise<string> => (await admin().req('POST', '/api/admin/devices/pair-code', {})).json.code as string;
  /** 登録したスマホ (クッキーを持つクライアント) */
  async function pairedPhone(name = 'テスト用スマホ'): Promise<Client> {
    const c = phone();
    const r = await c.req('POST', '/api/mobile/pair', { code: await pairCode(), name });
    expect(r.status, JSON.stringify(r.json)).toBe(201);
    return c;
  }
  /** 一般参加で 1 人入れて、その通し番号を返す */
  async function joinOne(): Promise<number> {
    const r = await phone().req('POST', '/api/league/join', {});
    expect(r.status, JSON.stringify(r.json)).toBe(201);
    const list = (await admin().req('GET', '/api/admin/reviews')).json.reviews as { serial: number; since: number }[];
    return list[list.length - 1]!.serial;
  }

  describe('登録 (ペアリング)', () => {
    it('管理の合言葉で出したコードと引き換えに、スマホの資格 (クッキー) を受け取る。クッキーは HttpOnly・SameSite=Strict', async () => {
      await start();
      const c = phone();
      const r = await c.req('POST', '/api/mobile/pair', { code: await pairCode(), name: '  先生のスマホ  ' });
      expect(r.status).toBe(201);
      expect(r.json).toMatchObject({ ok: true, device: { name: '先生のスマホ' }, vapidPublicKey: 'fake-public-key' });
      const set = r.headers.get('set-cookie')!;
      expect(set).toContain('league_mobile=');
      expect(set).toMatch(/HttpOnly/i);
      expect(set).toMatch(/SameSite=Strict/i);
      const me = await c.req('GET', '/api/mobile/me');
      expect(me.status).toBe(200);
      expect(me.json).toMatchObject({ ok: true, device: { name: '先生のスマホ' }, pushEnabled: false });
    });

    it('コードは 1 回しか使えない。間違ったコード・空のコードは断る', async () => {
      await start();
      const code = await pairCode();
      expect((await phone().req('POST', '/api/mobile/pair', { code })).status).toBe(201);
      expect((await phone().req('POST', '/api/mobile/pair', { code })).status).toBe(401);
      expect((await phone().req('POST', '/api/mobile/pair', { code: 'でたらめ' })).status).toBe(401);
      expect((await phone().req('POST', '/api/mobile/pair', {})).status).toBe(401);
      expect((await phone().req('POST', '/api/mobile/pair', { code: 12345 })).status).toBe(401);
    });

    it('コードは 10 分で切れる', async () => {
      await start();
      const code = await pairCode();
      const t0 = clock.ms;
      try {
        clock.ms = t0 + PAIR_TTL_MS + 1;
        expect((await phone().req('POST', '/api/mobile/pair', { code })).status).toBe(401);
      } finally {
        clock.ms = t0;
      }
    });

    it(`登録できるのは ${MAX_DEVICES} 台まで。解除すると、また登録できる`, async () => {
      await start();
      const phones: Client[] = [];
      for (let i = 0; i < MAX_DEVICES; i++) phones.push(await pairedPhone(`スマホ${i}`));
      const over = await admin().req('POST', '/api/admin/devices/pair-code', {});
      expect(over.status).toBe(409);
      expect(over.json.error).toContain('5 台まで');
      const list = (await admin().req('GET', '/api/admin/devices')).json.devices as { id: string }[];
      expect(list).toHaveLength(MAX_DEVICES);
      expect((await admin().req('POST', `/api/admin/devices/${list[0]!.id}/delete`, {})).status).toBe(200);
      expect((await admin().req('POST', '/api/admin/devices/pair-code', {})).status).toBe(201);
    });

    it('端末の名前は、制御文字を除いて 30 文字まで。空なら「スマホ」', async () => {
      await start();
      const a = phone();
      await a.req('POST', '/api/mobile/pair', { code: await pairCode(), name: 'あ'.repeat(50) + '\u0007' });
      expect((await a.req('GET', '/api/mobile/me')).json.device.name).toBe('あ'.repeat(30));
      const b = phone();
      await b.req('POST', '/api/mobile/pair', { code: await pairCode(), name: '   ' });
      expect((await b.req('GET', '/api/mobile/me')).json.device.name).toBe('スマホ');
    });

    it('ペアリングは、回数を制限する (総当たりの対策)', async () => {
      await start({}, 3);
      for (let i = 0; i < 3; i++) expect((await phone().req('POST', '/api/mobile/pair', { code: 'x' })).status).toBe(401);
      expect((await phone().req('POST', '/api/mobile/pair', { code: 'x' })).status).toBe(429);
    });

    it('管理の合言葉がなければ (管理 API を開いていなければ)、スマホの API もない', async () => {
      await start({ adminToken: null });
      expect((await phone().req('POST', '/api/mobile/pair', { code: 'x' })).status).not.toBe(201);
      expect((await phone().req('GET', '/api/mobile/me')).status).not.toBe(200);
    });
  });

  describe('許可リスト', () => {
    it('登録していないスマホは、どの操作もできない', async () => {
      await start();
      const c = phone();
      for (const [method, p] of [
        ['GET', '/api/mobile/me'],
        ['GET', '/api/mobile/status'],
        ['GET', '/api/mobile/reviews'],
        ['GET', '/api/mobile/name-requests'],
        ['POST', '/api/mobile/name-requests/approve-all'],
        ['POST', '/api/mobile/name-requests/5/approve'],
        ['GET', '/api/mobile/participants'],
        ['GET', '/api/mobile/ranking'],
        ['POST', '/api/mobile/pause'],
        ['POST', '/api/mobile/notice'],
        ['POST', '/api/mobile/reviews/5/ok'],
        ['POST', '/api/mobile/push/subscribe'],
      ] as const) {
        const r = await c.req(method, p, method === 'POST' ? {} : undefined);
        expect(r.status, `${method} ${p}`).toBe(401);
      }
    });

    it('管理の合言葉は、スマホの API では使えない。スマホの資格は、管理 API では使えない', async () => {
      await start();
      expect((await admin().req('GET', '/api/mobile/status')).status).toBe(401);
      const c = await pairedPhone();
      expect((await c.req('GET', '/api/admin/status')).status).toBe(401);
      expect((await c.req('GET', '/api/admin/backup')).status).toBe(401);
    });

    it('スマホにない操作 (バックアップ・復元・コードの再表示・失効・発行・代理エントリー・ほかの端末の管理) は、そもそもない', async () => {
      await start();
      const c = await pairedPhone();
      for (const [method, p] of [
        ['GET', '/api/mobile/backup'],
        ['POST', '/api/mobile/restore'],
        ['GET', '/api/mobile/codes/101'],
        ['POST', '/api/mobile/revoke'],
        ['POST', '/api/mobile/issue'],
        ['POST', '/api/mobile/participants/u/submission'],
        ['GET', '/api/mobile/devices'],
        ['POST', '/api/mobile/devices/pair-code'],
        ['POST', '/api/mobile/settings'],
        ['POST', '/api/mobile/participants/u/nickname'],
      ] as const) {
        const r = await c.req(method, p, method === 'POST' ? {} : undefined);
        expect(r.status, `${method} ${p}`).toBe(404);
      }
    });

    it('書き換えは JSON だけ受け付ける (ほかのサイトのフォームからの要求を断る)', async () => {
      await start();
      const c = await pairedPhone();
      const r = await fetch(`${url()}/api/mobile/pause`, { method: 'POST', headers: { 'Content-Type': 'text/plain', Cookie: c.cookie }, body: '{"paused":true}' });
      expect(r.status).toBe(415);
      expect((await c.req('GET', '/api/mobile/status')).json.status.paused).toBe(false);
    });
  });

  describe('解除', () => {
    it('管理アプリで解除すると、そのスマホの資格は、すぐに使えなくなる。ほかのスマホは使える', async () => {
      await start();
      const a = await pairedPhone('A');
      const b = await pairedPhone('B');
      const devices = (await admin().req('GET', '/api/admin/devices')).json.devices as { id: string; name: string }[];
      const idA = devices.find((d) => d.name === 'A')!.id;
      expect((await a.req('GET', '/api/mobile/status')).status).toBe(200);
      expect((await admin().req('POST', `/api/admin/devices/${idA}/delete`, {})).status).toBe(200);
      expect((await a.req('GET', '/api/mobile/status')).status).toBe(401);
      expect((await b.req('GET', '/api/mobile/status')).status).toBe(200);
      expect((await admin().req('POST', `/api/admin/devices/${idA}/delete`, {})).status).toBe(404);
    });

    it('スマホ自身も、登録を解除できる。サーバーを作り直しても、登録は残る', async () => {
      const config = await start();
      const a = await pairedPhone('A');
      const b = await pairedPhone('B');
      await s!.close();
      s = await startService(config, { now, push: sender });
      // ポートが変わるので、クライアントを作り直して、クッキーだけ引き継ぐ
      const a2 = phone();
      a2.cookie = a.cookie;
      expect((await a2.req('GET', '/api/mobile/me')).status).toBe(200);
      expect((await a2.req('POST', '/api/mobile/logout', {})).status).toBe(200);
      expect((await a2.req('GET', '/api/mobile/me')).status).toBe(401);
      const b2 = phone();
      b2.cookie = b.cookie;
      expect((await b2.req('GET', '/api/mobile/me')).status).toBe(200);
    });

    it('クッキーの秘密を書き換えたものは通らない。台帳には、秘密そのものは残らない', async () => {
      const config = await start();
      const c = await pairedPhone();
      const forged = phone();
      forged.cookie = c.cookie.replace(/.$/, (ch) => (ch === 'A' ? 'B' : 'A'));
      expect((await forged.req('GET', '/api/mobile/me')).status).toBe(401);
      const secret = c.cookie.split('=')[1]!.split('.')[1]!;
      const file = fs.readFileSync(path.join(config.dataDir, 'devices.json'), 'utf8');
      expect(file).not.toContain(secret);
    });
  });

  describe('操作', () => {
    it('状況・一時停止と再開・お知らせ。一時停止は、管理 API の状況にも出る', async () => {
      await start();
      const c = await pairedPhone();
      const st = await c.req('GET', '/api/mobile/status');
      expect(st.json).toMatchObject({ ok: true, status: { paused: false, reviewCount: 0 }, notice: null });
      expect((await c.req('POST', '/api/mobile/pause', { paused: true })).json.status.paused).toBe(true);
      expect((await admin().req('GET', '/api/admin/status')).json.paused).toBe(true);
      expect((await c.req('POST', '/api/mobile/pause', { paused: false })).json.status.paused).toBe(false);
      expect((await c.req('POST', '/api/mobile/pause', { paused: 'yes' })).status).toBe(400);

      const n = await c.req('POST', '/api/mobile/notice', { text: '今日は 15 時からメンテナンスです', hours: 2 });
      expect(n.json.notice.text).toBe('今日は 15 時からメンテナンスです');
      expect((await c.req('POST', '/api/mobile/notice', { text: '' })).json.notice).toBeNull();
    });

    it('許可待ちの一覧・許可・取り消し。状況に件数が出る', async () => {
      await start();
      const c = await pairedPhone();
      const a = await joinOne();
      const b = await joinOne();
      const list = (await c.req('GET', '/api/mobile/reviews')).json.reviews as { serial: number; cause: string }[];
      expect(list.map((r) => r.serial).sort()).toEqual([a, b].sort());
      expect(list.every((r) => r.cause === 'join')).toBe(true);
      // 一般参加で入った人は、自動の許可を待つだけなので、管理者の許可待ち (reviewCount) には数えない
      expect((await c.req('GET', '/api/mobile/status')).json.status).toMatchObject({ reviewCount: 0, joinWaitingCount: 2 });
      expect((await c.req('GET', `/api/mobile/reviews/${a}/source`)).json.program).toBeNull(); // まだエントリーしていない

      expect((await c.req('POST', `/api/mobile/reviews/${a}/ok`, {})).status).toBe(200);
      expect((await c.req('GET', '/api/mobile/status')).json.status).toMatchObject({ reviewCount: 0, joinWaitingCount: 1 });
      expect((await c.req('POST', `/api/mobile/reviews/${a}/hold`, {})).status).toBe(200);
      expect((await c.req('GET', '/api/mobile/status')).json.status).toMatchObject({ reviewCount: 1, joinWaitingCount: 1 });
      const again = (await c.req('GET', '/api/mobile/reviews')).json.reviews as { serial: number; cause: string }[];
      expect(again.find((r) => r.serial === a)?.cause).toBe('manual');
      expect((await c.req('POST', '/api/mobile/reviews/999999999/ok', {})).status).toBe(404);
    });

    it('ニックネームの申請 (本人が出したもの): 一覧・承認・却下・警告のないものをまとめて承認。操作の記録に残る。状況に件数が出る', async () => {
      await start();
      const c = await pairedPhone();
      const issued = await admin().req('POST', '/api/admin/issue', { labels: ['A-01', 'A-02', 'A-03'], groupName: '講習会', provisional: true });
      const entries = issued.json.entries as { serial: number; code: string }[];
      const asks = ['はやぶさ', 'そら', '田中太郎'];
      for (const [i, e] of entries.entries()) {
        const p = phone();
        expect((await p.req('POST', '/api/league/login', { code: e.code })).status).toBe(200);
        expect((await p.req('POST', '/api/league/me/nickname', { nickname: asks[i] })).status).toBe(200);
      }
      const list = await c.req('GET', '/api/mobile/name-requests');
      expect((list.json.requests as { requested: string }[]).map((r) => r.requested)).toEqual(asks);
      expect((await c.req('GET', '/api/mobile/status')).json.status.nameRequestCount).toBe(3);

      expect((await c.req('POST', `/api/mobile/name-requests/${entries[0]!.serial}/approve`, {})).status).toBe(200);
      const no = await c.req('POST', `/api/mobile/name-requests/${entries[1]!.serial}/reject`, { reason: '別の名前にしてね' });
      expect(no.status).toBe(200);
      expect((no.json.requests as { serial: number }[]).map((r) => r.serial)).toEqual([entries[2]!.serial]);
      // 警告のあるものは、まとめては承認しない
      const all = await c.req('POST', '/api/mobile/name-requests/approve-all', {});
      expect(all.json).toMatchObject({ ok: true, approved: 0 });
      expect((await c.req('POST', `/api/mobile/name-requests/${entries[0]!.serial}/approve`, {})).status).toBe(404); // もう決めた

      const audit = (await admin().req('GET', '/api/admin/devices')).json.audit as { action: string }[];
      expect(audit.map((a) => a.action)).toEqual(expect.arrayContaining(['name-approve', 'name-reject', 'name-approve-all']));
      expect((await c.req('GET', '/api/mobile/status')).json.status.nameRequestCount).toBe(1);
    });

    it('順位表と参加者の一覧が見られる', async () => {
      await start();
      const c = await pairedPhone();
      const rk = await c.req('GET', '/api/mobile/ranking');
      expect(rk.status).toBe(200);
      expect(rk.json).toMatchObject({ ok: true });
      expect(Array.isArray(rk.json.ranked)).toBe(true);
      expect(Array.isArray(rk.json.provisional)).toBe(true);
      const ps = await c.req('GET', '/api/mobile/participants');
      expect(ps.status).toBe(200);
      expect(Array.isArray(ps.json.participants)).toBe(true);
    });

    it('スマホからの操作は、どの端末が何をしたかが、記録に残る (中身は ID だけで、名前や理由は入らない)', async () => {
      await start();
      const c = await pairedPhone('先生のスマホ');
      const serial = await joinOne();
      await c.req('POST', '/api/mobile/pause', { paused: true });
      await c.req('POST', `/api/mobile/reviews/${serial}/ok`, {});
      const audit = (await admin().req('GET', '/api/admin/devices')).json.audit as { name: string; action: string; detail: string }[];
      expect(audit.map((a) => a.action)).toEqual(['review-ok', 'pause']); // 新しい順
      expect(audit[0]).toMatchObject({ name: '先生のスマホ', detail: String(serial) });
    });
  });

  describe('通知', () => {
    it('通知の宛先を登録・解除できる。宛先は https の URL と鍵だけ受け付ける', async () => {
      await start();
      const c = await pairedPhone();
      expect((await c.req('POST', '/api/mobile/push/subscribe', { subscription: SUB })).status).toBe(200);
      expect((await c.req('GET', '/api/mobile/me')).json.pushEnabled).toBe(true);
      expect((await admin().req('GET', '/api/admin/devices')).json.devices[0].pushEnabled).toBe(true);
      expect((await c.req('POST', '/api/mobile/push/unsubscribe', {})).status).toBe(200);
      expect((await c.req('GET', '/api/mobile/me')).json.pushEnabled).toBe(false);
      for (const bad of [
        {},
        { subscription: { endpoint: 'http://push.example.com/x', keys: { p256dh: 'a', auth: 'b' } } },
        { subscription: { endpoint: 'https://push.example.com/x', keys: { p256dh: 'a' } } },
        { subscription: { endpoint: 'ftp://x', keys: { p256dh: 'a', auth: 'b' } } },
        { subscription: { endpoint: 'https://push.example.com/' + 'x'.repeat(2000), keys: { p256dh: 'a', auth: 'b' } } },
      ]) {
        expect((await c.req('POST', '/api/mobile/push/subscribe', bad)).status, JSON.stringify(bad).slice(0, 60)).toBe(400);
      }
    });

    it('試しの通知が届く。登録していなければ、その結果を返す', async () => {
      await start();
      const c = await pairedPhone();
      expect((await c.req('POST', '/api/mobile/push/test', {})).json).toMatchObject({ ok: false, result: 'not-subscribed' });
      await c.req('POST', '/api/mobile/push/subscribe', { subscription: SUB });
      expect((await c.req('POST', '/api/mobile/push/test', {})).json).toMatchObject({ ok: true, result: 'ok' });
      expect(sender.sent).toHaveLength(1);
      expect(sender.sent[0]!.target).toEqual(SUB);
    });

    it('宛先がもう使えない (gone) と返されたら、台帳から外す', async () => {
      await start();
      const c = await pairedPhone();
      await c.req('POST', '/api/mobile/push/subscribe', { subscription: SUB });
      sender.result = 'gone';
      expect((await c.req('POST', '/api/mobile/push/test', {})).json.result).toBe('gone');
      expect((await c.req('GET', '/api/mobile/me')).json.pushEnabled).toBe(false);
    });

    it('一般参加で入っただけでは知らせない。強い警告で試合を止めたら、1 回だけ急ぎで知らせる。中身は件数だけで、呼び名は入らない', async () => {
      await start();
      const c = await pairedPhone();
      await c.req('POST', '/api/mobile/push/subscribe', { subscription: SUB });
      const serial = await joinOne();
      s!.notifier!.check();
      await new Promise((r) => setTimeout(r, 20));
      expect(sender.sent).toHaveLength(0);
      s!.ledger.stopForWarning(serial, now());
      s!.notifier!.check();
      await new Promise((r) => setTimeout(r, 20));
      expect(sender.sent).toHaveLength(1);
      expect(sender.sent[0]!.payload).toMatchObject({ title: '強い警告が出たプログラムがあります', tag: 'review-warning' });
      expect(sender.sent[0]!.urgent).toBe(true);
      const codename = ((await admin().req('GET', '/api/admin/reviews')).json.reviews as { serial: number; codename: string }[]).find((r) => r.serial === serial)!.codename;
      expect(JSON.stringify(sender.sent[0]!.payload)).not.toContain(codename);
      s!.notifier!.check(); // 同じ人は、もう知らせない
      await new Promise((r) => setTimeout(r, 20));
      expect(sender.sent).toHaveLength(1);
    });

    it('起動の時点で許可待ちの人は、知らせない (再起動のたびに通知しない)', async () => {
      const config = await start();
      await joinOne();
      const c = await pairedPhone();
      await c.req('POST', '/api/mobile/push/subscribe', { subscription: SUB });
      await s!.close();
      sender = new FakeSender();
      s = await startService(config, { now, push: sender });
      s.notifier!.check();
      await new Promise((r) => setTimeout(r, 20));
      expect(sender.sent).toHaveLength(0);
    });

    it('PC を動かせるときだけ動かす設定: 止まったことは知らせず、試合を待っている人がいることを、1 日 1 回まで知らせる', async () => {
      await start();
      const c = await pairedPhone();
      await c.req('POST', '/api/mobile/push/subscribe', { subscription: SUB });
      await new Client(url(), ADMIN).req('POST', '/api/admin/settings', { matchPc: 'whenever' });
      for (const serial of [101, 202]) {
        const player = new Client(url());
        await player.login(serial);
        await player.req('POST', '/api/league/submissions', { language: 'javascript', source: fixture('blockly_template.js') });
      }
      const t0 = clock.ms;
      const checkAt = async (ms: number) => {
        clock.ms = t0 + ms;
        s!.notifier!.check();
        await new Promise((r) => setTimeout(r, 20));
        return sender.sent.map((x) => x.payload.tag);
      };
      try {
        await claimRaw(s!);
        expect(await checkAt(60_000)).toEqual([]);
        expect(await checkAt(3 * 3_600_000)).toEqual(['waiting']);
        expect(sender.sent[0]!.payload.body).toBe('新しいプログラムが 2 件、試合を待っています (いちばん長い人で 3 時間)');
        expect(await checkAt(20 * 3_600_000)).toEqual(['waiting']);
        expect(await checkAt(28 * 3_600_000)).toEqual(['waiting', 'waiting']);
      } finally {
        clock.ms = t0;
      }
    });

    it('実行プログラムが止まったら (緊急)、戻ったら知らせる', async () => {
      await start();
      const c = await pairedPhone();
      await c.req('POST', '/api/mobile/push/subscribe', { subscription: SUB });
      const flush = () => new Promise((r) => setTimeout(r, 20));
      const t0 = clock.ms;
      try {
        await claimRaw(s!); // 実行プログラムが、問い合わせてきた
        s!.notifier!.check();
        await flush();
        expect(sender.sent).toHaveLength(0);

        clock.ms = t0 + 11 * 60_000; // 10 分以上、問い合わせがない
        s!.notifier!.check();
        await flush();
        expect(sender.sent).toHaveLength(1);
        expect(sender.sent[0]).toMatchObject({ urgent: true, payload: { title: '実行プログラムが止まっています', tag: 'runner' } });
        s!.notifier!.check(); // 同じことは、続けて知らせない
        await flush();
        expect(sender.sent).toHaveLength(1);

        await claimRaw(s!); // 戻った
        s!.notifier!.check();
        await flush();
        expect(sender.sent).toHaveLength(2);
        expect(sender.sent[1]).toMatchObject({ urgent: false, payload: { title: '実行プログラムが戻りました' } });
      } finally {
        clock.ms = t0;
      }
    });

    it('ランキングの公開が、期限の 1 日前になったら知らせる', async () => {
      await start();
      const c = await pairedPhone();
      await c.req('POST', '/api/mobile/push/subscribe', { subscription: SUB });
      const flush = () => new Promise((r) => setTimeout(r, 20));
      const t0 = clock.ms;
      try {
        await admin().req('POST', '/api/admin/settings', { publicRankingHours: 48 });
        s!.notifier!.check(); // 期限は、まだ 1 日より先
        await flush();
        expect(sender.sent).toHaveLength(0);
        clock.ms = t0 + 25 * 3_600_000; // 残り 23 時間
        s!.notifier!.check();
        await flush();
        expect(sender.sent).toHaveLength(1);
        expect(sender.sent[0]!.payload).toMatchObject({ title: 'ランキングの公開が、もうすぐ終わります', tag: 'expiry-publicRanking' });
      } finally {
        clock.ms = t0;
      }
    });
  });

  describe('通知の鍵 (本物の送り手)', () => {
    it('最初に鍵を作って、データの置き場に保存する。次からは同じ鍵を使う (宛先の登録が無効にならない)', () => {
      const dir = makeConfig().dataDir;
      const first = createWebPushSender(new FileStore(dir), 'https://example.com');
      expect(first.publicKey).toMatch(/^[A-Za-z0-9_-]{80,}$/);
      expect(fs.existsSync(path.join(dir, 'vapid.json'))).toBe(true);
      expect(createWebPushSender(new FileStore(dir), 'https://example.com').publicKey).toBe(first.publicKey);
    });

    it('送り手を指定しないとき (本番と同じ) でも、サービスが起動して、スマホの登録ができる', async () => {
      const config = makeConfig();
      s = await startService(config, { now });
      const c = phone();
      const r = await c.req('POST', '/api/mobile/pair', { code: await pairCode(), name: 'x' });
      expect(r.status).toBe(201);
      expect(r.json.vapidPublicKey).toMatch(/^[A-Za-z0-9_-]{80,}$/);
    });
  });

  describe('画面の配信', () => {
    it('画面のビルドがあれば /manage で配る。Service Worker は毎回確かめさせる。なければ配らない', async () => {
      const config = makeConfig();
      fs.mkdirSync(config.manageWebDist, { recursive: true });
      fs.writeFileSync(path.join(config.manageWebDist, 'index.html'), '<!doctype html><title>manage</title>');
      fs.writeFileSync(path.join(config.manageWebDist, 'sw.js'), '// sw');
      s = await startService(config, { now, push: new FakeSender() });
      const page = await fetch(`${url()}/manage/`);
      expect(page.status).toBe(200);
      expect(await page.text()).toContain('manage');
      expect((await fetch(`${url()}/manage/reviews`)).status).toBe(200); // 画面の中のパスも index.html
      const sw = await fetch(`${url()}/manage/sw.js`);
      expect(sw.headers.get('cache-control')).toBe('no-cache');
      // 守り: 自分のサイトのスクリプトだけ・枠に入れさせない・Service Worker は自分のものだけ
      const csp = page.headers.get('content-security-policy') ?? '';
      expect(csp).toContain("script-src 'self'");
      expect(csp).toContain("frame-ancestors 'none'");
      expect(csp).toContain("worker-src 'self'");
      expect(csp).not.toContain('unsafe-inline');
      expect(page.headers.get('x-frame-options')).toBe('DENY');
      expect(page.headers.get('referrer-policy')).toBe('no-referrer');
      expect(sw.headers.get('content-security-policy')).toContain("frame-ancestors 'none'");
      await s.close();

      const none = makeConfig();
      s = await startService(none, { now, push: new FakeSender() });
      // ビルドがなければ、Blockly CHaser の画面に任せる (管理の画面は出ない)
      expect(await (await fetch(`${url()}/manage/`)).text()).not.toContain('<title>manage</title>');
    });
  });
});
