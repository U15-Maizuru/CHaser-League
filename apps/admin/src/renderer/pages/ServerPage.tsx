import type { SettingsView } from '../../shared/ipc';
import { PageHead } from '../components/Card';
import { SettingsPage } from './SettingsPage';

/** サーバー: この管理アプリの接続の設定 (サーバーの URL・合言葉・確認の間隔・通知) */
export function ServerPage({ settings, onSaved }: { settings: SettingsView; onSaved: (s: SettingsView) => void }) {
  return (
    <section>
      <PageHead title="サーバー" />
      <SettingsPage settings={settings} onSaved={onSaved} />
    </section>
  );
}
