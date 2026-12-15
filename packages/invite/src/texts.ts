// 管理の画面 (管理アプリ・スマホ) とコマンドで共通に使う、状態や理由の言葉。Node に依存しない
// (同じものを場所ごとに書くと、言い回しがずれていくので、ここだけで決める)

import type { FlagLevel, IssuedStatus } from './client-types.ts';
import type { ReviewCause } from './review.ts';

/** 許可待ちになったわけ */
export const REVIEW_CAUSE_TEXT: Record<ReviewCause, string> = {
  join: '一般参加',
  warning: '強い警告で、試合を止めた',
  manual: '運営の人が許可を取り消した',
};

/** プログラムに付いた印の重さ */
export const FLAG_LEVEL_TEXT: Record<FlagLevel, string> = { error: 'エラー', warning: '警告' };

/** 参加コードの状態 */
export const CODE_STATUS_TEXT: Record<IssuedStatus, string> = { active: '有効', revoked: '失効済み', expired: '期限切れ' };

/** 参加者のプログラムの言語 (javascript は、ブロックから作ったもの) */
export const ENTRY_LANGUAGE_TEXT: Record<string, string> = { python: 'Python', javascript: 'Blockly' };

/** 参加者のプログラムの言語の表示。まだエントリーしていない (null) ときは「—」、知らない言語はそのまま */
export function entryLanguageText(language: string | null): string {
  return language === null ? '—' : (ENTRY_LANGUAGE_TEXT[language] ?? language);
}
