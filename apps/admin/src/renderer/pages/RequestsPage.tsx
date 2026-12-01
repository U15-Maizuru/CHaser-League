import { useEffect, useState } from 'react';
import { bridge } from '../bridge';
import { PageHead } from '../components/Card';
import { SubTabs } from '../components/SubTabs';
import { ApplicationsPage } from './ApplicationsPage';
import { NameRequestsPage } from './NameRequestsPage';

export type RequestsTab = 'names' | 'applications';

/**
 * 申請: 確認待ちを承認する入口を、1 か所に集める。
 * 〈名前の申請〉本人が出したニックネーム (最初のニックネームと付け直し)。〈公開申請〉見知らぬ人が出した、招待コードの申請。
 * 区切りの名前に、確認待ちの件数を出す。最初に開くのは、指定がなければ、確認待ちがあるほう (どちらもなければ、名前の申請)
 */
export function RequestsPage({ initialTab, refreshKey, onChanged }: { initialTab: RequestsTab | null; refreshKey: number; onChanged: () => void }) {
  const [tab, setTab] = useState<RequestsTab>(initialTab ?? 'names');
  const [counts, setCounts] = useState<{ names: number; applications: number } | null>(null);
  const [auto, setAuto] = useState(initialTab === null);

  const load = () => {
    void bridge.status().then((r) => {
      if (!r.ok) return;
      setCounts({ names: r.value.nameRequestCount, applications: r.value.pendingCount });
      // 指定がなければ、最初の 1 回だけ、確認待ちのあるほうを開く
      if (auto) {
        setAuto(false);
        if (r.value.nameRequestCount === 0 && r.value.pendingCount > 0) setTab('applications');
      }
    });
  };
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(load, [refreshKey]);

  const tabs = [
    { id: 'names', label: counts?.names ? `名前の申請 (${counts.names})` : '名前の申請' },
    { id: 'applications', label: counts?.applications ? `公開申請 (${counts.applications})` : '公開申請' },
  ] as const;

  const changed = () => {
    load();
    onChanged();
  };

  return (
    <section>
      <PageHead title="申請" />
      <SubTabs tabs={tabs} value={tab} onChange={setTab} />
      {tab === 'names' ? <NameRequestsPage onChanged={changed} /> : null}
      {tab === 'applications' ? <ApplicationsPage refreshKey={refreshKey} onChanged={changed} /> : null}
    </section>
  );
}
