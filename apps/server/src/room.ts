// 1つのルームの対戦状態と進行 (旧版 chaser/server.js の server_store[room] と、その上の関数群に相当)。
// 規則そのものは @blockly-chaser/engine に任せ、ここは「手番・タイマー・CPU・通知」だけを扱う。
// ソケットには依存せず、通知は Out を通して行う (テストしやすくするため)。

import {
  generateRandomMap,
  getReady,
  look,
  put,
  search,
  spawnPlayers,
  toLegacyMap,
  walk,
  type ActionOutcome,
  type Direction,
  type GameState,
  type SeenCode,
  type Side,
  type TerrainCode,
  type Verdict,
  type WinReason,
} from '@blockly-chaser/engine';
import { ActionCpu, createStrategy, pickCpuSpec, type CpuSpec, type Strategy } from '@blockly-chaser/cpu';
import { EVENTS, type BoardEffect } from '@blockly-chaser/protocol';
import type { RoomDef } from './catalog.js';
import { config } from './config.js';

export interface Out {
  toRoom(roomId: string, event: string, payload: unknown): void;
  toSocket(socketId: string, event: string, payload: unknown): void;
}

export interface Seat {
  taken: boolean;
  name: string;
  /** 自分の手番か */
  turn: boolean;
  /** 次の行動の前に get_ready が必要か (旧版 getready) */
  awaitingReady: boolean;
}

export type ActionKind = 'walk' | 'put' | 'look' | 'search';

const APPLY: Record<ActionKind, (s: GameState, side: Side, dir: Direction) => ActionOutcome> = { walk, put, look, search };

const INFO: Record<WinReason, string> = {
  score: 'スコアより',
  attack: 'アタックにより',
  block: 'ブロック衝突により',
  trapped: 'ブロック閉じ込めにより',
};

export const CPU_NAME = 'cpu';
const CPU_DELAY_MS = 100;
const START_DELAY_MS = 500;

const freshSeat = (): Seat => ({ taken: false, name: '', turn: false, awaitingReady: true });
const opponent = (s: Side): Side => (s === 'cool' ? 'hot' : 'cool');

interface CpuRuntime {
  turn: Side;
  level: number | string;
  spec?: CpuSpec;
  brain?: ActionCpu | Strategy;
}

export interface RoomHooks {
  /** 決着(勝敗・タイムアウト・切断)がついた。呼び出し側がソケットの後始末をして reset か削除をする */
  onGameOver(room: GameRoom): void;
}

export class GameRoom {
  state!: GameState;
  seats: Record<Side, Seat> = { cool: freshSeat(), hot: freshSeat() };
  /** マッチモード(主催者がルームを確保している)か */
  match = false;
  release: Partial<Record<Side, boolean>> | undefined;
  cpu: CpuRuntime | undefined;
  /** reset や決着のたびに増やし、古いタイマーの処理が新しい対戦に影響しないようにする */
  private epoch = 0;
  private timer: NodeJS.Timeout | undefined;

  constructor(
    readonly def: RoomDef,
    private readonly out: Out,
    private readonly hooks: RoomHooks,
  ) {
    this.reset();
  }

  get id(): string {
    return this.def.id;
  }

  get bothSeated(): boolean {
    return this.seats.cool.taken && this.seats.hot.taken;
  }

  /** 対戦前の状態に戻す (旧版 game_server_reset)。ランダムマップなら新しいマップを作る */
  reset(): void {
    this.epoch += 1;
    clearTimeout(this.timer);
    this.timer = undefined;
    this.seats = { cool: freshSeat(), hot: freshSeat() };
    this.match = false;
    this.release = undefined;
    this.cpu = this.def.cpu ? { turn: this.def.cpu.turn, level: this.def.cpu.level } : undefined;
    this.state = this.buildInitialState();
  }

