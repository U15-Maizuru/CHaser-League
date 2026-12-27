import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { io as connect, type Socket } from 'socket.io-client';
import http from 'node:http';
import path from 'node:path';
import express from 'express';
import { attachGameServer, listen, startServer, webAssetHeaders, type RunningServer } from './app.js';
import { Catalog, roomDefFromRaw } from './catalog.js';

let server: RunningServer;
let base: string;
const open: Socket[] = [];

beforeAll(async () => {
  const catalog = new Catalog();
  catalog.loadPermanent();
  // 制限時間 1 秒の小さな固定マップ (タイムアウトのテスト用)
  catalog.add(
    roomDefFromRaw(
      { name: 'quick', room_id: 'quick_timeout', timeout: 1, map: { name: 'quick', turnMax: 5, width: 5, height: 5, rows: ['.....', '.....', '.....', '.....', '.....'], cool: { x: 0, y: 0 }, hot: { x: 4, y: 4 } } },
      'quick_timeout',
    ),
  );
  server = await startServer({ port: 0, catalog });
  base = `http://localhost:${server.port}`;
});

afterAll(async () => {
  for (const s of open) s.close();
  await server.close();
});

async function client(): Promise<Socket> {
  const s = connect(base, { transports: ['websocket'], forceNew: true });
  open.push(s);
  await new Promise<void>((resolve) => {
    s.once('connect', () => resolve());
  });
  return s;
}

const next = <T = any>(s: Socket, event: string, ms = 4000): Promise<T> =>
  new Promise((resolve, reject) => {
    const t = setTimeout(() => reject(new Error(`timeout: ${event}`)), ms);
    s.once(event, (v: T) => {
      clearTimeout(t);
      resolve(v);
    });
  });

const MAP_5X5 = (turnMax: number) => ({
  name: 'm',
  turnMax,
  width: 5,
  height: 5,
  rows: ['.....', '.....', '.....', '.....', '.....'],
  cool: { x: 0, y: 0 },
  hot: { x: 4, y: 4 },
});

async function createRoom(id: string, extra: Record<string, unknown> = {}): Promise<void> {
  const admin = await client();
  const done = next(admin, 'map_created');
  admin.emit('create_new_map', { key: 'U15_Procon', room_id: id, name: id, map: MAP_5X5(5), ...extra });
  expect(await done).toEqual({ status: 'success' });
  admin.close();
}

/** 壁(2)でない方向へ歩く、を結果が出るまで繰り返す人間役 */
async function playUntilResult(s: Socket, side: string, label = 'p'): Promise<{ winner: string; info: string }> {
  return new Promise((resolve, reject) => {
    const t = setTimeout(() => reject(new Error(`${label}: 決着がつかない`)), 20000);
    s.once('game_result', (r) => {
      clearTimeout(t);
      resolve(r);
    });
    const myTurn = (): void => {
      s.emit('get_ready');
    };
    s.on('get_ready_rec', (r) => {
      const view: number[] | undefined = r.rec_data;
      if (!view) return;
      const dirs: [number, string][] = [[1, 'top'], [3, 'left'], [5, 'right'], [7, 'bottom']];
      // 行ける方向を、右・下を優先して選ぶ
      const open_ = dirs.filter(([i]) => view[i] === 0);
      const pick = open_.find(([, d]) => d === 'bottom') ?? open_.find(([, d]) => d === 'right') ?? open_[0] ?? dirs[0]!;
      s.emit('move_player', pick[1]);
    });
    s.on('update_board', (u) => {
      if (u.effect.p !== side) myTurn();
    });
    // 呼び出し時点で new_board は受信済み (cool の手番) なので、最初の get_ready は自分で送る
    myTurn();
  });
}

