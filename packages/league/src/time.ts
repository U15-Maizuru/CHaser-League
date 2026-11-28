// 日の区切り。日本時間 (UTC+9) の0時区切りが既定。時刻はすべてエポックからのミリ秒で扱う。

export const DAY_MS = 86_400_000;

/** エポックからの経過日数 (tz のローカル日付) */
export function dayIndex(ms: number, tzOffsetMinutes: number): number {
  return Math.floor((ms + tzOffsetMinutes * 60_000) / DAY_MS);
}

export function dayStartMs(index: number, tzOffsetMinutes: number): number {
  return index * DAY_MS - tzOffsetMinutes * 60_000;
}
