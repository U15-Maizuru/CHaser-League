import { useMemo } from 'react';
import { scanRange, type Direction, type Side } from '@blockly-chaser/engine';
import type { BoardUpdate } from '@blockly-chaser/runtime';
import './GameBoard.css';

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

export function GameBoard({ board, coolName = 'COOL', hotName = 'HOT', me }: Props) {
  const seen = useMemo(() => (board ? seenCells(board) : new Set<string>()), [board]);
  if (!board) {
    return <div className="board board--empty">ゲームを はじめると ここに ばんめんが でます</div>;
  }
  const rows = board.mapData;
  const cols = rows[0]?.length ?? 0;
  return (
    <div className="board-wrap">
      <div className="board-scores" role="status" aria-live="polite">
        <span className={`score score--cool${me === 'cool' ? ' score--me' : ''}`}>
          <span className="score__tag" aria-hidden="true">🔵</span>
          {coolName}
          <b>{board.coolScore}</b>
        </span>
        <span className="turns" aria-label={`のこり ${board.turnsLeft} ターン`}>
          のこり <b>{board.turnsLeft}</b>
        </span>
        <span className={`score score--hot${me === 'hot' ? ' score--me' : ''}`}>
          <b>{board.hotScore}</b>
          {hotName}
          <span className="score__tag" aria-hidden="true">🔴</span>
        </span>
      </div>
      <div
        className="board"
        style={{ gridTemplateColumns: `repeat(${cols}, minmax(0, 1fr))`, aspectRatio: `${cols} / ${rows.length}`, ['--ratio' as string]: cols / rows.length }}
        role="img"
        aria-label={`${cols}かける${rows.length}の ばんめん`}
      >
        {rows.flatMap((row, y) =>
          row.map((v, x) => (
            <div key={`${x},${y}`} className={`cell cell--${cellClass(v)}${seen.has(`${x},${y}`) ? ' cell--seen' : ''}`}>
              {v === 3 && <img src="/images/hart.png" alt="アイテム" draggable={false} />}
              {v === 2 && <img src="/images/wall.png" alt="ブロック" draggable={false} />}
              {(v === COOL || v === BOTH) && <img className="cell__player" src="/images/cool.png" alt="COOL" draggable={false} />}
              {(v === HOT || v === BOTH) && <img className="cell__player" src="/images/hot.png" alt="HOT" draggable={false} />}
            </div>
          )),
        )}
      </div>
    </div>
  );
}

function cellClass(v: number): string {
  return v === 2 ? 'block' : v === 3 ? 'item' : v === COOL || v === HOT || v === BOTH ? 'player' : 'floor';
}