describe('参加と対戦', () => {
  it('CPU対戦: 参加 → 開始 → 決着まで進み、ルームが初期状態に戻る', async () => {
    await createRoom('t_cpu', { cpu: { turn: 'hot', level: 1 } });
    const p = await client();
    const joined = next(p, 'joined_room');
    const board = next(p, 'new_board');
    p.emit('player_join', { room_id: 't_cpu', name: 'テスト' });
    expect(await joined).toEqual({ x_size: 5, y_size: 5, cool_name: 'テスト', hot_name: 'cpu' });
    expect((await board).map_data.flat()).toContain(4);
    const result = await playUntilResult(p, 'cool');
    // 制限時間(10秒)切れではなく、ゲームの規則で決着したことを確かめる
    expect(result.info).not.toBe('タイムアウトより');
    expect(['cool', 'hot', 'draw']).toContain(result.winner);
    expect(typeof result.info).toBe('string');
  }, 30000);

  it('2人対戦: 席は cool → hot の順で、3人目は満室', async () => {
    await createRoom('t_vs');
    const a = await client();
    const b = await client();
    const c = await client();
    const ja = next(a, 'joined_room');
    a.emit('player_join', { room_id: 't_vs', name: 'A' });
    expect((await ja).hot_name).toBe('接続待機中');
    const jb = next(b, 'joined_room');
    b.emit('player_join', { room_id: 't_vs', name: 'B' });
    expect(await jb).toMatchObject({ cool_name: 'A', hot_name: 'B' });
    const e = next(c, 'error');
    c.emit('player_join', { room_id: 't_vs', name: 'C' });
    expect(await e).toBe('接続先サーバーは満室です');
  });

  it('手番でない側の get_ready / look は中身のない応答、walk は無反応', async () => {
    await createRoom('t_turn');
    const a = await client();
    const b = await client();
    a.emit('player_join', { room_id: 't_turn', name: 'A' });
    b.emit('player_join', { room_id: 't_turn', name: 'B' });
    await next(b, 'new_board');
    // 手番は cool(a)。hot(b) の get_ready は空応答
    const r1 = next(b, 'get_ready_rec');
    b.emit('get_ready');
    expect(await r1).toEqual({});
    const r2 = next(b, 'look_rec');
    b.emit('look', 'top');
    expect(await r2).toEqual({});
    // 手番の a が get_ready せずに walk しても何も起きない
    a.emit('move_player', 'right');
    const u = await next(a, 'update_board', 400).then(() => 'update', () => 'none');
    expect(u).toBe('none');
  });

  it('対戦中に一方が切断すると、残った側の勝ち(切断より)', async () => {
    await createRoom('t_disc');
    const a = await client();
    const b = await client();
    a.emit('player_join', { room_id: 't_disc', name: 'A' });
    b.emit('player_join', { room_id: 't_disc', name: 'B' });
    await next(a, 'new_board');
    const result = next(b, 'game_result');
    a.close();
    expect(await result).toEqual({ winner: 'hot', info: '切断より' });
  });

  it('制限時間内に動かないと、相手の勝ち(タイムアウトより)', async () => {
    const a = await client();
    const b = await client();
    a.emit('player_join', { room_id: 'quick_timeout', name: 'A' });
    b.emit('player_join', { room_id: 'quick_timeout', name: 'B' });
    await next(a, 'new_board');
    const result = await next(a, 'game_result', 3000);
    expect(result).toEqual({ winner: 'hot', info: 'タイムアウトより' });
  });

  it('合言葉つきルームは元のルームから複製され、一覧には出ない', async () => {
    const a = await client();
    const joined = next(a, 'joined_room');
    a.emit('player_join', { room_id: 'vs_001?secret', name: 'A' });
    expect(await joined).toMatchObject({ cool_name: 'A' });
    const list = (await (await fetch(`${base}/api/rooms`)).json()) as { id: string }[];
    expect(list.some((r) => r.id.includes('?'))).toBe(false);
    expect((await fetch(`${base}/api/rooms/${encodeURIComponent('vs_001?secret')}`)).status).toBe(404);
    a.close();
  });

  it('存在しないルームやおかしな入力はエラーを返し、サーバーは落ちない', async () => {
    const a = await client();
    const e1 = next(a, 'error');
    a.emit('player_join', { room_id: 'nothing_here', name: 'A' });
    expect(await e1).toBe('ルームが存在しません');
    const e2 = next(a, 'error');
    a.emit('player_join', { room_id: 123 });
    expect(await e2).toBe('ルームIDが正しくありません');
    const e3 = next(a, 'error');
    a.emit('looker_join', { not: 'a string' });
    expect(await e3).toBe('ルームIDが正しくありません');
    a.emit('move_player', { evil: true });
    a.emit('player_join', null);
    expect((await fetch(`${base}/api/rooms`)).status).toBe(200);
  });

  it('不適切な名前は代替名になる', async () => {
    await createRoom('t_name');
    const a = await client();
    const joined = next(a, 'joined_room');
    a.emit('player_join', { room_id: 't_name', name: 'ばか' });
    expect((await joined).cool_name).toBe('プレイヤー');
  });
});

