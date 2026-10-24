// 周囲9マスだけを見て行動を決める CPU (旧版 chaser/server.js の cpu_action の移植)。
// マスの値: 0=何もない, 1=敵(または自分), 2=壁, 3=アイテム。添字は 0 1 2 / 3 4 5 / 6 7 8。
// 旧版はルームごとのグローバル変数 room_info に状態を持っていたが、ここでは ActionCpu のインスタンスが持つ。

import type { Direction } from '@blockly-chaser/engine';
import type { ActionParams } from './levels.js';

const ITEM = 3;
const WALL = 2;

export type ActionDecision =
  | { type: 'attack'; dir: Direction }
  | { type: 'move'; dir: Direction }
  // 旧版の "search" は、サーバー側では look として実行されていた (そのまま踏襲)
  | { type: 'look'; dir: Direction };

type Dic = Record<Direction, number>;

export class ActionCpu {
  private history: string[] = ['mode_direction', 'mode_direction', 'mode_direction', 'mode_direction', 'mode_direction'];
  private readonly params: ActionParams & { holdAttack?: number };
  private nowItem = 0;
  private turn = 0;
  /** 前ターンに「3面が壁」の処理を行ったか */
  private wall3 = false;

  constructor(
    params: ActionParams = {},
    private readonly random: () => number = Math.random,
  ) {
    this.params = { ...params };
  }

  private pick<T>(list: T[]): T {
    return list[Math.floor(this.random() * list.length)]!;
  }

