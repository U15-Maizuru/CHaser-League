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
          <Route path="/learn" element={<StageMap />} />
          <Route path="/learn/:stageId" element={<StagePage />} />
          <Route path="/create" element={<Create />} />
          <Route path="/create/python" element={<CreatePython />} />
          <Route path="/battle" element={<Lobby />} />
          <Route path="/battle/host" element={<Host />} />
          <Route path="/battle/watch" element={<Watch />} />
          <Route path="/maps" element={<MapEditor />} />
          <Route path="*" element={<Placeholder title="ページが見つかりません" />} />
        </Routes>
      </main>
    </div>
  );
}
