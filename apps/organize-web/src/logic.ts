// 画面の小さな決まり (React に依存しない。logic.test.ts で確かめる)。

import { NICKNAME_SCOPE_TEXT, PERSON_CODE_STATUS_TEXT, RANKING_SCOPE_TEXT, csvField, expiryText, jstDate, nicknameCovers, rankingCovers, type GroupVisibility } from '@league/invite/client';
import type { OrganizerGroupView, OrganizerPersonView } from './api';

export { expiryText, jstDate };

/** 発行の一覧の入力 (1 行 1 人) を、名前の一覧にする。空の行は飛ばす */
export function parseLabels(text: string): string[] {
  return text
    .split(/\r?\n/)
    .map((s) => s.trim())
    .filter((s) => s !== '');
}

/** 講座の一覧の並べ方: 対応が要る講座 (名前の申請がある) を先に、あとは新しい順 */
export function sortGroups<T extends Pick<OrganizerGroupView, 'nameRequests' | 'createdAt'>>(groups: readonly T[]): T[] {
  return [...groups].sort((a, b) => Number(b.nameRequests > 0) - Number(a.nameRequests > 0) || b.createdAt - a.createdAt);
}

/** 参加コードの状態 (言葉は @league/invite の texts.ts で決める) */
export const STATUS_TEXT = PERSON_CODE_STATUS_TEXT;

/** ログインを残す長さ */
export function loginKeepText(v: 'browser' | number | null): string {
  if (v === null) return '決めない';
  return v === 'browser' ? 'ブラウザを閉じるまで' : `${v} 日`;
}

/** 発行したコードの CSV (Excel で文字化けしないよう、先頭に BOM) */
export function codesCsv(rows: { serial: number; nickname: string; code: string; expiresAt: number | null }[]): string {
  const lines = ['通し番号,ニックネーム,参加コード,期限', ...rows.map((r) => [String(r.serial), csvField(r.nickname), r.code, expiryText(r.expiresAt)].join(','))];
  return `\uFEFF${lines.join('\r\n')}\r\n`;
}

/** 最後にログインした日 */
export function lastLoginText(ms: number | null): string {
  return ms === null ? 'なし' : jstDate(ms + 1);
}

/** 主催者の画面が、ほかのページから開かれたか (計画 6.2: 開いた側に読まれないよう、ログインさせない) */
export function openedByOtherPage(w: { opener: unknown }): boolean {
  return w.opener !== null && w.opener !== undefined;
}

/** 有効日数の入力 (空・0 は期限なし) */
export function parseDays(text: string): number | null | 'bad' {
  const t = text.trim();
  if (t === '') return null;
  if (!/^\d{1,4}$/.test(t)) return 'bad';
  const n = Number(t);
  return n === 0 ? null : n;
}

/**
 * 設定を変えると何が起きるか (保存の前に出す一言)。いまの一覧で、範囲が狭まる人を数える。
 * 広げたときと最初の値を変えたときは、本人の選んだものによるので、人数は出さない
 */
export function settingsImpact(
  people: readonly Pick<OrganizerPersonView, 'status' | 'rankingScope' | 'nicknameScope'>[],
  before: { showRanking: boolean; visibility: GroupVisibility },
  after: { showRanking: boolean; visibility: GroupVisibility },
): string[] {
  const live = people.filter((p) => p.status !== 'revoked');
  const out: string[] = [];
  const rMax = after.visibility.rankingMax;
  if (rMax !== undefined && rMax !== before.visibility.rankingMax) {
    const n = live.filter((p) => !rankingCovers(rMax, p.rankingScope)).length;
    if (n > 0) out.push(rMax === 'none' ? `順位表から、${n} 人が見えなくなります。` : `${n} 人の順位表にのせる範囲が、「${RANKING_SCOPE_TEXT[rMax]}」までに狭まります。`);
  }
  const nMax = after.visibility.nicknameMax;
  if (nMax !== undefined && nMax !== before.visibility.nicknameMax) {
    const n = live.filter((p) => !nicknameCovers(nMax, p.nicknameScope)).length;
    if (n > 0) out.push(`${n} 人のニックネームを見せる人が、「${NICKNAME_SCOPE_TEXT[nMax]}」までに狭まります。`);
  }
  if (before.showRanking && !after.showRanking) out.push('参加者の画面に、講座の中の順位が出なくなります。');
  return out;
}
