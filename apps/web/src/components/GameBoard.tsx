import { useMemo } from 'react';
import { REASON_TEXT, scanRange, type Direction, type Side } from '@blockly-chaser/engine';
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
  /** 終わった試合の結果。負けた側のマスと札に印を付ける (アタックで埋められても、盤面は相手が立ったままに見えるため) */
  end?: { winner: Side | 'draw'; info: string } | null;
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

/** 終わり方の印: 埋められた (アタック・ブロック衝突) は 💥、閉じ込められたは 🔒。スコア勝負は印なし */
function endMark(info: string): '💥' | '🔒' | null {
  if (info === REASON_TEXT.attack || info === REASON_TEXT.block) return '💥';
  if (info === REASON_TEXT.trapped) return '🔒';
  return null;
}

const KIND: Record<number, string> = { 2: 'block', 3: 'item', [COOL]: 'cool', [HOT]: 'hot', [BOTH]: 'both' };

/**
 * 盤面。置かれた場所の空いている大きさに収まる大きさになる (置き場所の高さが決まっていること)。
 * 上にスコアとのこりターンを固定で出し、その下の領域に盤面を最大の大きさで出す。
 */
export function GameBoard({ board, coolName = 'COOL', hotName = 'HOT', me, pop, popKey, end }: Props) {
  const popSet = useMemo(() => new Set((pop ?? []).map((p) => `${p.x},${p.y}`)), [pop]);
  const seen = useMemo(() => (board ? seenCells(board) : new Set<string>()), [board]);
  // 負けた側 (引き分けは両方) の印。マスの位置は、いまの盤面のプレイヤーの位置
  const mark = end ? endMark(end.info) : null;
  const losers: Side[] = !end || !mark ? [] : end.winner === 'draw' ? ['cool', 'hot'] : [end.winner === 'cool' ? 'hot' : 'cool'];
  const marks: Partial<Record<Side, string>> = {};
  const badge: Partial<Record<Side, string>> = {};
  const outAt = new Map<string, Side>();
  if (board && end && mark) {
    for (const side of losers) {
      marks[side] = mark;
      badge[side] = mark;
      const p = findPlayer(board.mapData, side);
      if (p) outAt.set(`${p.x},${p.y}`, side);
    }
  }
  // 勝った側には 🏆
  if (end && end.winner !== 'draw') badge[end.winner] = '🏆';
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
        {/* 3つの列: 左 COOL / 中央 残りターン / 右 HOT。名前を上、点数を下にして、長い名前は省略する */}
        <div className={`score score--cool${me === 'cool' ? ' score--me' : ''}${marks.cool ? ' score--out' : ''}`}>
          <span className="score__name" title={coolName}>
            <span className="score__tag" aria-hidden="true">
              {badge.cool ?? '🔵'}
            </span>
            <span className="score__text">{coolName}</span>
          </span>
          <b className="score__pt">{board.coolScore}</b>
        </div>
        <div className="turns" aria-label={tf('残り {n} ターン', { n: board.turnsLeft })}>
          <span className="turns__label">{t("残り")}</span>
          <b>{board.turnsLeft}</b>
        </div>
        <div className={`score score--hot${me === 'hot' ? ' score--me' : ''}${marks.hot ? ' score--out' : ''}`}>
          <span className="score__name" title={hotName}>
            <span className="score__text">{hotName}</span>
            <span className="score__tag" aria-hidden="true">
              {badge.hot ?? '🔴'}
            </span>
          </span>
          <b className="score__pt">{board.hotScore}</b>
        </div>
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
              <div key={popSet.has(`${x},${y}`) ? `${x},${y}:${popKey ?? 0}` : `${x},${y}`} className={`cell tile tile--${KIND[v] ?? 'floor'}${(x + y) % 2 ? ' tile--alt' : ''}${seen.has(`${x},${y}`) ? ' cell--seen' : ''}${outAt.has(`${x},${y}`) ? ` cell--out cell--out-${outAt.get(`${x},${y}`)} cell--out-${mark === '💥' ? 'crush' : 'trap'}` : ''}${popSet.has(`${x},${y}`) ? ' cell--pop' : ''}`} />
            )),
          )}
        </div>
      </div>
    </div>
  );
}
