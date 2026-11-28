// CLI で使う、日時の表示と CSV。fetch にも node: の部品にも頼らないので、ブラウザでも動く。

import type { IssuedEntry } from './client-types.ts';

/** 日本時間の日付 (YYYY-MM-DD) */
export function jstDate(ms: number): string {
  return new Date(ms + 9 * 3_600_000).toISOString().slice(0, 10);
}

/** 日本時間の日時 (YYYY-MM-DD HH:mm) */
export function jstDateTime(ms: number): string {
  return new Date(ms + 9 * 3_600_000).toISOString().replace('T', ' ').slice(0, 16);
}

/** 有効期限の表示。expiresAt は「この時刻になると使えなくなる」ので、その1ms 前の日付 (= 最後に使える日) を出す */
export function expiryText(expiresAt: number | null): string {
  return expiresAt === null ? '期限なし' : jstDate(expiresAt - 1);
}

export function csvField(value: string): string {
  return /[",\r\n]/.test(value) ? `"${value.replace(/"/g, '""')}"` : value;
}

/** 発行したコードの一覧を CSV にする。先頭に BOM をつける (Excel で文字化けしない) */
export function entriesToCsv(entries: IssuedEntry[]): string {
  const rows = ['nickname,code,expires', ...entries.map((e) => [csvField(e.nickname), e.code, expiryText(e.expiresAt)].join(','))];
  return '﻿' + rows.join('\r\n') + '\r\n';
}
