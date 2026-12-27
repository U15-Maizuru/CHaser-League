// 表示用の小さな関数。

import type { Language, MyEntry } from './api';
import { t } from './i18n';

// 決着の理由 (審判の reason)。言語は読み込んだときに決まる (切り替えると読み込み直す) ので、ここで訳しておく
const REASON: Record<string, string> = {
  score: t('スコア'),
  attack: t('アタック'),
  // どちらがしたかは書かない (勝った側の名前と並べて出すので、Blockly CHaser と同じく出来事の名前にする)
  block: t('ブロック衝突'),
  trapped: t('ブロック閉じ込め'),
  violation: t('反則'),
  timeout: t('時間切れ'),
  crash: t('プログラムの停止'),
};

export function reasonText(reason: string): string {
  return REASON[reason] ?? reason;
}

export function languageText(language: Language | null): string {
  return language === 'python' ? 'Python' : language === 'javascript' ? t('ブロック') : '-';
}

export function statusText(e: Pick<MyEntry, 'status' | 'candidate' | 'benched'>): string {
  if (e.status === 'retired') return e.candidate ? t('終わった控え') : t('入れ替え済み');
  return e.status === 'active' && !e.benched ? t('参加中') : t('お休み中');
}

export function dateTime(ms: number): string {
  const d = new Date(ms);
  const p = (n: number) => String(n).padStart(2, '0');
  return `${d.getMonth() + 1}/${d.getDate()} ${p(d.getHours())}:${p(d.getMinutes())}`;
}

/** この不確かさ (RD) より大きいうちは、レーティングに「(仮)」を付ける。リーグが落ち着いたとみなす値 (順位表の人は 50、控えなどは 80) より大きめ */
const PROVISIONAL_RD = 100;

/** レーティング。試合が少なくて、まだ当てにならないうちは「(仮)」を付ける */
export function ratingText(rating: number, rd: number): string {
  return rd > PROVISIONAL_RD ? `${Math.round(rating)} ${t('(仮)')}` : String(Math.round(rating));
}
