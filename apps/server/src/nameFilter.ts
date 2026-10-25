// プレイヤー名 (対戦・観戦画面に表示される表示名) のフィルタリング (旧版 tool/name_filter.js の移植)。
// 全プレイヤーに公開される値のため、クライアントから届いた生の文字列は必ずこの関数を通してから使う。

import ngWords from '../ng_words.json' with { type: 'json' };

export const NAME_MAX_LENGTH = 32;
/** NGワードに引っかかった場合の代替表示名 */
export const FALLBACK_NAME = 'プレイヤー';

const HALFWIDTH_KATAKANA: Record<string, string> = {
  ｦ: 'ヲ', ｧ: 'ァ', ｨ: 'ィ', ｩ: 'ゥ', ｪ: 'ェ', ｫ: 'ォ', ｬ: 'ャ', ｭ: 'ュ', ｮ: 'ョ', ｯ: 'ッ', ｰ: 'ー',
  ｱ: 'ア', ｲ: 'イ', ｳ: 'ウ', ｴ: 'エ', ｵ: 'オ', ｶ: 'カ', ｷ: 'キ', ｸ: 'ク', ｹ: 'ケ', ｺ: 'コ',
  ｻ: 'サ', ｼ: 'シ', ｽ: 'ス', ｾ: 'セ', ｿ: 'ソ', ﾀ: 'タ', ﾁ: 'チ', ﾂ: 'ツ', ﾃ: 'テ', ﾄ: 'ト',
  ﾅ: 'ナ', ﾆ: 'ニ', ﾇ: 'ヌ', ﾈ: 'ネ', ﾉ: 'ノ', ﾊ: 'ハ', ﾋ: 'ヒ', ﾌ: 'フ', ﾍ: 'ヘ', ﾎ: 'ホ',
  ﾏ: 'マ', ﾐ: 'ミ', ﾑ: 'ム', ﾒ: 'メ', ﾓ: 'モ', ﾔ: 'ヤ', ﾕ: 'ユ', ﾖ: 'ヨ',
  ﾗ: 'ラ', ﾘ: 'リ', ﾙ: 'ル', ﾚ: 'レ', ﾛ: 'ロ', ﾜ: 'ワ', ﾝ: 'ン',
};

const stripControlChars = (v: string): string => v.replace(/[\x00-\x1F\x7F]/g, '');

/** NGワード検査・比較用に正規化する。表示名そのものの変形ではなく判定専用 */
function normalizeForMatch(value: string): string {
  return (
    value
      // 全角英数記号 -> 半角
      .replace(/[！-～]/g, (ch) => String.fromCharCode(ch.charCodeAt(0) - 0xfee0))
      // 半角カタカナ -> 全角カタカナ
      .replace(/[ｦ-ﾝ]/g, (ch) => HALFWIDTH_KATAKANA[ch] ?? ch)
      // カタカナ -> ひらがな
      .replace(/[ァ-ヶ]/g, (ch) => String.fromCharCode(ch.charCodeAt(0) - 0x60))
      // 記号・空白・区切り文字を除去 (表記ゆれによる検出回避を防ぐ)
      .replace(/[\s　_\-.!?！？・･〜~,、。]/g, '')
      .toLowerCase()
  );
}

/** クライアントから届いたプレイヤー名を検証し、表示に使ってよい文字列を返す */
export function filterPlayerName(name: unknown): string {
  if (typeof name !== 'string') return FALLBACK_NAME;
  const stripped = stripControlChars(name).trim();
  if (stripped.length < 1) return FALLBACK_NAME;
  const normalized = normalizeForMatch(stripped);
  if ((ngWords as string[]).some((w) => normalized.includes(w))) return FALLBACK_NAME;
  return stripped.length > NAME_MAX_LENGTH ? stripped.slice(0, NAME_MAX_LENGTH) : stripped;
}
