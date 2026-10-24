// チュートリアルのステージを遊ぶ GameApi (旧版 tutorial_board.js の move_player / stage_result などに相当)。
// 対戦と違うところ:
//  - ブロックに歩き込んでも負けにならず、プログラムがそこで止まる。盤面の外へ出るとゲームオーバー
//  - 勝ち負けではなく「ステージクリア」(アイテムを N 個とる / HOT にブロックを置く) で終わる
//  - 動ける回数 (ターン) の上限があり、使い切るとプログラムが止まる
//  - 4方向がブロックで囲まれる (自縛) とプログラムが止まる
//  - CPU がいないステージでは、get_ready なしで続けて行動できる

import {
  getReady,
  look,
  put,
  scanAround,
  search,
  Seen,
  Terrain,
  toLegacyMap,
  walk,
  type ActionOutcome,
  type Direction,
  type GameState,
  type Side,
} from '@blockly-chaser/engine';
import { GameEnded, type BoardUpdate, type GameApi, type GameEvents } from '@blockly-chaser/runtime';
import type { StageDef } from './stage.js';

export type FailReason = 'turns' | 'trapped' | 'out' | 'blocked' | 'order';

export type StageOutcome = { kind: 'clear' } | { kind: 'fail'; reason: FailReason };

export const FAIL_TEXT: Record<FailReason, string> = {
  turns: 'ターンを つかいきってしまった',
  trapped: 'まわりが ブロックで ふさがれて うごけなくなった',
  out: 'ばんめんの そとに でてしまった',
  blocked: 'ブロックに ぶつかって とまった',
  order: '「自分のターンを待つ」ブロックが ひつようです',
};

export interface TutorialEvents extends GameEvents {
  outcome?(outcome: StageOutcome): void;
}

export interface TutorialOptions {
  stage: StageDef;
  state: GameState;
  events?: TutorialEvents;
  /** 1回の行動にかける時間 (ms)。動きを目で追えるようにする */
  actionDelayMs?: number;
  /** CPU が動くまでの待ち (ms) */
  cpuDelayMs?: number;
  random?: () => number;
}

const DELTA: Record<Direction, [number, number]> = { top: [0, -1], bottom: [0, 1], left: [-1, 0], right: [1, 0] };
const DIRS_AROUND: [number, Direction][] = [
  [1, 'top'],
  [3, 'left'],
  [5, 'right'],
  [7, 'bottom'],
];

type Kind = 'walk' | 'put' | 'look' | 'search';

export class TutorialGame implements GameApi {
  state: GameState;
  private turnsLeft: number;
  private myTurn = true;
  private ended = false;
  private waiters: (() => void)[] = [];
  private lastView: string;
  private readonly delay: number;
  private readonly cpuDelay: number;
  private readonly random: () => number;
  private timers = new Set<ReturnType<typeof setTimeout>>();

  constructor(private readonly opt: TutorialOptions) {
    this.state = opt.state;
    this.turnsLeft = opt.stage.turns;
    this.delay = opt.actionDelayMs ?? 200;
    this.cpuDelay = opt.cpuDelayMs ?? 250;
    this.random = opt.random ?? Math.random;
    this.lastView = getReady(this.state, 'cool').join('');
  }

  get finished(): boolean {
    return this.ended;
  }

  /** 実行の最初にプログラムへ渡す周辺情報 (get_ready を呼ぶ前から map_info を読めるようにする) */
  initialView(): string {
    return this.lastView;
  }

  start(): void {
    this.emit(true);
  }

  join(): void {
    // チュートリアルには参加の手続きがない
  }

  async getReady(): Promise<string> {
    await this.sleep(this.delay);
    if (this.ended) throw new GameEnded();
    if (!this.myTurn) await new Promise<void>((resolve) => this.waiters.push(resolve));
    if (this.ended) throw new GameEnded();
    this.emit(false, { t: 'r', p: 'cool' });
    this.lastView = getReady(this.state, 'cool').join('');
    return this.lastView;
  }

  walk(dir: Direction): Promise<string> {
    return this.act('walk', dir);
  }
  put(dir: Direction): Promise<string> {
    return this.act('put', dir);
  }
  look(dir: Direction): Promise<string> {
    return this.act('look', dir);
  }
  search(dir: Direction): Promise<string> {
    return this.act('search', dir);
  }

  leave(): void {
    this.ended = true;
    for (const t of this.timers) clearTimeout(t);
    this.timers.clear();
    this.flush();
  }

  // ---- 内部 ----

  private sleep(ms: number): Promise<void> {
    return new Promise((resolve) => {
      const t = setTimeout(() => {
        this.timers.delete(t);
        resolve();
      }, ms);
      this.timers.add(t);
    });
  }

  private flush(): void {
    const list = this.waiters;
    this.waiters = [];
    for (const w of list) w();
  }

  private finish(outcome: StageOutcome): void {
    this.ended = true;
    this.opt.events?.outcome?.(outcome);
    this.flush();
  }

