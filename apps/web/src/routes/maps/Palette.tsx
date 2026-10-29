import type { Symmetry } from '@blockly-chaser/engine';
import type { Brush, Material } from './MapCanvas';
import { PixelIcon, type PixelIconName } from '../../components/PixelIcon';
import { t } from '../../i18n';

const MATERIALS: { id: Material; label: string }[] = [
  { id: 'floor', label: t("床") },
  { id: 'block', label: 'ブロック' },
  { id: 'item', label: 'アイテム' },
  { id: 'cool', label: 'COOL' },
  { id: 'hot', label: 'HOT' },
];

const BRUSHES: { id: Brush; icon: PixelIconName; label: string }[] = [
  { id: 'pen', icon: 'pen', label: 'ペン' },
  { id: 'line', icon: 'line', label: t("直線") },
  { id: 'rect', icon: 'rect', label: t("四角") },
  { id: 'fill', icon: 'fill', label: t("塗りつぶし") },
  { id: 'hand', icon: 'hand', label: t("動かす") },
];

const SYMMETRIES: { id: Symmetry; icon: PixelIconName; label: string }[] = [
  { id: 'none', icon: 'none', label: t("通常") },
  { id: 'mirror', icon: 'mirror', label: 'ミラー' },
  { id: 'rotate', icon: 'rotate', label: t("回転対称") },
];

interface Props {
  material: Material;
  brush: Brush;
  symmetry: Symmetry;
  /** 拡大していないとき、手のひら (動かす) は意味がないので無効にする */
  canPan: boolean;
  onMaterial(m: Material): void;
  onBrush(b: Brush): void;
  onSymmetry(s: Symmetry): void;
}

const tileClass = (m: Material): string => `tile tile--${m === 'floor' ? 'floor' : m}`;

/** 道具のパレット。「何を置くか」「どうやって置くか」「対称にするか」の3つを選ぶ */
export function Palette({ material, brush, symmetry, canPan, onMaterial, onBrush, onSymmetry }: Props) {
  // COOL / HOT は1マスずつ置くので、図形の道具は使えない
  const single = material === 'cool' || material === 'hot';
  return (
    <div className="palette">
      <div className="palette__group" role="radiogroup" aria-label={t("置くもの")}>
        {MATERIALS.map((m) => (
          <button key={m.id} role="radio" aria-checked={material === m.id} className={`pbtn${material === m.id ? ' pbtn--on' : ''}`} onClick={() => onMaterial(m.id)}>
            <span className={`pbtn__tile ${tileClass(m.id)}`} aria-hidden="true" />
            <span className="pbtn__label">{m.label}</span>
          </button>
        ))}
      </div>
      <div className="palette__group" role="radiogroup" aria-label={t("どうやって置く")}>
        {BRUSHES.map((b) => {
          const disabled = (b.id === 'hand' && !canPan) || (single && (b.id === 'line' || b.id === 'rect' || b.id === 'fill'));
          return (
            <button key={b.id} role="radio" aria-checked={brush === b.id} disabled={disabled} className={`pbtn${brush === b.id ? ' pbtn--on' : ''}`} onClick={() => onBrush(b.id)} title={disabled && b.id === 'hand' ? t("大きくすると使えます") : undefined}>
              <PixelIcon name={b.icon} className="pbtn__icon" />
              <span className="pbtn__label">{b.label}</span>
            </button>
          );
        })}
      </div>
      <div className="palette__group" role="radiogroup" aria-label={t("対称")}>
        {SYMMETRIES.map((s) => (
          <button key={s.id} role="radio" aria-checked={symmetry === s.id} className={`pbtn${symmetry === s.id ? ' pbtn--on' : ''}`} onClick={() => onSymmetry(s.id)}>
            <PixelIcon name={s.icon} className="pbtn__icon" />
            <span className="pbtn__label">{s.label}</span>
          </button>
        ))}
      </div>
    </div>
  );
}
