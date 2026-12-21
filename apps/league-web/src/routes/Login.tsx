import { useState, type FormEvent } from 'react';
import { Link } from 'react-router';
import { api, type Activity } from '../api';
import { PixelIcon } from '@blockly-chaser-web/components/PixelIcon';
import { t, tf } from '../i18n';

/**
 * 入口の画面 (Web で見つけた子が、一人で来る想定)。ここでは参加させない。
 * 大きなボタンは「作ってみる」(Blockly CHaser の「作る」へ)。作ったものを「リーグにエントリー」で送ると、そのまま参加になる
 * (受付中のとき。apps/web の LeagueSubmitDialog が、一般参加とエントリーをまとめて行う)。
 * 参加コードを持っている人 (講習会など) は、その下で入れる。
 */
export function Login({ onLogin, joinOpen, publicRanking, activity }: { onLogin: () => void; joinOpen: boolean; publicRanking: boolean; activity: Activity | null }) {
  return (
    <div className="page">
      <header className="page__head">
        <h1 className="page-title">{t('CHaser リーグ')}</h1>
      </header>
      <div className="page__scroll league-entry">
        <section className="card league-card">
          <p className="league-lead">{t('作ったプログラムをエントリーすると、ほかの人のプログラムと、自動で対戦します。')}</p>
          {activity ? <p className="league-sub">{tf('いま {players} 人が参加中・今日 {games} 試合', { players: activity.players, games: activity.gamesToday })}</p> : null}
          <a className="btn btn--primary btn--big" href="/create">
            {t('作ってみる')}
          </a>
          {joinOpen ? <p className="league-sub">{t('「作る」でプログラムを作って、「リーグにエントリー」を押すと、そのまま参加できます。')}</p> : null}
        </section>
        <CodeForm onLogin={onLogin} joinOpen={joinOpen} />
        {publicRanking ? (
          <Link to="/ranking" className="btn">
            {t('ランキングを見る')}
          </Link>
        ) : null}
        {/* 子ども向けと大人向けの説明を、並べて出す */}
        <p className="league-guide-links">
          <Link to="/guide">{t('あそびかた')}</Link>
          <Link to="/about">{t('保護者・先生の方へ')}</Link>
        </p>
      </div>
    </div>
  );
}

/** 参加コードで入る (講習会などで、コードをもらった人)。控えめに出す */
function CodeForm({ onLogin, joinOpen }: { onLogin: () => void; joinOpen: boolean }) {
  const [code, setCode] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      await api.login(code);
      onLogin();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <form className="card league-card league-card--quiet" onSubmit={submit}>
      <h2 className="league-h2">{t('参加コードを持っている人')}</h2>
      <label className="league-field">
        <span>{t('参加コード')}</span>
        <input
          className="input"
          value={code}
          onChange={(e) => setCode(e.target.value)}
          placeholder="XXXXX-XXXXX"
          autoComplete="off"
          autoCapitalize="characters"
          spellCheck={false}
          inputMode="text"
          maxLength={40}
        />
      </label>
      {error ? (
        <p className="notice" role="alert">
          {error}
        </p>
      ) : null}
      <button className="btn league-btn-sm" type="submit" disabled={busy || code.trim().length === 0}>
        {t('はじめる')}
      </button>
      {joinOpen ? null : <p className="league-sub">{t('参加コードは、先生か管理者からもらえます。自分だけのコードなので、ほかの人には教えないでね。')}</p>}
    </form>
  );
}
