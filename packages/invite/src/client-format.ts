// CLI で使う、日時の表示と CSV。fetch にも node: の部品にも頼らないので、ブラウザでも動く。

import type { IssuedEntry, RankingRowView, RankingView } from './client-types.ts';

/** ユーザーの識別子 (コード1つにつき1ユーザー)。通し番号から決まる (u0m5ul のような形) */
export function userIdOfSerial(serial: number): string {
  return `u${serial.toString(36).padStart(5, '0')}`;
}

/** ユーザーの識別子から、通し番号を戻す。形が違えば null */
export function serialOfUserId(userId: string): number | null {
  if (!/^u[0-9a-z]{5,}$/.test(userId)) return null;
  const n = parseInt(userId.slice(1), 36);
  return Number.isSafeInteger(n) && userIdOfSerial(n) === userId ? n : null;
}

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

/** 順位表を、CSV (Excel 用の BOM つき) にする。順位のついた人、暫定の人、組み込みの AI の順 */
export function rankingToCsv(r: RankingView): string {
  // グループで絞った順位表 (行に全体の順位がある) は、全体の順位の列を足す
  const grouped = [...r.ranked, ...r.provisional].some((x) => x.overallRank !== undefined);
  const header = ['順位', ...(grouped ? ['全体の順位'] : []), '名前', 'レーティング', '試合', '勝ち', '引き分け', '負け'];
  const overall = (x: RankingRowView): string[] => (grouped ? [x.overallRank ? String(x.overallRank) : ''] : []);
  const row = (rank: string, x: RankingRowView): string =>
    [rank, ...overall(x), x.name, String(Math.round(x.rating)), String(x.games), String(x.wins), String(x.draws), String(x.losses)].map(csvField).join(',');
  const lines = [header.map(csvField).join(','), ...r.ranked.map((x) => row(String(x.rank), x)), ...r.provisional.map((x) => row('(暫定)', x)), ...r.anchors.map((x) => row('(AI)', x))];
  return '﻿' + lines.join('\r\n') + '\r\n';
}
