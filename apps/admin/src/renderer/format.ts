import { CANDIDATES_MAX } from '@league/invite/client';

export { expiryText } from '@league/invite/client';

/** 発行したコード・カードを見せるときの注意 (発行の結果と、参加者の一覧の印刷で同じ文にする) */
export const CODE_SECRET_NOTE = 'コードは本人にだけ伝えてください (知っている人は、そのユーザーとして参加できます)。';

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

/** 代表の候補の数の選択肢 (値は、select の value。'' は「決めない」) */
export const CANDIDATE_OPTIONS: readonly { value: string; label: string }[] = [
  { value: '', label: '決めない (候補なし)' },
  { value: '0', label: '候補なし' },
  ...Array.from({ length: CANDIDATES_MAX }, (_, i) => ({ value: String(i + 1), label: `${i + 1} つまで` })),
];

/** select の値 → 候補の数 ('' は null = 決めない) */
export function candidatesOfValue(v: string): number | null {
  return v === '' ? null : Number(v);
}

/** 候補の数 → select の値 */
export function candidatesValue(n: number | undefined): string {
  return n === undefined ? '' : String(n);
}

/** 候補の数の表示 */
export function candidatesText(n: number): string {
  return n === 0 ? '候補なし' : `候補 ${n} つまで`;
}

/** 残す長さの表示。undefined は、決めていない (グループ → サーバーの既定に従う) */
export function loginKeepText(k: 'browser' | number | undefined, fallback = '決めない (サーバーの既定)'): string {
  if (k === undefined) return fallback;
  return k === 'browser' ? 'ブラウザを閉じるまで' : `${k} 日`;
}