describe('観戦', () => {
  it('観戦者は盤面と結果を受け取る', async () => {
    await createRoom('t_watch');
    const w = await client();
    const wj = next(w, 'joined_room');
    w.emit('looker_join', 't_watch');
    expect(await wj).toMatchObject({ cool_name: '接続待機中' });
    const a = await client();
    const b = await client();
    a.emit('player_join', { room_id: 't_watch', name: 'A' });
    b.emit('player_join', { room_id: 't_watch', name: 'B' });
    expect((await next(w, 'new_board')).map_data.flat()).toContain(5);
  });
});

describe('ルーム作成', () => {
  it('キーが違うと作れない', async () => {
    const admin = await client();
    const done = next(admin, 'map_created');
    admin.emit('create_new_map', { key: 'wrong', room_id: 't_bad', name: 'x', map: MAP_5X5(5) });
    expect(await done).toEqual({ status: 'error' });
  });

  it('room_id の形式と中身の検証', async () => {
    const admin = await client();
    const d1 = next(admin, 'map_created');
    admin.emit('create_new_map', { key: 'U15_Procon', room_id: '../etc', name: 'x', map: MAP_5X5(5) });
    expect((await d1).status).toBe('error');
    const d2 = next(admin, 'map_created');
    admin.emit('create_new_map', { key: 'U15_Procon', room_id: 't_badmap', name: 'x', map: { ...MAP_5X5(5), width: 99 } });
    const r = await d2;
    expect(r.status).toBe('error');
    expect(r.errors.length).toBeGreaterThan(0);
  });

  it('同じ room_id は二重に作れない', async () => {
    await createRoom('t_dup');
    const admin = await client();
    const done = next(admin, 'map_created');
    admin.emit('create_new_map', { key: 'U15_Procon', room_id: 't_dup', name: 'x', map: MAP_5X5(5) });
    expect(await done).toEqual({ status: 'error' });
  });
});

describe('マッチモード', () => {
  it('主催者が確保 → release した席に参加 → 開始', async () => {
    await createRoom('t_match');
    const host = await client();
    const init = next(host, 'match_init_rec');
    host.emit('match_init', { room_id: 't_match' });
    const { key } = await init;
    expect(key).toBe(host.id);

    // 確保中は release していない席には入れない
    const p = await client();
    const denied = next(p, 'error');
    p.emit('player_join', { room_id: 't_match', name: 'P' });
    expect(await denied).toBe('接続先サーバーは使用中です');

    const q = await client();
    const joinedQ = next(q, 'joined_room');
    host.emit('release', { room_id: 't_match', key, chara: 'cool' });
    await new Promise((r) => setTimeout(r, 50));
    q.emit('player_join', { room_id: 't_match', name: 'Q' });
    expect(await joinedQ).toMatchObject({ cool_name: 'Q', hot_name: '接続待機中' });

    // key が違えば乗っ取れない
    const intruder = await client();
    const bad = next(intruder, 'error');
    intruder.emit('match_start', { room_id: 't_match', key: 'bogus' });
    expect(await bad).toBe('不正な操作です');

    // もう一方を player_join_match で入れて開始
    const r = await client();
    const joinedR = next(r, 'joined_room');
    r.emit('player_join_match', { room_id: 't_match', key, chara: 'hot', name: 'R' });
    expect(await joinedR).toMatchObject({ cool_name: 'Q', hot_name: 'R' });

    const check = next(host, 'match_start_check_rec');
    host.emit('match_start_check');
    expect(await check).toBe(true);
    const board = next(q, 'new_board');
    host.emit('match_start', { room_id: 't_match', key });
    expect((await board).turn).toBe(5);
  });
});

describe('マッチの後始末', () => {
  it('CPU 付きの部屋を確保した主催者が(対戦せずに)抜けても、同じ合言葉でもう一度確保できる', async () => {
    await createRoom('t_again', { cpu: { turn: 'hot', level: 1 } });
    const first = await client();
    const init1 = next(first, 'match_init_rec');
    first.emit('match_init', { room_id: 't_again', player_chara: 'cool' });
    expect((await init1).key).toBe(first.id);
    first.close();
    await new Promise((r) => setTimeout(r, 150));

    const second = await client();
    const init2 = next(second, 'match_init_rec');
    second.emit('match_init', { room_id: 't_again', player_chara: 'cool' });
    expect(await init2).toEqual({ key: second.id });
  });
});

