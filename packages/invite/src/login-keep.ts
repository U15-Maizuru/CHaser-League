// ログインを覚えておく長さ。Node に依存しない (管理アプリの画面からも使う)。

/**
 * ログインを覚えておく長さ。'browser' はブラウザを閉じるまで (共用のパソコン向け。サーバーでも、上限の 12 時間で切る)、
 * 数は日数。決めていなければ、サーバーの既定 (7 日)
 */
export type LoginKeep = 'browser' | number;

/** 日数の上限 (これより長くは、覚えておけない) */
export const LOGIN_KEEP_DAYS_MAX = 30;

export function isLoginKeep(v: unknown): v is LoginKeep {
  return v === 'browser' || (typeof v === 'number' && Number.isInteger(v) && v >= 1 && v <= LOGIN_KEEP_DAYS_MAX);
}
