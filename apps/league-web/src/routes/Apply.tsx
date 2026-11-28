import { useState, type FormEvent } from 'react';
import { Link } from 'react-router';
import { api, type ApplyStatus } from '../api';
import { dateTime } from '../format';
import { t, tf } from '../i18n';

/** 申請の入力の長さ (サーバーの LABEL_MAX と同じ) */
const NICKNAME_MAX = 16;

function errorText(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}

/** 受付キーで見た申請の状態 */
function StatusView({ status, onStart }: { status: ApplyStatus; onStart: (code: string) => void }) {
  switch (status.state) {
    case 'pending':
      return <p className="notice">{tf('ニックネーム「{name}」は、確認中です。しばらくしてから、もう一度見てください。', { name: status.nickname })}</p>;
    case 'rejected':
      return (
        <p className="notice" role="alert">
          {tf('「{name}」は、承認されませんでした。', { name: status.nickname })}
          {status.reason ? ` ${tf('理由: {reason}', { reason: status.reason })}` : ''} {t('ちがうニックネームで、もう一度申請できます。')}
        </p>
      );
    case 'approved':
      return (
        <div className="league-stack">
          <p className="notice league-ok" role="status">
            {tf('「{name}」が承認されました。あなたの招待コードです。', { name: status.nickname })}
          </p>
          <p className="league-key" aria-label={t('招待コード')}>
            {status.code}
          </p>
          <p className="league-sub">
            {status.expiresAt !== null ? `${tf('有効期限: {date}', { date: dateTime(status.expiresAt) })} ` : ''}
            {t('ほかの人に教えないでください。')}
          </p>
          <button type="button" className="btn btn--primary btn--big" onClick={() => onStart(status.code)}>
            {t('このコードではじめる')}
          </button>
        </div>
      );
    case 'reveal-ended':
      return <p className="notice">{t('承認されましたが、コードを見られる期間が過ぎました。管理者に伝えてください。')}</p>;
    case 'revoked':
      return <p className="notice">{t('この招待コードは、使えなくなりました。')}</p>;
    case 'expired':
      return <p className="notice">{t('この招待コードは、期限が切れました。もう一度申請してください。')}</p>;
  }
}

export function Apply({ open, onLogin }: { open: boolean; onLogin: () => void }) {
  const [nickname, setNickname] = useState('');
  // 人には見えない罠の項目 (ボットが埋めたら、サーバーは何も保存しない)
  const [website, setWebsite] = useState('');
  const [receipt, setReceipt] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const [key, setKey] = useState('');
  const [status, setStatus] = useState<ApplyStatus | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const r = await api.apply(nickname.trim(), website);
      setReceipt(r.receiptKey);
      setKey(r.receiptKey);
      setStatus(null);
    } catch (err) {
      setError(errorText(err));
    } finally {
      setBusy(false);
    }
  };

  const check = async (receiptKey: string) => {
    setBusy(true);
    setError(null);
    try {
      setStatus(await api.applyStatus(receiptKey));
    } catch (err) {
      setStatus(null);
      setError(errorText(err));
    } finally {
      setBusy(false);
    }
  };

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(receipt ?? '');
      setCopied(true);
    } catch {
      /* コピーできなくても、画面の受付キーを写せばよい */
    }
  };

  const start = async (code: string) => {
    setBusy(true);
    setError(null);
    try {
      await api.login(code);
      onLogin();
    } catch (err) {
      setError(errorText(err));
      setBusy(false);
    }
  };

  return (
    <div className="page">
      <header className="page__head">
        <h1 className="page-title">{t('招待コードの申請')}</h1>
      </header>
      <div className="page__scroll league-stack">
        {receipt === null ? (
          <form className="card league-card league-login" onSubmit={submit}>
            <h2 className="league-h2">{t('申請する')}</h2>
            <p className="league-sub">{t('ランキングに出るニックネームを決めて、申請してください。管理者が確認して、よければ招待コードを出します。')}</p>
            {open ? (
              <>
                <label className="league-field">
                  <span>{t('ニックネーム (ランキングに出ます。本名は書かないでください)')}</span>
                  <input
                    className="input"
                    value={nickname}
                    onChange={(e) => setNickname(e.target.value)}
                    maxLength={NICKNAME_MAX}
                    placeholder={t('例: はやぶさ号')}
                    autoComplete="off"
                  />
                </label>
                <div className="league-honey" aria-hidden="true">
                  <label>
                    Website
                    <input value={website} onChange={(e) => setWebsite(e.target.value)} tabIndex={-1} autoComplete="off" />
                  </label>
                </div>
                <button className="btn btn--primary btn--big" type="submit" disabled={busy || nickname.trim().length === 0}>
                  {busy ? t('送っています…') : t('申請する')}
                </button>
              </>
            ) : (
              <p className="notice">{t('いまは、申請を受け付けていません。')}</p>
            )}
          </form>
        ) : (
          <section className="card league-card league-login">
            <h2 className="league-h2">{t('申請しました')}</h2>
            <p>{t('次の「受付キー」を、必ず控えてください。管理者が確認したあと、この受付キーで招待コードを受け取れます。なくすと、もう一度申請することになります。')}</p>
            <p className="league-key" aria-label={t('受付キー')}>
              {receipt}
            </p>
            <div className="league-actions">
              <button type="button" className="btn" onClick={copy}>
                {copied ? t('コピーしました') : t('コピー')}
              </button>
              <button type="button" className="btn btn--primary" onClick={() => check(receipt)} disabled={busy}>
                {t('状態を見る')}
              </button>
            </div>
          </section>
        )}

        <section className="card league-card league-login">
          <h2 className="league-h2">{t('受付キーで状態を見る')}</h2>
          <label className="league-field">
            <span>{t('受付キー')}</span>
            <input
              className="input"
              value={key}
              onChange={(e) => setKey(e.target.value)}
              placeholder="XXXX-XXXX-XXXX"
              autoComplete="off"
              autoCapitalize="characters"
              spellCheck={false}
              maxLength={60}
            />
          </label>
          <button type="button" className="btn" onClick={() => check(key)} disabled={busy || key.trim().length === 0}>
            {t('見る')}
          </button>
          {status ? <StatusView status={status} onStart={start} /> : null}
        </section>

        {error ? (
          <p className="notice" role="alert">
            {error}
          </p>
        ) : null}
        <p>
          <Link to="/" className="btn">
            {t('招待コードを持っている人は、こちら')}
          </Link>
        </p>
      </div>
    </div>
  );
}
