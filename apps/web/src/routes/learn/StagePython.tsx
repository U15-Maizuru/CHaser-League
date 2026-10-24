// まなぶ (Python で解く) のステージ画面。
// コードを書いて実行すると、変換されたジェネレータが TutorialGame の盤面を1歩ずつ動かす。
// walk(Up) のようにトップレベルへ直接書ける (yield は変換器が補う)。

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link } from 'react-router';
import { toLegacyMap, type GameState } from '@blockly-chaser/engine';
import { PythonProgram, type BoardUpdate } from '@blockly-chaser/runtime';
import { goalText, instantiateStage, spawnedNow, TutorialGame, type StageDef, type StageOutcome } from '@blockly-chaser/tutorial';
import { GameBoard } from '../../components/GameBoard';
import { downloadBlob } from '../../blockly/files';
import { playClear } from '../../lib/sound';
import { isCleared, markCleared, savedProgram } from '../../lib/progress';
import { getPythonHost, pythonSources, setPythonConsole, warmUpPython } from '../../python/host';
import { PythonEditor } from '../../python/PythonEditor';
import { StageResult } from './StageResult';
import '../Create.css';
import '../CreatePython.css';
import './learn.css';
import { t, tf } from '../../i18n';

const STARTER = `# ここに Python のプログラムを書こう
# れい: walk(Up)   # 上に1マス進む
#   (Up / Down / Left / Right で方向を指定するよ)

`;

const draftKey = (id: string): string => `blockly-chaser.python.stage.${id}`;

function readDraft(id: string): string {
  try {
    return localStorage.getItem(draftKey(id)) ?? STARTER;
  } catch {
    return STARTER;
  }
}

/** 数える行 = 空行とコメントだけの行を除いた行 (旧版の「行数の目標」と同じ考え方) */
export function countCodeLines(code: string): number {
  return code.split('\n').filter((l) => l.trim() !== '' && !l.trim().startsWith('#')).length;
}

const boardOf = (s: GameState): BoardUpdate => ({
  mapData: toLegacyMap(s),
  coolScore: s.players.cool.score,
  hotScore: s.players.hot.score,
  turnsLeft: s.turnsLeft,
});

