import { Link } from 'react-router';

const TILES = [
  { to: '/learn', icon: '📘', title: 'まなぶ', desc: 'ステージをクリアしながらプログラミングを学ぼう' },
  { to: '/create', icon: '🧩', title: 'つくる', desc: 'ブロックやPythonで自分のプログラムを作ろう' },
  { to: '/battle', icon: '⚔️', title: 'たたかう', desc: 'CPUや友だちと対戦・観戦しよう' },
  { to: '/maps', icon: '🗺️', title: 'マップ', desc: '自分だけのマップを作ろう' },
] as const;

export function Home() {
  return (
    <>
      <h1 className="page-title">Blockly CHaser</h1>
      <div className="tile-grid">
        {TILES.map((t) => (
          <Link key={t.to} to={t.to} className="card tile">
            <span className="tile__icon" aria-hidden="true">
              {t.icon}
            </span>
            <span className="tile__title">{t.title}</span>
            <span className="tile__desc">{t.desc}</span>
          </Link>
        ))}
      </div>
    </>
  );
}
