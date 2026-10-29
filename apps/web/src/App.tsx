import { useEffect, useState } from 'react';
import { NavLink, Route, Routes, useLocation } from 'react-router';
import { Home } from './routes/Home';
import { Create } from './routes/Create';
import { StageMap } from './routes/learn/StageMap';
import { StagePage } from './routes/learn/Stage';
import { CreatePython } from './routes/CreatePython';
import { MapEditor } from './routes/maps/MapEditor';
import { Host } from './routes/battle/Host';
import { Lobby } from './routes/battle/Lobby';
import { Watch } from './routes/battle/Watch';
import { SettingsPage } from './routes/Settings';
import { Rules } from './routes/Rules';
import { Placeholder } from './routes/Placeholder';
import { t } from './i18n';
import { LEAGUE_URL } from './lib/league';
import { findStage } from './tutorial/data';
import { PixelIcon, type PixelIconName } from './components/PixelIcon';

// メインメニュー。上の段 (ホーム〜戦う、そのあとにリーグ) と、区切りの下の段 (マップ・設定)
const NAV_TOP: { to: string; icon: PixelIconName; label: string; end?: true }[] = [
  { to: '/', icon: 'home', label: t('ホーム'), end: true },
  { to: '/learn', icon: 'learn', label: t('学ぶ') },
  { to: '/create', icon: 'create', label: t('作る') },
  { to: '/battle', icon: 'battle', label: t('戦う') },
];
const NAV_BOTTOM: { to: string; icon: PixelIconName; label: string }[] = [
  { to: '/maps', icon: 'maps', label: t('マップ') },
  { to: '/settings', icon: 'settings', label: t('設定') },
];

// 左のメニューをたたんでいるか (端末ごとに覚える)
const NAV_COLLAPSED_KEY = 'blockly-chaser.nav.collapsed';

function loadCollapsed(): boolean {
  try {
    return localStorage.getItem(NAV_COLLAPSED_KEY) === '1';
  } catch {
    return false;
  }
}

// 画面ごとのタブの名前。訳さない (言語を切り替えても同じ名前のほうが、履歴や集計で扱いやすい)
const PAGE_TITLES: [prefix: string, title: string][] = [
  ['/learn/', 'ステージ'],
  ['/learn', '学ぶ'],
  ['/create/python', '作る (Python)'],
  ['/create', '作る'],
  ['/battle/host', '戦う (対戦をひらく)'],
  ['/battle/watch', '戦う (観戦)'],
  ['/battle', '戦う'],
  ['/maps', 'マップ'],
  ['/rules', 'ルール'],
  ['/settings', '設定'],
];

function pageTitle(pathname: string): string {
  const base = 'Blockly CHaser';
  if (pathname === '/') return `${base} - ホーム`;
  // ステージは、どのステージかが分かる名前にする
  if (pathname.startsWith('/learn/')) {
    let id = pathname.slice('/learn/'.length);
    try {
      id = decodeURIComponent(id);
    } catch {
      /* 壊れた文字は、そのまま探す (見つからなければ下の名前になる) */
    }
    const stage = findStage(id);
    if (stage) return `${base} - ${stage.name}`; // 名前が「ステージ 1-1」のように、もうステージと分かる形
  }
  const hit = PAGE_TITLES.find(([prefix]) => pathname === prefix || pathname.startsWith(prefix));
  return `${base} - ${hit ? hit[1] : 'ページが見つかりません'}`;
}

export function App() {
  // 画面が変わるたびに、タブの名前を付け替える
  const { pathname } = useLocation();
  useEffect(() => {
    document.title = pageTitle(pathname);
  }, [pathname]);
  const [collapsed, setCollapsed] = useState(loadCollapsed);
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
      <nav className="nav" aria-label="メインメニュー">
        {NAV_TOP.map((n) => (
          <NavLink key={n.to} to={n.to} end={n.end} className="nav__link">
            <PixelIcon name={n.icon} className="nav__icon" />
            {n.label}
          </NavLink>
        ))}
        {/* リーグの画面は別のページなので、画面の中の移動 (NavLink) ではなく、ふつうのリンクで開く */}
        {LEAGUE_URL ? (
          <a href={LEAGUE_URL} className="nav__link">
            <PixelIcon name="league" className="nav__icon" />
            {t('リーグ')}
          </a>
        ) : null}
        <hr className="nav__sep" />
        {NAV_BOTTOM.map((n) => (
          <NavLink key={n.to} to={n.to} className="nav__link">
            <PixelIcon name={n.icon} className="nav__icon" />
            {n.label}
          </NavLink>
        ))}
        {/* たたむボタンは横長の画面 (左にメニューがあるとき) だけ出す */}
        <button
          type="button"
          className="nav__toggle"
          onClick={toggle}
          aria-expanded={!collapsed}
          aria-label={toggleLabel}
          title={toggleLabel}
        >
          <span aria-hidden="true">{collapsed ? '»' : '«'}</span>
        </button>
      </nav>
      <main className="main">
        <Routes>
          <Route path="/" element={<Home />} />
          <Route path="/learn" element={<StageMap />} />
          <Route path="/learn/:stageId" element={<StagePage />} />
          <Route path="/create" element={<Create />} />
          <Route path="/create/python" element={<CreatePython />} />
          <Route path="/battle" element={<Lobby />} />
          <Route path="/battle/host" element={<Host />} />
          <Route path="/battle/watch" element={<Watch />} />
          <Route path="/maps" element={<MapEditor />} />
          <Route path="/settings" element={<SettingsPage />} />
          <Route path="/rules" element={<Rules />} />
          <Route path="*" element={<Placeholder title={t("ページが見つかりません")} />} />
        </Routes>
      </main>
    </div>
  );
}
