import { useEffect, useState, type ReactNode } from 'react';

export interface BackupSettingsValue {
  hours: number;
  keep: number;
  autoRestore: boolean;
}

/** 自動で取るバックアップの設定 (取る間隔・残す個数・空なら自動で戻す)。A (保守プログラム) と B (この PC) で共通の形 */
export function BackupSettingsForm({ value, note, onSave }: { value: BackupSettingsValue | null; note?: ReactNode; onSave: (v: BackupSettingsValue) => Promise<void> }) {
  const [hours, setHours] = useState('6');
  const [keep, setKeep] = useState('30');
  const [auto, setAuto] = useState(true);
  useEffect(() => {
    if (!value) return;
    setHours(String(value.hours));
    setKeep(String(value.keep));
    setAuto(value.autoRestore);
  }, [value?.hours, value?.keep, value?.autoRestore]);

  return (
    <>
      {note}
      <div className="row">
        <label className="field field--short">
          <span>取る間隔 (時間)</span>
          <input className="input" type="number" min={0} max={168} value={hours} onChange={(e) => setHours(e.target.value)} />
        </label>
        <label className="field field--short">
          <span>残す個数</span>
          <input className="input" type="number" min={1} max={200} value={keep} onChange={(e) => setKeep(e.target.value)} />
        </label>
      </div>
      <label className="check">
        <input type="checkbox" checked={auto} onChange={(e) => setAuto(e.target.checked)} /> サーバーのデータが空になっていたら、最新のバックアップから自動で戻す
      </label>
      <p className="muted small note">間隔を 0 にすると、自動では取りません。「空」は、サーバーのディスクが消えて、新しく始まったときです。</p>
      <button type="button" className="btn btn--primary" onClick={() => void onSave({ hours: Number(hours), keep: Number(keep), autoRestore: auto })}>
        設定を保存
      </button>
    </>
  );
}
