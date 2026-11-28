// 登録の画面。PC の管理アプリの QR (またはリンク) から開くと、ペアリングのコードが # に入っている。
// コードは、登録のときに送ったら、すぐアドレスから消す (履歴や、画面の共有に残さない)。

import { useState, type ReactNode } from 'react';
import { api } from './api';
import { deviceNameGuess } from './format';
import { ErrorBox, errorText } from './ui';

export function Pair({ code, onPaired }: { code: string | null; onPaired: () => void }): ReactNode {
  const [name, setName] = useState(() => deviceNameGuess(navigator.userAgent));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const submit = async (): Promise<void> => {
    if (!code) return;
    setBusy(true);
    setError(null);
    try {
      await api.pair(code, name);
      history.replaceState(null, '', location.pathname + location.search); // コードを消す
      onPaired();
    } catch (e) {
      setError(errorText(e));
      setBusy(false);
    }
  };

  if (!code) {
    return (
      <div className="pair">
        <h1>リーグ管理</h1>
        <p>このスマホは、まだ登録されていません。</p>
        <ol>
          <li>PC の管理アプリを開く</li>
          <li>「スマホ」から「登録コードを出す」を押す</li>
          <li>出てきた QR コードを、このスマホのカメラで読み取る</li>
        </ol>
        <p className="muted small">コードは 10 分で切れ、1 回しか使えません。登録できるスマホは 5 台までです。</p>
        <ErrorBox message={error} />
      </div>
    );
  }
  return (
    <div className="pair">
      <h1>このスマホを登録</h1>
      <p>登録すると、このスマホで、申請の承認や状況の確認ができます。</p>
      <label className="field" htmlFor="device-name">
        このスマホの名前 (管理アプリの一覧に出ます)
      </label>
      <input id="device-name" type="text" value={name} maxLength={30} onChange={(e) => setName(e.target.value)} />
      <ErrorBox message={error} />
      <div className="row">
        <button type="button" className="btn primary" onClick={() => void submit()} disabled={busy || name.trim() === ''}>
          {busy ? '登録中…' : '登録する'}
        </button>
      </div>
      <p className="muted small">心当たりがないときは、登録しないでください。</p>
    </div>
  );
}
