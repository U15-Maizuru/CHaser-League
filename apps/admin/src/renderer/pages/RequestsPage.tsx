import { useEffect, useState } from 'react';
import { bridge } from '../bridge';
import { PageHead } from '../components/Card';
import { SubTabs } from '../components/SubTabs';
import { NameRequestsPage } from './NameRequestsPage';
import { PendingGroupsPage } from './PendingGroupsPage';
import { ReviewsPage } from './ReviewsPage';

export type RequestsTab = 'names' | 'reviews' | 'groups';

/**
 * 確認待ち: 管理者が確かめるものを、1 か所に集める。
 * 〈講座の承認〉主催者が作ったグループ (承認するまで、主催者は発行できない。承認待ちがあるときだけ出す)。
 * 〈許可待ち〉強い警告で試合を止めた人・管理者が許可を取り消した人 (プログラムを読んで、対戦を許可する)。一般参加で入って、自動の許可を待っている人も、たたんで出す (件数には入れない)。〈名前の申請〉本人が出したニックネーム (最初のニックネームと付け直し)。
 * 区切りの名前に、件数を出す。最初に開くのは、指定がなければ、件数があるほう (どちらもなければ、許可待ち)
 */
export function RequestsPage({ initialTab, refreshKey, onChanged }: { initialTab: RequestsTab | null; refreshKey: number; onChanged: () => void }) {
  const [tab, setTab] = useState<RequestsTab>(initialTab ?? 'reviews');
  const [counts, setCounts] = useState<{ names: number; reviews: number; groups: number } | null>(null);
  const [auto, setAuto] = useState(initialTab === null);

  const load = () => {
    void bridge.status().then((r) => {
      if (!r.ok) return;
      const groups = r.value.pendingGroupCount ?? 0;
      setCounts({ names: r.value.nameRequestCount, reviews: r.value.reviewCount, groups });
      // 指定がなければ、最初の 1 回だけ、件数のあるほうを開く
      if (auto) {
        setAuto(false);
        if (r.value.reviewCount === 0 && r.value.nameRequestCount > 0) setTab('names');
        else if (r.value.reviewCount === 0 && groups > 0) setTab('groups');
      }
    });
  };
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(load, [refreshKey]);

  const tabs: { id: RequestsTab; label: string }[] = [
    { id: 'reviews', label: counts?.reviews ? `対戦の許可待ち (${counts.reviews})` : '対戦の許可待ち' },
    { id: 'names', label: counts?.names ? `名前の申請 (${counts.names})` : '名前の申請' },
  ];
  if (counts?.groups || tab === 'groups') tabs.push({ id: 'groups', label: counts?.groups ? `講座の承認 (${counts.groups})` : '講座の承認' });

  const changed = () => {
    load();
    onChanged();
  };

  return (
    <section>
      <PageHead title="確認待ち" />
      <SubTabs tabs={tabs} value={tab} onChange={setTab} />
      {tab === 'names' ? <NameRequestsPage onChanged={changed} /> : null}
      {tab === 'groups' ? <PendingGroupsPage onChanged={changed} /> : null}
      {tab === 'reviews' ? <ReviewsPage refreshKey={refreshKey} onChanged={changed} /> : null}
    </section>
  );
}
