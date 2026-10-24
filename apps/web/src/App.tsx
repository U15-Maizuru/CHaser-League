import { NavLink, Route, Routes } from 'react-router';
import { Home } from './routes/Home';
import { Placeholder } from './routes/Placeholder';

const NAV = [
  { to: '/', icon: '🏠', label: 'ホーム', end: true },
  { to: '/learn', icon: '📘', label: 'まなぶ' },
  { to: '/create', icon: '🧩', label: 'つくる' },
  { to: '/battle', icon: '⚔️', label: 'たたかう' },
  { to: '/maps', icon: '🗺️', label: 'マップ' },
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
      </nav>
      <main className="main">
        <Routes>
          <Route path="/" element={<Home />} />
          <Route path="/learn/*" element={<Placeholder title="まなぶ" note="チュートリアル (ステージ地図)" />} />
          <Route path="/create/*" element={<Placeholder title="つくる" note="ブロック基本 / 発展 / Python" />} />
          <Route path="/battle/*" element={<Placeholder title="たたかう" note="CPU対戦・ルーム参加・観戦" />} />
          <Route path="/maps/*" element={<Placeholder title="マップ" note="マップエディタ・一覧" />} />
          <Route path="*" element={<Placeholder title="ページが見つかりません" />} />
        </Routes>
      </main>
    </div>
  );
}
