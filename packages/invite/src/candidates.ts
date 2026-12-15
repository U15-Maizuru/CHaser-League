// 控えの数 (1 人が、代表とは別に持てる控えのプログラムの数)。Node に依存しない (管理アプリの画面からも使う)。
//
// 控えは、組み込みの AI とだけ対戦して、順位表にのらない (改良した版を、代表に触れずに試す)。
// 数は、一人ずつの設定 → グループの設定 → 既定 (CANDIDATES_DEFAULT) の順で決まる。

/** 管理者が選べる、控えの数の上限 */
export const CANDIDATES_MAX = 5;

/** 決めていないときの控えの数。講習会などのグループも、一般参加のグループも、控えなし (運営の人が、必要なグループで開ける) */
export const CANDIDATES_DEFAULT = 0;

export function isCandidateCount(v: unknown): v is number {
  return typeof v === 'number' && Number.isInteger(v) && v >= 0 && v <= CANDIDATES_MAX;
}
