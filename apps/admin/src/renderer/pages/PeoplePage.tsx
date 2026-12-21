import { useState } from 'react';
import { PageHead } from '../components/Card';
import { SubTabs } from '../components/SubTabs';
import { PeopleList } from './PeopleList';
import { ProxySubmit } from './ProxySubmit';

const TABS = [
  { id: 'list', label: '一覧' },
  { id: 'proxy', label: '代理エントリー' },
] as const;
type Tab = (typeof TABS)[number]['id'];

/** 参加者: 一覧 (コードを発行した人と、プログラムを出した人を、1 人 1 行で。探して、その場で操作する)・代理エントリー。名前の承認は、「確認待ち」で行う */
export function PeoplePage({ serverUrl, jumpGroup, onJumpHandled }: { serverUrl: string; jumpGroup: number | null; onJumpHandled: () => void }) {
  const [tab, setTab] = useState<Tab>('list');
  /** 一覧の「代理でエントリー」から来たとき、最初から選んでおく人 */
  const [proxyFor, setProxyFor] = useState<string | undefined>(undefined);
  return (
    <section>
      <PageHead title="参加者" />
      <SubTabs
        tabs={TABS}
        value={tab}
        onChange={(t) => {
          if (t !== 'proxy') setProxyFor(undefined);
          setTab(t);
        }}
      />
      {tab === 'list' ? (
        <PeopleList
          serverUrl={serverUrl}
          jumpGroup={jumpGroup}
          onJumpHandled={onJumpHandled}
          onProxy={(userId) => {
            setProxyFor(userId);
            setTab('proxy');
          }}
        />
      ) : null}
      {tab === 'proxy' ? <ProxySubmit initialUserId={proxyFor} /> : null}
    </section>
  );
}
