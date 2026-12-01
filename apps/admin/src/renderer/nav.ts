/** 左のメニュー。画面の大きな区切り。中の細かい区切りは、画面ごとの SubTabs */
export type Page = 'home' | 'requests' | 'people' | 'groups' | 'ranking' | 'server';

/**
 * 画面の移動先。Page に加えて、メニューの中の区切りまで指すもの。
 * applications / names: 申請の、公開申請 / 名前の申請。issue: グループの、コードを発行
 */
export type Dest = Page | 'applications' | 'names' | 'issue' | 'connection';

export const TABS: readonly { page: Page; label: string }[] = [
  { page: 'home', label: 'ホーム' },
  { page: 'requests', label: '申請' },
  { page: 'people', label: '参加者' },
  { page: 'groups', label: 'グループ' },
  { page: 'ranking', label: 'ランキング' },
  { page: 'server', label: 'サーバー' },
];
