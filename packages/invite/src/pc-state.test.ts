import { describe, expect, it } from 'vitest';
import { BACKUP_OLD_MS, elapsedText, isBackupOld, pcState } from './pc-state.ts';

const MIN = 60_000;
const NOW = 100 * 24 * 60 * MIN;

describe('PC の状態', () => {
  it('10 分通信がなければ、応答なし。動かせるときだけの設定なら、停止中', () => {
    expect(pcState(NOW - 10 * MIN + 1, NOW, 'always')).toBe('ok');
    expect(pcState(NOW - 10 * MIN, NOW, 'always')).toBe('stale');
    expect(pcState(NOW - 10 * MIN, NOW, 'whenever')).toBe('stopped');
    expect(pcState(NOW - 10 * MIN, NOW)).toBe('stale'); // 前の版のサーバーは、動かし方を返さない
  });

  it('まだ一度も通信がなければ、動かし方によらず、未接続', () => {
    expect(pcState(null, NOW, 'always')).toBe('none');
    expect(pcState(null, NOW, 'whenever')).toBe('none');
  });

  it('バックアップは、7 日で古いとみなす。取っていないときも', () => {
    expect(isBackupOld(NOW - BACKUP_OLD_MS + 1, NOW)).toBe(false);
    expect(isBackupOld(NOW - BACKUP_OLD_MS, NOW)).toBe(true);
    expect(isBackupOld(null, NOW)).toBe(true);
  });

  it('経過時間', () => {
    expect([0, 59 * 1000, MIN, 59 * MIN, 60 * MIN, 47 * 60 * MIN, 48 * 60 * MIN].map(elapsedText)).toEqual(['たったいま', 'たったいま', '1 分前', '59 分前', '1 時間前', '47 時間前', '2 日前']);
  });
});
