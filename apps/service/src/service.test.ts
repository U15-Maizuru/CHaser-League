// Web サービスの統合テスト。実際に http で起動して確かめる。

import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { startService, type RunningService } from './app.js';
import type { ServiceConfig } from './config.js';
import { Client, code, fixture, makeConfig, now, seedLedger } from './test-harness.js';

describe('Web サービス', () => {
  let s: RunningService;
  let config: ServiceConfig;
  let base: string;
  const client = () => new Client(base);

  beforeAll(async () => {
    config = makeConfig();
    s = await startService(config, { now });
    base = `http://localhost:${s.port}`;
  });
  afterAll(async () => {
    await s.close();
  });

  it('Blockly CHaser の API (ルーム一覧) と Socket.io が、同じサーバーで動く', async () => {
    const rooms = (await fetch(`${base}/api/rooms`).then((r) => r.json())) as unknown[];
    expect(Array.isArray(rooms)).toBe(true);
    expect(rooms.length).toBeGreaterThan(0);
    // ポーリングの要求に、express (Blockly CHaser の 404) が重ねて応答しないこと
    const sio = await fetch(`${base}/socket.io/?EIO=4&transport=polling`);
    expect(sio.status).toBe(200);
    expect(await sio.text()).toMatch(/"sid"/);
  });

  it('Blockly CHaser の画面と同じ WebSocket で、つながる', async () => {
    const { io } = await import('socket.io-client');
    const socket = io(base, { transports: ['websocket'], forceNew: true });
    try {
      await new Promise<void>((resolve, reject) => {
        socket.once('connect', () => resolve());
        socket.once('connect_error', reject);
      });
      expect(socket.connected).toBe(true);
    } finally {
      socket.close();
    }
  });

  it('ログインしていないと、リーグの API は使えない', async () => {
    const c = client();
    expect((await c.req('GET', '/api/league/me')).status).toBe(401);
    expect((await c.req('GET', '/api/league/ranking')).status).toBe(401);
  });

  it('招待コードが違うとログインできない。正しいとセッションのクッキーが渡る', async () => {
    const c = client();
    const bad = await c.req('POST', '/api/league/login', { code: 'AAAAA-BBBBB' });
    expect(bad.status).toBe(401);
    const ok = await c.login(101);
    expect(ok.status).toBe(200);
    expect(ok.headers.get('set-cookie')).toMatch(/HttpOnly/i);
    expect(ok.headers.get('set-cookie')).toMatch(/SameSite=Lax/i);
    const me = await c.req('GET', '/api/league/me');
    expect(me.status).toBe(200);
    expect(me.json).toMatchObject({ userId: ok.json.userId, nickname: 'たろう', entries: [] });
  });

  it('改ざんしたクッキーは使えない', async () => {
    const c = client();
    await c.login(101);
    c.cookie = c.cookie.slice(0, -2) + (c.cookie.endsWith('A') ? 'BB' : 'AA');
    expect((await c.req('GET', '/api/league/me')).status).toBe(401);
  });

  it('JSON でない POST は受け付けない (ほかのサイトのフォームからの要求を防ぐ)', async () => {
    const c = client();
    await c.login(101);
    const res = await c.req('POST', '/api/league/submissions', undefined, { 'Content-Type': 'application/x-www-form-urlencoded' });
    expect(res.status).toBe(415);
  });

  it('受け付けていない言語は、提出できない', async () => {
    const c = client();
    await c.login(101);
    const py = await c.req('POST', '/api/league/submissions', { language: 'python', source: fixture('template.py') });
    expect(py.status).toBe(400);
  });

  it('提出すると、ニックネームが表示名になる (名前を送っても使わない)。続けての提出は、少し待たないとできない', async () => {
    const c = client();
    await c.login(101);
    const sub = await c.req('POST', '/api/league/submissions', { language: 'javascript', source: fixture('blockly_template.js'), name: '本名' });
    expect(sub.status).toBe(201);
    expect(sub.json.entry).toMatchObject({ name: 'たろう', status: 'active', language: 'javascript' });
    const again = await c.req('POST', '/api/league/submissions', { language: 'javascript', source: fixture('blockly_template.js') });
    expect(again.status).toBe(429);

    // 自分のプログラムは見られる。ほかの人のは見られない
    const entryId = sub.json.entry.id as string;
    expect((await c.req('GET', `/api/league/me/entries/${entryId}/source`)).json.source).toBe(fixture('blockly_template.js'));
    const hana = client();
    await hana.login(202);
    expect((await hana.req('GET', `/api/league/me/entries/${entryId}/source`)).status).toBe(404);
  });

  it('試合がまだないので、ランキングは空', async () => {
    const c = client();
    await c.login(101);
    expect((await c.req('GET', '/api/league/ranking')).json).toMatchObject({ ranked: [], provisional: [] });
  });

  it('再起動しても、提出が残る', async () => {
    await s.close();
    s = await startService(config, { now });
    base = `http://localhost:${s.port}`;
    const c = client();
    await c.login(101);
    expect((await c.req('GET', '/api/league/me')).json.entries).toHaveLength(1);
  });
});

describe('招待コードの失効とログインの回数制限', () => {
  let s: RunningService | null = null;
  afterEach(async () => {
    await s?.close();
    s = null;
  });

  it('失効させたコードは、ログインも、それまでのセッションも使えない', async () => {
    const first = makeConfig();
    s = await startService(first, { now });
    const c = new Client(`http://localhost:${s.port}`);
    expect((await c.login(303)).status).toBe(200);
    await s.close();

    seedLedger(first.dataDir, [303]); // 303 を失効にして、起動し直す
    s = await startService(first, { now });
    const c2 = new Client(`http://localhost:${s.port}`);
    c2.cookie = c.cookie;
    expect((await c2.req('GET', '/api/league/me')).status).toBe(401);
    expect((await c2.login(303)).status).toBe(401);
    // 台帳にないコードも使えない
    expect((await c2.req('POST', '/api/league/login', { code: code(505) })).status).toBe(401);
    expect((await c2.login(404)).status).toBe(200);
  });

  it('ログインの試行は、回数を超えると断る', async () => {
    s = await startService(makeConfig(), { now, loginLimit: 3 });
    const c = new Client(`http://localhost:${s.port}`);
    for (let i = 0; i < 3; i++) expect((await c.req('POST', '/api/league/login', { code: 'XXXX' })).status).toBe(401);
    expect((await c.login(101)).status).toBe(429);
  });
});
