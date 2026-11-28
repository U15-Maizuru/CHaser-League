// 画面に出す文字の整え方。時間は、サーバーの時計 (status.now) で測る (スマホの時計に頼らない)。

/** 「3 分前」のような、経過時間。null は「まだありません」 */
export function agoText(at: number | null, now: number): string {
  if (at === null) return 'まだありません';
  const sec = Math.max(0, Math.floor((now - at) / 1000));
  if (sec < 60) return `${sec} 秒前`;
  const min = Math.floor(sec / 60);
  if (min < 60) return `${min} 分前`;
  const hour = Math.floor(min / 60);
  if (hour < 48) return `${hour} 時間前`;
  return `${Math.floor(hour / 24)} 日前`;
}

/** 期限までの残り (「あと 3 時間」「あと 2 日」)。過ぎていれば「終了」 */
export function leftText(until: number, now: number): string {
  const ms = until - now;
  if (ms <= 0) return '終了';
  const hour = Math.ceil(ms / 3_600_000);
  return hour < 48 ? `あと ${hour} 時間` : `あと ${Math.ceil(hour / 24)} 日`;
}

/** 日本時間の「月/日 時:分」 */
export function jstShort(ms: number): string {
  const d = new Date(ms + 9 * 3_600_000);
  const p = (n: number): string => String(n).padStart(2, '0');
  return `${d.getUTCMonth() + 1}/${d.getUTCDate()} ${p(d.getUTCHours())}:${p(d.getUTCMinutes())}`;
}

/** 端末の名前の初期値 (ブラウザの情報から推測。本人が直せる) */
export function deviceNameGuess(userAgent: string): string {
  if (/iPhone/i.test(userAgent)) return 'iPhone';
  if (/iPad/i.test(userAgent)) return 'iPad';
  if (/Android/i.test(userAgent)) return 'Android のスマホ';
  return 'スマホ';
}

/** iPhone・iPad か (通知は、ホーム画面に追加した画面でないと使えない) */
export function isIos(userAgent: string): boolean {
  return /iPhone|iPad|iPod/i.test(userAgent);
}
