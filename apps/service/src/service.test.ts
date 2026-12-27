// Web サービスの統合テスト。実際に http で起動し、実行プログラム (@league/runner) とつないで試合を通す。

import fs from 'node:fs';
import path from 'node:path';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { runJob, runOnce } from '@league/runner';
import { startService, type RunningService } from './app.js';
import type { ServiceConfig } from './config.js';
import { Client, claimRaw, clock, code, fixture, makeConfig, now, reportRaw, runnerOpts, seedLedger } from './test-harness.js';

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

  it('参加コードが違うとログインできない。正しいとセッションのクッキーが渡る', async () => {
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

  it('試合がまだないので、ランキングは空。参加者が1人のあいだは、試合をしない', async () => {
    const c = client();
    await c.login(101);
    expect((await c.req('GET', '/api/league/ranking')).json).toMatchObject({ ranked: [], provisional: [] });
    expect((await claimRaw(s)).json).toMatchObject({ job: null, reason: 'no-entries' });
  });

  it('実行プログラムの API は、合言葉がないと使えない。約束の版が違うと試合を渡さない', async () => {
    const post = (headers: Record<string, string>) =>
      fetch(`${base}/api/runner/claim`, { method: 'POST', headers: { 'Content-Type': 'application/json', ...headers }, body: '{}' });
    expect((await post({})).status).toBe(401);
    expect((await post({ Authorization: 'Bearer x' })).status).toBe(401);
    expect((await claimRaw(s, 999)).status).toBe(409);
  });

  it('2人そろうと、実行プログラムが試合をして、結果がレーティングと棋譜に入る', async () => {
    const taro = client();
    await taro.login(101);
    const hana = client();
    await hana.login(202);
    expect((await hana.req('POST', '/api/league/submissions', { language: 'javascript', source: fixture('blockly_random.js') })).status).toBe(201);

    const r = await runOnce(runnerOpts(s));
    expect(r.ran).not.toBeNull();

    const me = await taro.req('GET', '/api/league/me');
    expect(me.json.entries[0].games).toBe(2);
    expect(me.json.entries[0].rd).toBeLessThan(350);

    // 配置試合に届いていないので、まだ暫定
    const ranking = await taro.req('GET', '/api/league/ranking');
    expect(ranking.json.provisional.map((x: { name: string }) => x.name).sort()).toEqual(['たろう', 'はな']);
    expect(ranking.json.provisional[0]).not.toHaveProperty('userId');

    const pairs = await taro.req('GET', '/api/league/pairs?mine=1');
    expect(pairs.json.pairs).toHaveLength(1);
    // どちらも普通に動くプログラムなので、反則・時間切れ・異常終了で決着していない
    for (const g of pairs.json.pairs[0].games) expect(['violation', 'timeout', 'crash']).not.toContain(g.reason);
    const detail = await taro.req('GET', `/api/league/pairs/${pairs.json.pairs[0].id}`);
    expect(detail.json.pair.games).toHaveLength(2);
    expect(detail.json.pair.games[0].record.entries.length).toBeGreaterThan(0);
    // ログは自分の参加者のぶんだけ
    expect(Object.keys(detail.json.pair.logs)).toEqual([me.json.entries[0].id]);

    const status = await taro.req('GET', '/api/league/status');
    expect(status.json).toMatchObject({ inFlight: null, runner: { runnerId: 'test-runner' }, languages: ['javascript'] });
    expect(status.json.diskBytes).toBeGreaterThan(0);
  }, 60_000);

  it('記録と合わない結果 (勝ち負けの書き換え) は受け付けず、レーティングに入れない', async () => {
    clock.ms += 10 * 60_000;
    const job = (await claimRaw(s)).json!.job;
    expect(job).not.toBeNull();
    const report = await runJob(job!, runnerOpts(s));
    if (!report.ok) throw new Error(report.error);
    const g = report.games[0];
    g.result = { ...g.result, winner: g.result.winner === 'cool' ? 'hot' : 'cool', reason: 'score' };
    const before = s.service.league.allPairs().length;
    expect((await reportRaw(s, job!.jobId, report)).status).toBe(400);
    expect(s.service.league.allPairs().length).toBe(before);
    // 実行環境の不具合として扱い、しばらく試合を止める
    expect((await claimRaw(s)).json).toMatchObject({ job: null, reason: 'backoff' });
  }, 60_000);

  it('同じ実行プログラムが途中で問い合わせ直したら (PC をつけ直したなど)、その試合を取り消して、すぐ次を渡す。続けて何度もなら、不具合とみなす', async () => {
    clock.ms += 10 * 60_000;
    const first = (await claimRaw(s)).json!.job!;
    expect((await claimRaw(s, undefined, 'other-pc')).json).toMatchObject({ job: null, reason: 'busy' }); // ほかの実行プログラムには渡さない
    const second = (await claimRaw(s)).json!.job!;
    expect(second.jobId).not.toBe(first.jobId);
    expect((await reportRaw(s, first.jobId, { ok: false, error: 'late' })).status).toBe(409); // 取り消した試合の結果は、受け付けない
    expect((await claimRaw(s)).json!.job).not.toBeNull();
    expect((await claimRaw(s)).json).toMatchObject({ job: null, reason: 'backoff' });
    clock.ms += 60 * 60_000;
  });

  it('実行プログラムが期限までに返さないと取り消し、あとから届いた結果は受け付けない', async () => {
    clock.ms += 10 * 60_000; // 前のテストの待ち時間を過ぎる
    const job = (await claimRaw(s)).json!.job!;
    expect(job).not.toBeNull();
    clock.ms += config.leaseMs + 1;
    expect((await claimRaw(s)).json).toMatchObject({ job: null, reason: 'backoff' });
    expect((await reportRaw(s, job.jobId, { ok: false, error: 'late' })).status).toBe(409);
  });

  it('再起動しても、提出とレーティングと棋譜が残る', async () => {
    const before = s.service.league.toJSON();
    await s.close();
    s = await startService(config, { now });
    base = `http://localhost:${s.port}`;
    const c = client();
    await c.login(101);
    const me = await c.req('GET', '/api/league/me');
    expect(me.json.entries).toHaveLength(1);
    expect(me.json.entries[0].games).toBe(2);
    // ログインで「最後に来た時刻」は変わるので、レーティングと成績を比べる
    const pick = (es: typeof before.entries) => es.map(({ id, rating, rd, games, wins, draws, losses, status }) => ({ id, rating, rd, games, wins, draws, losses, status }));
    expect(pick(s.service.league.toJSON().entries)).toEqual(pick(before.entries));
    const pairs = await c.req('GET', '/api/league/pairs');
    expect(pairs.json.pairs).toHaveLength(1);
    expect((await c.req('GET', `/api/league/pairs/${pairs.json.pairs[0].id}`)).status).toBe(200);
  });
});

