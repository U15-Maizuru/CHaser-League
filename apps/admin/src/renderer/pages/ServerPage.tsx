import { useState } from 'react';
import type { SettingsView } from '../../shared/ipc';
import { Banner, PageHead } from '../components/Card';
import { SubTabs } from '../components/SubTabs';
import { useLeagueSettings } from '../hooks';
import { SettingsPage } from './SettingsPage';
import { AccessSection } from './operations/AccessSection';
import { MatchSection } from './operations/MatchSection';
import { NoticeSection } from './operations/NoticeSection';
import { ContactSection } from './operations/ContactSection';
import { DataSection } from './operations/DataSection';
import { PhonesSection } from './operations/PhonesSection';

const TABS = [
  { id: 'access', label: '公開と受付' },
  { id: 'match', label: '試合' },
  { id: 'notice', label: 'お知らせ' },
  { id: 'contact', label: '連絡先' },
  { id: 'phones', label: 'スマホ' },
  { id: 'data', label: 'データ' },
  { id: 'connection', label: '接続' },
] as const;
export type ServerTab = (typeof TABS)[number]['id'];

/** 運営の設定 (公開・受付・試合の一時停止・お知らせ・連絡先・バックアップ)。変えるとすぐにサーバーへ反映される */
function ServerTabs({ settings, initialTab, onSaved }: { settings: SettingsView; initialTab: ServerTab; onSaved: (s: SettingsView) => void }) {
  const [tab, setTab] = useState<ServerTab>(initialTab);
  const { value: league, setValue, error } = useLeagueSettings();

  return (
    <section>
      <PageHead title="サーバー" />
      <SubTabs tabs={TABS} value={tab} onChange={setTab} />
      {tab === 'connection' ? <SettingsPage settings={settings} onSaved={onSaved} /> : null}
      {tab !== 'connection' && error ? <Banner tone="error">{error}</Banner> : null}
      {tab !== 'connection' && league ? (
        <>
          {tab === 'access' ? <AccessSection settings={league} onChange={setValue} /> : null}
          {tab === 'match' ? <MatchSection settings={league} onChange={setValue} /> : null}
          {tab === 'notice' ? <NoticeSection settings={league} onChange={setValue} /> : null}
          {tab === 'contact' ? <ContactSection settings={league} onChange={setValue} /> : null}
          {tab === 'phones' ? <PhonesSection /> : null}
          {tab === 'data' ? <DataSection /> : null}
        </>
      ) : null}
    </section>
  );
}

/**
 * サーバー: 運営の設定と、この管理アプリの接続の設定。
 * 接続の設定がまだ (サーバーの URL か合言葉がない) ときは、運営の設定は読めないので、接続だけを出す
 */
export function ServerPage({ settings, configured, initialTab, onSaved }: { settings: SettingsView; configured: boolean; initialTab: ServerTab | null; onSaved: (s: SettingsView) => void }) {
  if (!configured) {
    return (
      <section>
        <PageHead title="サーバー" />
        <SettingsPage settings={settings} onSaved={onSaved} />
      </section>
    );
  }
  return <ServerTabs settings={settings} initialTab={initialTab ?? 'access'} onSaved={onSaved} />;
}
