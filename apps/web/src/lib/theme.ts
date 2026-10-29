// 画面の明るさ (ライト / ダーク) を、<html data-theme> に反映する。色そのものは styles/tokens.css。
// 「端末に合わせる」では data-theme を付けず、CSS の prefers-color-scheme に任せる。

import { loadSettings, type Theme } from './settings';

/** ブラウザの上の帯 (アドレスバーなど) の色。tokens.css の --c-bg に合わせる */
const BAR = { light: '#f3f4fa', dark: '#101226' } as const;

export function applyTheme(theme: Theme, root: HTMLElement = document.documentElement): void {
  if (theme === 'system') delete root.dataset.theme;
  else root.dataset.theme = theme;
  const dark = theme === 'dark' || (theme === 'system' && typeof matchMedia === 'function' && matchMedia('(prefers-color-scheme: dark)').matches);
  document.querySelector('meta[name="theme-color"]')?.setAttribute('content', dark ? BAR.dark : BAR.light);
}

/** 起動のときに、保存した明るさを反映する (Blockly CHaser とリーグの画面の両方から呼ぶ) */
export function applySavedTheme(): void {
  applyTheme(loadSettings().theme);
}
