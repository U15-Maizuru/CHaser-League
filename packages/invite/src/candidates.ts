// 代表の候補の数 (1 人が、代表とは別に持てる候補のプログラムの数)。Node に依存しない (管理アプリの画面からも使う)。
//
// 候補は、組み込みの AI とだけ対戦して、順位表にのらない (改良した版を、代表に触れずに試す)。
// 数は、一人ずつの設定 → グループの設定 → 既定 (CANDIDATES_DEFAULT) の順で決まる。

/** 管理者が選べる、候補の数の上限 */
export const CANDIDATES_MAX = 5;

/** 決めていないときの候補の数。講習会などのグループも、一般参加のグループも、候補なし (運営の人が、必要なグループで開ける) */
export const CANDIDATES_DEFAULT = 0;

export function isCandidateCount(v: unknown): v is number {
  return typeof v === 'number' && Number.isInteger(v) && v >= 0 && v <= CANDIDATES_MAX;
}
