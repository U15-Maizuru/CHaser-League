import type { LeagueSettings } from '../../../shared/ipc';

/** 運営の各区画に渡すもの。settings: サーバーの設定。onChange: 変えたあとの設定を、画面に反映する */
export interface SectionProps {
  settings: LeagueSettings;
  onChange: (settings: LeagueSettings) => void;
}
