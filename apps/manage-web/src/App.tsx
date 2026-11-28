import { useCallback, useEffect, useState, type ReactNode } from 'react';
import { Requests } from './Requests';
import { Home } from './Home';
import { Pair } from './Pair';
import { People } from './People';
import { Ranking } from './Ranking';
import { Settings } from './Settings';
import { ApiError, api, type Me } from './api';
import { TABS, TAB_LABEL, hashOf, pairCodeFrom, tabFrom, type Tab } from './route';
import { UnauthorizedContext, useLoad } from './ui';

type Auth = { kind: 'checking' } | { kind: 'unpaired' } | { kind: 'offline'; message: string } | { kind: 'ready'; me: Me };

export function App(): ReactNode {
  const [hash, setHash] = useState(() => location.hash);
  const [auth, setAuth] = useState<Auth>({ kind: 'checking' });

  const loadMe = useCallback(async (): Promise<void> => {
    try {
      setAuth({ kind: 'ready', me: await api.me() });
    } catch (e) {
      if (e instanceof ApiError && e.status === 401) setAuth({ kind: 'unpaired' });
      else setAuth({ kind: 'offline', message: e instanceof Error ? e.message : String(e) });
    }
  }, []);

  useEffect(() => {
    UnauthorizedContext.notify = () => setAuth({ kind: 'unpaired' });
    const onHash = (): void => setHash(location.hash);
    window.addEventListener('hashchange', onHash);
    void loadMe();
    return () => {
      window.removeEventListener('hashchange', onHash);
      UnauthorizedContext.notify = null;
    };
  }, [loadMe]);

  const pairCode = pairCodeFrom(hash);
  if (pairCode) {
    return (
      <Pair
        code={pairCode}
        onPaired={() => {
          setHash(location.hash);
          setAuth({ kind: 'checking' });
          void loadMe();
        }}
      />
    );
  }
  if (auth.kind === 'checking')
    return (
      <p className="muted center" style={{ paddingTop: 80 }}>
        読み込み中…
      </p>
    );
  if (auth.kind === 'unpaired') return <Pair code={null} onPaired={() => void loadMe()} />;
  if (auth.kind === 'offline') {
    return (
      <div className="pair">
        <h1>つながりません</h1>
        <p className="error">{auth.message}</p>
        <div className="row">
          <button type="button" className="btn primary" onClick={() => (setAuth({ kind: 'checking' }), void loadMe())}>
            もう一度ためす
          </button>
        </div>
      </div>
    );
  }
  return <Main me={auth.me} tab={tabFrom(hash)} reloadMe={loadMe} onSignedOut={() => setAuth({ kind: 'unpaired' })} />;
}

function Main({ me, tab, reloadMe, onSignedOut }: { me: Me; tab: Tab; reloadMe: () => Promise<void>; onSignedOut: () => void }): ReactNode {
  const status = useLoad(() => api.status(), 30_000);
  const go = (t: Tab): void => {
    location.hash = hashOf(t);
  };
  // 確認待ち = 確かめ待ち + 本人が出した、ニックネームの申請
  const pending = (status.data?.status.reviewCount ?? 0) + (status.data?.status.nameRequestCount ?? 0);

  return (
    <div className="app">
      <header className="top">
        <h1>{TAB_LABEL[tab]}</h1>
        <span className="muted small">{me.device.name}</span>
      </header>
      <main>
        {tab === 'home' ? <Home load={status} go={go} /> : null}
        {tab === 'reviews' ? <Requests onChanged={() => void status.reload()} /> : null}
        {tab === 'people' ? <People /> : null}
        {tab === 'ranking' ? <Ranking /> : null}
        {tab === 'settings' ? <Settings me={me} onChanged={() => void reloadMe()} onSignedOut={onSignedOut} /> : null}
      </main>
      <nav className="tabs" aria-label="メニュー">
        {TABS.map((t) => (
          <button key={t} type="button" aria-current={t === tab ? 'page' : undefined} onClick={() => go(t)}>
            {TAB_LABEL[t]}
            {t === 'reviews' && pending > 0 ? <span className="dot">{pending}</span> : null}
          </button>
        ))}
      </nav>
    </div>
  );
}
