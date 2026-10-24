// CpuSpec から「周囲9マスを見て次の一手を返す」CPUプレイヤーを作る。
// サーバー(対戦)とブラウザ(チュートリアル・練習)で同じ動きをさせるため、ここに集約している。

import type { Direction } from '@blockly-chaser/engine';
import { ActionCpu } from './action.js';
import type { CpuSpec } from './levels.js';
import { createStrategy } from './strategies.js';

export interface CpuMove {
  kind: 'walk' | 'put' | 'look';
  dir: Direction;
  /** look の結果を受け取る (戦略型が記憶を更新するため) */
  onResult?: (seen: readonly number[]) => void;
}

export interface CpuPlayer {
  decide(view: readonly number[]): CpuMove;
}

const NEIGHBORS: [number, Direction][] = [
  [1, 'top'],
  [3, 'left'],
  [5, 'right'],
  [7, 'bottom'],
];

export function createCpuPlayer(spec: CpuSpec, random: () => number = Math.random): CpuPlayer {
  switch (spec.kind) {
    case 'random':
      return {
        decide(view) {
          // 壁でない方向へランダムに動く。動ける方向がなければ動かず上を見る (旧版は未定義の方向へ歩いていた)
          const open = NEIGHBORS.filter(([i]) => view[i] !== 2);
          const pick = open[Math.floor(random() * open.length)];
          return pick ? { kind: 'walk', dir: pick[1] } : { kind: 'look', dir: 'top' };
        },
      };
    case 'action': {
      const brain = new ActionCpu(spec.params, random);
      return {
        decide(view) {
          const d = brain.decide(view);
          return { kind: d.type === 'attack' ? 'put' : d.type === 'move' ? 'walk' : 'look', dir: d.dir };
        },
      };
    }
    case 'strategy': {
      const brain = createStrategy(spec.profile);
      return {
        decide(view) {
          const d = brain.decide(view);
          if (d.type === 'look') return { kind: 'look', dir: d.dir, ...(d.onResult ? { onResult: d.onResult } : {}) };
          return { kind: d.type === 'attack' ? 'put' : 'walk', dir: d.dir };
        },
      };
    }
    default:
      // 不正なレベル: 上を見続けるだけ (安全側の動き)
      return { decide: () => ({ kind: 'look', dir: 'top' }) };
  }
}
