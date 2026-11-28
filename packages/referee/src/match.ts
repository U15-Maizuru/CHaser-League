// 1試合の審判。ルール本体 (@blockly-chaser/engine) の上に、リーグに必要な部分を足す。
//  - 手番と順序の管理 (cool が先。各ターンは get_ready → 行動の順)
//  - 不正なコマンド・順番違いは反則負け (例外にしない)
//  - 反則・時間切れ・異常終了を負けとして確定する (forfeit)
//  - 後から同じ試合を再現できる記録 (record / replayMatch)
//
// 時間の計測や、Bot とのやり取り (標準入出力) はここでは行わない。呼び出し側 (ドライバ) の役目。

import {
  getReady,
  look,
  opponentOf,
  put,
  search,
  walk,
  type ActionOutcome,
  type GameState,
  type ParsedMap,
  type Side,
  type TerrainCode,
  type WinReason,
} from '@blockly-chaser/engine';
import { parseCommand } from './command.js';

/** 決着の理由。ルール由来 (WinReason) と、リーグ固有の反則・時間切れ・異常終了 */
export type LeagueReason = WinReason | 'violation' | 'timeout' | 'crash';

export interface MatchResult {
  winner: Side | 'draw';
  reason: LeagueReason;
  score: Record<Side, number>;
  /** 終了までに hot が動き終えたターン数 */
  turnsPlayed: number;
  /** 反則などの詳しい内容 (表示とログ用。ルール上の意味はない) */
  detail?: string;
}

export type StepResult =
  /** values = [継続フラグ, 9マス...]。継続フラグは、この応答のあともゲームが続くなら 1、終了なら 0 */
  | { ok: true; values: number[]; over: boolean }
  | { ok: false; error: string; over: true };

/** 試合の記録。同じ記録を replayMatch に渡せば同じ結果になる */
export interface MatchRecord {
  map: SerializableMap;
  entries: RecordEntry[];
  result: MatchResult | null;
}

export type RecordEntry = { side: Side; cmd: string } | { side: Side; forfeit: 'timeout' | 'crash' };

/** JSON にできるマップ。ParsedMap から name を除き、初期位置を必須にしたもの */
export interface SerializableMap {
  width: number;
  height: number;
  turnMax: number;
  cells: TerrainCode[][];
  cool: { x: number; y: number };
  hot: { x: number; y: number };
}

/** 審判が受け取れるマップ (ParsedMap でも、記録の中の SerializableMap でもよい) */
export type MatchMap = Omit<ParsedMap, 'name'> | SerializableMap;

const SIZE_MIN = 5;
const SIZE_MAX = 30;
const TURN_MIN = 1;
const TURN_MAX = 500;

const isInt = (v: unknown, min: number, max: number): v is number => Number.isInteger(v) && (v as number) >= min && (v as number) <= max;

/** ParsedMap を検証して、記録できる形にする。運営側が作るマップ向けなので、不正なら例外 */
export function toSerializableMap(map: MatchMap): SerializableMap {
  const { width, height, turnMax, cells, cool, hot } = map;
  if (!isInt(width, SIZE_MIN, SIZE_MAX) || !isInt(height, SIZE_MIN, SIZE_MAX)) {
    throw new Error(`盤面の大きさは ${SIZE_MIN}〜${SIZE_MAX} にしてください`);
  }
  if (!isInt(turnMax, TURN_MIN, TURN_MAX)) throw new Error(`ターン数は ${TURN_MIN}〜${TURN_MAX} にしてください`);
  if (cells.length !== height || cells.some((row) => row.length !== width)) {
    throw new Error('盤面の大きさと行の長さが合っていません');
  }
  if (!cool || !hot) throw new Error('cool と hot の初期位置が必要です');
  for (const [name, p] of [['cool', cool], ['hot', hot]] as const) {
    if (!isInt(p.x, 0, width - 1) || !isInt(p.y, 0, height - 1)) throw new Error(`${name} の位置が盤面の外です`);
    if (cells[p.y]![p.x] !== 0) throw new Error(`${name} は床のマスから始めてください`);
  }
  if (cool.x === hot.x && cool.y === hot.y) throw new Error('cool と hot は別のマスから始めてください');
  return {
    width,
    height,
    turnMax,
    cells: cells.map((row) => row.slice()),
    cool: { x: cool.x, y: cool.y },
    hot: { x: hot.x, y: hot.y },
  };
}