  private buildInitialState(): GameState {
    const d = this.def;
    let cells: TerrainCode[][];
    let cool = d.cool;
    let hot = d.hot;
    if (d.cells) {
      cells = d.cells.map((r) => r.slice());
      if (!cool || !hot) {
        const p = spawnPlayers(cells, d.autoSymmetry);
        if (!p) throw new Error(`プレイヤーを置ける場所がありません: ${d.id}`);
        cool = p.cool;
        hot = p.hot;
      }
    } else {
      const g = generateRandomMap({ width: d.width, height: d.height, blocks: d.autoBlock, items: d.autoPoint, symmetric: d.autoSymmetry });
      if (!g) throw new Error(`マップを作れません: ${d.id}`);
      cells = g.cells;
      cool = g.cool;
      hot = g.hot;
    }
    return {
      width: d.width,
      height: d.height,
      grid: cells,
      turnsLeft: d.turns,
      players: {
        cool: { x: cool.x, y: cool.y, score: 0, fell: false },
        hot: { x: hot.x, y: hot.y, score: 0, fell: false },
      },
    };
  }

  // ---- 着席 ----

  sit(side: Side, name: string): void {
    this.seats[side] = { taken: true, name, turn: false, awaitingReady: true };
  }

  /** マップ作成者が CPU の席を確保する (CPU 対戦のとき) */
  sitCpu(side: Side): void {
    this.sit(side, CPU_NAME);
  }

  /** 空席の表示名は「接続待機中」にする */
  nameOf(side: Side): string {
    return this.seats[side].taken ? this.seats[side].name : '接続待機中';
  }

  joinedPayload() {
    return {
      x_size: this.state.width,
      y_size: this.state.height,
      cool_name: this.nameOf('cool'),
      hot_name: this.nameOf('hot'),
    };
  }

  // ---- 進行 ----

  /** 一定時間後に対戦を始める (盤面を配り、cool の手番にする)。CPU が cool なら CPU から動く */
  scheduleStart(): void {
    const epoch = this.epoch;
    setTimeout(() => {
      if (epoch !== this.epoch) return; // 待っている間に決着・削除された
      this.out.toRoom(this.id, EVENTS.NEW_BOARD, {
        map_data: toLegacyMap(this.state),
        cool_score: this.state.players.cool.score,
        hot_score: this.state.players.hot.score,
        turn: this.state.turnsLeft,
      });
      this.seats.cool.turn = true;
      this.armTimer('hot');
      if (this.cpu && this.seats.cool.name === CPU_NAME) this.runCpu();
    }, START_DELAY_MS);
  }

  /** 手番の制限時間。時間内に動かなかった側の負け (winner は動いた側) */
  private armTimer(winner: Side): void {
    clearTimeout(this.timer);
    const sec = this.def.timeoutSec ?? config.defaultTurnTimeoutSec;
    this.timer = setTimeout(() => this.timeout(winner), sec * 1000);
  }

  clearTimer(): void {
    clearTimeout(this.timer);
    this.timer = undefined;
  }

  private timeout(winner: Side): void {
    this.out.toRoom(this.id, EVENTS.GAME_RESULT, { winner, info: 'タイムアウトより' });
    this.finish();
  }

  /** get_ready: 手番で、まだ get_ready していなければ周辺情報を返す */
  requestReady(side: Side): SeenCode[] | null {
    const s = this.seats[side];
    if (!(s.turn && s.awaitingReady)) return null;
    s.awaitingReady = false;
    return getReady(this.state, side);
  }

  /**
   * 行動する。手番で get_ready 済みでなければ何もしない (false)。
   * reply は結果を行動した本人に返すためのもので、盤面の通知より先に呼ぶ。範囲外へ歩いたときは呼ばない (旧版と同じ)
   */
  act(side: Side, kind: ActionKind, dir: Direction, reply?: (seen: SeenCode[]) => void): boolean {
    const s = this.seats[side];
    if (!(s.turn && !s.awaitingReady)) return false;
    s.turn = false;
    s.awaitingReady = true;

    const out = APPLY[kind](this.state, side, dir);
    this.state = out.state;
    const fell = kind === 'walk' && out.state.players[side].fell;
    if (reply && !fell) reply(out.seen);

    const effect: BoardEffect =
      kind === 'look' ? { t: 'l', p: side, d: dir } : kind === 'search' ? { t: 's', p: side, d: dir } : { t: 'r', p: side };
    this.settle(side, effect, out.verdict);
    return true;
  }

