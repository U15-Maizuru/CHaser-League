// CPU対戦の強さは 1〜5 の5段階。段階ごとに、実際に動かすCPU (spec) の候補を持つ。
// 候補が複数ある段階は、対戦ごとに1つを選ぶ (強さは同程度で、動き方が違うものを混ぜる)。
//
// 強さの目安: CHaser League の基準 Bot 5体 (レーティング 1270〜1700) と戦わせて測った (2026-11-22、候補ごとに 200 試合)。
//   段階  レーティング   中身
//    1     約 1100      ランダム
//    2     約 1195      action (item 12・見送り 4・斜め無視 / item 30・見送り 3)
//    3     約 1315      action (item 6・見送り 3 / 8・斜め無視)
//    4     約 1420      戦略 p1 / action (item 6)
//    5     約 1555      戦略 p2 / p3
// 段階の間隔が、ほぼそろう (90〜130) ように選んだ (測定のぶれは ±30 ほど)。以前は 2 と 3 がほぼ同じ強さで、4 は候補の強さが 140 ほど開いていた。
// (旧版 chaser/cpu_level_table.js の段階とは、2〜4 の中身が違う。強さの段階を、等間隔にするため)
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
  2: [
    { kind: 'action', params: { item: 12, holdAttack: 4, naname: 0 } },
    { kind: 'action', params: { item: 30, holdAttack: 3 } },
  ],
  3: [
    { kind: 'action', params: { item: 6, holdAttack: 3, naname: 0 } },
    { kind: 'action', params: { item: 6, holdAttack: 8, naname: 0 } },
  ],
  4: [{ kind: 'strategy', profile: 'p1' }, { kind: 'action', params: { item: 6 } }],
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
