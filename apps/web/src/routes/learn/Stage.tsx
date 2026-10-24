import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link, useParams } from 'react-router';
import * as Blockly from 'blockly/core';
import { toLegacyMap, type GameState } from '@blockly-chaser/engine';
import { ProgramRunner, type BoardUpdate } from '@blockly-chaser/runtime';
import { FAIL_TEXT, goalText, instantiateStage, TutorialGame, type StageDef, type StageOutcome } from '@blockly-chaser/tutorial';
import { GameBoard } from '../../components/GameBoard';
import { downloadBlob, exportBlch, importProgramFile, LoadError, loadProgramText } from '../../blockly/files';
import { generateRunnableCode } from '../../blockly/setup';
import { useWorkspace } from '../../blockly/useWorkspace';
import { isCleared, markCleared, savedProgram } from '../../lib/progress';
import { loadSettings } from '../../lib/settings';
import { findStage, nextStage, toolboxFor } from '../../tutorial/data';
import '../Create.css';
import './learn.css';

const boardOf = (s: GameState): BoardUpdate => ({
  mapData: toLegacyMap(s),
  coolScore: s.players.cool.score,
  hotScore: s.players.hot.score,
  turnsLeft: s.turnsLeft,
});

export function StagePage() {
  const { stageId } = useParams();
  const stage = findStage(stageId);
  if (!stage) {
    return (
      <div className="learn">
        <p>そのステージは ありません。</p>
        <Link className="btn" to="/learn">
          ステージ一覧へ
        </Link>
      </div>
    );
  }
  // ステージが変わったら、ブロックも盤面も最初からやり直す
  return <StageView key={stage.id} stage={stage} />;
}

