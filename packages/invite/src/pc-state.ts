// PC (試合をする PC・常設の PC) とバックアップの状態の決まり。管理アプリ・スマホ・通知・保守プログラムで共通に使う。Node に依存しない
// (同じ決まりを場所ごとに書くと、「応答なし」になる時間などがずれていくので、ここだけで決める)。
// 時間は、サーバーの時計 (status.now) で測る (見ている端末の時計に頼らない)

/** PC との通信が、これ以上なければ、応答がないとみなす (分) */
export const PC_STALE_MINUTES = 10;

/** 最後のバックアップから、これだけたったら、古いとみなす */
export const BACKUP_OLD_MS = 7 * 24 * 3_600_000;

/**
 * PC の状態。
 *   ok: 通信がある / stale: 応答なし (知らせること) / stopped: 動かせるときだけ動かす設定で、止まっている (ふつうのこと) / none: まだ一度も通信がない
 */
export type PcState = 'ok' | 'stale' | 'stopped' | 'none';

export const PC_STATE_TEXT: Record<PcState, string> = { ok: '稼働中', stale: '応答なし', stopped: '停止中', none: '未接続' };

/** 最後の通信の時刻から、PC の状態を決める。matchPc: 試合をする PC の動かし方 (前の版のサーバーは返さない) */
export function pcState(lastSeenAt: number | null, now: number, matchPc?: string): PcState {
  if (lastSeenAt === null) return 'none';
  if (now - lastSeenAt < PC_STALE_MINUTES * 60_000) return 'ok';
  return matchPc === 'whenever' ? 'stopped' : 'stale';
}

/** 最後のバックアップが古いか (一度も取っていないときも、古いとみなす) */
export function isBackupOld(at: number | null, now: number): boolean {
  return at === null || now - at >= BACKUP_OLD_MS;
}

/** 「3 分前」のような、経過時間 */
export function elapsedText(ms: number): string {
  const min = Math.floor(ms / 60_000);
  if (min < 1) return 'たったいま';
  if (min < 60) return `${min} 分前`;
  const hour = Math.floor(min / 60);
  return hour < 48 ? `${hour} 時間前` : `${Math.floor(hour / 24)} 日前`;
}
