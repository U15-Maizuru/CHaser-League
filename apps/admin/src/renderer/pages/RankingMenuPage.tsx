import { useState } from 'react';
import { PageHead } from '../components/Card';
import { SubTabs } from '../components/SubTabs';
import { AnchorsPage } from './AnchorsPage';
import { RankingPage } from './RankingPage';

const TABS = [
  { id: 'ranking', label: 'ランキング' },
  { id: 'anchors', label: '組み込みの AI' },
] as const;
type Tab = (typeof TABS)[number]['id'];

/** ランキング: リーグの結果 (書き出し・印刷もできる)。基準になる組み込みの AI も、ここで見る */
export function RankingMenuPage() {
  const [tab, setTab] = useState<Tab>('ranking');
  return (
    <section>
      <PageHead title="ランキング" />
      <SubTabs tabs={TABS} value={tab} onChange={setTab} />
      {tab === 'ranking' ? <RankingPage /> : null}
      {tab === 'anchors' ? <AnchorsPage /> : null}
    </section>
  );
}
