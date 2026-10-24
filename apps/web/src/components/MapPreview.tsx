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
}

/** マップの見取り図。0=床 2=ブロック 3=アイテム。盤面と同じタイルで描く */
export function MapPreview({ cells, cool, hot, ghosts, fallback = t("対戦ごとにランダムに作られます") }: Props) {
  if (!cells) return <div className="mappreview mappreview--none">{fallback}</div>;
  const cols = cells[0]?.length ?? 0;
  return (
    <div
      className="mappreview"
      style={{ gridTemplateColumns: `repeat(${cols}, minmax(0, 1fr))`, gridTemplateRows: `repeat(${cells.length}, minmax(0, 1fr))`, aspectRatio: `${cols} / ${cells.length}` }}
      role="img"
      aria-label={t("マップのプレビュー")}
    >
      {cells.flatMap((row, y) =>
        row.map((v, x) => {
          const who = cool && cool.x === x && cool.y === y ? 'cool' : hot && hot.x === x && hot.y === y ? 'hot' : null;
          const kind = who ?? (v === 2 ? 'block' : v === 3 ? 'item' : 'floor');
          const ghost = ghosts?.find((g) => g.x === x && g.y === y);
          if (ghost) return <span key={`${x},${y}`} className={`tile tile--floor${(x + y) % 2 ? ' tile--alt' : ''} mappreview__ghost mappreview__ghost--${ghost.kind}`}>?</span>;
          return <span key={`${x},${y}`} className={`tile tile--${kind}${(x + y) % 2 ? ' tile--alt' : ''}`} />;
        }),
      )}
    </div>
  );
}