function initialState(map: SerializableMap): GameState {
  return {
    width: map.width,
    height: map.height,
    grid: map.cells.map((row) => row.slice()),
    turnsLeft: map.turnMax,
    players: {
      cool: { x: map.cool.x, y: map.cool.y, score: 0, fell: false },
      hot: { x: map.hot.x, y: map.hot.y, score: 0, fell: false },
    },
  };
}

export class Match {
  private readonly map: SerializableMap;
  private state: GameState;
  private current: Side = 'cool';
  private expect: 'ready' | 'action' = 'ready';
  private outcome: MatchResult | null = null;
  private readonly entries: RecordEntry[] = [];

  constructor(map: MatchMap) {
    this.map = toSerializableMap(map);
    this.state = initialState(this.map);
  }

  /** 次にコマンドを送るべき側と、その種類 */
  status(): { current: Side; expect: 'ready' | 'action'; over: boolean } {
    return { current: this.current, expect: this.expect, over: this.outcome !== null };
  }

  result(): MatchResult | null {
    return this.outcome;
  }

  /** 画面表示などに使う現在の盤面 (読み取り専用として扱うこと) */
  view(): Readonly<GameState> {
    return this.state;
  }

  private conclude(winner: Side | 'draw', reason: LeagueReason, detail?: string): void {
    const { cool, hot } = this.state.players;
    this.outcome = {
      winner,
      reason,
      score: { cool: cool.score, hot: hot.score },
      turnsPlayed: this.map.turnMax - this.state.turnsLeft,
      ...(detail === undefined ? {} : { detail }),
    };
  }

  private violation(side: Side, error: string): StepResult {
    this.conclude(opponentOf(side), 'violation', error);
    return { ok: false, error, over: true };
  }

  /**
   * side が raw を送ったときの応答。例外は投げない。
   * 不正なコマンドと順番違いは、送った側の反則負けとして試合を終える。
   * 試合がすでに終わっているときは、結果を変えずにエラーだけ返す。
   */
  step(side: Side, raw: unknown): StepResult {
    if (this.outcome) return { ok: false, error: 'game already over', over: true };
    // 記録には、文字列でないものも「再現できる形」で残す
    this.entries.push({ side, cmd: typeof raw === 'string' ? raw : '<non-string>' });

    if (side !== this.current) return this.violation(side, 'not your turn');
    const cmd = parseCommand(raw);
    if (cmd === null) return this.violation(side, 'invalid command');

    if (cmd.kind === 'ready') {
      if (this.expect !== 'ready') return this.violation(side, 'get_ready twice');
      this.expect = 'action';
      return { ok: true, values: [1, ...getReady(this.state, side)], over: false };
    }
    if (this.expect !== 'action') return this.violation(side, 'action before get_ready');

    const run = { walk, look, search, put }[cmd.kind];
    const out: ActionOutcome = run(this.state, side, cmd.dir);
    this.state = out.state;
    if (out.verdict) {
      this.conclude(out.verdict.winner, out.verdict.reason);
    } else {
      this.expect = 'ready';
      this.current = opponentOf(side);
    }
    return { ok: true, values: [this.outcome ? 0 : 1, ...out.seen], over: this.outcome !== null };
  }

  /** 時間切れ・異常終了など、審判の外で見つけた理由で side を負けにする */
  forfeit(side: Side, reason: 'timeout' | 'crash', detail?: string): void {
    if (this.outcome) return;
    this.entries.push({ side, forfeit: reason });
    this.conclude(opponentOf(side), reason, detail);
  }

  record(): MatchRecord {
    return { map: this.map, entries: this.entries.slice(), result: this.outcome };
  }
}

/** 記録から試合を再現する。結果は元の試合と同じになるはず */
export function replayMatch(record: MatchRecord): Match {
  const match = new Match(record.map);
  for (const e of record.entries) {
    if ('forfeit' in e) match.forfeit(e.side, e.forfeit);
    else match.step(e.side, e.cmd);
  }
  return match;
}
