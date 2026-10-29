import { lazy, Suspense, useCallback, useEffect, useRef, useState } from 'react';
import { useSearchParams } from 'react-router';
import { ModeTabs } from '../components/ModeTabs';
import type { Socket } from 'socket.io-client';
import { NetGameApi, ProgramRunner, type BoardUpdate, type GameResultEvent } from '@blockly-chaser/runtime';
import { GameBoard } from '../components/GameBoard';
import { exportBlch, downloadBlob, importProgramFile, loadProgramText, LoadError } from '../blockly/files';
import { generateRunnableCode, setRoomsForJoinBlock, type Mode } from '../blockly/setup';
import { useWorkspace } from '../blockly/useWorkspace';
import { fetchRooms } from '../lib/api';
import { connectGameSocket } from '../lib/socket';
import { loadSettings, readLastRun, saveSettings, writeLastRun, type Settings } from '../lib/settings';
import { battleSound } from '../lib/sound';
import { workspaceToPython } from '../blockly/generators-py';
import { PythonPreview } from './PythonPreview';
import { RulesDialog } from '../components/RulesDialog';
import * as Blockly from 'blockly/core';
import './Create.css';
import { PixelIcon } from '../components/PixelIcon';
import { t, tf } from '../i18n';

// 「リーグにエントリー」は、リーグに組み込んだビルド (VITE_LEAGUE_URL あり) だけ。条件をここに直接書くので、
// ないビルド (デスクトップ版・単体) では、この行ごと取り除かれ、ダイアログの部品も、通信の部品も、入らない
const LeagueSubmitDialog = import.meta.env.VITE_LEAGUE_URL ? lazy(() => import('../components/LeagueSubmitDialog')) : null;

const RESULT_TEXT: Record<string, string> = { cool: t("COOL の勝ち"), hot: t("HOT の勝ち"), draw: t("引き分け") };

