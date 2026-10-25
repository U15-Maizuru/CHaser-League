// プレイヤー名 (対戦・観戦画面に表示される表示名) のフィルタリング (旧版 tool/name_filter.js の移植)。
// 全プレイヤーに公開される値のため、クライアントから届いた生の文字列は必ずこの関数を通してから使う。

import { normalizeForMatch } from '@blockly-chaser/protocol/name';
import ngWords from '../ng_words.json' with { type: 'json' };

export const NAME_MAX_LENGTH = 32;
/** NGワードに引っかかった場合の代替表示名 */
export const FALLBACK_NAME = 'プレイヤー';

const stripControlChars = (v: string): string => v.replace(/[\x00-\x1F\x7F]/g, '');

/** クライアントから届いたプレイヤー名を検証し、表示に使ってよい文字列を返す */
export function filterPlayerName(name: unknown): string {
  if (typeof name !== 'string') return FALLBACK_NAME;
  const stripped = stripControlChars(name).trim();
  if (stripped.length < 1) return FALLBACK_NAME;
  const normalized = normalizeForMatch(stripped);
  if ((ngWords as string[]).some((w) => normalized.includes(w))) return FALLBACK_NAME;
  return stripped.length > NAME_MAX_LENGTH ? stripped.slice(0, NAME_MAX_LENGTH) : stripped;
}
