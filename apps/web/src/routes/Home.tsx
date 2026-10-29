// ホーム。COOL と HOT が向かい合う帯 (VS) と、学ぶ・作る・戦うの入口、リーグの入口 (あるときだけ)。
// マップとルールは、下の小さなリンクから (メニューにもマップはある)。

import { Link } from 'react-router';
import { t } from '../i18n';
import { LEAGUE_URL } from '../lib/league';
import { PixelIcon } from '../components/PixelIcon';
import './Home.css';

const TILE = (name: string) => `/images/tiles/${name}.svg`;

const ART = (name: string) => `/images/home/${name}.svg`;

// 学ぶは本、作るはつながったブロック、戦うは上の帯と同じ向かい合った COOL と HOT
const CARDS = [
  { to: '/learn', art: [ART('learn')], title: t('学ぶ'), desc: t('ステージをクリアしながらプログラミングを学ぼう') },
  { to: '/create', art: [ART('create')], title: t('作る'), desc: t('ブロックやPythonで自分のプログラムを作ろう') },
  { to: '/battle', art: [TILE('cool'), TILE('hot')], title: t('戦う'), desc: t('CPUや友だちと対戦・観戦しよう') },
];

export function Home() {
  return (
    <div className="page home">
      <div className="page__scroll home__scroll">
        <section className="home-hero">
          <h1 className="home-hero__title">Blockly CHaser</h1>
          <p className="home-hero__lead">{t('きみのプログラムで、勝負だ。')}</p>
          <div className="home-hero__vs">
            <figure className="home-hero__player">
              <img className="px" src={TILE('cool')} alt="" />
              <figcaption>COOL</figcaption>
            </figure>
            <span className="home-hero__vs-mark" aria-label="VS">
              VS
            </span>
            <figure className="home-hero__player home-hero__player--hot">
              <img className="px" src={TILE('hot')} alt="" />
              <figcaption>HOT</figcaption>
            </figure>
          </div>
        </section>

        <nav className="home-cards" aria-label={t('はじめる')}>
          {CARDS.map((c) => (
            <Link key={c.to} to={c.to} className="home-card">
              <span className={`home-card__icons home-card__icons--${c.art.length}`} aria-hidden="true">
                {c.art.map((src) => (
                  <img key={src} className="px" src={src} alt="" />
                ))}
              </span>
              <span className="home-card__text">
                <span className="home-card__title">{c.title}</span>
                <span className="home-card__desc">{c.desc}</span>
              </span>
            </Link>
          ))}
        </nav>

        {LEAGUE_URL ? (
          // リーグの画面は別のページなので、画面の中の移動 (Link) ではなく、ふつうのリンクで開く
          <a href={LEAGUE_URL} className="home-league">
            <PixelIcon name="league" size={44} />
            <span className="home-card__text">
              <span className="home-card__title">{t('リーグ')}</span>
              <span className="home-league__desc">{t('作ったプログラムをエントリーして、みんなと自動で対戦しよう')}</span>
            </span>
            <PixelIcon name="chevron" size={28} className="home-league__go" />
          </a>
        ) : null}

        <div className="home-links">
          <Link to="/maps" className="btn">
            <img className="px" src={ART('maps')} width={22} height={22} alt="" />
            {t('マップを作る')}
          </Link>
          <Link to="/rules" className="btn">
            <PixelIcon name="rules" size={22} />
            {t('ルールを確かめる')}
          </Link>
        </div>
      </div>
    </div>
  );
}