export function Create() {
  const [settings, setSettings] = useState<Settings>(() => loadSettings());
  const [params] = useSearchParams();
  const [mode, setMode] = useState<Mode>(params.get('mode') === 'expert' ? 'expert' : 'basic');
  const [roomsReady, setRoomsReady] = useState(false);
  const [board, setBoard] = useState<BoardUpdate | null>(null);
  const [names, setNames] = useState<{ cool: string; hot: string }>({ cool: 'COOL', hot: 'HOT' });
  const [pythonCode, setPythonCode] = useState<string | null>(null);
  const [result, setResult] = useState<GameResultEvent | null>(null);
  const [running, setRunning] = useState(false);
  const [output, setOutput] = useState('');
  const [notice, setNotice] = useState<string | null>(null);
  const [leagueOpen, setLeagueOpen] = useState(false);
  const [rulesOpen, setRulesOpen] = useState(false);
  const runnerRef = useRef<ProgramRunner | null>(null);
  const socketRef = useRef<Socket | null>(null);
  const outputRef = useRef<HTMLPreElement>(null);

  // 参加ブロックの「マップ」選択肢のために、先にルーム一覧を取得する
  useEffect(() => {
    let cancelled = false;
    fetchRooms()
      .then((rooms) => {
        if (!cancelled) setRoomsForJoinBlock(rooms);
      })
      .catch(() => setNotice(t("ルーム一覧を取得できませんでした。サーバーにつながっているか確認してください。")))
      .finally(() => !cancelled && setRoomsReady(true));
    return () => {
      cancelled = true;
    };
  }, []);

  // 参加ブロックの「マップ」は、作った (読み込んだ) 時点の選択肢で決まる。一覧が届く前だと、置いたブロックも、
  // 復元した前回のプログラムの保存値も、空の「読み込み中」になる。だから、一覧の取得が終わる (失敗も含む) まで、ワークスペースを作らない
  const { containerRef, workspace } = useWorkspace(
    mode,
    settings.lang,
    (ws, fresh) => {
      // 初めて開いたときだけ、前回実行したプログラムを復元する
      if (!fresh || !settings.autoSave) return;
      const last = readLastRun();
      if (!last) return;
      try {
        loadProgramText(last, ws);
      } catch {
        /* 壊れた保存データは無視する */
      }
    },
    undefined,
    roomsReady,
  );

  const print = useCallback((text: string) => setOutput((o) => o + (o ? '\n' : '') + text.replace(/^\n+/, '')), []);

  useEffect(() => {
    outputRef.current?.scrollTo({ top: outputRef.current.scrollHeight });
  }, [output]);

  const stop = useCallback(() => {
    runnerRef.current?.stop();
  }, []);

  useEffect(
    () => () => {
      runnerRef.current?.stop();
      battleSound.stop();
    },
    [],
  );

  const run = useCallback(() => {
    if (!workspace || runnerRef.current) return;
    setOutput('Program output:\n=================');
    setResult(null);
    setBoard(null);
    setNotice(null);
    battleSound.stop();

    const code = generateRunnableCode(workspace);
    if (settings.autoSave) writeLastRun(JSON.stringify(Blockly.serialization.workspaces.save(workspace)));

    const socket = connectGameSocket();
    socketRef.current = socket;
    const api = new NetGameApi(socket, {
      joined: (j) => setNames({ cool: j.coolName, hot: j.hotName }),
      board: (b) => {
        battleSound.ensure();
        setBoard(b);
      },
      result: (r) => {
        battleSound.finish();
        setResult(r);
      },
      error: (m) => setNotice(m),
    });
    const runner = new ProgramRunner(
      code,
      api,
      {
        print,
        highlight: (id) => workspace.highlightBlock(id ?? ''),
        prompt: async (message) => window.prompt(message) ?? '',
      },
      { stepMode: settings.slowMode },
    );
    runnerRef.current = runner;
    setRunning(true);
    runner.start();
    void runner.finished.then(() => {
      battleSound.quiet();
      api.dispose();
      socket.close();
      socketRef.current = null;
      runnerRef.current = null;
      setRunning(false);
    });
  }, [workspace, settings.autoSave, settings.slowMode, print]);

  const save = useCallback(() => {
    if (!workspace) return;
    const name = window.prompt(t("ファイル名を入力してください"), 'program');
    if (name) void exportBlch(workspace, name).then((zip) => downloadBlob(zip, `${name}.blch`, 'application/zip'));
  }, [workspace]);

  const load = useCallback(
    async (file: File | undefined) => {
      if (!file || !workspace) return;
      try {
        await importProgramFile(file, workspace);
        setNotice(null);
      } catch (e) {
        setNotice(e instanceof LoadError ? e.message : t("ファイルを読み込めませんでした"));
      }
    },
    [workspace],
  );

  const showPython = async () => {
    if (!workspace) return;
    const code = await workspaceToPython(workspace);
    if (!code.trim()) setNotice(t("ブロックがありません。「CHaser に参加する」ブロックから作ってみよう。"));
    else setPythonCode(code);
  };

  const clear = useCallback(() => {
    if (!workspace) return;
    const n = workspace.getAllBlocks(false).length;
    if (n < 2 || window.confirm(tf('ブロック {n} 個をすべて消しますか？', { n }))) workspace.clear();
  }, [workspace]);

  const update = (patch: Partial<Settings>) => {
    const next = { ...settings, ...patch };
    setSettings(next);
    saveSettings(next);
  };

  return (
    <div className="page create">
      <header className="page__head create__bar">
        <h1 className="create__title">{t("作る")}</h1>
        <ModeTabs mode={mode} onChange={(m) => m !== 'python' && !running && setMode(m)} disabled={running} />
        {/* 実行 (と実行のしかた) を目立たせ、保存や読み込みなどは少し離して控えめに */}
        <div className="create__actions">
          <div className="create__main">
            {running ? (
              <button className="btn btn--danger btn--big" onClick={stop}>
                {t("■ 止める")}
              </button>
            ) : (
              <button className="btn btn--primary btn--big" onClick={run} disabled={!workspace || !roomsReady}>
                {t("▶ 実行")}
              </button>
            )}
            <label className="check">
              <input type="checkbox" checked={settings.slowMode} onChange={(e) => update({ slowMode: e.target.checked })} />
              {t('ゆっくり')}
            </label>
          </div>
          <div className="create__sub">
            <button className="btn" onClick={save} disabled={!workspace}>
              {t("保存")}
            </button>
            <label className="btn">
              {t("読み込み")}
              <input type="file" accept=".blch,.zip,.json,.xml" hidden onChange={(e) => void load(e.target.files?.[0]).then(() => (e.target.value = ''))} />
            </label>
            <button className="btn" onClick={() => void showPython()} disabled={!workspace}>
              {t("Python で見る")}
            </button>
            <button className="btn" onClick={clear} disabled={!workspace || running}>
              {t("全部消す")}
            </button>
            {/* ページを移ると作りかけの画面が閉じるので、ルールはダイアログで重ねて出す */}
            <button className="btn" onClick={() => setRulesOpen(true)}>
              <PixelIcon name="rules" size={20} />
              {t('ルール')}
            </button>
            {LeagueSubmitDialog && (
              <button className="btn" onClick={() => setLeagueOpen(true)} disabled={!workspace || running}>
                {t("リーグにエントリー")}
              </button>
            )}
          </div>
        </div>
      </header>

      {pythonCode !== null && <PythonPreview code={pythonCode} onClose={() => setPythonCode(null)} />}
      {rulesOpen && <RulesDialog onClose={() => setRulesOpen(false)} />}

      {LeagueSubmitDialog && leagueOpen && workspace && (
        <Suspense fallback={null}>
          <LeagueSubmitDialog workspace={workspace} autoSave={settings.autoSave} onClose={() => setLeagueOpen(false)} />
        </Suspense>
      )}

      {notice && (
        <div className="notice" role="alert">
          {notice}
        </div>
      )}

      <div className="page__split create__body">
        <div className="create__editor" ref={containerRef} />
        <aside className="create__side">
          <div className="create__board">
            <GameBoard board={board} coolName={names.cool} hotName={names.hot} end={result} />
          </div>
          {/* 勝敗の枠は、出る前から同じ高さで場所を取っておく (出たときに盤面が縮まないように) */}
          <div className={result ? `result result--${result.winner}` : 'result result--empty'} role="status">
            {result && (
              <>
                <strong>{RESULT_TEXT[result.winner] ?? result.winner}</strong>
                <span>{t(result.info)}</span>
              </>
            )}
          </div>
          <pre className="console" ref={outputRef} aria-label={t("プログラムの出力")} aria-live="polite">
            {output}
          </pre>
        </aside>
      </div>
    </div>
  );
}