describe('実行プログラムの合言葉', () => {
  it('合言葉を設定しなければ、実行プログラムの API を開かない', async () => {
    const s = await startService(makeConfig({ runnerToken: null }), { now });
    try {
      const r = await claimRaw(s);
      expect(r.status).toBe(404);
      expect(r.json).not.toHaveProperty('job');
    } finally {
      await s.close();
    }
  });
});

describe('リーグの画面の配信', () => {
  it('/league の下はリーグの画面 (どのパスでも index.html)、ファイルはそのまま返す', async () => {
    const config = makeConfig();
    fs.mkdirSync(path.join(config.leagueWebDist, 'assets'), { recursive: true });
    fs.writeFileSync(path.join(config.leagueWebDist, 'index.html'), '<title>league-index</title>');
    fs.writeFileSync(path.join(config.leagueWebDist, 'assets', 'app.js'), 'console.log(1)');
    const s = await startService(config, { now });
    try {
      const base = `http://localhost:${s.port}`;
      for (const p of ['/league', '/league/', '/league/ranking', '/league/pairs/p1']) {
        const res = await fetch(base + p);
        expect(res.status, p).toBe(200);
        expect(await res.text(), p).toContain('league-index');
      }
      expect(await fetch(`${base}/league/assets/app.js`).then((r) => r.text())).toBe('console.log(1)');
      // API は画面に取られない
      expect((await fetch(`${base}/api/league/me`)).status).toBe(401);
    } finally {
      await s.close();
    }
  });
});

describe('参加コードの失効とログインの回数制限', () => {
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

  it('ログインの回数制限は、失敗だけを数える (同じ IP に見える教室で、全員がログインできる)', async () => {
    s = await startService(makeConfig(), { now, loginLimit: 3 });
    const url = `http://localhost:${s.port}`;
    for (let round = 0; round < 3; round++) for (const serial of [101, 202, 303, 404]) expect((await new Client(url).login(serial)).status).toBe(200);
    for (let i = 0; i < 2; i++) expect((await new Client(url).req('POST', '/api/league/login', { code: 'XXXX' })).status).toBe(401);
    expect((await new Client(url).login(101)).status).toBe(200);
  });
});
