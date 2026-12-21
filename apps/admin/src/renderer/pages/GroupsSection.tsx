import { useState } from 'react';
import { PageHead } from '../components/Card';
import { SubTabs } from '../components/SubTabs';
import { GroupsPage } from './GroupsPage';
import { IssuePage } from './IssuePage';
import { OrganizersPage } from './OrganizersPage';

const TABS = [
  { id: 'list', label: '一覧' },
  { id: 'issue', label: 'コードを発行' },
  { id: 'organizers', label: '主催者' },
] as const;
export type GroupsTab = (typeof TABS)[number]['id'];

/**
 * グループ: 講習会・大会などの単位の管理 (一覧) と、そのグループへのコードの発行。
 * 講習会の準備は「グループを作る → コードを発行 → 印刷」と続くので、発行は、グループの中にある。
 * 発行したコードの再表示・期限の延長・印刷・失効は、「参加者」の一覧で行う。名前の承認は、「確認待ち」で行う。
 * 主催者: 講習会の主催者が、自分のグループを主催者の画面 (/organize) で運用する
 */
export function GroupsSection({
  serverUrl,
  initialTab,
  onShowMembers,
  onShowRanking,
}: {
  serverUrl: string;
  initialTab: GroupsTab | null;
  onShowMembers: (id: number) => void;
  onShowRanking: (id: number) => void;
}) {
  const [tab, setTab] = useState<GroupsTab>(initialTab ?? 'list');
  /** 「コードを発行…」を押したグループ (発行の画面で、最初から選んでおく) */
  const [preset, setPreset] = useState<number | null>(null);
  return (
    <section>
      <PageHead title="グループ" />
      <SubTabs
        tabs={TABS}
        value={tab}
        onChange={(t) => {
          if (t === 'list') setPreset(null);
          setTab(t);
        }}
      />
      {tab === 'list' ? (
        <GroupsPage
          onShowMembers={onShowMembers}
          onShowRanking={onShowRanking}
          onIssue={(id) => {
            setPreset(id);
            setTab('issue');
          }}
        />
      ) : null}
      {tab === 'issue' ? <IssuePage serverUrl={serverUrl} presetGroup={preset} /> : null}
      {tab === 'organizers' ? <OrganizersPage serverUrl={serverUrl} /> : null}
    </section>
  );
}
