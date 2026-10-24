import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link, useParams } from 'react-router';
import * as Blockly from 'blockly/core';
import { toLegacyMap, type GameState } from '@blockly-chaser/engine';
import { ProgramRunner, type BoardUpdate } from '@blockly-chaser/runtime';
import { goalText, instantiateStage, spawnedNow, TutorialGame, type StageDef, type StageOutcome } from '@blockly-chaser/tutorial';
import { GameBoard } from '../../components/GameBoard';
import { downloadBlob, exportBlch, importProgramFile, LoadError, loadProgramText } from '../../blockly/files';
import { generateRunnableCode } from '../../blockly/setup';
import { useWorkspace } from '../../blockly/useWorkspace';
import { playClear } from '../../lib/sound';
import { isCleared, markCleared, readMode, savedProgram } from '../../lib/progress';
import { loadSettings } from '../../lib/settings';
import { findStage, toolboxFor } from '../../tutorial/data';
import { StagePythonView } from './StagePython';
import { StageResult } from './StageResult';
import '../Create.css';
import './learn.css';
import { t, tf } from '../../i18n';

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
        <p>{t("そのステージはありません。")}</p>
        <Link className="btn" to="/learn">
          {t("ステージ一覧へ")}
        </Link>
      </div>
    );
  }
  // ステージが変わったら、ブロックも盤面も最初からやり直す
  // (Python で解くかどうかは、ステージ一覧で選んだ方法)
  return readMode() === 'python' ? <StagePythonView key={stage.id} stage={stage} /> : <StageView key={stage.id} stage={stage} />;
}

function StageView({ stage }: { stage: StageDef }) {
  const settings = useMemo(() => loadSettings(), []);
  const toolbox = useMemo(() => toolboxFor(stage), [stage]);
  const [initial, setInitial] = useState<GameState>(() => instantiateStage(stage));
  const [board, setBoard] = useState<BoardUpdate>(() => boardOf(initial));
  // ランダムに配置が決まるステージで、今回決まった場所を「ポン」と見せる (やり直すたびに番号を進めて、もう一度弾ませる)
  const [popKey, setPopKey] = useState(0);
  const pop = useMemo(() => spawnedNow(stage, initial), [stage, initial]);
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
    setPopKey((k) => k + 1);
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
            playClear();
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
    const name = window.prompt(t("ファイル名を入力してください"), stage.id);
    if (name) downloadBlob(exportBlch(workspace), `${name}.blch`, 'application/zip');
  };

  const load = async (file: File | undefined) => {
    if (!file || !workspace) return;
    try {
      await importProgramFile(file, workspace);
      setNotice(null);
    } catch (e) {
      setNotice(e instanceof LoadError ? e.message : t("ファイルを読み込めませんでした"));
    }
  };

  const loadSaved = () => {
    const text = savedProgram(stage.id);
    if (!text || !workspace) return;
    try {
      loadProgramText(text, workspace);
    } catch {
      setNotice(t("保存したプログラムを読み込めませんでした"));
    }
  };

  const hasSaved = isCleared(stage.id) && !!savedProgram(stage.id);
  const limited = stage.blockLimit < 999;
  const over = limited && blockCount > stage.blockLimit;

  return (
    <div className="page create stagepage">
      <header className="page__head create__bar">
        <Link className="btn" to="/learn" aria-label={t("ステージ一覧へ戻る")}>
          {t("← 一覧")}
        </Link>
        <h1 className="create__title">{stage.name}</h1>
        <span className="stagepage__info">{t(stage.info)}</span>
        <div className="create__actions">
          {running ? (
            <button className="btn btn--danger" onClick={stop}>
              {t("■ 止める")}
            </button>
          ) : (
            <button className="btn btn--primary" onClick={run} disabled={!workspace || outcome !== null}>
              {t("▶ 実行")}
            </button>
          )}
          <button className="btn" onClick={reset}>
            {t("↺ 最初から")}
          </button>
          <button className="btn" onClick={save} disabled={!workspace}>
            {t("保存")}
          </button>
          <label className="btn">
            {t("開く")}
            <input type="file" accept=".blch,.zip,.json,.xml" hidden onChange={(e) => void load(e.target.files?.[0]).then(() => (e.target.value = ''))} />
          </label>
          {hasSaved && (
            <button className="btn" onClick={loadSaved} disabled={running}>
              {t("クリアしたときのプログラム")}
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
          <div className="stagechips" role="group" aria-label={goalText(stage, tf).join('、')}>
            <span className="chip">{stage.mode === 'gethart' ? tf('🌻 {n}こ', { n: stage.goalItems }) : t("🧱 HOTにブロック")}</span>
            <span className={`chip stageinfo__blocks${over ? ' stageinfo__blocks--over' : ''}`} role="status">
              {t('🧩 ブロック')} <b>{blockCount}</b>
              {limited && <> / {stage.blockLimit}</>}
              {over && t(" ！多すぎ")}
            </span>
            {stage.variant && (
              <span className="chip chip--random" title={t("遊ぶたびに場所が変わります")}>
                🎲 {t("ランダム配置")}
              </span>
            )}
            <span className="chip">⏱ {tf('{n}ターン', { n: stage.turns })}</span>
          </div>
          <div className="create__board">
            <GameBoard pop={pop} popKey={popKey} board={board} coolName="あなた" hotName={stage.cpu || stage.mode === 'puthot' ? 'HOT' : ''} me="cool" />
          </div>
          <pre className="console" ref={outputRef} aria-label={t("プログラムの出力")} aria-live="polite">
            {output}
          </pre>
        </aside>
      </div>

      {outcome && !running && <StageResult stage={stage} outcome={outcome} overLimit={overLimit} overTitle={t("ブロック数オーバー！")} onRetry={reset} />}
    </div>
  );
}
