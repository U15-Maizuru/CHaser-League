// 旧版サーバー (Socket.io) と @blockly-chaser/engine を同じ操作列で動かし、結果を比較する差分テスト。
// 使い方: 旧版を PORT=3199 で起動してから `pnpm --filter @blockly-chaser/legacy-diff diff [ゲーム数] [シード]`
import { io, type Socket } from 'socket.io-client';
import {
  fromLegacyMap,
  getReady,
  look,
  put,
  search,
  toLegacyMap,
  walk,
  type ActionOutcome,
  type Direction,
  type GameState,
  type Side,
  type Verdict,
} from '@blockly-chaser/engine';

const URL = process.env.LEGACY_URL ?? 'http://localhost:3199';
const KEY = process.env.COMMON_KEY ?? 'U15_Procon';
const GAMES = Number(process.argv[2] ?? 30);
const SEED = Number(process.argv[3] ?? 1);

// ---- 乱数 (mulberry32) ----
function rng(seed: number) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

interface GameMap {
  rows: string[];
  width: number;
  height: number;
  turnMax: number;
  cool: { x: number; y: number };
  hot: { x: number; y: number };
}

function randomMap(r: () => number): GameMap {
  const width = 7 + Math.floor(r() * 9);
  const height = 7 + Math.floor(r() * 9);
  const grid = Array.from({ length: height }, () =>
    Array.from({ length: width }, () => {
      const v = r();
      return v < 0.16 ? '#' : v < 0.32 ? '*' : '.';
    }),
  );
  const floors: { x: number; y: number }[] = [];
  grid.forEach((row, y) => row.forEach((c, x) => c === '.' && floors.push({ x, y })));
  const pick = () => floors.splice(Math.floor(r() * floors.length), 1)[0]!;
  const cool = pick();
  const hot = pick();
  return {
    rows: grid.map((row) => row.join('')),
    width,
    height,
    turnMax: 5 + Math.floor(r() * 40),
    cool,
    hot,
  };
}

// ---- 通信ヘルパ ----
const once = <T,>(s: Socket, ev: string, ms = 3000): Promise<T> =>
  new Promise((resolve, reject) => {
    const t = setTimeout(() => reject(new Error(`timeout: ${ev}`)), ms);
    s.once(ev, (v: T) => {
      clearTimeout(t);
      resolve(v);
    });
  });

const tryOnce = <T,>(s: Socket, ev: string, ms: number): Promise<T | null> =>
  once<T>(s, ev, ms).catch(() => null);

const REASON_INFO: Record<Verdict['reason'], string> = {
  score: 'スコアより',
  attack: 'アタックにより',
  block: 'ブロック衝突により',
  trapped: 'ブロック閉じ込めにより',
};

type Action = { kind: 'walk' | 'put' | 'look' | 'search'; dir: Direction };
const DIRS: Direction[] = ['top', 'bottom', 'left', 'right'];
const EVENT = { walk: 'move_player', put: 'put_wall', look: 'look', search: 'search' } as const;
const REC = { walk: 'move_rec', put: 'put_rec', look: 'look_rec', search: 'search_rec' } as const;
const APPLY = { walk, put, look, search } as const;

// 多くは安全な手 (盤内でブロック以外へ歩く) を選び、たまに無謀な手も混ぜて両方の経路を通す
function randomAction(r: () => number, state: GameState, side: Side): Action {
  const me = state.players[side];
  const foe = state.players[side === 'cool' ? 'hot' : 'cool'];
  const delta = { top: [0, -1], bottom: [0, 1], left: [-1, 0], right: [1, 0] } as const;
  const safe = DIRS.filter((d) => {
    const x = me.x + delta[d][0];
    const y = me.y + delta[d][1];
    return x >= 0 && x < state.width && y >= 0 && y < state.height && state.grid[y]![x] !== 2;
  });
  const reckless = r() < 0.04;
  const v = r();
  if (v < 0.12) {
    // 相手が隣にいれば put で狙う
    const hit = DIRS.find((d) => me.x + delta[d][0] === foe.x && me.y + delta[d][1] === foe.y);
    if (hit) return { kind: 'put', dir: hit };
  }
  const kind = v < 0.62 ? 'walk' : v < 0.7 ? 'put' : v < 0.85 ? 'look' : 'search';
  const pool = kind === 'walk' && !reckless && safe.length ? safe : DIRS;
  return { kind, dir: pool[Math.floor(r() * pool.length)]! };
}

interface UpdateBoard {
  map_data: number[][];
  cool_score: number;
  hot_score: number;
  turn: number;
}

const stats = { steps: 0, reasons: {} as Record<string, number>, kinds: {} as Record<string, number> };

function oobWalk(state: GameState, side: Side, a: Action): boolean {
  if (a.kind !== 'walk') return false;
  const p = state.players[side];
  const d = { top: [0, -1], bottom: [0, 1], left: [-1, 0], right: [1, 0] }[a.dir] as unknown as readonly [number, number];
  const x = p.x + d[0];
  const y = p.y + d[1];
  return x < 0 || x >= state.width || y < 0 || y >= state.height;
}

