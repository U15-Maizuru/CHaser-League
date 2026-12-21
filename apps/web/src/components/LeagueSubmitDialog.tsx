// 「作る」の画面 (ブロックと Python) から、プログラムをリーグ (CHaser League) に出すダイアログ。
// リーグに組み込んだビルドだけで読み込む (routes/Create.tsx と routes/CreatePython.tsx が、VITE_LEAGUE_URL のあるときだけ import する。デスクトップ版には入らない)。
// ブロックは JavaScript にして、Python はそのまま送る。流れは、どちらも同じ。
//
// 流れ: 確かめる (ログイン済みか)
//   → 未ログイン: 一般参加を受け付けているときは、「はじめて」と「参加コードを持っている」を、同じ大きさで並べて聞く
//                 (ログインが切れた子や、講習会でコードをもらった子が、まちがえて新しく作らないように。ブラウザには何も覚えない:
//                  講習会などでは、同じ PC をほかの人も使うため)。
//                 「はじめて」は、参加してエントリーまで済ませる (参加コードは、エントリーのあとに見せて、ファイルにも保存できる)。
//                 どちらもできない人には、管理者からもらうことと、ブロックの保存を案内する
//   → ログイン済み: 「〇〇 さんとしてエントリーします」を見せて、出す。共用の PC で、前の人のまま出さないように、
//                 「別の人としてはじめる」(ログアウトして、最初から) も置く。
//                 代表の候補を持てる人 (管理者が決める) には、「候補にする」か「代表と入れ替える」かを選んでもらう
//
// Python は、受け付ける言語をログインの前に確かめる (/info の languages)。受け付けていないのに参加して、使わない参加コードができないように。
//
// プログラムを失わないために、開いた時点で、いまのブロックを「前回実行したプログラム」の場所に保存する (自動保存が入っているとき)。
// Python は、書いたコードの保存の場所 (lib/pythonCode) に保存する。
// コードをもらうまでのあいだに、タブを閉じたり、ブラウザに破棄されたり、同じ窓でリーグが開いたりしても、「作る」を開き直せば戻る。

import { useCallback, useEffect, useRef, useState, type FormEvent, type ReactNode } from 'react';
import * as Blockly from 'blockly/core';
import { downloadBlob, exportBlch } from '../blockly/files';
import { generateDisplayCode } from '../blockly/setup';
import { t, tf } from '../i18n';
import { LEAGUE_URL } from '../lib/league';
import { saveLeagueCode } from '../lib/leagueCodeFile';
import { acceptsLanguage, candidateRoom, checkReady, emptyText, latestEntry, league, LeagueError, notAcceptedText, type LeagueInfo, type LeagueLanguage, type LeagueMe } from '../lib/leagueSubmit';
import { readPythonCode, writePythonCode } from '../lib/pythonCode';
import { readLastRun, writeLastRun } from '../lib/settings';
import { Modal } from './Modal';
import './LeagueSubmitDialog.css';

type Stage =
  | { k: 'checking' }
  | { k: 'login' }
  | { k: 'ready'; me: LeagueMe }
  | { k: 'sending'; me: LeagueMe }
  | { k: 'blocked'; reason: string; link: boolean }
  /** code: 一般参加で入ったときの参加コード (ここで見せる。あとは、リーグのマイページで見られる)。name: その人の呼び名。candidate: 候補として出した */
  | { k: 'done'; code?: string; name?: string; candidate?: boolean }
  | { k: 'failed'; message: string };

/** コードを間違えたとき、ヒントを出すまでの回数 */
const HINT_AFTER = 3;

/** ブロックの画面からは workspace と autoSave、Python の画面からは python (開いた時点のコード) を渡す */
type Props = { onClose(): void } & (
  | {
      workspace: Blockly.WorkspaceSvg;
      /** 設定の「自動保存」。入っているときだけ、開き直したときに、前回のプログラムが戻る */
      autoSave: boolean;
      python?: undefined;
    }
  | { python: string; workspace?: undefined; autoSave?: undefined }
);

