// 設定の保存 (localStorage)。保存できない環境 (プライベートモード等) でも動くよう、読み書きは握りつぶす。
// 旧版は言語を cookie "lng"、その他を localStorage に持っていたので、初回だけ旧い値を引き継ぐ。

import type { Lang } from '../blockly/setup';

const KEY = 'blockly-chaser.settings.v1';

export interface Settings {
  lang: Lang;
  /** 自動保存 (実行時に直前のプログラムを覚えておく) */
  autoSave: boolean;
  /** 低速モード (1ステップずつ実行して、動くブロックを目で追う) */
  slowMode: boolean;
  bgm: boolean;
}

const DEFAULTS: Settings = { lang: 'ja', autoSave: true, slowMode: false, bgm: true };

function legacyLang(): Lang | null {
  try {
    const m = document.cookie.match(/(?:^|;\s*)lng=([^;]+)/);
    return m?.[1] === 'ja-k' ? 'ja-k' : m?.[1] === 'ja' ? 'ja' : null;
  } catch {
    return null;
  }
}

export function loadSettings(): Settings {
  try {
    const raw = localStorage.getItem(KEY);
    if (raw) return { ...DEFAULTS, ...JSON.parse(raw) };
  } catch {
    /* 読めなければ既定値 */
  }
  const lang = legacyLang();
  return lang ? { ...DEFAULTS, lang } : { ...DEFAULTS };
}

export function saveSettings(s: Settings): void {
  try {
    localStorage.setItem(KEY, JSON.stringify(s));
  } catch {
    /* 保存できなくても動作は続ける */
  }
}

/** 直前に実行したプログラム (旧版のキー "LastRun" と同じ名前で、旧版の保存もそのまま読める) */
export const LAST_RUN_KEY = 'LastRun';

export function readLastRun(): string | null {
  try {
    return localStorage.getItem(LAST_RUN_KEY);
  } catch {
    return null;
  }
}

export function writeLastRun(text: string): void {
  try {
    localStorage.setItem(LAST_RUN_KEY, text);
  } catch {
    /* 保存できなくても動作は続ける */
  }
}