function StageView({ stage }: { stage: StageDef }) {
  const settings = useMemo(() => loadSettings(), []);
  const toolbox = useMemo(() => toolboxFor(stage), [stage]);
  const [initial, setInitial] = useState<GameState>(() => instantiateStage(stage));
  const [board, setBoard] = useState<BoardUpdate>(() => boardOf(initial));
  const [outcome, setOutcome] = useState<StageOutcome | null>(null);
  const [overLimit, setOverLimit] = useState(false);
  const [blockCount, setBlockCount] = useState(0);
  const [running, setRunning] = useState(false);
  const [output, setOutput] = useState('');
  const [notice, setNotice] = useState<string | null>(null);
  const runnerRef = useRef<ProgramRunner | null>(null);
  const outputRef = useRef<HTMLPreElement>(null);

  const { containerRef, workspace } = useWorkspace('basic', settings.lang, undefined, toolbox);

  // ブロックの数 (目標と比べて表示する)
  useEffect(() => {
    if (!workspace) return;
    const update = (e: Blockly.Events.Abstract): void => {
      if (e.isUiEvent) return;
      setBlockCount(workspace.getAllBlocks(false).length);
    };
    workspace.addChangeListener(update);
    setBlockCount(workspace.getAllBlocks(false).length);
    return () => workspace.removeChangeListener(update);
  }, [workspace]);

  useEffect(() => {
    outputRef.current?.scrollTo({ top: outputRef.current.scrollHeight });
  }, [output]);

  useEffect(() => () => runnerRef.current?.stop(), []);

  const print = useCallback((text: string) => setOutput((o) => o + (o ? '\n' : '') + text.replace(/^\n+/, '')), []);

  const reset = useCallback(() => {
    runnerRef.current?.stop();
    const next = instantiateStage(stage);
    setInitial(next);
    setBoard(boardOf(next));
    setOutcome(null);
    setOutput('');
    setNotice(null);
  }, [stage]);

  const run = useCallback(() => {
    if (!workspace || runnerRef.current) return;
    setOutput('Program output:\n=================');
    setOutcome(null);
    setNotice(null);

    const over = workspace.getAllBlocks(false).length > stage.blockLimit;
    const game = new TutorialGame({
      stage,
      state: initial,
      events: {
        board: (b) => setBoard(b),
        outcome: (o) => {
          setOutcome(o);
          if (o.kind === 'clear') {
            setOverLimit(over);
            // 目標のブロック数以内でクリアしたときだけ「クリアずみ」にする (旧版と同じ)
            if (!over) {
              markCleared(stage.id, {
                withinLimit: true,
                ...(settings.autoSave ? { program: JSON.stringify(Blockly.serialization.workspaces.save(workspace)) } : {}),
              });
            }
          }
        },
      },
    });
    game.start();
    // 自分の番を待たなくても読めるように、周辺情報を最初に渡す
    const code = `map_info = "${game.initialView()}";\n` + generateRunnableCode(workspace);
    const runner = new ProgramRunner(code, game, { print, highlight: (id) => workspace.highlightBlock(id ?? ''), prompt: async (m) => window.prompt(m) ?? '' }, { stepMode: settings.slowMode });
    runnerRef.current = runner;
    setRunning(true);
    runner.start();
    void runner.finished.then(() => {
      if (runnerRef.current === runner) runnerRef.current = null;
      setRunning(false);
    });
  }, [workspace, stage, initial, settings.autoSave, settings.slowMode, print]);

  const stop = () => runnerRef.current?.stop();

  const save = () => {
    if (!workspace) return;
    const name = window.prompt('ファイル名を入力してください', stage.id);
    if (name) downloadBlob(exportBlch(workspace), `${name}.blch`, 'application/zip');
  };

  const load = async (file: File | undefined) => {
    if (!file || !workspace) return;
    try {
      await importProgramFile(file, workspace);
      setNotice(null);
    } catch (e) {
      setNotice(e instanceof LoadError ? e.message : 'ファイルを読み込めませんでした');
    }
  };

  const loadSaved = () => {
    const text = savedProgram(stage.id);
    if (!text || !workspace) return;
    try {
      loadProgramText(text, workspace);
    } catch {
      setNotice('保存したプログラムを読み込めませんでした');
    }
  };

  const hasSaved = isCleared(stage.id) && !!savedProgram(stage.id);
  const next = nextStage(stage.id);
  const limited = stage.blockLimit < 999;
  const over = limited && blockCount > stage.blockLimit;

  return (
    <div className="page create stagepage">
      <header className="page__head create__bar">
        <Link className="btn" to="/learn" aria-label="ステージ一覧へもどる">
          ← 一覧
        </Link>
        <h1 className="create__title">{stage.name}</h1>
        <span className="stagepage__info">{stage.info}</span>
        <div className="create__actions">
          {running ? (
            <button className="btn btn--danger" onClick={stop}>
              ■ とめる
            </button>
          ) : (
            <button className="btn btn--primary" onClick={run} disabled={!workspace || outcome !== null}>
              ▶ じっこう
            </button>
          )}
          <button className="btn" onClick={reset}>
            ↺ さいしょから
          </button>
          <button className="btn" onClick={save} disabled={!workspace}>
            保存
          </button>
          <label className="btn">
            開く
            <input type="file" accept=".blch,.zip,.json,.xml" hidden onChange={(e) => void load(e.target.files?.[0]).then(() => (e.target.value = ''))} />
          </label>
          {hasSaved && (
            <button className="btn" onClick={loadSaved} disabled={running}>
              クリアしたときの プログラム
            </button>
          )}
        </div>
      </header>

      {notice && (
        <div className="notice" role="alert">
          {notice}
        </div>
      )}

      <div className="page__split create__body">
        <div className="create__editor" ref={containerRef} />
        <aside className="create__side">
          {/* クリアの条件を、1行の小さな札にして、盤面に場所を譲る */}
          <div className="stagechips" role="group" aria-label={goalText(stage).join('、')}>
            <span className="chip">{stage.mode === 'gethart' ? `🌻 ${stage.goalItems}こ` : '🧱 HOTに ブロック'}</span>
            <span className={`chip stageinfo__blocks${over ? ' stageinfo__blocks--over' : ''}`} role="status">
              🧩 ブロック <b>{blockCount}</b>
              {limited && <> / {stage.blockLimit}</>}
              {over && ' ！おおすぎ'}
            </span>
            <span className="chip">⏱ {stage.turns}ターン</span>
          </div>
          <div className="create__board">
            <GameBoard board={board} coolName="あなた" hotName={stage.cpu || stage.mode === 'puthot' ? 'HOT' : ''} me="cool" />
          </div>
          <pre className="console" ref={outputRef} aria-label="プログラムの出力" aria-live="polite">
            {output}
          </pre>
        </aside>
      </div>

      {outcome && !running && (
        <div className="overlay" role="dialog" aria-modal="true" aria-label="けっか">
          <div className="overlay__card">
            {outcome.kind === 'clear' ? (
              <>
                {!overLimit && <img src="/images/stageclear.png" alt="ステージクリア" className="overlay__img" />}
                <h2>{overLimit ? 'ブロック数オーバー！' : 'ステージクリア！'}</h2>
                <p>
                  {overLimit
                    ? '次は 目標ブロック数での クリアを めざしてみよう！'
                    : stage.variant
                      ? '違う配置でも ためしてみよう！'
                      : '他のステージにも チャレンジしてみよう！'}
                </p>
              </>
            ) : (
              <>
                <h2>うまく いかなかった…</h2>
                <p>{FAIL_TEXT[outcome.reason]}</p>
              </>
            )}
            <div className="overlay__actions">
              <button className="btn btn--primary" onClick={reset}>
                {outcome.kind === 'clear' ? 'もう一度' : '再挑戦'}
              </button>
              {outcome.kind === 'clear' && !overLimit && next && (
                <Link className="btn" to={`/learn/${next.id}`}>
                  つぎのステージ →
                </Link>
              )}
              <Link className="btn" to="/learn">
                ステージ一覧
              </Link>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
