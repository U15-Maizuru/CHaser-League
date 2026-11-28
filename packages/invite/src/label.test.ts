import { describe, expect, it } from 'vitest';
import { LABEL_MAX, checkLabel, normalizeForMatch } from './label.ts';

const ok = (s: string) => {
  const r = checkLabel(s, { ngWords: ['うざい'] });
  if (!r.ok) throw new Error(`通るはずが、止まった: ${s} (${r.reason})`);
  return r;
};
const reason = (s: unknown) => {
  const r = checkLabel(s, { ngWords: ['うざい'] });
  return r.ok ? 'ok' : r.reason;
};

describe('checkLabel', () => {
  it('ふつうのニックネームは通る。前後の空白・制御文字・重なった空白は整える', () => {
    expect(ok('はやぶさ号').label).toBe('はやぶさ号');
    expect(ok('  Taro_1 \u0000 ').label).toBe('Taro_1');
    expect(ok('あお   い').label).toBe('あお い');
    expect(ok('ルビー・ナイト').warnings).toEqual([]);
  });

  it('空・文字列でないもの・長すぎるものは止める', () => {
    expect(reason('')).toBe('empty');
    expect(reason('   ')).toBe('empty');
    expect(reason(undefined)).toBe('empty');
    expect(reason(42)).toBe('empty');
    expect(reason('あ'.repeat(LABEL_MAX + 1))).toBe('too-long');
    expect(reason('あ'.repeat(LABEL_MAX))).toBe('ok');
  });

  it('使える文字だけ (記号・絵文字・引用符・カンマは止める)', () => {
    expect(reason('はなこ, 2班')).toBe('chars');
    expect(reason('"ジロー"')).toBe('chars');
    expect(reason('たろう😀')).toBe('chars');
    expect(reason('<b>x</b>')).toBe('chars');
  });

  it('URL・メールアドレス・電話番号らしいものは止める (全角も)', () => {
    expect(reason('http://x')).toBe('chars'); // 記号が使えないので、文字の検査で先に止まる
    expect(reason('wwwexample')).toBe('ok'); // ただの文字
    expect(reason('たろうat0901234567')).toBe('contact');
    expect(reason('０９０１２３４５６７８')).toBe('contact');
    expect(reason('abc.com')).toBe('chars');
    expect(reason('xhttpsx')).toBe('contact');
    expect(reason('たろう123')).toBe('ok'); // 数字が少しあるだけなら通す
  });

  it('NG ワードは、カタカナ・全角・半角カナ・記号をはさんだ書き方でも見つける', () => {
    expect(reason('うざい')).toBe('ng-word');
    expect(reason('ウザイ')).toBe('ng-word');
    expect(reason('ｳｻﾞｲ')).toBe('ng-word');
    expect(reason('う・ざ・い')).toBe('ng-word');
    expect(reason('ＵＺＡＩ')).toBe('ok'); // ローマ字の言い換えまでは見ない (辞書の範囲)
    expect(reason('はやぶさ')).toBe('ok');
  });

  it('漢字だけで 2〜4 文字は、止めずに警告する (本名かもしれない)', () => {
    expect(ok('山田太郎').warnings).toEqual(['name-like']);
    expect(ok('山田').warnings).toEqual(['name-like']);
    expect(ok('山').warnings).toEqual([]);
    expect(ok('山田太郎丸ま').warnings).toEqual([]);
  });

  it('normalizeForMatch は、重複の確認にも使える (表記ゆれを同じにする)', () => {
    expect(normalizeForMatch('タロウ')).toBe(normalizeForMatch('たろう'));
    expect(normalizeForMatch('Ｔａｒｏ')).toBe(normalizeForMatch('taro'));
    expect(normalizeForMatch('た-ろ_う')).toBe(normalizeForMatch('たろう'));
  });
});
