import { useCallback, useEffect, useState } from 'react';
import { NavLink, Route, Routes, useLocation } from 'react-router';
import { ApiError, api, type Me } from './api';
import { t, tf } from './i18n';
import { Apply } from './routes/Apply';
import { Login } from './routes/Login';
import { MyPage } from './routes/MyPage';
import { PairView } from './routes/PairView';
import { RankingPage } from './routes/Ranking';

// Blockly CHaser の画面は別のページ (/) なので、ふつうのリンクで行き来する。
// 言葉の切り替えは Blockly CHaser と同じく設定画面だけ (設定は Blockly CHaser と共通なので、Blockly CHaser の設定画面で切り替える)。
const BLOCKLY_CHASER_LINKS = [
  { href: '/', icon: '🏠', label: t('ホーム') },
  { href: '/create', icon: '🧩', label: t('作る') },
] as const;

// 左のメニューをたたんでいるか。Blockly CHaser と同じ保存先なので、Blockly CHaser でたためばこちらもたたまれる
const NAV_COLLAPSED_KEY = 'blockly-chaser.nav.collapsed';

function loadCollapsed(): boolean {
  try {
    return localStorage.getItem(NAV_COLLAPSED_KEY) === '1';
  } catch {
    return false;
  }
}

// 画面ごとのタブの名前。訳さない (言語を切り替えても同じ名前のほうが、履歴や集計で扱いやすい)
function pageTitle(pathname: string, loggedIn: boolean): string {
  const base = 'CHaser リーグ';
  if (pathname.startsWith('/ranking')) return `${base} - ランキング`;
  if (pathname.startsWith('/pairs/')) return `${base} - ペア`;
  if (pathname.startsWith('/apply')) return `${base} - 参加の申込み`;
  return loggedIn ? `${base} - マイページ` : `${base} - ログイン`;
}

export function App() {
  // undefined: 確かめている途中 / null: ログインしていない
  const [me, setMe] = useState<Me | null | undefined>(undefined);
  const [error, setError] = useState<string | null>(null);
  const [collapsed, setCollapsed] = useState(loadCollapsed);
  // 公開申請 (見知らぬ人が、ニックネーム案を出して招待コードを申し込む) を受け付けているか (サーバーの LEAGUE_APPLY_MODE)
  const [applyOpen, setApplyOpen] = useState(false);
  // ランキングを、ログインしていない人にも見せているか (管理アプリで、期限つきで公開しているとき)
  const [publicRanking, setPublicRanking] = useState(false);
  // 管理者のお知らせ (「メンテナンス中」など)。画面の上に出す
  const [notice, setNotice] = useState<string | null>(null);

  const reload = useCallback(async () => {
    try {
      setMe(await api.me());
      setError(null);
    } catch (e) {
      if (e instanceof ApiError && e.status === 401) setMe(null);
      else setError(e instanceof Error ? e.message : String(e));
    }
  }, []);

  useEffect(() => void reload(), [reload]);
  // 公開の設定・受付・お知らせは、管理者が途中で切り替えるので、ときどき読み直す (画面が見えているときだけ)
  useEffect(() => {
    const load = () => {
      if (document.visibilityState === 'hidden') return;
      api
        .info()
        .then((r) => {
          setApplyOpen(r.applyOpen);
          setPublicRanking(r.publicRanking);
          setNotice(r.notice);
        })
        .catch(() => undefined); // わからなければ、申請の入口などを出さない
    };
    load();
    const timer = setInterval(load, 60_000);
    document.addEventListener('visibilitychange', load);
    return () => {
      clearInterval(timer);
      document.removeEventListener('visibilitychange', load);
    };
  }, []);
  // 画面が変わるたびに、タブの名前を付け替える (ログインの確認中は、前の名前のまま)
  const { pathname } = useLocation();
  useEffect(() => {
    if (me !== undefined) document.title = pageTitle(pathname, me !== null);
  }, [pathname, me]);
  const logout = async () => {
    await api.logout().catch(() => undefined);
    setMe(null);
  };

  const toggle = () => {
    const next = !collapsed;
    setCollapsed(next);
    try {
      localStorage.setItem(NAV_COLLAPSED_KEY, next ? '1' : '0');
    } catch {
      /* 覚えられなくても切り替えはできる */
    }
  };
  const toggleLabel = collapsed ? t('メニューを開く') : t('メニューをたたむ');

  return (
    <div className={collapsed ? 'shell shell--nav-collapsed' : 'shell'}>
      <nav className="nav" aria-label={t('リーグのメニュー')}>
        {BLOCKLY_CHASER_LINKS.map((n) => (
          <a key={n.href} href={n.href} className="nav__link">
            <span className="nav__icon" aria-hidden="true">
              {n.icon}
            </span>
            {n.label}
          </a>
        ))}
        <NavLink to="/" end className="nav__link">
          <span className="nav__icon" aria-hidden="true">
            🏆
          </span>
          {t('マイページ')}
        </NavLink>
        {me || publicRanking ? (
          <NavLink to="/ranking" className="nav__link">
            <span className="nav__icon" aria-hidden="true">
              📊
            </span>
            {t('ランキング')}
          </NavLink>
        ) : null}
        <a href="/settings" className="nav__link">
          <span className="nav__icon" aria-hidden="true">
            ⚙️
          </span>
          {t('設定')}
        </a>
        <button type="button" className="nav__toggle" onClick={toggle} aria-expanded={!collapsed} aria-label={toggleLabel} title={toggleLabel}>
          <span aria-hidden="true">{collapsed ? '»' : '«'}</span>
        </button>
      </nav>
      <main className="main">
        {notice ? (
          <p className="league-notice" role="status">
            {notice}
          </p>
        ) : null}
        {me ? (
          // ログインしていることを、どの画面でも見えるようにする (共用のパソコンで、前の人のままにしないため)
          <p className="login-badge" role="status">
            <span aria-hidden="true">👤</span> {tf('{name} でログイン中', { name: me.nickname })}
            {me.provisional ? <span className="login-badge__sub"> {t('(ニックネームは、まだ決まっていません)')}</span> : null}
          </p>
        ) : null}
        {error ? (
          <div className="page">
            <div className="page__scroll">
              <p className="notice" role="alert">
                {t('サーバーにつながりません。しばらくしてから、もう一度開いてください。')} ({error})
              </p>
            </div>
          </div>
        ) : me === undefined ? null : me === null ? (
          <Routes>
            {publicRanking ? <Route path="/ranking" element={<RankingPage me={null} />} /> : null}
            <Route path="/apply" element={<Apply open={applyOpen} onLogin={reload} />} />
            <Route path="*" element={<Login onLogin={reload} applyOpen={applyOpen} publicRanking={publicRanking} />} />
          </Routes>
        ) : (
          <Routes>
            <Route path="/" element={<MyPage me={me} onChange={reload} onLogout={logout} />} />
            <Route path="/ranking" element={<RankingPage me={me} />} />
            <Route path="/pairs/:id" element={<PairView me={me} />} />
            <Route path="*" element={<MyPage me={me} onChange={reload} onLogout={logout} />} />
          </Routes>
        )}
      </main>
    </div>
  );
}
