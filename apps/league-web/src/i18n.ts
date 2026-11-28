// リーグの画面の文言。Blockly CHaser と同じしくみ (日本語の文をそのまま書いて t() で包み、にほんご版は表に持つ)。
// 言語の設定は Blockly CHaser と共通 (同じ保存先) なので、Blockly CHaser の設定画面で切り替えると、こちらも切り替わる。
// Blockly CHaser の部品 (盤面など) の文言は、Blockly CHaser の表 (apps/web/src/i18n/kana.ts) で訳される。

import { currentLang } from '@blockly-chaser-web/i18n';
import { KANA } from './kana';

export { currentLang } from '@blockly-chaser-web/i18n';

export function t(ja: string): string {
  return currentLang() === 'ja-k' ? (KANA[ja] ?? ja) : ja;
}

export function tf(ja: string, vars: Record<string, string | number> = {}): string {
  return t(ja).replace(/\{(\w+)\}/g, (_, k: string) => String(vars[k] ?? ''));
}
