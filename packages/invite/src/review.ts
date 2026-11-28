// 確かめ待ち (組み込みの AI とだけ対戦している状態) の理由。Node に依存しない (管理アプリの画面からも使う)

/**
 * 確かめ待ちの理由 (運営の人が確かめるまで)。
 *   join:    一般参加で入った。組み込みの AI とだけ、少なめに対戦する。条件を満たすと、自動で OK になる
 *   warning: プログラムに強い警告が出た。試合を全部止めて、運営の人の確認を待つ (自動では OK にならない)
 *   manual:  運営の人が戻した。組み込みの AI とだけ対戦する (自動では OK にならない)
 */
export type ReviewCause = 'join' | 'warning' | 'manual';
export const REVIEW_CAUSES: readonly ReviewCause[] = ['join', 'warning', 'manual'];

/**
 * 一般参加の人の決まり (サーバーが使い、管理アプリの説明にも出す。数を変えるときは、ここだけ直す)。
 *   aiGamesPerDay    確かめ待ちのあいだ、組み込みの AI と 1 日に対戦する数の上限 (まだ信用していないプログラムを動かす回数を少なくする)
 *   autoOkGames      自動 OK の条件: いまのプログラムで、組み込みの AI とこの試合数をした
 *   autoOkAfterHours 自動 OK の条件: 入ってから、この時間がたった
 *   pauseHours       一般参加の人に強い警告が出たら、一般参加をこの時間止める (作り直して、続けて試せないように)
 *   loginDays        ログインを残す日数 (家の PC やタブレットで続けることが多く、参加コードをなくすと戻れないため)
 *   activeDays       ログインもエントリーもなければ、お休みになるまでの日数 (全体の設定より長くはならない)
 */
export const SELF_JOIN = {
  aiGamesPerDay: 10,
  autoOkGames: 10,
  autoOkAfterHours: 24,
  pauseHours: 6,
  loginDays: 30,
  activeDays: 14,
} as const;
