import { useMemo } from 'react';
import { scanRange, type Direction, type Side } from '@blockly-chaser/engine';
import type { BoardUpdate } from '@blockly-chaser/runtime';
import './GameBoard.css';
import { t, tf } from '../i18n';

// 盤面の数値は旧版と同じ: 0=床 2=ブロック 3=アイテム 4=cool 5=hot 45=重なり
const COOL = 4;
const HOT = 5;
const BOTH = 45;

interface Props {
  board: BoardUpdate | null;
  coolName?: string;
  hotName?: string;
  /** 自分がどちら側か (名前を強調する) */
  me?: Side;
  /** 今回ランダムに決まったマス (「ポン」と弾ませて目立たせる)。値を入れ替えるたびにもう一度弾む */
  pop?: { x: number; y: number }[];
  /** pop をやり直すための番号 (アニメーションを最初から再生する) */
  popKey?: number;
}

function findPlayer(map: number[][], side: Side): { x: number; y: number } | null {
  for (let y = 0; y < map.length; y++) {
    for (let x = 0; x < map[y]!.length; x++) {
      const v = map[y]![x]!;
      if (v === BOTH || v === (side === 'cool' ? COOL : HOT)) return { x, y };
    }
  }
  return null;
}

/** look / search で見た範囲 (行動した側の位置から数える) */
function seenCells(board: BoardUpdate): Set<string> {
  const out = new Set<string>();
  const e = board.effect;
  if (!e || (e.t !== 'l' && e.t !== 's') || !e.d) return out;
  const p = findPlayer(board.mapData, e.p);
  if (!p) return out;
  const { xs, ys } = scanRange(e.t === 'l' ? 'look' : 'search', e.d as Direction);
  for (const dy of ys) for (const dx of xs) out.add(`${p.x + dx},${p.y + dy}`);
  return out;
}

const KIND: Record<number, string> = { 2: 'block', 3: 'item', [COOL]: 'cool', [HOT]: 'hot', [BOTH]: 'both' };

/**
 * 盤面。置かれた場所の空いている大きさに収まる大きさになる (置き場所の高さが決まっていること)。
 * 上にスコアとのこりターンを固定で出し、その下の領域に盤面を最大の大きさで出す。
 */
export function GameBoard({ board, coolName = 'COOL', hotName = 'HOT', me, pop, popKey }: Props) {
  const popSet = useMemo(() => new Set((pop ?? []).map((p) => `${p.x},${p.y}`)), [pop]);
  const seen = useMemo(() => (board ? seenCells(board) : new Set<string>()), [board]);
  if (!board) {
    return (
      <div className="board-wrap">
        <div className="board-area">
          <div className="board board--empty">{t("ゲームを始めると、ここに盤面が出ます")}</div>
        </div>
      </div>
    );
  }
  const rows = board.mapData;
  const cols = rows[0]?.length ?? 0;
  return (
    <div className="board-wrap">
      <div className="board-scores" role="status" aria-live="polite">
        <span className={`score score--cool${me === 'cool' ? ' score--me' : ''}`}>
          <span className="score__tag" aria-hidden="true">
            🔵
          </span>
          {coolName}
          <b>{board.coolScore}</b>
        </span>
        <span className="turns" aria-label={tf('残り {n} ターン', { n: board.turnsLeft })}>
          {t("残り")} <b>{board.turnsLeft}</b>
        </span>
        <span className={`score score--hot${me === 'hot' ? ' score--me' : ''}`}>
          <b>{board.hotScore}</b>
          {hotName}
          <span className="score__tag" aria-hidden="true">
            🔴
          </span>
        </span>
      </div>
      <div className="board-area">
        <div
          className="board"
          style={{ gridTemplateColumns: `repeat(${cols}, minmax(0, 1fr))`, gridTemplateRows: `repeat(${rows.length}, minmax(0, 1fr))`, aspectRatio: `${cols} / ${rows.length}`, ['--ratio' as string]: cols / rows.length }}
          role="img"
          aria-label={tf('{w}×{h}の盤面。COOL {c}点、HOT {h2}点', { w: cols, h: rows.length, c: board.coolScore, h2: board.hotScore })}
        >
          {rows.flatMap((row, y) =>
            row.map((v, x) => (
              <div key={popSet.has(`${x},${y}`) ? `${x},${y}:${popKey ?? 0}` : `${x},${y}`} className={`cell tile tile--${KIND[v] ?? 'floor'}${(x + y) % 2 ? ' tile--alt' : ''}${seen.has(`${x},${y}`) ? ' cell--seen' : ''}${popSet.has(`${x},${y}`) ? ' cell--pop' : ''}`} />
            )),
          )}
        </div>
      </div>
    </div>
  );
}
