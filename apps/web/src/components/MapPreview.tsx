import './MapPreview.css';
import { t } from '../i18n';

interface Props {
  cells: number[][] | null;
  cool?: { x: number; y: number } | null;
  hot?: { x: number; y: number } | null;
  /** 「ここに出るかもしれない」場所 (ランダムに配置が決まるステージ) */
  ghosts?: { x: number; y: number; kind: 'item' | 'block' | 'cool' | 'hot' }[];
  /** 固定マップでないとき (対戦ごとに作られる) の説明 */
  fallback?: string;
  /** 関係する部分 (プレイヤー・ブロック・アイテム・候補の場所) だけを切り抜いて大きく見せる。値は外側に残すマスの数 */
  crop?: number;
  /** 切り抜くときに、必ず入れたい場所 (画面には出さない) */
  focus?: { x: number; y: number }[];
  /** 切り抜きの縦横比 (横 / 縦)。決めると、盤の内側へ広げていつもその形に切る。盤が小さくて足りないときだけ崩れる */
  cropRatio?: number;
}

/** 切り抜く範囲 (関係する場所を囲む四角 + 余白)。最低 MIN_SIDE マスの大きさにする */
const MIN_SIDE = 5;

function cropBox(cells: number[][], pts: { x: number; y: number }[], margin: number, ratio?: number) {
  const rows = cells.length;
  const cols = cells[0]?.length ?? 0;
  if (pts.length === 0) return { x0: 0, y0: 0, x1: cols - 1, y1: rows - 1 };
  const grow = (lo: number, hi: number, max: number) => {
    lo = Math.max(0, lo - margin);
    hi = Math.min(max, hi + margin);
    // 狭すぎるときは、盤の中に収まる範囲で広げる
    while (hi - lo + 1 < Math.min(MIN_SIDE, max + 1)) {
      if (lo > 0) lo--;
      if (hi - lo + 1 < Math.min(MIN_SIDE, max + 1) && hi < max) hi++;
    }
    return [lo, hi] as const;
  };
  let [x0, x1] = grow(Math.min(...pts.map((p) => p.x)), Math.max(...pts.map((p) => p.x)), cols - 1);
  let [y0, y1] = grow(Math.min(...pts.map((p) => p.y)), Math.max(...pts.map((p) => p.y)), rows - 1);
  if (ratio !== undefined) {
    // 縦横比 (横 / 縦) が ratio になるまで、短いほうを盤の内側へ広げる (盤の端では反対側へずらす)
    const w = x1 - x0 + 1;
    const h = y1 - y0 + 1;
    if (w < h * ratio) [x0, x1] = stretch(x0, x1, Math.ceil(h * ratio), cols - 1);
    else if (h < w / ratio) [y0, y1] = stretch(y0, y1, Math.ceil(w / ratio), rows - 1);
  }
  return { x0, y0, x1, y1 };
}

/** [lo, hi] を、中心を保ったまま size マスに広げる。盤 [0, max] からはみ出す分は反対側へずらす */
function stretch(lo: number, hi: number, size: number, max: number) {
  const len = Math.min(size, max + 1);
  const start = Math.min(Math.max(0, lo - Math.floor((len - (hi - lo + 1)) / 2)), max + 1 - len);
  return [start, start + len - 1] as const;
}

/** マップの見取り図。0=床 2=ブロック 3=アイテム。盤面と同じタイルで描く */
export function MapPreview({ cells: allCells, cool, hot, ghosts, fallback = t("対戦ごとにランダムに作られます"), crop, focus, cropRatio }: Props) {
  if (!allCells) return <div className="mappreview mappreview--none">{fallback}</div>;
  let cells = allCells;
  let ox = 0;
  let oy = 0;
  if (crop !== undefined) {
    const pts: { x: number; y: number }[] = [...(focus ?? []), ...(ghosts ?? [])];
    if (cool) pts.push(cool);
    if (hot) pts.push(hot);
    // 床以外 (ブロック・アイテム) は全部「関係する場所」。迷路の壁が途中で切れないようにする
    allCells.forEach((row, y) => row.forEach((v, x) => (v === 2 || v === 3) && pts.push({ x, y })));
    const { x0, y0, x1, y1 } = cropBox(allCells, pts, crop, cropRatio);
    ox = x0;
    oy = y0;
    cells = allCells.slice(y0, y1 + 1).map((row) => row.slice(x0, x1 + 1));
  }
  const cols = cells[0]?.length ?? 0;
  return (
    <div
      className="mappreview"
      style={{ gridTemplateColumns: `repeat(${cols}, minmax(0, 1fr))`, gridTemplateRows: `repeat(${cells.length}, minmax(0, 1fr))`, aspectRatio: `${cols} / ${cells.length}`, ['--ratio' as string]: cols / cells.length }}
      role="img"
      aria-label={t("マップのプレビュー")}
    >
      {cells.flatMap((row, y) =>
        row.map((v, x) => {
          // 切り抜いたときは、元のマップでの場所に直して調べる
          const ax = x + ox;
          const ay = y + oy;
          const who = cool && cool.x === ax && cool.y === ay ? 'cool' : hot && hot.x === ax && hot.y === ay ? 'hot' : null;
          const kind = who ?? (v === 2 ? 'block' : v === 3 ? 'item' : 'floor');
          const ghost = ghosts?.find((g) => g.x === ax && g.y === ay);
          if (ghost) return <span key={`${x},${y}`} className={`tile tile--floor${(x + y) % 2 ? ' tile--alt' : ''} mappreview__ghost mappreview__ghost--${ghost.kind}`}>?</span>;
          return <span key={`${x},${y}`} className={`tile tile--${kind}${(x + y) % 2 ? ' tile--alt' : ''}`} />;
        }),
      )}
    </div>
  );
}
