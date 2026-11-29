/** PC に残してある、完全バックアップの 1 つ */
export interface BackupFileInfo {
  name: string;
  bytes: number;
  /** 取った時刻 (ms) */
  at: number;
}
