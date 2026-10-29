// マップを描く場所。1マスずつ・なぞって・直線・四角・塗りつぶしで塗れる。
// 画面に収まる大きさを基本にして (固定)、拡大したときだけ、この枠の中でスクロールする (手のひらで動かす)。
// キーボードでも、矢印キーでマスを選び、スペースで塗れる。

import { useRef, useState } from 'react';
import { fillRegion, lineCells, paint, paintCells, rectCells, type EditorMap, type Pos, type Symmetry } from '@blockly-chaser/engine';
import { t } from '../../i18n';

export type Material = 'floor' | 'block' | 'item' | 'cool' | 'hot';
export type Brush = 'pen' | 'line' | 'rect' | 'fill' | 'hand';

interface Props {
  /** 画面に出すマップ (なぞっている途中の見た目を含む) */
  shown: EditorMap;
  /** 確定しているマップ (なぞり始めの元になる) */
  base: EditorMap;
  material: Material;
  brush: Brush;
  symmetry: Symmetry;
  /** 1 = 画面にちょうど収まる大きさ */
  zoom: number;
  onDraft(map: EditorMap): void;
  onCommit(map: EditorMap): void;
}

interface Stroke {
  start: Pos;
  last: Pos;
  cur: EditorMap;
}

function playerAt(m: EditorMap, x: number, y: number): 'cool' | 'hot' | null {
  return m.cool && m.cool.x === x && m.cool.y === y ? 'cool' : m.hot && m.hot.x === x && m.hot.y === y ? 'hot' : null;
}

/** COOL / HOT は1マスずつしか置けないので、図形や塗りつぶしの道具でも、ペンと同じに扱う */
const isPlayer = (m: Material): m is 'cool' | 'hot' => m === 'cool' || m === 'hot';

export function MapCanvas({ shown, base, material, brush, symmetry, zoom, onDraft, onCommit }: Props) {
  const gridRef = useRef<HTMLDivElement>(null);
  const stroke = useRef<Stroke | null>(null);
  const [cursor, setCursor] = useState<Pos | null>(null);

  const cellAt = (e: { clientX: number; clientY: number }): Pos | null => {
    // 指でなぞると、最初に触ったマスに操作が固定されるので、座標から今いるマスを求める
    const el = document.elementFromPoint(e.clientX, e.clientY)?.closest<HTMLElement>('[data-x]');
    return el && gridRef.current?.contains(el) ? { x: Number(el.dataset.x), y: Number(el.dataset.y) } : null;
  };

  const apply = (from: EditorMap, start: Pos, to: Pos): EditorMap => {
    const tool = isPlayer(material) || brush === 'pen' ? 'pen' : brush;
    if (tool === 'pen') return paint(from, to.x, to.y, material, symmetry);
    if (tool === 'fill') return fillRegion(from, to.x, to.y, material as 'floor' | 'block' | 'item', symmetry);
    const cells = tool === 'line' ? lineCells(start, to) : rectCells(start, to, true);
    return paintCells(from, cells, material, symmetry);
  };

  const onDown = (e: React.PointerEvent) => {
    if (brush === 'hand') return;
    const c = cellAt(e);
    if (!c) return;
    gridRef.current?.setPointerCapture(e.pointerId);
    const cur = apply(base, c, c);
    stroke.current = { start: c, last: c, cur };
    onDraft(cur);
    e.preventDefault();
  };

  const onMove = (e: React.PointerEvent) => {
    const s = stroke.current;
    if (!s) return;
    const c = cellAt(e);
    if (!c || (c.x === s.last.x && c.y === s.last.y)) return;
    s.last = c;
    // ペンはなぞった跡に塗り足していく。図形は、始点から今いる場所までを、元のマップに描き直す
    const penLike = isPlayer(material) || brush === 'pen';
    s.cur = penLike ? apply(s.cur, c, c) : apply(base, s.start, c);
    if (brush === 'fill' && !penLike) return; // 塗りつぶしは、なぞらずに1回だけ
    onDraft(s.cur);
  };

  const onUp = () => {
    const s = stroke.current;
    stroke.current = null;
    if (s) onCommit(s.cur);
  };

  const onKey = (e: React.KeyboardEvent) => {
    const c = cursor ?? { x: 0, y: 0 };
    const move = (dx: number, dy: number) => {
      e.preventDefault();
      setCursor({ x: Math.max(0, Math.min(shown.width - 1, c.x + dx)), y: Math.max(0, Math.min(shown.height - 1, c.y + dy)) });
    };
    if (e.key === 'ArrowUp') move(0, -1);
    else if (e.key === 'ArrowDown') move(0, 1);
    else if (e.key === 'ArrowLeft') move(-1, 0);
    else if (e.key === 'ArrowRight') move(1, 0);
    else if (e.key === ' ' || e.key === 'Enter') {
      e.preventDefault();
      const at = cursor ?? c;
      setCursor(at);
      onCommit(apply(base, at, at));
    }
  };

  const ratio = shown.width / shown.height;
  return (
    <div className={`mcanvas${brush === 'hand' ? ' mcanvas--hand' : ''}`}>
      <div
        ref={gridRef}
        className="egrid"
        style={{
          gridTemplateColumns: `repeat(${shown.width}, minmax(0, 1fr))`,
          gridTemplateRows: `repeat(${shown.height}, minmax(0, 1fr))`,
          ['--ratio' as string]: ratio,
          ['--zoom' as string]: zoom,
        }}
        tabIndex={0}
        onPointerDown={onDown}
        onPointerMove={onMove}
        onPointerUp={onUp}
        onPointerCancel={onUp}
        onKeyDown={onKey}
        onBlur={() => setCursor(null)}
        role="application"
        aria-label={t("マップの編集。マスをタップ、またはなぞって塗ります。キーボードでは矢印でマスを選び、スペースで塗ります")}
      >
        {shown.cells.flatMap((row, y) =>
          row.map((v, x) => {
            const who = playerAt(shown, x, y);
            const kind = who ?? (v === 2 ? 'block' : v === 3 ? 'item' : 'floor');
            // なぞっている途中で、まだ確定していない (元のマップから変わった) マスは、うすく縁どる
            const diff = shown !== base && (base.cells[y]?.[x] !== v || playerAt(base, x, y) !== who);
            return (
              <div
                key={`${x},${y}`}
                data-x={x}
                data-y={y}
                className={`ecell tile tile--${kind}${(x + y) % 2 ? ' tile--alt' : ''}${diff ? ' ecell--draft' : ''}${cursor && cursor.x === x && cursor.y === y ? ' ecell--cursor' : ''}`}
              />
            );
          }),
        )}
      </div>
    </div>
  );
}
