import { createContext, useContext, useState } from 'react';
import { Modal } from '@blockly-chaser-web/components/Modal';
import { saveLeagueCode } from '@blockly-chaser-web/lib/leagueCodeFile';
import { api } from '../api';
import { t } from '../i18n';

/** ログアウトする (App が渡す。サーバーのログアウトと、画面の切り替え) */
export const LogoutContext = createContext<(() => Promise<void>) | null>(null);

/**
 * ログアウトのボタン。押すと、すぐにはログアウトせず、参加コードを見せて確かめる
 * (メモせずにログアウトすると、戻ってこられないため。とくに一般参加の人は、運営の人に聞くこともできない)。
 * small: 見出しの「〇〇 でログイン中」の横に置く、小さいボタン
 */
export function LogoutButton({ name, small = false }: { name: string; small?: boolean }) {
  const logout = useContext(LogoutContext);
  const [open, setOpen] = useState(false);
  const [code, setCode] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  if (!logout) return null;

  const start = async () => {
    setOpen(true);
    setError(null);
    try {
      setCode((await api.myCode()).code);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
  };
  const confirm = async () => {
    setBusy(true);
    try {
      await logout();
    } finally {
      setBusy(false);
      setOpen(false);
    }
  };

  return (
    <>
      <button type="button" className={small ? 'btn league-btn-sm league-logout-btn' : 'btn'} onClick={() => void start()}>
        {t('ログアウト')}
      </button>
      {open ? (
        <Modal
          title={t('ログアウト')}
          onClose={() => setOpen(false)}
          actions={
            <>
              <button type="button" className="btn btn--primary" disabled={busy} onClick={() => void confirm()}>
                {t('ログアウトする')}
              </button>
              <button type="button" className="btn" disabled={busy} onClick={() => setOpen(false)}>
                {t('やめる')}
              </button>
            </>
          }
        >
          <div className="league-logout">
            <p>
              <strong>{t('ログアウトすると、もう一度入るときに、参加コードが要ります。メモした？')}</strong>
            </p>
            {code ? (
              <>
                <p className="league-key">{code}</p>
                <button type="button" className="btn" onClick={() => saveLeagueCode(code, name)}>
                  {t('参加コードをファイルに保存する')}
                </button>
                <p className="league-sub">{t('ほかの人には教えないでね。')}</p>
              </>
            ) : error ? (
              <p className="notice" role="alert">
                {error}
              </p>
            ) : null}
          </div>
        </Modal>
      ) : null}
    </>
  );
}
