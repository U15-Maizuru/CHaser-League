import { opponentOf, scanAround, scanLook, scanSearch } from './scan.js';
import {
  Terrain,
  type ActionOutcome,
  type Direction,
  type GameState,
  type Side,
  type Verdict,
} from './types.js';

const DELTA: Record<Direction, readonly [number, number]> = {
  top: [0, -1],
  bottom: [0, 1],
  left: [-1, 0],
  right: [1, 0],
};

const inBounds = (s: GameState, x: number, y: number): boolean =>
  x >= 0 && x < s.width && y >= 0 && y < s.height;

const cloneState = (s: GameState): GameState => ({
  ...s,
  grid: s.grid.map((row) => row.slice()),
  players: { cool: { ...s.players.cool }, hot: { ...s.players.hot } },
});

/** 埋まっている (ブロックのマスに居る、または盤面から落ちた) か */
function isCrushed(s: GameState, side: Side): boolean {
  const p = s.players[side];
  if (p.fell) return true;
  return s.grid[p.y]![p.x] === Terrain.Block;
}

/** 四方すべてがブロックまたは範囲外か。アイテムと敵は壁ではない */
function isTrapped(s: GameState, side: Side): boolean {
  const p = s.players[side];
  return Object.values(DELTA).every(([dx, dy]) => {
    const x = p.x + dx;
    const y = p.y + dy;
    return !inBounds(s, x, y) || s.grid[y]![x] === Terrain.Block;
  });
}

/**
 * 行動後の勝敗を判定する。旧版 chaser/server.js の game_result_check と同じ優先順位:
 *  1. 残りターン 0 ならスコア比較 (同じ手番の衝突・閉じ込めは見ない)
 *  2. 双方埋まっている → 引き分け (アタック)
 *  3. 片方だけ埋まっている → もう片方の勝ち。相手を put で埋めたときはアタック、それ以外はブロック衝突
 *  4. 閉じ込め (片方 → 相手の勝ち、双方 → 引き分け)
 * @param hitOpponent この行動で相手のマスにブロックを置いた
 */
export function judge(s: GameState, hitOpponent: boolean): Verdict | null {
  if (s.turnsLeft === 0) {
    const { cool, hot } = s.players;
    const winner = cool.score > hot.score ? 'cool' : cool.score < hot.score ? 'hot' : 'draw';
    return { winner, reason: 'score' };
  }

  const coolCrushed = isCrushed(s, 'cool');
  const hotCrushed = isCrushed(s, 'hot');
  const crushReason = hitOpponent ? 'attack' : 'block';

  if (coolCrushed && hotCrushed) return { winner: 'draw', reason: 'attack' };
  if (coolCrushed) return { winner: 'hot', reason: crushReason };
  if (hotCrushed) return { winner: 'cool', reason: crushReason };

  const coolTrapped = isTrapped(s, 'cool');
  const hotTrapped = isTrapped(s, 'hot');
  if (coolTrapped && hotTrapped) return { winner: 'draw', reason: 'trapped' };
  if (coolTrapped) return { winner: 'hot', reason: 'trapped' };
  if (hotTrapped) return { winner: 'cool', reason: 'trapped' };
  return null;
}

/** 手番の締め: hot の行動後にターンを進め、勝敗を判定する */
function finish(next: GameState, side: Side, seen: ActionOutcome['seen'], hit = false): ActionOutcome {
  if (side === 'hot') next.turnsLeft -= 1;
  return { state: next, seen, verdict: judge(next, hit) };
}

export function walk(state: GameState, side: Side, dir: Direction): ActionOutcome {
  const next = cloneState(state);
  const me = next.players[side];
  const [dx, dy] = DELTA[dir];
  const nx = me.x + dx;
  const ny = me.y + dy;

  if (!inBounds(next, nx, ny)) {
    // 盤面の外へは出られず、その場で負けになる (旧版と同じ)
    me.fell = true;
    return finish(next, side, scanAround(next, side));
  }

  const ox = me.x;
  const oy = me.y;
  me.x = nx;
  me.y = ny;
  if (next.grid[ny]![nx] === Terrain.Item) {
    me.score += 1;
    next.grid[ny]![nx] = Terrain.Floor;
    next.grid[oy]![ox] = Terrain.Block; // 移動元がブロックになる
  }
  return finish(next, side, scanAround(next, side));
}

export function put(state: GameState, side: Side, dir: Direction): ActionOutcome {
  const next = cloneState(state);
  const me = next.players[side];
  const foe = next.players[opponentOf(side)];
  const [dx, dy] = DELTA[dir];
  const tx = me.x + dx;
  const ty = me.y + dy;

  let hit = false;
  if (inBounds(next, tx, ty)) {
    hit = !foe.fell && foe.x === tx && foe.y === ty;
    next.grid[ty]![tx] = Terrain.Block;
  }
  return finish(next, side, scanAround(next, side), hit);
}

export function look(state: GameState, side: Side, dir: Direction): ActionOutcome {
  const next = cloneState(state);
  return finish(next, side, scanLook(next, side, dir));
}

export function search(state: GameState, side: Side, dir: Direction): ActionOutcome {
  const next = cloneState(state);
  return finish(next, side, scanSearch(next, side, dir));
}

/** get_ready: ターンを消費せず周辺情報だけ返す */
export function getReady(state: GameState, side: Side) {
  return scanAround(state, side);
}

/** タイムアウト: 手番側の負け */
export function timeout(loser: Side): Verdict {
  return { winner: opponentOf(loser), reason: 'block' };
}