  private async act(kind: Kind, dir: Direction): Promise<string> {
    if (this.ended) throw new GameEnded();
    if (!this.myTurn) {
      // CPU のいるステージで、自分の番を待たずに動こうとした。CPU のいないステージでは、直前の周辺情報をそのまま返す
      if (this.opt.stage.cpu) {
        this.finish({ kind: 'fail', reason: 'order' });
        throw new GameEnded();
      }
      return this.lastView;
    }
    this.myTurn = false;
    await this.sleep(this.delay);
    if (this.ended) throw new GameEnded();

    const next = this.step(kind, dir);
    if (next === null) throw new GameEnded();
    this.lastView = next.seen.join('');

    if (!this.opt.stage.cpu) {
      this.myTurn = true;
    } else {
      void this.cpuTurn();
    }
    return this.lastView;
  }

  /** 行動を1回分進める。ステージが終わったら null */
  private step(kind: Kind, dir: Direction): ActionOutcome | null {
    const me = this.state.players.cool;
    if (kind === 'walk') {
      const [dx, dy] = DELTA[dir];
      const x = me.x + dx;
      const y = me.y + dy;
      if (x < 0 || x >= this.state.width || y < 0 || y >= this.state.height) {
        this.emit(false);
        this.finish({ kind: 'fail', reason: 'out' });
        return null;
      }
      if (this.state.grid[y]![x] === Terrain.Block) {
        this.emit(false);
        this.finish({ kind: 'fail', reason: 'blocked' });
        return null;
      }
    }
    const apply = { walk, put, look, search }[kind];
    const out = apply(this.state, 'cool', dir);
    this.state = out.state;
    this.turnsLeft -= 1;
    const effect = kind === 'look' ? { t: 'l' as const, p: 'cool' as Side, d: dir } : kind === 'search' ? { t: 's' as const, p: 'cool' as Side, d: dir } : { t: 'r' as const, p: 'cool' as Side };
    this.emit(false, effect);

    if (this.isCleared()) {
      this.finish({ kind: 'clear' });
      return null;
    }
    if (this.turnsLeft <= 0) {
      this.finish({ kind: 'fail', reason: 'turns' });
      return null;
    }
    if (this.isBoxedIn()) {
      this.finish({ kind: 'fail', reason: 'trapped' });
      return null;
    }
    return out;
  }

  private isCleared(): boolean {
    const { stage } = this.opt;
    const { cool, hot } = this.state.players;
    if (stage.mode === 'gethart') return cool.score >= stage.goalItems;
    return !hot.fell && this.state.grid[hot.y]?.[hot.x] === Terrain.Block;
  }

  /** 上下左右がすべてブロックか盤面の外か (自縛) */
  private isBoxedIn(): boolean {
    const { cool } = this.state.players;
    return (Object.values(DELTA) as [number, number][]).every(([dx, dy]) => {
      const x = cool.x + dx;
      const y = cool.y + dy;
      return x < 0 || x >= this.state.width || y < 0 || y >= this.state.height || this.state.grid[y]![x] === Terrain.Block;
    });
  }

  private async cpuTurn(): Promise<void> {
    await this.sleep(this.cpuDelay);
    if (this.ended) return;
    const hot = this.state.players.hot;
    if (!hot.fell) {
      const view = scanAround(this.state, 'hot');
      const move = this.cpuMove(this.opt.stage.cpu!.level, view);
      const apply = { walk, put, look, search }[move.kind];
      this.state = apply(this.state, 'hot', move.dir).state;
      this.emit(false, move.kind === 'look' ? { t: 'l', p: 'hot', d: move.dir } : move.kind === 'search' ? { t: 's', p: 'hot', d: move.dir } : { t: 'r', p: 'hot' });
    }
    this.myTurn = true;
    this.flush();
  }

  /** チュートリアル専用の CPU (1: 上を見るだけ / 2: ランダムに歩く / 3: 隣のアイテムを優先して歩く) */
  private cpuMove(level: number, view: readonly number[]): { kind: Kind; dir: Direction } {
    const open = DIRS_AROUND.filter(([i]) => view[i] !== Seen.Block);
    const pick = <T>(list: T[]): T => list[Math.floor(this.random() * list.length)]!;
    if (level === 2 && open.length > 0) return { kind: 'walk', dir: pick(open)[1] };
    if (level === 3 && open.length > 0) {
      const items = open.filter(([i]) => view[i] === Seen.Item);
      return { kind: 'walk', dir: pick(items.length > 0 ? items : open)[1] };
    }
    if (level === 2 || level === 3) return { kind: 'search', dir: 'right' };
    return { kind: 'look', dir: 'top' };
  }

  private emit(isNew: boolean, effect?: BoardUpdate['effect']): void {
    const s = this.state;
    this.opt.events?.board?.(
      {
        mapData: toLegacyMap(s),
        coolScore: s.players.cool.score,
        hotScore: s.players.hot.score,
        turnsLeft: this.turnsLeft,
        ...(effect ? { effect } : {}),
      },
      isNew,
    );
  }
}
