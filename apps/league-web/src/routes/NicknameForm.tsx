import { useState, type FormEvent } from 'react';
import { api, type Me } from '../api';
import { t, tf } from '../i18n';

/**
 * ニックネームを申し込む入力 (最初のニックネームを決めるときと、付け直したいとき)。
 * 申し込んでも、管理者が確かめるまでは、いまの名前 (仮IDのままの人は、呼び名) のまま。承認待ちの間は、申し込み直すと置き換わる。
 */
export function NicknameForm({ me, onChange }: { me: Me; onChange: () => void }) {
  const req = me.nameRequest;
  const [value, setValue] = useState(req?.state === 'pending' ? req.nickname : '');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    const nickname = value.trim();
    if (!nickname) return;
    setBusy(true);
    setError(null);
    try {
      await api.requestNickname(nickname);
      onChange();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  };

  const cancel = async () => {
    setBusy(true);
    setError(null);
    try {
      await api.cancelNicknameRequest();
      setValue('');
      onChange();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <form className="league-form" onSubmit={submit}>
      {req?.state === 'pending' ? (
        <p className="notice league-ok" role="status">
          {tf('「{name}」を申し込みました。先生か管理者が確かめるまで、待ってください。', { name: req.nickname })}
        </p>
      ) : null}
      {req?.state === 'rejected' ? (
        <p className="notice" role="status">
          {tf('「{name}」は、使えませんでした。', { name: req.nickname })}
          {req.reason ? ` ${tf('理由: {reason}', { reason: req.reason })}` : ''}
        </p>
      ) : null}
      <label className="league-field">
        <span>{req?.state === 'pending' ? t('申し込み直す') : t('新しいニックネーム')}</span>
        <input type="text" className="input" maxLength={16} value={value} placeholder={t('例: はやぶさ')} onChange={(e) => setValue(e.target.value)} />
      </label>
      {error ? (
        <p className="notice" role="alert">
          {error}
        </p>
      ) : null}
      <div className="league-actions">
        <button className="btn btn--primary league-btn-sm" type="submit" disabled={busy || value.trim() === ''}>
          {busy ? t('送っています…') : req?.state === 'pending' ? t('申し込み直す') : t('申し込む')}
        </button>
        {req ? (
          <button className="btn league-btn-sm" type="button" disabled={busy} onClick={() => void cancel()}>
            {t('取り下げる')}
          </button>
        ) : null}
      </div>
    </form>
  );
}
