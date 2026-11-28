// 公開用の呼び名 (コードネーム): 「色 + の + 動物」。ランキングを、ログインなしで見せるとき、
// ニックネームを出してよいと言っていない人 (と、管理者が非表示にした人) に、ニックネームの代わりに出す。
//
// 語彙は、ここに決めた固定の表だけ (自由な入力は使わない)。表を直すときは、codename.test.ts が、
//   ・NG ワードに当たる組み合わせがないこと
//   ・人の肌の色を思わせる色名や、人に使うと悪口になる動物が入っていないこと
// を確かめる。人の目でも、全組み合わせ (docs/league/codenames.md) を確認すること。

import { randomInt } from 'node:crypto';

/** 色名。宝石・植物・空・果物などの色で、人の肌の色を思わせるもの (黒・白・黄・茶など) は入れない */
export const COLORS: readonly string[] = [
  'ミント', 'コバルト', 'ライム', 'ルビー', 'アンバー', 'ラベンダー', 'スカイ', 'コーラル',
  'ターコイズ', 'サファイア', 'エメラルド', 'ピーチ', 'レモン', 'オリーブ', 'インディゴ', 'マゼンタ',
  'シアン', 'ラズベリー', 'アクア', 'ジェイド', 'トパーズ', 'ネイビー', 'ローズ', 'シトラス',
];

/** 動物。人に使うと悪口になるもの (サル・ブタ・ゴリラ・ハゲタカ・ヘビ・ネズミ・カバなど) は入れない */
export const ANIMALS: readonly string[] = [
  'フクロウ', 'ペンギン', 'カワウソ', 'カピバラ', 'イルカ', 'クジラ', 'ラッコ', 'リス',
  'ウサギ', 'キツネ', 'タヌキ', 'ネコ', 'ハムスター', 'コアラ', 'パンダ', 'トラ',
  'ライオン', 'チーター', 'ハヤブサ', 'ワシ', 'ツバメ', 'カモメ', 'フラミンゴ', 'ヒツジ',
  'ヤギ', 'シカ', 'カメ', 'カエル', 'タコ', 'クラゲ', 'ペリカン', 'アルパカ',
  'ハリネズミ', 'モモンガ', 'クマ', 'オオカミ',
];

export const codenameOf = (color: string, animal: string): string => `${color}の${animal}`;

/** 全部の組み合わせ (色 24 × 動物 36 = 864 通り) */
export function allCodenames(): string[] {
  return COLORS.flatMap((c) => ANIMALS.map((a) => codenameOf(c, a)));
}

const VALID = new Set(allCodenames());

/** 表の組み合わせか (末尾の数字 (連番) つきも含む) */
export function isCodename(value: unknown): value is string {
  if (typeof value !== 'string') return false;
  const m = /^(.*?)(\d{0,3})$/.exec(value);
  return m !== null && VALID.has(m[1]!);
}

/**
 * 使われていない呼び名を、乱数で n 個選ぶ (重なりなし)。使われていない組み合わせが足りなければ、
 * 使われている組み合わせに連番 (2, 3, ...) をつけて、重ならないようにする
 */
export function pickCodenames(taken: ReadonlySet<string>, n: number, random: (max: number) => number = randomInt): string[] {
  const free = [...VALID].filter((c) => !taken.has(c));
  const out: string[] = [];
  while (out.length < n && free.length > 0) out.push(free.splice(random(free.length), 1)[0]!);
  for (let suffix = 2; out.length < n; suffix++) {
    for (const base of VALID) {
      if (out.length >= n) break;
      const candidate = `${base}${suffix}`;
      if (!taken.has(candidate) && !out.includes(candidate)) out.push(candidate);
    }
  }
  return out;
}
