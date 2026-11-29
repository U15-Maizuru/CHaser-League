import { useState } from 'react';
import { PageHead } from '../components/Card';
import { SubTabs } from '../components/SubTabs';
import { ApplicationsPage } from './ApplicationsPage';
import { IssuePage } from './IssuePage';

const TABS = [
  { id: 'applications', label: '申請の承認' },
  { id: 'issue', label: '一括発行' },
] as const;
export type CodeIssueTab = (typeof TABS)[number]['id'];

/**
 * コード発行: 招待コードを出す入口 2 つ。申請の承認 (本人が出したニックネームを見て承認する) と、一括発行 (名簿から発行する)。
 * 発行したコードの再表示・期限の延長・印刷・失効は、「参加者」の一覧で行う。
 * 最初に開く区切りは、承認待ちがあるときだけ「申請の承認」。なければ「一括発行」
 */
export function CodeIssuePage({
  serverUrl,
  initialTab,
  pending,
  refreshKey,
  onChanged,
}: {
  serverUrl: string;
  initialTab: CodeIssueTab | null;
  /** 承認待ちの件数 (取れないときは null) */
  pending: number | null;
  refreshKey: number;
  onChanged: () => void;
}) {
  const [tab, setTab] = useState<CodeIssueTab>(initialTab ?? (pending !== null && pending > 0 ? 'applications' : 'issue'));
  return (
    <section>
      <PageHead title="コード発行" />
      <SubTabs tabs={TABS} value={tab} onChange={setTab} />
      {tab === 'applications' ? <ApplicationsPage refreshKey={refreshKey} onChanged={onChanged} /> : null}
      {tab === 'issue' ? <IssuePage serverUrl={serverUrl} /> : null}
    </section>
  );
}
