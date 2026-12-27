import { useCallback, useEffect, useRef, useState } from 'react';
import type { SettingsView } from '../shared/ipc';
import { bridge } from './bridge';
import { TABS, type Dest, type Page } from './nav';
import { DashboardPage } from './pages/DashboardPage';
import { GroupsSection, type GroupsTab } from './pages/GroupsSection';
import { PeoplePage } from './pages/PeoplePage';
import { RequestsPage, type RequestsTab } from './pages/RequestsPage';
import { RankingMenuPage } from './pages/RankingMenuPage';
import { ServerPage, type ServerTab } from './pages/ServerPage';

export function App() {
  const [settings, setSettings] = useState<SettingsView | null>(null);
  const [page, setPage] = useState<Page>('home');
  // 移った先の、メニューの中の区切り (指定がなければ、画面が自分で決める)
  const [requestsTab, setRequestsTab] = useState<RequestsTab | null>(null);
  const [groupsTab, setGroupsTab] = useState<GroupsTab | null>(null);
  const [serverTab, setServerTab] = useState<ServerTab | null>(null);
  // 「グループ」から、そのグループの人の一覧へ行くときの、絞り込み先
  const [peopleGroup, setPeopleGroup] = useState<number | null>(null);
  // 「グループ」から、そのグループの中の順位表へ行くときの、グループ
  const [rankingGroup, setRankingGroup] = useState<number | null>(null);
  // 確認待ちの件数 (メインが定期的に見に行く)。null: 取れない (設定がない・つながらない)
  const [pending, setPending] = useState<number | null>(null);
  // 件数が変わったら、申請の一覧とホームを読み直す
  const [refreshKey, setRefreshKey] = useState(0);
  const lastPending = useRef<number | null>(null);

  const configured = settings !== null && settings.serverUrl !== '' && settings.hasToken;

  /** 画面を移る。メニューの中の区切りを指す行き先 (申請の承認・接続) は、区切りも選ぶ */
  const go = useCallback((dest: Dest) => {
    setRequestsTab(dest === 'reviews' ? 'reviews' : dest === 'names' ? 'names' : null);
    setGroupsTab(dest === 'issue' ? 'issue' : null);
    setServerTab(dest === 'match' || dest === 'data' || dest === 'connection' ? dest : null);
    setPage(dest === 'reviews' || dest === 'names' ? 'requests' : dest === 'issue' ? 'groups' : dest === 'match' || dest === 'data' || dest === 'connection' ? 'server' : dest);
  }, []);

  useEffect(() => {
    void bridge.getSettings().then((s) => {
      setSettings(s);
      if (s.serverUrl === '' || !s.hasToken) go('connection');
    });
  }, [go]);

  // 件数は、開いたときに自分で取る (メインが押し出す知らせは、画面の準備前に届くと取りこぼすため)
  useEffect(() => {
    void bridge.getPending().then((count) => {
      lastPending.current = count;
      setPending(count);
    });
  }, []);

  useEffect(
    () =>
      bridge.onPending((count) => {
        setPending(count);
        if (count !== lastPending.current) {
          lastPending.current = count;
          setRefreshKey((k) => k + 1);
        }
      }),
    [],
  );
  // メインから (通知・トレイ) の移動。メインの名前 (reviews / settings) を、画面の行き先に直す
  useEffect(() => bridge.onNavigate((p) => go(p === 'settings' ? 'connection' : p === 'reviews' ? 'requests' : 'home')), [go]);

  // 承認・却下のあと、件数をすぐ更新する (次の定期確認を待たない)
  const refreshPending = useCallback(() => void bridge.checkNow(), []);
  // 画面を移ったときも、件数を見に行く (左下の件数と、ホームの件数がずれたままにならないように)
  useEffect(() => {
    if (configured) refreshPending();
  }, [page, configured, refreshPending]);

  if (settings === null) return null;
  // 接続の設定がまだのあいだは、「サーバー」(接続) だけが使える
  const current: Page = configured ? page : 'server';

  return (
    <div className="app">
      <nav className="nav no-print" aria-label="メニュー">
        <h1 className="nav__title">リーグの管理</h1>
        {TABS.map((t) => (
          <button key={t.page} type="button" className={t.page === current ? 'nav__item nav__item--active' : 'nav__item'} disabled={!configured && t.page !== 'server'} onClick={() => go(t.page)}>
            {t.label}
            {t.page === 'requests' && pending !== null && pending > 0 ? <span className="badge">{pending}</span> : null}
          </button>
        ))}
        <p className="nav__foot">{pending === null ? (configured ? '確認待ち: 取得できません' : '') : `確認待ち: ${pending} 件`}</p>
      </nav>
      <main className="main">
        {current === 'home' ? <DashboardPage refreshKey={refreshKey} go={go} /> : null}
        {current === 'requests' ? <RequestsPage initialTab={requestsTab} refreshKey={refreshKey} onChanged={refreshPending} /> : null}
        {current === 'people' ? <PeoplePage serverUrl={settings.serverUrl} jumpGroup={peopleGroup} onJumpHandled={() => setPeopleGroup(null)} /> : null}
        {current === 'groups' ? (
          <GroupsSection
            serverUrl={settings.serverUrl}
            initialTab={groupsTab}
            onShowMembers={(id) => {
              setPeopleGroup(id);
              go('people');
            }}
            onShowRanking={(id) => {
              setRankingGroup(id);
              go('ranking');
            }}
          />
        ) : null}
        {current === 'ranking' ? <RankingMenuPage jumpGroup={rankingGroup} onJumpHandled={() => setRankingGroup(null)} /> : null}
        {current === 'server' ? (
          <ServerPage
            settings={settings}
            configured={configured}
            initialTab={serverTab}
            onSaved={(s) => {
              setSettings(s);
              go('home');
            }}
          />
        ) : null}
      </main>
    </div>
  );
}
