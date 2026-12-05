import { Link } from 'react-router';
import { t } from '../i18n';
import { LEAGUE_URL } from '../lib/league';

const TILES = [
  { to: '/learn', icon: '📘', title: t("学ぶ"), desc: t("ステージをクリアしながらプログラミングを学ぼう") },
  { to: '/create', icon: '🧩', title: t("作る"), desc: t("ブロックやPythonで自分のプログラムを作ろう") },
  { to: '/battle', icon: '⚔️', title: t("戦う"), desc: t("CPUや友だちと対戦・観戦しよう") },
  { to: '/maps', icon: '🗺️', title: t('マップ'), desc: t("自分だけのマップを作ろう") },
  { to: '/rules', icon: '📖', title: t('ルール'), desc: t('CHaser のルールを確かめよう') },
] as const;

export function Home() {
  return (
    <div className="page">
      <header className="page__head">
        <h1 className="page-title">Blockly CHaser</h1>
      </header>
      <div className="page__scroll">
        <div className="menu-grid">
          {TILES.map((t) => (
            <Link key={t.to} to={t.to} className="card menu-tile">
              <span className="menu-tile__icon" aria-hidden="true">
                {t.icon}
              </span>
              <span className="menu-tile__title">{t.title}</span>
              <span className="menu-tile__desc">{t.desc}</span>
            </Link>
          ))}
          {LEAGUE_URL ? (
            // リーグの画面は別のページなので、画面の中の移動 (Link) ではなく、ふつうのリンクで開く
            <a href={LEAGUE_URL} className="card menu-tile">
              <span className="menu-tile__icon" aria-hidden="true">
                🏆
              </span>
              <span className="menu-tile__title">{t("リーグ")}</span>
              <span className="menu-tile__desc">{t("作ったプログラムをエントリーして、みんなと自動で対戦しよう")}</span>
            </a>
          ) : null}
        </div>
      </div>
    </div>
  );
}
