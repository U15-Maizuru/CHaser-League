// 主催者の画面の入口: ログイン (パスキー)・一時コード (ほかの端末)・最初の登録 (主催者コード)・ログインしたあとの画面の枠。
// ログインの証しはメモリの中だけ (api.ts)。ページを読み込み直したら、もう一度ログインする。
// パスキーは端末ごとに作る。2 台目からは、ログインしている端末で出した一時コードで入る (自分の端末はパスキーを作る・共用の端末は作らない)。

import { useCallback, useEffect, useState, type ReactNode } from 'react';
import { Account } from './Account';
import { GroupPage } from './GroupPage';
import { Groups } from './Groups';
import { Session, api, type OrganizerMeView } from './api';
import { jstDate } from './logic';
import { ErrorBox, Sheet, errorText, useAction } from './ui';

type View = { kind: 'groups' } | { kind: 'group'; id: number } | { kind: 'account' };

export function App(): ReactNode {
  const [me, setMe] = useState<OrganizerMeView | null>(null);
  const [nameRequests, setNameRequests] = useState(0);
  const [expired, setExpired] = useState(false);

  const loadMe = useCallback(async (): Promise<void> => {
    const r = await api.me();
    setMe(r.me);
    setNameRequests(r.nameRequests);
  }, []);

  useEffect(() => {
    Session.onExpired = () => {
      setMe(null);
      setExpired(true);
    };
    return () => {
      Session.onExpired = null;
    };
  }, []);

  if (!me) return <Login expired={expired} onSignedIn={() => (setExpired(false), void loadMe())} />;
  return (
    <Main
      me={me}
      nameRequests={nameRequests}
      reloadMe={loadMe}
      onSignedOut={() => {
        setMe(null);
        setExpired(false);
      }}
    />
  );
}

type LoginMode = 'start' | 'code' | 'first';

function Login({ expired, onSignedIn }: { expired: boolean; onSignedIn: () => void }): ReactNode {
  const { busy, error, run, clear } = useAction();
  const [mode, setModeRaw] = useState<LoginMode>('start');
  const [code, setCode] = useState('');
  const [passkeyName, setPasskeyName] = useState('');
  const setMode = (m: LoginMode): void => {
    clear();
    setCode('');
    setModeRaw(m);
  };
  return (
    <div className="pair">
      <p className="muted small eyebrow">CHaser リーグ</p>
      <h1>主催者の画面</h1>
      {expired ? <p className="warn">ログインが切れました (15 分操作がなかった・ページを読み込み直した など)。もう一度ログインしてください。</p> : null}
      {mode === 'start' ? (
        <>
          {/* いつもの端末 (いちばん多い) と、この端末で初めて使うとき (起きる順: 最初の登録 → 2 台目) に分ける。説明は、押す前に読めるようにボタンの上に置く */}
          <div className="choice">
            <p className="muted small">この端末に、前にパスキーを作った方 (指紋・顔・PIN など)</p>
            <button type="button" className="btn primary wide" disabled={busy} onClick={() => void run(async () => (await api.login(), onSignedIn()))}>
              {busy ? '確かめています…' : 'パスキーでログイン'}
            </button>
          </div>
          <h2 className="divider">この端末で初めて使うとき</h2>
          <div className="choice">
            <p className="muted small">管理者から、主催者コードを受け取ったばかりの方 (最初の 1 回だけ)</p>
            <button type="button" className="btn wide" onClick={() => setMode('first')}>
              主催者コードで登録する
            </button>
          </div>
          <div className="choice">
            <p className="muted small">ほかの端末で、もう使っている方 (会場などの共用の端末も)。ログインしている自分の端末の「端末と通知」で、一時コードを出してください</p>
            <button type="button" className="btn wide" onClick={() => setMode('code')}>
              一時コードで入る
            </button>
          </div>
          <ErrorBox message={error} />
        </>
      ) : null}
      {mode === 'code' ? (
        <div>
          <p>ログインしている自分の端末の「端末と通知」→「一時コードを出す」で出したコード (例 AB2C-D3EF。10 分・1 回きり) を入れます。</p>
          <label className="field">
            一時コード
            <input value={code} onChange={(e) => setCode(e.target.value)} autoComplete="off" autoCapitalize="characters" spellCheck={false} />
          </label>
          <h3>自分の端末なら</h3>
          <label className="field">
            この端末の名前 (あとで見分けるため。任意。例: 家のパソコン)
            <input value={passkeyName} onChange={(e) => setPasskeyName(e.target.value)} maxLength={30} />
          </label>
          <button type="button" className="btn primary wide" disabled={busy || code.trim() === ''} onClick={() => void run(async () => (await api.addDevice(code, passkeyName), onSignedIn()))}>
            この端末にパスキーを作って入る
          </button>
          <p className="muted small">次からは、この端末で「パスキーでログイン」を押すだけで入れます。</p>
          <h3>会場などの共用の端末なら</h3>
          <button type="button" className="btn wide" disabled={busy || code.trim() === ''} onClick={() => void run(async () => (await api.deviceLogin(code), onSignedIn()))}>
            パスキーを作らずに、この場だけ入る
          </button>
          <p className="muted small">この端末には何も残しません。ページを閉じたり読み込み直したりすると、また一時コードが要ります。</p>
          <ErrorBox message={error} />
          <button type="button" className="btn link" onClick={() => setMode('start')}>
            戻る
          </button>
        </div>
      ) : null}
      {mode === 'first' ? (
        <form
          onSubmit={(e) => {
            e.preventDefault();
            void run(async () => (await api.register(code, passkeyName), onSignedIn()));
          }}
        >
          <p>管理者から受け取った主催者コード (例 ABCDE-FGH23-JKL45) を入れて、この端末にパスキーを作ります。主催者コードは 1 回しか使えません。ほかの端末は、あとで一時コードで追加できます。</p>
          <label className="field">
            主催者コード
            <input value={code} onChange={(e) => setCode(e.target.value)} autoComplete="off" autoCapitalize="characters" spellCheck={false} required />
          </label>
          <label className="field">
            この端末の名前 (あとで見分けるため。例: 自分のスマホ)
            <input value={passkeyName} onChange={(e) => setPasskeyName(e.target.value)} maxLength={30} />
          </label>
          <button type="submit" className="btn primary wide" disabled={busy || code.trim() === ''}>
            {busy ? '作っています…' : 'パスキーを作って、はじめる'}
          </button>
          <ErrorBox message={error} />
          <p className="muted small">「もう使われています」と出たときは、管理者に連絡してください。</p>
          <button type="button" className="btn link" onClick={() => setMode('start')}>
            戻る
          </button>
        </form>
      ) : null}
      <p className="muted small">共用のパソコンでは、InPrivate・シークレットウィンドウで開いてください。席を外すときは、ログアウトしてください。</p>
    </div>
  );
}

