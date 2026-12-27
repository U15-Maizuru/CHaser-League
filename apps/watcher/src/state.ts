// 保守プログラムが、常設の PC のアプリ (apps/station) に渡す状態の形。

import type { MatchesView } from '@league/invite/client';

/**
 * いまの試合の状態と、バックアップの状態。常設の PC のアプリが、画面のいちばん上に出す
 * (標準出力の、STATE_PREFIX で始まる 1 行の JSON で渡す)
 */
export interface WatchState {
  /** 残りの試合の状態 (前の版のサーバーなら null) */
  matches: MatchesView | null;
  /** 試合の途中 */
  busy: boolean;
  paused: boolean;
  /** この PC に最後にバックアップを残した時刻 (この PC の時計) */
  backupAt: number | null;
  /** 最後の試合のあとに、バックアップを取ってあるか */
  backedUp: boolean;
  /** 最後の確認 (バックアップを含む) が失敗したときの理由 */
  error: string | null;
}
export const STATE_PREFIX = '@@state ';
