// リーグが同梱する基準 Bot (組み込みの AI) の一覧。参加者の目盛りと、対戦相手になる。
//
// それぞれ、強さだけでなく、戦い方 (ストラテジ) の違いを持たせている。ほかの AI は、管理アプリから登録する (apps/service の anchor-registry.ts)。
// 画面に出す段階 (Lv.) は定義に持たず、使っている AI を、いまの強さの低い順に 1, 2, 3… と自動で付ける (apps/service の anchor-registry.ts の anchorLevels)。
// ソースは bots/ にある。元のボットに、自滅を防ぐ最小限の変更だけを足してある。変更、出どころ、レーティングの決め方は docs/league/anchors.md。

import fs from 'node:fs';
import path from 'node:path';

export interface AnchorBot {
  /** bots/<id>.py。リーグの参加者の ID は `anchor.<id>` になる */
  id: string;
  /** 画面に出す名前 */
  name: string;
  /** 戦い方の一言 */
  style: string;
  /** 説明 (画面に出す) */
  summary: string;
  /** 最初のレーティング (リーグの Glicko の尺度)。以後は、参加者と同じように、試合で動く。決め方は docs/anchors.md */
  rating: number;
}

export const ANCHORS: readonly AnchorBot[] = [
  { id: 'wallhug', name: 'ウォールトレーサー', style: '壁伝い', summary: '右手を壁に当てるように、右・直進・左・後ろの順に、空いている方向へ進みます。', rating: 1270 },
  { id: 'looker', name: 'スカウト', style: '偵察しながら直進', summary: '1ターンおきに進行方向を調べ (look)、そのあいだは直進して、壁で曲がります。', rating: 1445 },
  { id: 'trap_escape', name: 'スネア', style: '罠と逃げ', summary: 'ブロックを置いて敵の動きを封じ、敵が近づくと退路を確保して逃げます。遠くのアイテムには欲張りません。', rating: 1515 },
];

const BOTS_DIR = path.resolve(import.meta.dirname, '../bots');
const cache = new Map<string, string>();

/** 基準 Bot の Python のソース (読み込みは 1 回だけ) */
export function anchorSource(id: string): string {
  if (!ANCHORS.some((a) => a.id === id)) throw new Error(`基準 Bot ${id} はありません`);
  let s = cache.get(id);
  if (s === undefined) {
    s = fs.readFileSync(path.join(BOTS_DIR, `${id}.py`), 'utf8');
    cache.set(id, s);
  }
  return s;
}

/** リーグの参加者 ID */
export const anchorEntryId = (id: string): string => `anchor.${id}`;