export function StagePythonView({ stage }: { stage: StageDef }) {
  // コードを外から差し替えたとき (ファイルを開く等) は版番号を進めて、エディタに知らせる
  const [revision, setRevision] = useState(0);
  const [code, setCodeState] = useState(() => readDraft(stage.id));
  const setCode = setCodeState;
  const replaceCode = (next: string): void => {
    setCodeState(next);
    setRevision((r) => r + 1);
  };
  const [initial, setInitial] = useState<GameState>(() => instantiateStage(stage));
  const [board, setBoard] = useState<BoardUpdate>(() => boardOf(initial));
  // ランダムに配置が決まるステージで、今回決まった場所を「ポン」と見せる (やり直すたびに番号を進めて、もう一度弾ませる)
  const [popKey, setPopKey] = useState(0);
  const pop = useMemo(() => spawnedNow(stage, initial), [stage, initial]);
  const [outcome, setOutcome] = useState<StageOutcome | null>(null);
  const [overLimit, setOverLimit] = useState(false);
  const [running, setRunning] = useState(false);
  const [pyReady, setPyReady] = useState(false);
  const [output, setOutput] = useState('');
  const [notice, setNotice] = useState<string | null>(null);
  const programRef = useRef<PythonProgram | null>(null);
  const outputRef = useRef<HTMLPreElement>(null);

  useEffect(() => {
    warmUpPython();
    let alive = true;
    getPythonHost().ready.then(
      () => alive && setPyReady(true),
      () => alive && setNotice(t("Python を読み込めませんでした。ページを開き直してください。")),
    );
    return () => {
      alive = false;
    };
  }, []);

  useEffect(() => {
    try {
      localStorage.setItem(draftKey(stage.id), code);
    } catch {
      /* 保存できなくても動作は続ける */
    }
  }, [code, stage.id]);

  useEffect(() => {
    outputRef.current?.scrollTo({ top: outputRef.current.scrollHeight });
  }, [output]);

  useEffect(
    () => () => {
      programRef.current?.stop();
      setPythonConsole(null);
    },
    [],
  );

  const print = useCallback((text: string) => setOutput((o) => o + (o ? '\n' : '') + text.replace(/^\n+/, '')), []);

  const reset = useCallback(() => {
    programRef.current?.stop();
    const next = instantiateStage(stage);
    setInitial(next);
    setPopKey((k) => k + 1);
    setBoard(boardOf(next));
    setOutcome(null);
    setOutput('');
    setNotice(null);
  }, [stage]);

  const lines = useMemo(() => countCodeLines(code), [code]);
  const limited = stage.pythonLineGoal !== null;
  const over = limited && lines > (stage.pythonLineGoal ?? 0);

  const run = useCallback(() => {
    if (programRef.current) return;
    setOutput('Program output:\n=================');
    setOutcome(null);
    setNotice(null);
    setPythonConsole(print);
    const tooLong = limited && lines > (stage.pythonLineGoal ?? 0);

    const game = new TutorialGame({
      stage,
      state: initial,
      events: {
        board: (b) => setBoard(b),
        outcome: (o) => {
          setOutcome(o);
          if (o.kind === 'clear') {
            playClear();
            setOverLimit(tooLong);
            // 目標の行数以内のときだけ「クリアずみ」にする (ブロック版と同じ考え方)
            if (!tooLong) markCleared(stage.id, { mode: 'python', withinLimit: true, program: code });
          }
        },
      },
    });
    game.start();
    const program = new PythonProgram({
      code,
      mode: 'tutorial',
      api: game,
      host: getPythonHost(),
      sources: pythonSources('tutorial'),
      initialView: game.initialView(),
      print,
    });
    programRef.current = program;
    setRunning(true);
    program.start();
    void program.finished.then(() => {
      if (programRef.current === program) programRef.current = null;
      setRunning(false);
    });
  }, [stage, initial, code, lines, limited, print]);

  const loadSaved = () => {
    const saved = savedProgram(stage.id, 'python');
    if (saved) replaceCode(saved);
  };
  const hasSaved = isCleared(stage.id, 'python') && !!savedProgram(stage.id, 'python');

  const loadFile = async (file: File | undefined) => {
    if (file) replaceCode(await file.text());
  };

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
            <button className="btn btn--danger" onClick={() => programRef.current?.stop()}>
              {t("■ 止める")}
            </button>
          ) : (
            <button className="btn btn--primary" onClick={run} disabled={!pyReady || outcome !== null}>
              {pyReady ? t("▶ 実行") : t("Python を準備中…")}
            </button>
          )}
          <button className="btn" onClick={reset}>
            {t("↺ 最初から")}
          </button>
          <button className="btn" onClick={() => downloadBlob(code, `${stage.id}.py`, 'text/x-python')}>
            {t("保存")}
          </button>
          <label className="btn">
            {t("開く")}
            <input type="file" accept=".py,text/x-python,text/plain" hidden onChange={(e) => void loadFile(e.target.files?.[0]).then(() => (e.target.value = ''))} />
          </label>
          {hasSaved && (
            <button className="btn" onClick={loadSaved} disabled={running}>
              {t("クリアしたときのコード")}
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
        <div className="create__editor create__editor--code">
          <PythonEditor value={code} onChange={setCode} revision={revision} readOnly={running} />
        </div>
        <aside className="create__side">
          <div className="stagechips" role="group" aria-label={goalText(stage, tf).join('、')}>
            <span className="chip">{stage.mode === 'gethart' ? tf('🌻 {n}こ', { n: stage.goalItems }) : t("🧱 HOTにブロック")}</span>
            <span className={`chip stageinfo__blocks${over ? ' stageinfo__blocks--over' : ''}`} role="status">
              {t("📝 行数")} <b>{lines}</b>
              {limited && <> / {stage.pythonLineGoal}</>}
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

      {outcome && !running && <StageResult stage={stage} outcome={outcome} overLimit={overLimit} overTitle={t("行数オーバー！")} onRetry={reset} />}
    </div>
  );
}