async function playGame(index: number, r: () => number): Promise<string[]> {
  const diffs: string[] = [];
  const map = randomMap(r);
  const roomId = `diff_${SEED}_${index}`;
  const tag = `[game ${index} room=${roomId}]`;
  const note = (m: string) => diffs.push(`${tag} ${m}`);

  const admin = io(URL, { transports: ['websocket'] });
  await once(admin, 'connect');
  admin.emit('create_new_map', {
    key: KEY,
    room_id: roomId,
    name: roomId,
    cool: { status: false, turn: false },
    hot: { status: false, turn: false },
    map: {
      name: roomId,
      turnMax: map.turnMax,
      width: map.width,
      height: map.height,
      legend: { '.': 'floor', '#': 'block', '*': 'item' },
      rows: map.rows,
      cool: map.cool,
      hot: map.hot,
    },
  });
  const created = await once<{ status: string; errors?: string[] }>(admin, 'map_created');
  admin.close();
  if (created.status !== 'success') throw new Error(`${tag} map 作成失敗: ${JSON.stringify(created)}`);

  const clients: Record<Side, Socket> = {
    cool: io(URL, { transports: ['websocket'] }),
    hot: io(URL, { transports: ['websocket'] }),
  };
  await Promise.all([once(clients.cool, 'connect'), once(clients.hot, 'connect')]);

  // 旧版の初期状態をそのまま取り込む (NEW_BOARD の map_data と turn)
  const newBoard = once<UpdateBoard>(clients.cool, 'new_board', 5000);
  clients.cool.emit('player_join', { room_id: roomId, name: 'c' });
  await once(clients.cool, 'joined_room');
  clients.hot.emit('player_join', { room_id: roomId, name: 'h' });
  const nb = await newBoard;

  let lastResult: { winner: string; info: string } | null = null;
  clients.cool.on('game_result', (v) => (lastResult = v));
  let state: GameState = fromLegacyMap(nb.map_data, nb.turn);
  let side: Side = 'cool';

  for (let step = 0; step < 2000; step++) {
    const sock = clients[side];
    const other = clients[side === 'cool' ? 'hot' : 'cool'];

    if (process.env.DEBUG) console.log(tag, "step", step, side, new Date().toISOString().slice(17, 23));
    // get_ready
    sock.emit('get_ready');
    const ready = await once<{ rec_data: number[] }>(sock, 'get_ready_rec');
    const eReady = getReady(state, side);
    if (JSON.stringify(ready.rec_data) !== JSON.stringify(eReady)) {
      note(`step ${step} ${side} get_ready: legacy=${ready.rec_data} engine=${eReady}`);
      break;
    }

    const act = randomAction(r, state, side);
    const recP = tryOnce<{ rec_data: number[] }>(sock, REC[act.kind], oobWalk(state, side, act) ? 100 : 1500);
    const updP = once<UpdateBoard>(other, (process.env.UPDATE_EVENT ?? 'updata_board'), 2000).catch(() => null);
    sock.emit(EVENT[act.kind], act.dir);
    const [rec, upd] = await Promise.all([recP, updP]);
    await new Promise((ok) => setTimeout(ok, 40)); // game_result は update_board の直後に届く
    const res = lastResult as { winner: string; info: string } | null;
    lastResult = null;

    const out: ActionOutcome = APPLY[act.kind](state, side, act.dir);
    stats.steps++;
    stats.kinds[act.kind] = (stats.kinds[act.kind] ?? 0) + 1;
    if (out.verdict) {
      const k = out.verdict.winner + "/" + out.verdict.reason;
      stats.reasons[k] = (stats.reasons[k] ?? 0) + 1;
    }
    const label = `step ${step} ${side} ${act.kind} ${act.dir}`;

    // 旧版は範囲外への walk のとき *_REC を返さない
    const oob = act.kind === 'walk' && out.state.players[side].fell;
    if (!oob && rec && JSON.stringify(rec.rec_data) !== JSON.stringify(out.seen)) {
      note(`${label}: seen legacy=${rec.rec_data} engine=${out.seen}`);
    }
    if (!oob && !rec && !res) note(`${label}: 旧版が応答しない`);

    const eWinner = out.verdict?.winner ?? null;
    const lWinner = res?.winner ?? null;
    if (eWinner !== lWinner) {
      note(`${label}: winner legacy=${lWinner}(${res?.info}) engine=${eWinner}(${out.verdict && REASON_INFO[out.verdict.reason]})`);
      break;
    }
    if (out.verdict && res) {
      const want = REASON_INFO[out.verdict.reason];
      if (res.info !== want) note(`${label}: info legacy=${res.info} engine=${want}`);
      break;
    }
    if (upd) {
      if (upd.cool_score !== out.state.players.cool.score || upd.hot_score !== out.state.players.hot.score) {
        note(`${label}: score legacy=${upd.cool_score}/${upd.hot_score} engine=${out.state.players.cool.score}/${out.state.players.hot.score}`);
      }
      if (upd.turn !== out.state.turnsLeft) note(`${label}: turn legacy=${upd.turn} engine=${out.state.turnsLeft}`);
      if (JSON.stringify(upd.map_data) !== JSON.stringify(toLegacyMap(out.state))) {
        note(`${label}: map_data が一致しない`);
        break;
      }
    }
    state = out.state;
    side = side === 'cool' ? 'hot' : 'cool';
    if (diffs.length) break;
  }

  clients.cool.close();
  clients.hot.close();
  return diffs;
}

const r = rng(SEED);
let bad = 0;
const all: string[] = [];
for (let i = 0; i < GAMES; i++) {
  try {
    const d = await playGame(i, r);
    if (d.length) bad++;
    all.push(...d);
  } catch (e) {
    bad++;
    all.push(`[game ${i}] 例外: ${(e as Error).message}`);
  }
}
console.log(all.slice(0, 40).join('\n'));
console.log(JSON.stringify(stats));
console.log(`\n${GAMES} ゲーム中、差分あり ${bad} (シード ${SEED})`);
process.exit(bad ? 1 : 0);
