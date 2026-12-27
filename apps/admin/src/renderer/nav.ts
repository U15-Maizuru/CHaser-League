/** 左のメニュー。画面の大きな区切り。中の細かい区切りは、画面ごとの SubTabs */
export type Page = 'home' | 'requests' | 'people' | 'groups' | 'ranking' | 'server';

/**
 * 画面の移動先。Page に加えて、メニューの中の区切りまで指すもの。
 * reviews / names: 確認待ちの、許可待ち / 名前の申請。issue: グループの、コードを発行。
 * match / data / connection: サーバーの、試合 / データ / 接続と端末
 */
export type Dest = Page | 'reviews' | 'names' | 'issue' | 'match' | 'data' | 'connection';

export const TABS: readonly { page: Page; label: string }[] = [
  { page: 'home', label: 'ホーム' },
  { page: 'requests', label: '確認待ち' },
  { page: 'people', label: '参加者' },
  { page: 'groups', label: 'グループ' },
  { page: 'ranking', label: 'ランキング' },
  { page: 'server', label: 'サーバー' },
];
