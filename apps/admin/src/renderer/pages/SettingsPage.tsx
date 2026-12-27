import { useState, type FormEvent } from 'react';
import type { AdminStatus, SettingsView } from '../../shared/ipc';
import { Card } from '../components/Card';
import { bridge, errorText, unwrap } from '../bridge';

export function SettingsPage({ settings, onSaved }: { settings: SettingsView; onSaved: (s: SettingsView) => void }) {
  const [serverUrl, setServerUrl] = useState(settings.serverUrl);
  // 空のまま保存すると、保存済みの合言葉をそのまま使う
  const [token, setToken] = useState('');
  const [pollMinutes, setPollMinutes] = useState(String(settings.pollMinutes));
  const [notify, setNotify] = useState(settings.notify);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [tested, setTested] = useState<AdminStatus | null>(null);

  const input = () => ({ serverUrl, ...(token.trim() ? { token } : {}), pollMinutes: Number(pollMinutes), notify });

  const test = async () => {
    setBusy(true);
    setError(null);
    setTested(null);
    try {
      setTested(await unwrap(bridge.testConnection({ serverUrl, ...(token.trim() ? { token } : {}) })));
    } catch (e) {
      setError(errorText(e));
    } finally {
      setBusy(false);
    }
  };

  const save = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      onSaved(await unwrap(bridge.saveSettings(input())));
    } catch (err) {
      setError(errorText(err));
      setBusy(false);
    }
  };

  const first = settings.serverUrl === '' || !settings.hasToken;
  // つなぎ終わったあとは、いまの設定だけを見せて、直すときに入力欄を開く
  const [open, setOpen] = useState(first);

  if (!open) {
    return (
      <Card title="この管理アプリの接続">
        <div className="sum">
          <p>
            {settings.serverUrl}
            <br />
            <span className="muted small">
              {settings.tokenPersisted ? '合言葉は保存済み' : '⚠ この PC では、合言葉を保存できません (アプリを閉じると忘れます)'} ・ {settings.pollMinutes} 分ごとに確認 ・ 通知{settings.notify ? 'あり' : 'なし'}
            </span>
          </p>
          <button type="button" className="btn" onClick={() => setOpen(true)}>
            接続を直す
          </button>
        </div>
      </Card>
    );
  }

  return (
    <section>
      {first ? <p className="notice">はじめに、サーバーの URL と、管理 API の合言葉を入れてください。</p> : null}
      <form className="card" onSubmit={save}>
        <h3>この管理アプリの接続</h3>
        <label className="field">
          <span>サーバーの URL</span>
          <input className="input" value={serverUrl} onChange={(e) => setServerUrl(e.target.value)} placeholder="https://example.onrender.com" spellCheck={false} autoComplete="off" />
          <span className="muted small">https:// で始めてください (手元の確認 (localhost) だけ http:// も使えます)。</span>
        </label>
        <label className="field">
          <span>管理 API の合言葉 (サーバーの LEAGUE_ADMIN_TOKEN)</span>
          <input className="input" type="password" value={token} onChange={(e) => setToken(e.target.value)} placeholder={settings.hasToken ? '(保存済み。変えるときだけ入れてください)' : ''} spellCheck={false} autoComplete="off" />
          <span className="muted small">
            {settings.tokenPersisted ? '合言葉は、この PC の OS の機能で暗号化して保存します。画面には出しません。' : '⚠ この PC では、合言葉を暗号化して保存できません。アプリを閉じると、合言葉を忘れます。'}
          </span>
        </label>
        <div className="row">
          <label className="field field--short">
            <span>確認の間隔 (分)</span>
            <input className="input" type="number" min={1} max={60} value={pollMinutes} onChange={(e) => setPollMinutes(e.target.value)} />
          </label>
          <label className="check">
            <input type="checkbox" checked={notify} onChange={(e) => setNotify(e.target.checked)} /> 新しい申請を通知する
          </label>
        </div>
        <p className="muted small">ウィンドウを閉じても、タスクトレイに残って、確認待ちを見に行きます。終了するときは、トレイのアイコンから「終了」を選んでください。 通知には、件数だけを出します (ニックネームは出しません)。</p>
        {error ? (
          <p className="notice notice--error pre" role="alert">
            {error}
          </p>
        ) : null}
        {tested ? (
          <p className="notice" role="status">
            つながりました。対戦の許可待ち {tested.reviewCount} 人、発行済み {tested.issuedCount} 件。
          </p>
        ) : null}
        <div className="inline">
          <button type="button" className="btn" disabled={busy || serverUrl.trim() === ''} onClick={() => void test()}>
            接続を確かめる
          </button>
          <button type="submit" className="btn btn--primary" disabled={busy || serverUrl.trim() === '' || (!settings.hasToken && token.trim() === '')}>
            保存
          </button>
        </div>
      </form>
    </section>
  );
}
