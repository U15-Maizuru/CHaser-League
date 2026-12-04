import { useState, type FormEvent } from 'react';
import { Link } from 'react-router';
import { api } from '../api';
import { t } from '../i18n';

export function Login({ onLogin, applyOpen, publicRanking }: { onLogin: () => void; applyOpen: boolean; publicRanking: boolean }) {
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
    <div className="page">
      <header className="page__head">
        <h1 className="page-title">{t("CHaser リーグ")}</h1>
      </header>
      <div className="page__scroll">
        <form className="card league-card league-login" onSubmit={submit}>
          <p>{t("作ったプログラムをエントリーすると、ほかの人のプログラムと自動で対戦して、ランキングが出ます。")}</p>
          <label className="league-field">
            <span>{t("招待コード")}</span>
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
          <button className="btn btn--primary btn--big" type="submit" disabled={busy || code.trim().length === 0}>
            {t("はじめる")}
          </button>
          <p className="league-sub">{t("招待コードは、管理者から受け取ってください。ほかの人に教えないでください。")}</p>
        </form>
        {applyOpen ? (
          <p>
            <Link to="/apply" className="btn">
              {t('招待コードをもらう (申請する)')}
            </Link>
          </p>
        ) : null}
        {publicRanking ? (
          <p>
            <Link to="/ranking" className="btn">
              {t('ランキングを見る')}
            </Link>
          </p>
        ) : null}
      </div>
    </div>
  );
}
