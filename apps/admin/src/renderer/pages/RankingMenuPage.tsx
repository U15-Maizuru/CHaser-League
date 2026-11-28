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

/** ランキング: リーグの結果 (書き出し・印刷もできる)。基準になる組み込みの AI も、ここで見る。jumpGroup: 「グループ」から来たときの、選んでおくグループ */
export function RankingMenuPage({ jumpGroup = null, onJumpHandled }: { jumpGroup?: number | null; onJumpHandled?: () => void }) {
  const [tab, setTab] = useState<Tab>('ranking');
  return (
    <section>
      <PageHead title="ランキング" />
      <SubTabs tabs={TABS} value={tab} onChange={setTab} />
      {tab === 'ranking' ? <RankingPage initialGroup={jumpGroup} {...(onJumpHandled ? { onJumpHandled } : {})} /> : null}
      {tab === 'anchors' ? <AnchorsPage /> : null}
    </section>
  );
}
