import { useCallback, useEffect, useState } from 'react';
import { Link, Route, Routes, useLocation } from 'react-router';
import { ApiError, api, type Activity, type Contact, type Me } from './api';
import { t } from './i18n';
import { About } from './routes/About';
import { Guide } from './routes/Guide';
import { Login } from './routes/Login';
import { LogoutContext } from './routes/LogoutButton';
import { MyPage } from './routes/MyPage';
import { PairView } from './routes/PairView';
import { RankingPage } from './routes/Ranking';
import { PixelIcon, type PixelIconName } from '@blockly-chaser-web/components/PixelIcon';

// Blockly CHaser の画面は別のページ (/) なので、ふつうのリンクで行き来する。
// 言葉の切り替えは Blockly CHaser と同じく設定画面だけ (設定は Blockly CHaser と共通なので、Blockly CHaser の設定画面で切り替える)。
// メニューは Blockly CHaser と同じ並び。「リーグ」の下に、リーグの中の項目 (マイページ・ランキング・あそびかた) が開く
const BLOCKLY_CHASER_TOP: { href: string; icon: PixelIconName; label: string }[] = [
  { href: '/', icon: 'home', label: t('ホーム') },
  { href: '/learn', icon: 'learn', label: t('学ぶ') },
  { href: '/create', icon: 'create', label: t('作る') },
  { href: '/battle', icon: 'battle', label: t('戦う') },
];
const BLOCKLY_CHASER_BOTTOM: { href: string; icon: PixelIconName; label: string }[] = [
  { href: '/maps', icon: 'maps', label: t('マップ') },
  { href: '/settings', icon: 'settings', label: t('設定') },
];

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
  if (pathname.startsWith('/guide')) return `${base} - あそびかた`;
  if (pathname.startsWith('/about')) return `${base} - 保護者・先生の方へ`;
  return loggedIn ? `${base} - マイページ` : `${base} - ログイン`;
}

/**
 * メニューのどれを選ばれた状態にするか。
 * 対戦の記録 (/pairs/…) はマイページから開くのでマイページ、保護者・先生の方へ (/about) はあそびかたから開くのであそびかた。
 * ほかはマイページ (ログインしていなければ、どのパスでも入口が出る。ログイン中の知らないパスは、マイページが出る)
 */
function menuSection(pathname: string, rankingVisible: boolean): 'home' | 'ranking' | 'guide' {
  if (pathname.startsWith('/ranking')) return rankingVisible ? 'ranking' : 'home';
  if (pathname.startsWith('/guide') || pathname.startsWith('/about')) return 'guide';
  return 'home';
}

export function App() {
  // undefined: 確かめている途中 / null: ログインしていない
  const [me, setMe] = useState<Me | null | undefined>(undefined);
  const [error, setError] = useState<string | null>(null);
  const [collapsed, setCollapsed] = useState(loadCollapsed);
  // 一般参加 (「参加する」を押すだけで参加できる) を受け付けているか (管理アプリで、期限つきで開く)
  const [joinOpen, setJoinOpen] = useState(false);
  // ランキングを、ログインしていない人にも見せているか (管理アプリで、期限つきで公開しているとき)
  const [publicRanking, setPublicRanking] = useState(false);
  // 管理者のお知らせ (「メンテナンス中」など)。画面の上に出す
  const [notice, setNotice] = useState<string | null>(null);
  // 入口の画面に見せる、にぎわい (参加者の数・今日の試合の数)
  const [activity, setActivity] = useState<Activity | null>(null);
  // 「保護者・先生の方へ」に出す、運営者の名前と連絡先 (管理アプリで決める)
  const [contact, setContact] = useState<Contact | null>(null);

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
          setJoinOpen(r.joinOpen);
          setPublicRanking(r.publicRanking);
          setNotice(r.notice);
          setActivity(r.activity ?? null);
          setContact(r.contact ?? null);
        })
        .catch(() => undefined); // わからなければ、「参加する」などを出さない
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
  // ランキングを見られないとき (ログインしていなくて、公開もしていない) は、/ranking でも入口が出るので、最初の項目
  const section = menuSection(pathname, Boolean(me) || publicRanking);
  // リーグの中の項目。ログインしていなければ、最初の項目は入口 (ログイン)
  const subnav = (className: string) => (
    <>
      <Link to="/" className={className} aria-current={section === 'home' ? 'page' : undefined}>
        {me ? t('マイページ') : t('ログイン')}
      </Link>
      {me || publicRanking ? (
        <Link to="/ranking" className={className} aria-current={section === 'ranking' ? 'page' : undefined}>
          {t('ランキング')}
        </Link>
      ) : null}
      <Link to="/guide" className={className} aria-current={section === 'guide' ? 'page' : undefined}>
        {t('あそびかた')}
      </Link>
    </>
  );

  return (
    <div className={collapsed ? 'shell shell--nav-collapsed' : 'shell'}>
      <nav className="nav" aria-label={t('リーグのメニュー')}>
        {BLOCKLY_CHASER_TOP.map((n) => (
          <a key={n.href} href={n.href} className="nav__link">
            <PixelIcon name={n.icon} className="nav__icon" />
            {n.label}
          </a>
        ))}
        <div className="nav__group">
          <Link to="/" className="nav__link">
            <PixelIcon name="league" className="nav__icon" />
            {t('リーグ')}
          </Link>
          {subnav('nav__sub')}
        </div>
        <hr className="nav__sep" />
        {BLOCKLY_CHASER_BOTTOM.map((n) => (
          <a key={n.href} href={n.href} className="nav__link">
            <PixelIcon name={n.icon} className="nav__icon" />
            {n.label}
          </a>
        ))}
        <button type="button" className="nav__toggle" onClick={toggle} aria-expanded={!collapsed} aria-label={toggleLabel} title={toggleLabel}>
          <span aria-hidden="true">{collapsed ? '»' : '«'}</span>
        </button>
      </nav>
      <LogoutContext.Provider value={logout}>
        <main className="main">
          {/* 狭い画面 (メニューが下の帯) では、リーグの中の項目をここにタブで出す */}
          <nav className="league-subnav" aria-label={t('リーグの中のメニュー')}>
            {subnav('league-subnav__link')}
          </nav>
          {notice ? (
            <p className="league-notice" role="status">
              {notice}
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
              <Route path="/guide" element={<Guide />} />
              <Route path="/about" element={<About contact={contact} />} />
              <Route path="*" element={<Login onLogin={reload} joinOpen={joinOpen} publicRanking={publicRanking} activity={activity} />} />
            </Routes>
          ) : (
            <Routes>
              <Route path="/" element={<MyPage me={me} onChange={reload} />} />
              <Route path="/ranking" element={<RankingPage me={me} />} />
              <Route path="/pairs/:id" element={<PairView me={me} />} />
              <Route path="/guide" element={<Guide />} />
              <Route path="/about" element={<About contact={contact} />} />
              <Route path="*" element={<MyPage me={me} onChange={reload} />} />
            </Routes>
          )}
        </main>
      </LogoutContext.Provider>
    </div>
  );
}
