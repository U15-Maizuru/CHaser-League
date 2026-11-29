/** 左のメニュー。画面の大きな区切り。中の細かい区切りは、画面ごとの SubTabs */
export type Page = 'home' | 'issue' | 'people' | 'groups' | 'ranking' | 'server';

/** 画面の移動先。Page に加えて、メニューの中の区切りまで指すもの */
export type Dest = Page | 'applications' | 'connection';

export const TABS: readonly { page: Page; label: string }[] = [
  { page: 'home', label: 'ホーム' },
  { page: 'issue', label: 'コード発行' },
  { page: 'people', label: '参加者' },
  { page: 'groups', label: 'グループ' },
  { page: 'ranking', label: 'ランキング' },
  { page: 'server', label: 'サーバー' },
];
