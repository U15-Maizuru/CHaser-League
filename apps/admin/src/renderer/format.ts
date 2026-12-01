export { expiryText } from '@league/invite/client';

/** 日時 (この PC の時刻で) */
export function dateTime(ms: number): string {
  return new Date(ms).toLocaleString('ja-JP', { year: 'numeric', month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' });
}

export function bytesText(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  if (bytes < 1024 ** 3) return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
  return `${(bytes / 1024 ** 3).toFixed(2)} GB`;
}

/** ログインを残す長さの選択肢 (値は、select の value。'' は「決めない」) */
export const LOGIN_KEEP_OPTIONS: readonly { value: string; label: string }[] = [
  { value: '', label: '決めない (サーバーの既定)' },
  { value: 'browser', label: 'ブラウザを閉じるまで (共用のパソコン向け)' },
  { value: '1', label: '1 日' },
  { value: '3', label: '3 日' },
  { value: '7', label: '7 日' },
  { value: '30', label: '30 日' },
];

/** select の値 → 残す長さ ('' は undefined) */
export function loginKeepOfValue(v: string): 'browser' | number | undefined {
  if (v === '') return undefined;
  return v === 'browser' ? 'browser' : Number(v);
}

/** 残す長さ → select の値 */
export function loginKeepValue(k: 'browser' | number | undefined): string {
  return k === undefined ? '' : String(k);
}

/** 残す長さの表示。undefined は、決めていない (グループ → サーバーの既定に従う) */
export function loginKeepText(k: 'browser' | number | undefined, fallback = '決めない (サーバーの既定)'): string {
  if (k === undefined) return fallback;
  return k === 'browser' ? 'ブラウザを閉じるまで' : `${k} 日`;
}
