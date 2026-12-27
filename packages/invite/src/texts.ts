// 管理の画面 (管理アプリ・スマホ)・主催者の画面・サービス・コマンドで共通に使う、状態や理由の言葉。Node に依存しない
// (同じものを場所ごとに書くと、言い回しがずれていくので、ここだけで決める)

import type { FlagLevel, IssuedStatus, MatchesView, OrganizerAdminView, OrganizerPersonView, ParticipantView } from './client-types.ts';
import type { ReviewCause } from './review.ts';

/** 許可待ちになったわけ */
export const REVIEW_CAUSE_TEXT: Record<ReviewCause, string> = {
  join: '一般参加',
  warning: '強い警告で、試合を止めた',
  manual: '管理者が許可を取り消した',
};

/** プログラムに付いた印の重さ */
export const FLAG_LEVEL_TEXT: Record<FlagLevel, string> = { error: 'エラー', warning: '警告' };

/** 参加コードの状態 */
export const CODE_STATUS_TEXT: Record<IssuedStatus, string> = { active: '有効', revoked: '失効', expired: '期限切れ' };

/** 主催者の表の、参加コードの状態 (参加コードの状態に、主催者が止めた「停止中」を足したもの) */
export const PERSON_CODE_STATUS_TEXT: Record<OrganizerPersonView['status'], string> = { ...CODE_STATUS_TEXT, stopped: '停止中' };

/** 参加者のいちばん新しい代表の状態 (管理アプリは、わけを括弧で足す) */
export const PARTICIPANT_STATUS_TEXT: Record<ParticipantView['status'], string> = { active: '対戦中', suspended: '停止中', retired: '対戦終了' };

/** エントリーしていない人の、対戦の状態 */
export const NO_ENTRY_TEXT = '未エントリー';

/**
 * 主催者の表の、対戦の状態。本人のマイページ (apps/league-web の statusText・ReviewNote) と
 * 同じ状態を、表に合う短い書き言葉で言う (子ども向けの文は、表には長く、話し言葉なので)
 */
export const PLAY_TEXT = {
  none: NO_ENTRY_TEXT,
  active: PARTICIPANT_STATUS_TEXT.active,
  resting: '休止中',
  reviewStopped: '確認待ち (対戦を停止中)',
  reviewAnchors: '確認待ち (組み込みの AI とだけ対戦)',
} as const;

/** 主催者の状態 */
export const ORGANIZER_STATE_TEXT: Record<OrganizerAdminView['state'], string> = {
  active: '有効',
  unregistered: '未登録',
  stopped: '停止中',
  expired: '資格の期限切れ',
  held: '停止中 (データを戻したため)',
};

/** 参加者のプログラムの言語 (javascript は、ブロックから作ったもの) */
export const ENTRY_LANGUAGE_TEXT: Record<string, string> = { python: 'Python', javascript: 'Blockly' };

/** 参加者のプログラムの言語の表示。まだエントリーしていない (null) ときは「—」、知らない言語はそのまま */
export function entryLanguageText(language: string | null): string {
  return language === null ? '—' : (ENTRY_LANGUAGE_TEXT[language] ?? language);
}

/** 待ち時間の文 (「6 時間」「2 日」) */
export function waitText(ms: number): string {
  const h = Math.floor(ms / 3_600_000);
  return h < 1 ? '1 時間未満' : h < 48 ? `${h} 時間` : `${Math.floor(h / 24)} 日`;
}

/** 残りの試合の文 (管理アプリとスマホのホーム)。value は短い見出し、sub はくわしいこと */
export function matchesText(m: MatchesView): { value: string; sub: string } {
  switch (m.state) {
    case 'ranking':
      return m.waiting > 0
        ? { value: `あと ${m.waiting} 件`, sub: `新しいプログラムが試合を待っています (いちばん長い人で ${waitText(m.longestWaitMs ?? 0)})` }
        : { value: 'AI の試合だけ', sub: '新しいプログラムの試合は終わりました' };
    case 'candidates':
      return { value: '控えの試合だけ', sub: `順位の試合は終わりました (控えはあと ${m.candidates} 件)` };
    case 'capped':
      return { value: '今日の分は終わり', sub: `残り ${m.waiting + m.candidates} 件は、明日以降に行います` };
    case 'done':
      return { value: 'なし', sub: '必要な試合は終わりました' };
  }
}
