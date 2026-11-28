// 画面の切り替え (タブ) と、ペアリングのコードの受け取り。アドレスの # 以降だけで決める (サーバーに送られない)。
//   #pair=<コード>     PC の管理アプリの QR から開いたとき。登録のあと、すぐ消す
//   #/reviews          通知から開いたときなど、開くタブ (前の #/applications も、ここに来る)

export const TABS = ['home', 'reviews', 'people', 'ranking', 'settings'] as const;
export type Tab = (typeof TABS)[number];

export const TAB_LABEL: Record<Tab, string> = {
  home: 'ホーム',
  reviews: '確認待ち',
  people: '参加者',
  ranking: 'ランキング',
  settings: '設定',
};

const PAIR_CODE = /^[A-Za-z0-9_-]{10,64}$/;

/** アドレスの # 以降から、ペアリングのコードを取り出す。なければ null */
export function pairCodeFrom(hash: string): string | null {
  const m = /^#pair=([^&]*)/.exec(hash);
  if (!m) return null;
  let code: string;
  try {
    code = decodeURIComponent(m[1] ?? '');
  } catch {
    return null;
  }
  return PAIR_CODE.test(code) ? code : null;
}

/** アドレスの # 以降から、開くタブを決める。わからなければ「ホーム」 */
export function tabFrom(hash: string): Tab {
  const name = hash.replace(/^#\/?/, '');
  if (name === 'applications') return 'reviews';
  return (TABS as readonly string[]).includes(name) ? (name as Tab) : 'home';
}

export function hashOf(tab: Tab): string {
  return tab === 'home' ? '#/' : `#/${tab}`;
}