export default function LeagueSubmitDialog({ workspace, autoSave = false, python, onClose }: Props) {
  const isPython = python !== undefined;
  const language: LeagueLanguage = isPython ? 'python' : 'javascript';
  /** このブラウザに下書きを保存するか (Python はいつも。ブロックは、設定の「自動保存」が入っているときだけ) */
  const keepsDraft = isPython || autoSave;
  const [stage, setStage] = useState<Stage>({ k: 'checking' });
  const [code, setCode] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [failures, setFailures] = useState(0);
  /** ログインの画面で、参加コードを持っているか (ask: まだ聞いていない)。持っていない人に、入力欄を見せないため */
  const [hasCode, setHasCode] = useState<'ask' | 'yes' | 'no'>('ask');
  const [info, setInfo] = useState<LeagueInfo | null>(null);
  /** プログラムを、このブラウザに保存できたか (開き直したときに戻せるか) */
  const [draftSaved, setDraftSaved] = useState(false);
  /** 代表と入れ替えるか、候補にするか (選んでいなければ null: 候補にできるときは候補) */
  const [pick, setPick] = useState<'rep' | 'cand' | null>(null);
  // 開いているあいだ、プログラムは動かせない (ダイアログが前にある)。開いた時点のソースと大きさ (ブロックの数・Python の行数) を使う
  const source = useRef('');
  const size = useRef('');

  const enter = useCallback(
    (me: LeagueMe): void => {
      const r = checkReady(me, source.current, language);
      setStage(r.ok ? { k: 'ready', me } : { k: 'blocked', reason: r.reason, link: true });
    },
    [language],
  );

  const check = useCallback(async (): Promise<void> => {
    setStage({ k: 'checking' });
    setError(null);
    try {
      const me = await league.me();
      if (me) return enter(me);
      setStage({ k: 'login' });
      // 案内を出し分けるために、受付中かと、受け付ける言語を聞く (わからなくても、先には進める)。
      // この言語を受け付けていなければ、参加やログインの前に伝える (参加しても、エントリーできないため)
      league.info().then(
        (i) => {
          setInfo(i);
          if (!acceptsLanguage(i.languages, language)) setStage({ k: 'blocked', reason: notAcceptedText(language), link: false });
        },
        () => setInfo(null),
      );
    } catch (e) {
      setStage({ k: 'failed', message: e instanceof Error ? e.message : String(e) });
    }
  }, [enter, language]);

  useEffect(() => {
    // いまのプログラムを保存する (コードをもらうまでのあいだなどに、画面が失われても戻せるように)。読み戻して、保存できたか確かめる
    if (python !== undefined) {
      source.current = python;
      size.current = tf('Python {n} 行', { n: python.split('\n').length });
      writePythonCode(python);
      setDraftSaved(readPythonCode() === python);
    } else if (workspace) {
      source.current = generateDisplayCode(workspace);
      size.current = tf('ブロック {n} 個', { n: workspace.getAllBlocks(false).length });
      if (autoSave) {
        const text = JSON.stringify(Blockly.serialization.workspaces.save(workspace));
        writeLastRun(text);
        setDraftSaved(readLastRun() === text);
      }
    }
    if (source.current.trim() === '') {
      // プログラムがなければ、ログインを求める前に伝える
      setStage({ k: 'blocked', reason: emptyText(language), link: false });
      return;
    }
    void check();
  }, [workspace, autoSave, python, language, check]);

  const close = useCallback(() => {
    if (stage.k !== 'sending') onClose();
  }, [stage.k, onClose]);

  const login = async (e: FormEvent): Promise<void> => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      await league.login(code);
      const me = await league.me();
      if (!me) throw new LeagueError(t('ログインできませんでした。もう一度ためしてください。'), 401);
      setCode(''); // 参加コードは、画面に残さない
      enter(me);
    } catch (err) {
      if (err instanceof LeagueError && err.status === 401) setFailures((n) => n + 1);
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  };

  /** 一般参加: その場で参加して、そのままエントリーする。参加コードは、エントリーのあとに見せる */
  const joinAndSend = async (): Promise<void> => {
    setBusy(true);
    setError(null);
    try {
      const { code: joinedCode } = await league.join();
      const me = await league.me();
      if (!me) throw new LeagueError(t('ログインできませんでした。もう一度ためしてください。'), 401);
      const r = checkReady(me, source.current, language);
      if (!r.ok) return setStage({ k: 'blocked', reason: r.reason, link: true });
      try {
        await league.submit(source.current, language);
      } catch (err) {
        // 参加はできている。エントリーだけ、やり直せるようにする
        setStage({ k: 'ready', me });
        setError(err instanceof Error ? err.message : String(err));
        return;
      }
      setStage({ k: 'done', code: joinedCode, name: me.nickname });
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  };

  const send = async (me: LeagueMe, asCandidate: boolean): Promise<void> => {
    setStage({ k: 'sending', me });
    setError(null);
    try {
      await league.submit(source.current, language, asCandidate);
      setStage({ k: 'done', candidate: asCandidate });
    } catch (err) {
      if (err instanceof LeagueError && err.status === 401) {
        // ログインの期限が切れた
        setHasCode('yes');
        setStage({ k: 'login' });
        setError(t('ログインの期限が切れました。もう一度ログインしてください。'));
        return;
      }
      setStage({ k: 'ready', me });
      setError(err instanceof Error ? err.message : String(err));
    }
  };

  /** 共用の PC で、前の人のログインが残っていたとき: ログアウトして、最初から */
  const switchUser = async (): Promise<void> => {
    setBusy(true);
    setError(null);
    try {
      await league.logout();
      setHasCode('ask');
      await check();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  };

  const saveFile = (): void => {
    if (isPython) return downloadBlob(python, 'player.py', 'text/x-python');
    const name = window.prompt(t('ファイル名を入力してください'), 'program');
    if (name && workspace) void exportBlch(workspace, name).then((zip) => downloadBlob(zip, `${name}.blch`, 'application/zip'));
  };

  const leagueUrl = LEAGUE_URL ?? '/league';

  // ---- 本文と、下のボタン (状態ごと)
  let body: ReactNode;
  let actions: ReactNode = (
    <button className="btn" onClick={close}>
      {t('やめる')}
    </button>
  );

  switch (stage.k) {
    case 'checking':
      body = <p>{t('確かめています…')}</p>;
      break;

    case 'login': {
      // 一般参加を受け付けていて、まだどちらも選んでいない: 「はじめて」と「参加コードを持っている」を並べる
      const askFirst = hasCode === 'ask' && info?.joinOpen === true;
      // 画面ごとの言い方 (ファイルを開くボタンの名前と、保存するもの)
      const words = isPython
        ? {
            later: t('あとでエントリーするときは、先に保存しておこう。参加コードをもらったら、保存したファイルを「開く」で開いて、もういちど「リーグにエントリー」を押そう。'),
            saved: t('プログラムは、このブラウザにも保存しました。ページを開き直しても、もどります。'),
            save: t('プログラムを保存する'),
          }
        : {
            later: t('あとでエントリーするときは、先に保存しておこう。参加コードをもらったら、保存したファイルを「読み込み」で開いて、もういちど「リーグにエントリー」を押そう。'),
            saved: t('ブロックは、このブラウザにも保存しました。ページを開き直しても、もどります。'),
            save: t('ブロックを保存する'),
          };
      const saveBlock = (
        <>
          <p>{words.later}</p>
          <p className="league-dialog__sub">
            {draftSaved
              ? words.saved
              : keepsDraft
                ? t('このブラウザには保存できませんでした。ファイルに保存してね。')
                : t('自動の保存は、オフです。ファイルに保存してね。')}
          </p>
          <button className="btn" onClick={saveFile}>
            {words.save}
          </button>
        </>
      );
      body = (
        <>
          <p>{t('作ったプログラムをエントリーすると、ほかの人のプログラムと、自動で対戦します。')}</p>
          {askFirst ? (
            <div className="league-dialog__form">
              <p>{size.current}</p>
              <p>
                <strong>{t('リーグで戦わせるのは、はじめて？')}</strong>
              </p>
              {/* 2 つを同じ大きさで並べる (ログインが切れた子や、講習会でコードをもらった子が、まちがえて新しく作らないように) */}
              <div className="league-dialog__choices">
                <button className="btn btn--primary btn--big league-dialog__choice" disabled={busy} onClick={() => void joinAndSend()}>
                  <span>{busy ? t('エントリーしています…') : t('はじめて')}</span>
                  <small>{t('このまま戦わせる')}</small>
                </button>
                <button className="btn btn--primary btn--big league-dialog__choice" disabled={busy} onClick={() => setHasCode('yes')}>
                  <span>{t('参加コードを持っている')}</span>
                  <small>{t('前に戦わせた・コードをもらった')}</small>
                </button>
              </div>
              {error && (
                <p className="notice" role="alert">
                  {error}
                </p>
              )}
            </div>
          ) : (
            <p>
              <strong>{t('まず、リーグにログインしてください。')}</strong>
            </p>
          )}
          {!askFirst && hasCode === 'ask' ? (
            <div className="league-dialog__form">
              <button className="btn btn--primary btn--big" onClick={() => setHasCode('yes')}>
                {t('参加コードを持っている')}
              </button>
              <button className="btn btn--big" onClick={() => setHasCode('no')}>
                {t('参加コードを持っていない')}
              </button>
            </div>
          ) : null}
          {hasCode === 'yes' ? (
            <>
              <form className="league-dialog__form" onSubmit={(e) => void login(e)}>
                <label className="league-dialog__field">
                  <span>{t('参加コード')}</span>
                  <input
                    className="input league-dialog__code"
                    value={code}
                    onChange={(e) => setCode(e.target.value)}
                    placeholder="XXXXX-XXXXX"
                    autoComplete="off"
                    autoCapitalize="characters"
                    spellCheck={false}
                    inputMode="text"
                    maxLength={40}
                    autoFocus
                  />
                </label>
                {error && (
                  <p className="notice" role="alert">
                    {error}
                  </p>
                )}
                {failures >= HINT_AFTER && <p className="league-dialog__sub">{t('コードは 10 文字です。0 とオー、1 とアイは、まちがえても大丈夫です。')}</p>}
                <button className="btn btn--primary btn--big" type="submit" disabled={busy || code.trim() === ''}>
                  {busy ? t('ログインしています…') : t('ログインする')}
                </button>
              </form>
              <p className="league-dialog__sub">{t('参加コードは、自分だけのコードです。ほかの人には教えないでね。')}</p>
              <p>
                <button className="btn" onClick={() => setHasCode('no')}>
                  {t('参加コードを持っていないとき')}
                </button>
              </p>
            </>
          ) : null}
          {hasCode === 'no' ? (
            <>
              <p>{t('参加コードは、先生か管理者からもらえます。持っていないときは、先生か管理者に聞いてください。')}</p>
              {saveBlock}
              <p>
                <button className="btn" onClick={() => setHasCode('yes')}>
                  {t('参加コードを入力する')}
                </button>
              </p>
            </>
          ) : null}
        </>
      );
      break;
    }

    case 'ready':
    case 'sending': {
      const me = stage.me;
      const latest = latestEntry(me);
      const sending = stage.k === 'sending';
      // 代表の候補を持てる人だけ、選ぶ (候補にできるときは、候補が先。代表を入れ替えるより、気軽に試せるので)
      const canChoose = latest !== null && (me.candidateLimit ?? 0) > 0;
      const room = candidateRoom(me);
      const asCandidate = room && (pick ?? 'cand') === 'cand';
      const replaceText = latest ? tf('いまのプログラム (レーティング {rating}・{games} 試合) と入れ替わります。レーティングは引き継ぎます。', { rating: Math.round(latest.rating), games: latest.games }) : t('はじめてのエントリーです。');
      body = (
        <>
          <p>
            <strong>{tf('{name} さんとしてエントリーします。', { name: me.nickname })}</strong>
          </p>
          <p>{size.current}</p>
          {canChoose ? (
            <fieldset className="league-dialog__form league-dialog__target">
              <label>
                <input type="radio" name="league-target" checked={asCandidate} disabled={!room || sending} onChange={() => setPick('cand')} /> {t('候補にする (代表はそのまま。組み込みの AI とだけ戦います)')}
              </label>
              <label>
                <input type="radio" name="league-target" checked={!asCandidate} disabled={sending} onChange={() => setPick('rep')} /> {t('代表と入れ替える')}
              </label>
              <p className="league-dialog__sub">{asCandidate ? t('候補は、順位表にのりません。よかったら、リーグのマイページで「代表にする」を押してね。') : replaceText}</p>
              {!room ? <p className="league-dialog__sub">{t('候補がいっぱいです。リーグのマイページで、どれかの候補をやめると、候補にできます。')}</p> : null}
            </fieldset>
          ) : (
            <p>{replaceText}</p>
          )}
          {error && (
            <p className="notice" role="alert">
              {error}
            </p>
          )}
        </>
      );
      actions = (
        <>
          <button className="btn btn--primary" onClick={() => void send(me, asCandidate)} disabled={sending || busy}>
            {sending ? t('エントリーしています…') : t('エントリー')}
          </button>
          <button className="btn" onClick={() => void switchUser()} disabled={sending || busy}>
            {tf('{name} ではない', { name: me.nickname })}
          </button>
          <button className="btn" onClick={close} disabled={sending}>
            {t('やめる')}
          </button>
        </>
      );
      break;
    }

    case 'blocked':
      body = (
        <>
          <p className="notice" role="alert">
            {stage.reason}
          </p>
          {stage.link && (
            <a className="btn" href={leagueUrl} target="_blank" rel="noopener noreferrer">
              {t('リーグの画面をひらく')}
            </a>
          )}
        </>
      );
      break;

    case 'done':
      body = (
        <>
          <p>
            <strong>{stage.candidate ? t('候補としてエントリーしました。') : t('エントリーしました。')}</strong>
          </p>
          <p>{stage.candidate ? t('組み込みの AI と、自動で対戦します。代表とくらべた結果は、リーグのマイページで見られます。') : t('対戦は、自動で行われます。結果は、リーグの画面で見られます。')}</p>
          {stage.code ? (
            <>
              {stage.name ? <p>{tf('リーグでの名前は「{name}」です。', { name: stage.name })}</p> : null}
              <p>{t('あなたの参加コードです。別のパソコンやタブレットで続けるときに使うので、メモするか、ファイルに保存してね。ほかの人には教えないでね。')}</p>
              <p className="league-dialog__key">{stage.code}</p>
              <button className="btn" onClick={() => saveLeagueCode(stage.code!, stage.name)}>
                {t('参加コードをファイルに保存する')}
              </button>
              <p className="league-dialog__sub">{t('リーグのマイページでも、また見られます。')}</p>
            </>
          ) : null}
          <a className="btn btn--primary" href={leagueUrl} target="_blank" rel="noopener noreferrer">
            {t('リーグで見る')}
          </a>
        </>
      );
      actions = (
        <button className="btn" onClick={close}>
          {t('閉じる')}
        </button>
      );
      break;

    case 'failed':
      body = (
        <p className="notice" role="alert">
          {stage.message}
        </p>
      );
      actions = (
        <>
          <button className="btn btn--primary" onClick={() => void check()}>
            {t('もういちど確かめる')}
          </button>
          <button className="btn" onClick={close}>
            {t('やめる')}
          </button>
        </>
      );
      break;
  }

  return (
    <Modal title={t('リーグにエントリー')} onClose={close} actions={actions}>
      <div className="league-dialog">{body}</div>
    </Modal>
  );
}
