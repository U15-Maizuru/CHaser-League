// ラベル (参加者のニックネーム) の検査。ランキングに出る文字列なので、発行の前に必ず通す。
//
// サーバーの一括発行 (`remote issue`) で使う。
// フィルターは補助にすぎない (抜け道はある)。最後は、管理者が一覧を目で見て確かめる。

export const LABEL_MAX = 16;

export type LabelProblem = 'empty' | 'too-long' | 'chars' | 'contact' | 'ng-word';

/** 警告: 発行は止めないが、管理者に見てもらう */
export type LabelWarning = 'name-like';

export type LabelCheck =
  | { ok: true; label: string; warnings: LabelWarning[] }
  | { ok: false; reason: LabelProblem; message: string };

export interface LabelOptions {
  /** NG ワード (ひらがな・小文字で書く。表記ゆれを正規化してから、含まれるかを見る) */
  ngWords?: readonly string[];
}

const HALFWIDTH_KATAKANA: Record<string, string> = {
  ｦ: 'ヲ', ｧ: 'ァ', ｨ: 'ィ', ｩ: 'ゥ', ｪ: 'ェ', ｫ: 'ォ', ｬ: 'ャ', ｭ: 'ュ', ｮ: 'ョ', ｯ: 'ッ', ｰ: 'ー',
  ｱ: 'ア', ｲ: 'イ', ｳ: 'ウ', ｴ: 'エ', ｵ: 'オ', ｶ: 'カ', ｷ: 'キ', ｸ: 'ク', ｹ: 'ケ', ｺ: 'コ',
  ｻ: 'サ', ｼ: 'シ', ｽ: 'ス', ｾ: 'セ', ｿ: 'ソ', ﾀ: 'タ', ﾁ: 'チ', ﾂ: 'ツ', ﾃ: 'テ', ﾄ: 'ト',
  ﾅ: 'ナ', ﾆ: 'ニ', ﾇ: 'ヌ', ﾈ: 'ネ', ﾉ: 'ノ', ﾊ: 'ハ', ﾋ: 'ヒ', ﾌ: 'フ', ﾍ: 'ヘ', ﾎ: 'ホ',
  ﾏ: 'マ', ﾐ: 'ミ', ﾑ: 'ム', ﾒ: 'メ', ﾓ: 'モ', ﾔ: 'ヤ', ﾕ: 'ユ', ﾖ: 'ヨ',
  ﾗ: 'ラ', ﾘ: 'リ', ﾙ: 'ル', ﾚ: 'レ', ﾛ: 'ロ', ﾜ: 'ワ', ﾝ: 'ン',
};

/**
 * 比較用に正規化する (判定と重複の確認専用で、表示する文字列は変えない)。
 * apps/server/src/nameFilter.ts (Blockly CHaser) の normalizeForMatch と同じ規則 (Blockly CHaser の NG ワードの表を、そのまま使えるように) に、
 * NFKC を先に足している。Blockly CHaser の規則だけだと、半角カナの濁点 (ｻﾞ = ｻ + ﾞ) が合成されず、「ｳｻﾞｲ」がすり抜けるため
 */
export function normalizeForMatch(value: string): string {
  return value
    .normalize('NFKC')
    .replace(/[！-～]/g, (ch) => String.fromCharCode(ch.charCodeAt(0) - 0xfee0))
    .replace(/[ｦ-ﾝ]/g, (ch) => HALFWIDTH_KATAKANA[ch] ?? ch)
    .replace(/[ァ-ヶ]/g, (ch) => String.fromCharCode(ch.charCodeAt(0) - 0x60))
    .replace(/[\s　_\-.!?！？・･〜~,、。]/g, '')
    .toLowerCase();
}

const ALLOWED = /^[\p{L}\p{N}\p{M}ー・_ \-]+$/u;
/** 漢字だけで 2〜4 文字: 人の名前 (姓名) のことが多い。止めはせず、警告だけにする */
const NAME_LIKE = /^\p{Script=Han}{2,4}$/u;

/** 連絡先や外部への誘導らしいもの (URL・メールアドレス・電話番号など) */
function looksLikeContact(label: string): boolean {
  const s = label.normalize('NFKC').toLowerCase();
  if (/https?|:\/\/|www\.|@|\.(com|jp|net|org)\b/.test(s)) return true;
  const digits = s.replace(/\D/g, '');
  return digits.length >= 7;
}

export function checkLabel(input: unknown, options: LabelOptions = {}): LabelCheck {
  if (typeof input !== 'string') return { ok: false, reason: 'empty', message: 'ニックネームを入れてください' };
  // 制御文字を除き、空白は1つにまとめる
  const label = input.normalize('NFC').replace(/[\x00-\x1F\x7F]/g, '').replace(/\s+/g, ' ').trim();
  if (label.length === 0) return { ok: false, reason: 'empty', message: 'ニックネームを入れてください' };
  if ([...label].length > LABEL_MAX) return { ok: false, reason: 'too-long', message: `ニックネームは ${LABEL_MAX} 文字までにしてください` };
  if (!ALLOWED.test(label)) {
    return { ok: false, reason: 'chars', message: 'ニックネームには、文字・数字・「ー」「・」「_」「-」だけを使ってください' };
  }
  if (looksLikeContact(label)) {
    return { ok: false, reason: 'contact', message: 'URL・メールアドレス・電話番号のようなものは使えません' };
  }
  const normalized = normalizeForMatch(label);
  if (options.ngWords?.some((w) => w.length > 0 && normalized.includes(w))) {
    return { ok: false, reason: 'ng-word', message: 'そのニックネームは使えません' };
  }
  return { ok: true, label, warnings: NAME_LIKE.test(label) ? ['name-like'] : [] };
}

export const WARNING_TEXT: Record<LabelWarning, string> = {
  'name-like': '本名 (姓名) かもしれません。確かめてください',
};