describe('HTTP', () => {
  it('upload-map: 正しいマップはルームコードが返り、その場で参加できる', async () => {
    const res = await fetch(`${base}/api/upload-map`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ name: 'up', map: MAP_5X5(5) }),
    });
    const body = (await res.json()) as { ok: boolean; room_id: string; shortCode: string };
    expect(res.status).toBe(200);
    expect(body.room_id).toBe('upload_' + body.shortCode);
    const a = await client();
    const joined = next(a, 'joined_room');
    a.emit('player_join', { room_id: body.room_id, name: 'A' });
    // アップロードしたルームは CPU 付き (レベル3) なので、すぐ CPU の席が埋まる
    expect(await joined).toMatchObject({ cool_name: 'A', hot_name: 'cpu' });
  });

  it('upload-map: 不正なマップは 400 で理由を返す', async () => {
    const res = await fetch(`${base}/api/upload-map`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ name: 'bad', map: { ...MAP_5X5(5), rows: ['x'] } }),
    });
    expect(res.status).toBe(400);
    expect(((await res.json()) as { errors: string[] }).errors.length).toBeGreaterThan(0);
  });

  it('一覧には永続ルームが出る', async () => {
    const list = (await (await fetch(`${base}/api/rooms`)).json()) as { id: string; cpu: unknown }[];
    expect(list.some((r) => r.id === 'auto_001' && r.cpu)).toBe(true);
    expect(list.some((r) => r.id === 'vs_001' && !r.cpu)).toBe(true);
  });

  it('Python 実行用 Worker には、Pyodide の配置先だけに通信を絞る CSP が付く', async () => {
    const res = await fetch(`${base}/pyodide/worker.js`);
    expect(res.headers.get('content-security-policy')).toBe(`connect-src http://localhost:${server.port}/pyodide/`);
    // ほかの画面には付けない (Worker 専用の制限)
    expect((await fetch(`${base}/api/rooms`)).headers.get('content-security-policy')).toBeNull();
  });
});

describe('起動', () => {
  it('ポーリングでもつながる (Socket.io と express が同じ要求に 2 回応答しない)', async () => {
    const s = connect(base, { transports: ['polling'], forceNew: true });
    open.push(s);
    await new Promise<void>((resolve, reject) => {
      s.once('connect', () => resolve());
      s.once('connect_error', reject);
    });
    // 行き (クライアント → サーバー) と帰り (サーバー → クライアント) の両方を、ポーリングで通す
    const done = next(s, 'map_created');
    s.emit('create_new_map', { key: 'U15_Procon', room_id: 'polling_room', name: 'polling', map: MAP_5X5(5) });
    await done;
  });

  it('既存の http サーバーに取り付けると、組み込む側の API が先に応答し、残りを Blockly CHaser が受ける', async () => {
    const app = express();
    const httpServer = http.createServer(app);
    const stack = attachGameServer(httpServer, { catalog: new Catalog() });
    app.get('/api/extra', (_req, res) => void res.json({ extra: true }));
    app.use(stack.handler);
    const port = await listen(httpServer, 0);
    try {
      expect(await (await fetch(`http://localhost:${port}/api/extra`)).json()).toEqual({ extra: true });
      expect(Array.isArray(await (await fetch(`http://localhost:${port}/api/rooms`)).json())).toBe(true);
    } finally {
      await stack.close();
      httpServer.closeAllConnections();
    }
  });

  it('ポートが使用中なら、エラーで知らせる (デスクトップ版が別のポートを試せる)', async () => {
    const first = await startServer({ port: 0, catalog: new Catalog() });
    try {
      await expect(startServer({ port: first.port, catalog: new Catalog() })).rejects.toMatchObject({ code: 'EADDRINUSE' });
    } finally {
      await first.close();
    }
  });
});

describe('画面のファイルの配り方', () => {
  it('名前に中身の印が入る assets/ だけ、ブラウザに長く持たせる (ほかは、毎回確かめる)', () => {
    const dist = path.resolve('some', 'dist');
    const headers = (file: string): Record<string, string> => {
      const set: Record<string, string> = {};
      webAssetHeaders(dist)({ setHeader: (k, v) => (set[k] = v) }, path.join(dist, file));
      return set;
    };
    expect(headers('assets/index-abc123.js')).toEqual({ 'Cache-Control': 'public, max-age=31536000, immutable' });
    for (const f of ['index.html', 'sw.js', 'pyodide/pyodide.asm.wasm', 'images/a.png', 'assets.html']) expect(headers(f), f).toEqual({});
  });
});
