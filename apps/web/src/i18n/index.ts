// 画面の文言の言語 (日本語 / にほんご)。
//
// - ソースには「日本語」(漢字まじり) の文をそのまま書き、t('...') で包む。
// - 「にほんご」(ひらがな中心。旧版の ja-k) の文は kana.ts の表に持つ。表にない文は日本語のまま出す。
// - 言語を切り替えたらページを読み込み直す (文言を保存した設定から一度だけ決めるので、画面側は状態を持たなくてよい)。
// - ブロックの文言は blockly.ts (旧版 msg/ja.js, ja-k.js から取り込んだもの)。

import { KANA } from './kana';

export type Lang = 'ja' | 'ja-k';

export const LANG_LABEL: Record<Lang, string> = { ja: '日本語', 'ja-k': 'にほんご' };

const SETTINGS_KEY = 'blockly-chaser.settings.v1';

/** 保存された設定 (なければ旧版の cookie "lng") から言語を決める */
export function detectLang(): Lang {
  try {
    const raw = localStorage.getItem(SETTINGS_KEY);
    if (raw) {
      const lang = (JSON.parse(raw) as { lang?: string }).lang;
      if (lang === 'ja' || lang === 'ja-k') return lang;
    }
  } catch {
    /* 読めなければ次へ */
  }
  try {
    const m = document.cookie.match(/(?:^|;\s*)lng=([^;]+)/);
    if (m?.[1] === 'ja-k') return 'ja-k';
  } catch {
    /* 既定値 */
  }
  return 'ja';
}

let current: Lang = detectLang();

export function currentLang(): Lang {
  return current;
}

/** テスト用: 言語を差し替える */
export function setLangForTest(lang: Lang): void {
  current = lang;
}

/** 日本語の文を、いまの言語の文にする */
export function t(ja: string): string {
  return current === 'ja-k' ? (KANA[ja] ?? ja) : ja;
}

/** 数や名前が混ざる文用: t('残り {n} ターン', { n: 3 }) */
export function tf(ja: string, vars: Record<string, string | number> = {}): string {
  return t(ja).replace(/\{(\w+)\}/g, (_, k: string) => String(vars[k] ?? ''));
}

/** 言語を切り替える。設定に保存して、ページを読み込み直す */
export function changeLang(lang: Lang): void {
  if (lang === current) return;
  try {
    const raw = localStorage.getItem(SETTINGS_KEY);
    const old = raw ? (JSON.parse(raw) as Record<string, unknown>) : {};
    localStorage.setItem(SETTINGS_KEY, JSON.stringify({ ...old, lang }));
  } catch {
    /* 保存できなくても、この回だけは切り替える */
    current = lang;
  }
  location.reload();
}