  decide(map: readonly number[]): ActionDecision {
    const m = (i: number): number => map[i] ?? WALL;
    const history = this.history;
    const info = this.params;

    this.turn += 1;
    const canGetItem =
      info.item === undefined || Math.floor(this.turn / info.item) + 1 > this.nowItem;

    // 履歴は最大5件 (追加後に6件になりうる)
    if (history.length >= 6) history.shift();

    // 自分のマスが 1 のとき(敵と重なっているとき)は、敵の値が 2 になる旧版の挙動をそのまま残す
    const enemy = m(4) === 1 ? 2 : 1;

    // 基本行動1: 敵が上下左右にいる場合は攻撃 (保留中は敵から逃げる)
    if (m(1) === enemy || m(3) === enemy || m(5) === enemy || m(7) === enemy) {
      if (info.holdAttack === undefined) {
        const order: [number, Direction][] = [
          [1, 'top'],
          [3, 'left'],
          [5, 'right'],
          [7, 'bottom'],
        ];
        const hit = order.find(([i]) => m(i) === enemy)!;
        history.push('attack_' + hit[1]);
        return { type: 'attack', dir: hit[1] };
      }
      info.holdAttack -= 1;
      if (info.holdAttack === 0) info.holdAttack = undefined;

      const escapes: [number, Direction, Direction[]][] = [
        [1, 'top', ['left', 'right', 'bottom']],
        [3, 'left', ['top', 'right', 'bottom']],
        [5, 'right', ['top', 'left', 'bottom']],
        [7, 'bottom', ['top', 'left', 'right']],
      ];
      const sideIndex: Record<Direction, number> = { top: 1, left: 3, right: 5, bottom: 7 };
      const [, towardEnemy, candidates] = escapes.find(([i]) => m(i) === enemy)!;
      const canMove = candidates.filter((d) => m(sideIndex[d]) !== WALL);
      if (canMove.length === 0) {
        // 旧版は空の候補から選んで未定義の方向を返していた。逃げ場がないときは攻撃に切り替える
        history.push('attack_' + towardEnemy);
        return { type: 'attack', dir: towardEnemy };
      }
      const dir = this.pick(canMove);
      history.push('move_' + dir);
      return { type: 'move', dir };
    }

    // 基本行動2: 周辺情報から各方向の評価値を決める
    const dic: Dic = { top: 100, left: 100, bottom: 100, right: 100 };
    const last = (): string[] => history[history.length - 1]!.split('_');

    // 敵が斜めにいる場合は索敵(look)で1ターン稼ぎ、次のターンに敵のいない方へ動く
    if (m(0) === enemy || m(2) === enemy || m(6) === enemy || m(8) === enemy) {
      if (last()[0] !== 'search') {
        history.push('search_randam');
        return { type: 'look', dir: 'bottom' };
      }
      if (m(0) === enemy) {
        dic.top -= 200;
        dic.left -= 200;
      }
      if (m(2) === enemy) {
        dic.top -= 200;
        dic.right -= 200;
      }
      if (m(6) === enemy) {
        dic.bottom -= 200;
        dic.left -= 200;
      }
      if (m(8) === enemy) {
        dic.bottom -= 200;
        dic.right -= 200;
      }
    }

    // 斜めにアイテムがある場合は優先度を上げる
    if (info.naname !== 0) {
      if (m(0) === ITEM) {
        dic.top += 50;
        dic.left += 50;
      }
      if (m(2) === ITEM) {
        dic.top += 50;
        dic.right += 50;
      }
      if (m(6) === ITEM) {
        dic.bottom += 50;
        dic.left += 50;
      }
      if (m(8) === ITEM) {
        dic.bottom += 50;
        dic.right += 50;
      }
    }

    // 隣にアイテムがあれば優先。ただしアイテムの両脇に敵がいる、または両脇とも壁なら除外
    const itemAdjust = (side: Direction, a: number, b: number): void => {
      if (m(a) !== enemy && m(b) !== enemy && !(m(a) === WALL && m(b) === WALL)) {
        dic[side] += canGetItem ? 50 : -50;
      }
    };
    if (m(1) === ITEM) itemAdjust('top', 0, 2);
    if (m(3) === ITEM) itemAdjust('left', 0, 6);
    if (m(5) === ITEM) itemAdjust('right', 2, 8);
    if (m(7) === ITEM) itemAdjust('bottom', 6, 8);

    if (this.wall3) {
      // 3面壁の処理をした次のターンは、直前の移動と直交する方向を優先する
      this.wall3 = false;
      const [name, direction] = last();
      if (name === 'move') {
        if (direction === 'top' || direction === 'bottom') {
          dic.left += 50;
          dic.right += 50;
        } else if (direction === 'left' || direction === 'right') {
          dic.top += 50;
          dic.bottom += 50;
        }
      }
    }

    // 斜め含めて一辺がすべて壁なら外周の可能性が高いので、その方向の優先度を下げる
    if (m(0) === WALL && m(1) === WALL && m(2) === WALL) {
      dic.top -= 100;
      dic.left -= 50;
      dic.right -= 50;
      dic.bottom += 50;
      this.wall3 = true;
    } else if (m(0) === WALL && m(3) === WALL && m(6) === WALL) {
      dic.left -= 100;
      dic.top -= 50;
      dic.bottom -= 50;
      dic.right += 50;
      this.wall3 = true;
    } else if (m(2) === WALL && m(5) === WALL && m(8) === WALL) {
      dic.right -= 100;
      dic.top -= 50;
      dic.bottom -= 50;
      dic.left += 50;
      this.wall3 = true;
    } else if (m(6) === WALL && m(7) === WALL && m(8) === WALL) {
      dic.bottom -= 100;
      dic.left -= 50;
      dic.right -= 50;
      dic.top += 50;
      this.wall3 = true;
    } else {
      // 直前4回分の行動から評価を変える (同じ向きに進み続け、引き返さない傾向を作る)
      for (let i = 1; i < 5; i++) {
        const [name, direction] = history[history.length - i]!.split('_');
        const w = 20 / (i * i);
        if (name === 'move' && direction && direction in dic) dic[direction as Direction] += w;
        if (direction === 'top') dic.bottom -= w;
        if (direction === 'left') dic.right -= w;
        if (direction === 'right') dic.left -= w;
        if (direction === 'bottom') dic.top -= w;
      }
    }

    // 隣が壁の方向は、評価値を 0 より大きくしない
    if (m(1) === WALL && dic.top > 0) dic.top = 0;
    if (m(3) === WALL && dic.left > 0) dic.left = 0;
    if (m(5) === WALL && dic.right > 0) dic.right = 0;
    if (m(7) === WALL && dic.bottom > 0) dic.bottom = 0;

    // 評価値が最大の方向(同値ならランダム)。30 以上なら移動する
    const dirs = Object.keys(dic) as Direction[];
    const maxValue = Math.max(...dirs.map((d) => dic[d]));
    const best = this.pick(dirs.filter((d) => dic[d] === maxValue));
    if (dic[best] >= 30) {
      history.push('move_' + best);
      const ahead: Record<Direction, number> = { top: 1, left: 3, right: 5, bottom: 7 };
      if (m(ahead[best]) === ITEM) this.nowItem += 1;
      return { type: 'move', dir: best };
    }

    // 動ける方向がなければ索敵する
    history.push('search_randam');
    return { type: 'look', dir: 'top' };
  }
}
