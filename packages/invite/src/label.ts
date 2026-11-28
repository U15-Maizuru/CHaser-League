// ラベル (参加者のニックネーム) の検査。ランキングに出る文字列なので、発行の前に必ず通す。
//
// サーバーの一括発行 (`remote issue`) で使う。
// フィルターは補助にすぎない (抜け道はある)。最後は、管理者が一覧を目で見て確かめる。

import { normalizeForMatch } from '@blockly-chaser/protocol/name';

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

// 比較用の正規化は、Blockly CHaser の名前のフィルターと同じもの (NG ワードの表を、そのまま使えるように)
export { normalizeForMatch };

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
