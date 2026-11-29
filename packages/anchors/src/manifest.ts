// リーグが同梱する基準 Bot (組み込みの AI) の一覧。参加者の目盛りと、対戦相手になる。
//
// 強さの順に 5 体。それぞれ、強さだけでなく、戦い方 (ストラテジ) の違いを持たせている。
// ソースは bots/ にある。元のボットに、自滅を防ぐ最小限の変更だけを足してある。変更、出どころ、レーティングの決め方は docs/anchors.md。

import fs from 'node:fs';
import path from 'node:path';

export interface AnchorBot {
  /** bots/<id>.py。リーグの参加者の ID は `anchor.<id>` になる */
  id: string;
  /** 画面に出す名前 */
  name: string;
  /** 段階 (1 が入門、数字が大きいほど強い) */
  level: number;
  /** 戦い方の一言 */
  style: string;
  /** 説明 (画面に出す) */
  summary: string;
  /** 最初のレーティング (リーグの Glicko の尺度)。以後は、参加者と同じように、試合で動く。決め方は docs/anchors.md */
  rating: number;
}

export const ANCHORS: readonly AnchorBot[] = [
  { id: 'wallhug', name: 'ウォールトレーサー', level: 1, style: '壁伝い', summary: '右手を壁に当てるように、右・直進・左・後ろの順に、空いている方向へ進みます。', rating: 1270 },
  { id: 'looker', name: 'スカウト', level: 2, style: '偵察しながら直進', summary: '1ターンおきに進行方向を調べ (look)、そのあいだは直進して、壁で曲がります。', rating: 1445 },
  { id: 'trap_escape', name: 'スネア', level: 3, style: '罠と逃げ', summary: 'ブロックを置いて敵の動きを封じ、敵が近づくと退路を確保して逃げます。遠くのアイテムには欲張りません。', rating: 1515 },
  { id: 'lean_wait', name: 'セントリー', level: 4, style: '見張りと待ち伏せ', summary: 'アイテムを探して集めますが、斜めに敵がいるときは動かずに、敵の側を見て待ちます。', rating: 1570 },
  { id: 'chaser_inv', name: 'パースート', level: 5, style: '手番を読んで追う', summary: '手番の偶奇を読んで先に仕掛けられる位置を取り、斜めの敵を塞ぎます。仕留めるのが得意で、倒されにくい戦い方です。', rating: 1700 },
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
