import { useMemo, useState } from 'react';
import { analyzeMap, MAP_SIZE_MAX, MAP_SIZE_MIN, randomEditorMap, TURN_MAX, TURN_MIN, type EditorMap } from '@blockly-chaser/engine';
import { t, tf } from '../../i18n';

interface Props {
  map: EditorMap;
  name: string;
  onName(name: string): void;
  onTurns(turns: number): void;
  /** 大きさを変える、ランダムに作る、などで、マップを入れ替える */
  onReplace(map: EditorMap): void;
  onResize(width: number, height: number): void;
  onLoadFile(file: File | undefined): void;
  onDownload(): void;
  onClear(): void;
}

const clampInt = (v: string, lo: number, hi: number, fallback: number): number => {
  const n = parseInt(v, 10);
  return Number.isNaN(n) ? fallback : Math.max(lo, Math.min(hi, n));
};

/** マップの設定、チェックの結果、ランダム生成、ファイル。画面の右 (狭い画面ではシート) に出す */
export function Inspector({ map, name, onName, onTurns, onReplace, onResize, onLoadFile, onDownload, onClear }: Props) {
  const [size, setSize] = useState({ w: String(map.width), h: String(map.height) });
  const [counts, setCounts] = useState({ blocks: '20', items: '35' });
  const report = useMemo(() => analyzeMap(map), [map]);

  // 大きさが、元に戻す・読み込みなどで外から変わったら、入力欄も合わせる
  const [seen, setSeen] = useState({ w: map.width, h: map.height });
  if (seen.w !== map.width || seen.h !== map.height) {
    setSeen({ w: map.width, h: map.height });
    setSize({ w: String(map.width), h: String(map.height) });
  }

  return (
    <div className="inspector">
      <section className="inspector__sec">
        <h2 className="inspector__h">{t("マップの設定")}</h2>
        <label className="field">
          {t("マップの名前")}
          <input className="input" value={name} maxLength={30} onChange={(e) => onName(e.target.value)} placeholder="マイマップ" />
        </label>
        <div className="field-row">
          <label className="field">
            ターン
            <input className="input" type="number" min={TURN_MIN} max={TURN_MAX} value={map.turns} onChange={(e) => onTurns(clampInt(e.target.value, TURN_MIN, TURN_MAX, map.turns))} />
          </label>
          <label className="field">
            {t("横")}
            <input className="input" type="number" min={MAP_SIZE_MIN} max={MAP_SIZE_MAX} value={size.w} onChange={(e) => setSize({ ...size, w: e.target.value })} />
          </label>
          <label className="field">
            {t("縦")}
            <input className="input" type="number" min={MAP_SIZE_MIN} max={MAP_SIZE_MAX} value={size.h} onChange={(e) => setSize({ ...size, h: e.target.value })} />
          </label>
        </div>
        <button
          className="btn"
          onClick={() => onResize(clampInt(size.w, MAP_SIZE_MIN, MAP_SIZE_MAX, map.width), clampInt(size.h, MAP_SIZE_MIN, MAP_SIZE_MAX, map.height))}
        >
          {t("大きさを変える")}
        </button>
      </section>

      <section className="inspector__sec">
        <h2 className="inspector__h">チェック</h2>
        <p className="inspector__counts">
          <span>
            <span className="tile tile--item inspector__chip" aria-hidden="true" /> アイテム <b>{report.items}</b>
          </span>
          <span>
            <span className="tile tile--block inspector__chip" aria-hidden="true" /> ブロック <b>{report.blocks}</b>
          </span>
        </p>
        {report.issues.length === 0 ? (
          <p className="inspector__ok">{t("✓ 問題はありません")}</p>
        ) : (
          <ul className="inspector__issues" aria-label={t("気をつけること")}>
            {report.issues.map((i) => (
              <li key={tf(i.message, i.vars)} className={`issue issue--${i.level}`}>
                {i.level === 'warn' ? '⚠ ' : 'ℹ '}
                {i.message}
              </li>
            ))}
          </ul>
        )}
      </section>

      <section className="inspector__sec">
        <h2 className="inspector__h">{t("ランダムに作る")}</h2>
        <div className="field-row">
          <label className="field">
            ブロック
            <input className="input" type="number" min={0} max={400} value={counts.blocks} onChange={(e) => setCounts({ ...counts, blocks: e.target.value })} />
          </label>
          <label className="field">
            アイテム
            <input className="input" type="number" min={0} max={400} value={counts.items} onChange={(e) => setCounts({ ...counts, items: e.target.value })} />
          </label>
        </div>
        <button
          className="btn"
          onClick={() =>
            onReplace(
              randomEditorMap({ width: map.width, height: map.height, turns: map.turns, blocks: clampInt(counts.blocks, 0, 400, 20), items: clampInt(counts.items, 0, 400, 35), symmetric: true }),
            )
          }
        >
          {t("🎲 ランダムに作る")}
        </button>
      </section>

      <section className="inspector__sec">
        <h2 className="inspector__h">ファイル</h2>
        <div className="field-row">
          <label className="btn">
            {t("📂 読み込む")}
            <input type="file" accept=".json" hidden onChange={(e) => { onLoadFile(e.target.files?.[0]); e.target.value = ''; }} />
          </label>
          <button className="btn" onClick={onDownload}>
            ⬇ ダウンロード
          </button>
          <button className="btn" onClick={onClear}>
            {t("全部消す")}
          </button>
        </div>
      </section>
    </div>
  );
}
