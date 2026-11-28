import { describe, expect, it } from 'vitest';
import { checkLabel, loadNgWords } from '@league/invite';
import { ANIMALS, COLORS, allCodenames, codenameOf, isCodename, pickCodenames } from './codename.js';

describe('公開用の呼び名', () => {
  it('色 24 × 動物 36 = 864 通り。重なりがない', () => {
    expect(COLORS).toHaveLength(24);
    expect(ANIMALS).toHaveLength(36);
    expect(new Set(COLORS).size).toBe(COLORS.length);
    expect(new Set(ANIMALS).size).toBe(ANIMALS.length);
    expect(new Set(allCodenames()).size).toBe(864);
    expect(codenameOf('ミント', 'フクロウ')).toBe('ミントのフクロウ');
  });

  it('人の肌の色を思わせる色名と、人に使うと悪口になる動物は、表に入っていない', () => {
    const badColors = ['ブラック', 'ホワイト', 'イエロー', 'ブラウン', 'グレー', 'くろ', 'しろ', '黒', '白', '黄', '茶', '肌'];
    const badAnimals = ['サル', 'ブタ', 'ゴリラ', 'ハゲタカ', 'ヘビ', 'ネズミ', 'カバ', 'ゴキブリ', 'ハエ', 'カラス', 'イヌ', 'ウジ', 'ムシ'];
    for (const c of COLORS) for (const b of badColors) expect(c.includes(b), `${c} に ${b}`).toBe(false);
    for (const a of ANIMALS) for (const b of badAnimals) expect(a === b, `${a} は ${b}`).toBe(false);
  });

  it('全部の組み合わせが、ニックネームの検査 (形式・NG ワード) を通る', () => {
    const ngWords = loadNgWords();
    expect(ngWords.length).toBeGreaterThan(0); // NG ワードの表が読めている
    const bad = allCodenames().filter((n) => !checkLabel(n, { ngWords }).ok);
    expect(bad).toEqual([]);
  });

  it('isCodename: 表の組み合わせ (連番つきも) だけが通る', () => {
    expect(isCodename('ミントのフクロウ')).toBe(true);
    expect(isCodename('ミントのフクロウ2')).toBe(true);
    expect(isCodename('たろう')).toBe(false);
    expect(isCodename('ミントのサル')).toBe(false);
    expect(isCodename(5)).toBe(false);
  });

  it('pickCodenames: 使われていないものから、重ならずに選ぶ。足りなければ連番', () => {
    const all = new Set(allCodenames());
    const picked = pickCodenames(new Set(), 4);
    expect(new Set(picked).size).toBe(4);
    expect(picked.every((p) => all.has(p))).toBe(true);
    const nearlyFull = new Set([...all].slice(0, 863)); // 1 つだけ空き
    const free = [...all][863]!;
    const p2 = pickCodenames(nearlyFull, 3);
    expect(p2[0]).toBe(free);
    expect(p2.slice(1).every((c) => isCodename(c) && /\d$/.test(c))).toBe(true);
    expect(new Set(p2).size).toBe(3);
  });
});