/** 確かめ直しの一時コードを聞く板 (パスキーを作らずに入った端末) */
function AskCode({ onDone }: { onDone: (code: string | null) => void }): ReactNode {
  const [code, setCode] = useState('');
  return (
    <Sheet title="一時コードで確かめ直す" onClose={() => onDone(null)}>
      <form
        onSubmit={(e) => {
          e.preventDefault();
          onDone(code);
        }}
      >
        <p className="sheet-body">この操作の前に、もう一度確かめます。ログインしている自分の端末の「端末と通知」→「一時コードを出す」で出したコードを入れてください。一度確かめると、5 分のあいだは聞きません。</p>
        <label className="field">
          一時コード
          <input value={code} onChange={(e) => setCode(e.target.value)} autoComplete="off" autoCapitalize="characters" spellCheck={false} autoFocus />
        </label>
        <div className="row">
          <button type="button" className="btn" onClick={() => onDone(null)}>
            やめる
          </button>
          <button type="submit" className="btn primary" disabled={code.trim() === ''}>
            確かめる
          </button>
        </div>
      </form>
    </Sheet>
  );
}

function Main({ me, nameRequests, reloadMe, onSignedOut }: { me: OrganizerMeView; nameRequests: number; reloadMe: () => Promise<void>; onSignedOut: () => void }): ReactNode {
  const [view, setView] = useState<View>({ kind: 'groups' });
  const [logoutError, setLogoutError] = useState<string | null>(null);
  // パスキーを作らずに入った端末: 確かめ直しの一時コードを、板で聞く
  const [asking, setAsking] = useState<((code: string | null) => void) | null>(null);
  useEffect(() => {
    Session.askCode = () => new Promise<string | null>((resolve) => setAsking(() => resolve));
    return () => {
      Session.askCode = null;
    };
  }, []);
  // 画面を開いているあいだ、ときどき読み直す (名前の申請の件数など)
  useEffect(() => {
    const t = setInterval(() => document.visibilityState === 'visible' && void reloadMe().catch(() => undefined), 60_000);
    return () => clearInterval(t);
  }, [reloadMe]);
  const logout = async (): Promise<void> => {
    try {
      await api.logout();
    } catch (e) {
      setLogoutError(errorText(e));
    }
    onSignedOut();
  };
  const group = view.kind === 'group' ? me.groups.find((g) => g.id === view.id) : undefined;
  return (
    <div className="app app--wide">
      <header className="top">
        <h1>
          <button type="button" className="btn link" onClick={() => setView({ kind: 'groups' })}>
            主催者の画面
          </button>
        </h1>
        <span className="who">
          主催者: <strong>{me.name}</strong> でログイン中
        </span>
        {/* 2 つのボタンは離さない (狭い画面で、ログアウトだけが次の行に落ちないように) */}
        <span className="top__actions">
          <button type="button" className="btn small" onClick={() => setView({ kind: 'account' })}>
            端末と通知
          </button>
          <button type="button" className="btn small danger" onClick={() => void logout()}>
            ログアウト
          </button>
        </span>
      </header>
      <ErrorBox message={logoutError} />
      {asking ? (
        <AskCode
          onDone={(code) => {
            asking(code);
            setAsking(null);
          }}
        />
      ) : null}
      <main>
        {Session.viaCode() ? <p className="card card--warn">パスキーを作らずに入っています (共用の端末)。ページを閉じたり読み込み直したりすると、また一時コードが要ります。席を外すときは、ログアウトしてください。</p> : null}
        <p className="muted small">
          <span title="期限の切れた人・停止した人は数えません">発行中 {me.activeCount} / 上限 {me.settings.issueCap} 人</span> ・ 資格の期限 {jstDate(me.expiresAt - 1)}
        </p>
        {nameRequests > 0 && view.kind !== 'group' ? <p className="card card--warn">名前の申請が {nameRequests} 件あります。講座を開いて、承認か却下をしてください。</p> : null}
        {view.kind === 'groups' ? <Groups me={me} onOpen={(id) => setView({ kind: 'group', id })} onChanged={reloadMe} /> : null}
        {view.kind === 'group' && group ? <GroupPage me={me} group={group} onChanged={reloadMe} onBack={() => setView({ kind: 'groups' })} /> : null}
        {view.kind === 'group' && !group ? <p className="muted">この講座は、もうありません。</p> : null}
        {view.kind === 'account' ? <Account me={me} onChanged={reloadMe} onBack={() => setView({ kind: 'groups' })} /> : null}
      </main>
    </div>
  );
}
