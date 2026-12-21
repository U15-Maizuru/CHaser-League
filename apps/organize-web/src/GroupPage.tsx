// 講座 (グループ) 1 つ。タブで 1 つずつ見せる: 参加者 (名前の申請を上に)・発行・順位表と対戦の記録の再生・設定。
// コードが出る操作 (発行・コードを見る・カードの印刷・CSV) は、その場でパスキーを確かめ直す (withStepUp)。

import { useEffect, useState, type ReactNode } from 'react';
import { api, type OrganizerGroupView, type OrganizerMeView, type OrganizerPersonView } from './api';
import type { Card } from './group/card';
import { Issue } from './group/Issue';
import { NameRequests } from './group/NameRequests';
import { People } from './group/People';
import { PrintCards } from './group/PrintCards';
import { Ranking, ReplaySection } from './group/Records';
import { Settings } from './group/Settings';
import { Tabs, type Tab } from './group/Tabs';
import { useLoad } from './ui';

export function GroupPage({ me, group, onChanged, onBack }: { me: OrganizerMeView; group: OrganizerGroupView; onChanged: () => Promise<void>; onBack: () => void }): ReactNode {
  const people = useLoad(() => (group.pending ? Promise.resolve([] as OrganizerPersonView[]) : api.people(group.id)), 60_000);
  const [printing, setPrinting] = useState<Card[] | null>(null);
  const [picked, setPicked] = useState<Tab | null>(null);
  // 最初は「参加者」。まだだれもいない講座は「発行」から (発行したら、人が増えても「発行」に留める。出したコードを見せるため)
  const tab: Tab = picked ?? (people.data && people.data.length === 0 ? 'issue' : 'people');
  const nameRequests = (people.data ?? []).filter((p) => p.nameRequest).length;
  const refresh = async (): Promise<void> => {
    await Promise.all([people.reload(), onChanged()]);
  };

  useEffect(() => {
    if (!printing) return;
    const done = (): void => setPrinting(null);
    window.addEventListener('afterprint', done);
    const t = setTimeout(() => window.print(), 50);
    return () => {
      clearTimeout(t);
      window.removeEventListener('afterprint', done);
    };
  }, [printing]);

  return (
    <>
      <div className="no-print">
        <button type="button" className="btn link" onClick={onBack}>
          ← 講座の一覧
        </button>
        <h2 className="page-title">
          {group.name} {group.pending ? <span className="badge">承認待ち</span> : null}
        </h2>
        {group.pending ? (
          <>
            <p className="card card--warn">この講座は、管理者の承認を待っています。承認されると、参加コードを発行できます (通知をオンにしていれば、スマホに届きます)。</p>
            <Settings group={group} people={[]} onChanged={refresh} onDeleted={onBack} />
          </>
        ) : (
          <>
            <Tabs tab={tab} onPick={setPicked} nameRequests={nameRequests} />
            {/* 切り替えても、発行したばかりのコードなどが消えないように、かくすだけにする */}
            <div role="tabpanel" hidden={tab !== 'people'}>
              <NameRequests people={people.data ?? []} onChanged={refresh} />
              <People me={me} group={group} load={people} onChanged={refresh} onPrint={setPrinting} onIssue={() => setPicked('issue')} />
            </div>
            <div role="tabpanel" hidden={tab !== 'issue'}>
              <Issue me={me} group={group} onIssued={async () => (setPicked('issue'), await refresh())} onPrint={setPrinting} />
            </div>
            <div role="tabpanel" hidden={tab !== 'records'}>
              <Ranking group={group} />
              <ReplaySection group={group} />
            </div>
            <div role="tabpanel" hidden={tab !== 'settings'}>
              <Settings group={group} people={people.data ?? []} onChanged={refresh} onDeleted={onBack} />
            </div>
          </>
        )}
      </div>
      {printing ? <PrintCards group={group.name} cards={printing} /> : null}
    </>
  );
}
