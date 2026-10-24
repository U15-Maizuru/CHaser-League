// CPU対戦の強さは 1〜5 の5段階。段階ごとに、実際に動かすCPU (spec) の候補を持つ。
// 候補が複数ある段階は、対戦ごとに1つを選ぶ (強さは同程度で、動き方が違うものを混ぜる)。
//
// spec の種類
//   random   壁でない方向へランダムに動く
//   action   ActionCpu で動く。params でアイテム取得の間隔などに制限を掛ける (空なら標準)
//   strategy strategies.ts の戦略で動く。profile で種類を指定する
//   idle     上を見続けるだけ。不正なレベルが指定されたときの安全側の動き
// (旧版 chaser/cpu_level_table.js の移植)

import type { ProfileName } from './strategies.js';

export interface ActionParams {
  /** アイテムを取る間隔 (大きいほど控えめ) */
  item?: number;
  /** 敵が隣にいてもこの回数だけ攻撃を見送る */
  holdAttack?: number;
  /** 0 なら斜めのアイテムを狙わない */
  naname?: number;
}

export type CpuSpec =
  | { kind: 'random' }
  | { kind: 'idle' }
  | { kind: 'action'; params: ActionParams }
  | { kind: 'strategy'; profile: ProfileName };

const IDLE: CpuSpec = { kind: 'idle' };

export const LEVELS: Record<number, CpuSpec[]> = {
  1: [{ kind: 'random' }],
  2: [{ kind: 'action', params: { item: 12, holdAttack: 4, naname: 0 } }],
  3: [{ kind: 'action', params: { item: 10, holdAttack: 3, naname: 0 } }],
  4: [{ kind: 'action', params: {} }, { kind: 'strategy', profile: 'p1' }],
  5: [{ kind: 'strategy', profile: 'p2' }, { kind: 'strategy', profile: 'p3' }],
};

export const MIN_LEVEL = 1;
export const MAX_LEVEL = 5;

/** プレイヤー入力 (MATCH_INIT の cpu_level) として妥当か。整数以外・範囲外はすべて不正 */
export function isValidCpuLevel(value: unknown): value is number {
  return Number.isInteger(value) && (value as number) >= MIN_LEVEL && (value as number) <= MAX_LEVEL;
}

function copySpec(spec: CpuSpec): CpuSpec {
  return spec.kind === 'action' ? { kind: 'action', params: { ...spec.params } } : { ...spec };
}

/**
 * マップ定義に直接書ける旧形式のカスタム指定 (例: "2?item=10&holdAttack=3")。
 * 先頭の数字は段階ではなく種類を表す (0=idle、1=random、2=action)。? 以降は action の params
 */
export function parseCustomLevel(text: string): CpuSpec {
  const kinds: Record<string, 'idle' | 'random' | 'action'> = { '0': 'idle', '1': 'random', '2': 'action' };
  const kind = kinds[text[0] ?? ''] ?? 'idle';
  if (kind !== 'action') return { kind };
  const params: Record<string, number> = {};
  const query = text.split('?')[1];
  if (query) {
    for (const pair of query.split('&')) {
      const [name, value] = pair.split('=');
      if (name) params[name] = parseInt(value ?? '', 10);
    }
  }
  return { kind: 'action', params };
}

/** レベルから動かす CPU の spec を1つ決める。返す spec は呼び出し側が書き換えてよい */
export function pickCpuSpec(level: number | string | undefined, random: () => number = Math.random): CpuSpec {
  if (typeof level === 'string') return parseCustomLevel(level);
  const candidates = level === undefined ? undefined : LEVELS[level];
  if (!candidates || candidates.length === 0) return copySpec(IDLE);
  return copySpec(candidates[Math.floor(random() * candidates.length)]!);
}