  /** 切断などで一方の負けを確定させる (旧版 game_result_check に勝者を渡す呼び方) */
  forfeit(leaver: Side, info: string): void {
    if (leaver === 'hot') this.state = { ...this.state, turnsLeft: this.state.turnsLeft - 1 };
    this.settle(leaver, { t: 'r', p: leaver }, null, { winner: opponent(leaver), info });
  }

  /** 行動後の通知。盤面を配り、勝敗がついていれば結果を配って終了、そうでなければ相手の手番にする */
  private settle(side: Side, effect: BoardEffect, verdict: Verdict | null, forced?: { winner: Side; info: string }): void {
    if (!this.bothSeated) return;
    this.clearTimer();

    this.out.toRoom(this.id, EVENTS.UPDATE_BOARD, {
      map_data: toLegacyMap(this.state),
      cool_score: this.state.players.cool.score,
      hot_score: this.state.players.hot.score,
      turn: this.state.turnsLeft,
      effect,
    });

    const result = forced ?? (verdict ? { winner: verdict.winner, info: INFO[verdict.reason] } : null);
    if (result) {
      this.out.toRoom(this.id, EVENTS.GAME_RESULT, result);
      this.finish();
      return;
    }

    this.seats[opponent(side)].turn = true;
    this.armTimer(side);
    if (this.cpu && this.seats[this.cpu.turn].turn) this.runCpu();
  }

  private finish(): void {
    this.clearTimer();
    this.epoch += 1;
    if (this.cpu) delete this.cpu.brain;
    this.hooks.onGameOver(this);
  }

  // ---- CPU ----

  private runCpu(): void {
    const cpu = this.cpu;
    if (!cpu) return;
    const side = cpu.turn;
    const view = this.requestReady(side);
    if (!view) return;

    cpu.spec ??= pickCpuSpec(cpu.level);
    const spec = cpu.spec;
    const epoch = this.epoch;
    const later = (kind: ActionKind, dir: Direction, reply?: (seen: SeenCode[]) => void): void => {
      setTimeout(() => {
        if (epoch === this.epoch) this.act(side, kind, dir, reply);
      }, CPU_DELAY_MS);
    };

    switch (spec.kind) {
      case 'random': {
        // 壁でない方向へランダムに動く。動ける方向がなければ動かず上を見る (旧版は未定義の方向へ歩いていた)
        const open = (
          [
            [1, 'top'],
            [3, 'left'],
            [5, 'right'],
            [7, 'bottom'],
          ] as [number, Direction][]
        ).filter(([i]) => view[i] !== 2);
        const pick = open[Math.floor(Math.random() * open.length)];
        if (pick) later('walk', pick[1]);
        else later('look', 'top');
        break;
      }
      case 'action': {
        if (!(cpu.brain instanceof ActionCpu)) cpu.brain = new ActionCpu(spec.params);
        const d = cpu.brain.decide(view);
        later(d.type === 'attack' ? 'put' : d.type === 'move' ? 'walk' : 'look', d.dir);
        break;
      }
      case 'strategy': {
        if (!cpu.brain || cpu.brain instanceof ActionCpu) cpu.brain = createStrategy(spec.profile);
        const d = (cpu.brain as Strategy).decide(view);
        if (d.type === 'look') later('look', d.dir, (seen) => d.onResult?.(seen));
        else later(d.type === 'attack' ? 'put' : 'walk', d.dir);
        break;
      }
      default:
        // 不正なレベル: 上を見続けるだけ (安全側の動き)
        later('look', 'top');
    }
  }
}
