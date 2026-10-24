import { NavLink, Route, Routes } from 'react-router';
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
import { Placeholder } from './routes/Placeholder';
import { changeLang, currentLang, LANG_LABEL, t, type Lang } from './i18n';

const NAV = [
  { to: '/', icon: '🏠', label: t("ホーム"), end: true },
  { to: '/learn', icon: '📘', label: t("学ぶ") },
  { to: '/create', icon: '🧩', label: t("作る") },
  { to: '/battle', icon: '⚔️', label: t("戦う") },
  { to: '/maps', icon: '🗺️', label: t('マップ') },
  { to: '/settings', icon: '⚙️', label: t('設定') },
] as const;

export function App() {
  return (
    <div className="shell">
      <nav className="nav" aria-label="メインメニュー">
        {NAV.map((n) => (
          <NavLink key={n.to} to={n.to} end={'end' in n} className="nav__link">
            <span className="nav__icon" aria-hidden="true">
              {n.icon}
            </span>
            {n.label}
          </NavLink>
        ))}
        {/* ことばの切り替え: 押すと、もう一方の言語になる (ページを読み込み直す) */}
        <button
          className="nav__link nav__lang"
          onClick={() => changeLang((currentLang() === 'ja' ? 'ja-k' : 'ja') as Lang)}
          aria-label={t("表示する言葉を切り替える")}
          title={t("表示する言葉を切り替える")}
        >
          <span className="nav__icon" aria-hidden="true">
            あ
          </span>
          {LANG_LABEL[currentLang() === 'ja' ? 'ja-k' : 'ja']}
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
          <Route path="*" element={<Placeholder title={t("ページが見つかりません")} />} />
        </Routes>
      </main>
    </div>
  );
}
