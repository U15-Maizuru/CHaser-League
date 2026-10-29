// まなぶ (Python で解く) のステージ画面。
// コードを書いて実行すると、変換されたジェネレータが TutorialGame の盤面を1歩ずつ動かす。
// walk(Up) のようにトップレベルへ直接書ける (yield は変換器が補う)。

import { useCallback, useEffect, useMemo, useState } from 'react';
import { PythonProgram } from '@blockly-chaser/runtime';
import type { StageDef } from '@blockly-chaser/tutorial';
import { downloadBlob } from '../../blockly/files';
import { isCleared, markCleared, savedProgram } from '../../lib/progress';
import { getPythonHost, pythonSources, setPythonConsole } from '../../python/host';
import { PythonEditor } from '../../python/PythonEditor';
import { usePythonReady } from '../../python/usePythonReady';
import { StageFacts } from './StageParts';
import { StageScreen } from './StageScreen';
import { useStagePlay } from './useStagePlay';
import '../Create.css';
import '../CreatePython.css';
import './learn.css';
import { t } from '../../i18n';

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

export function StagePythonView({ stage }: { stage: StageDef }) {
  // コードを外から差し替えたとき (ファイルを開く等) は版番号を進めて、エディタに知らせる
  const [revision, setRevision] = useState(0);
  const [code, setCodeState] = useState(() => readDraft(stage.id));
  const setCode = setCodeState;
  const replaceCode = (next: string): void => {
    setCodeState(next);
    setRevision((r) => r + 1);
  };
  const play = useStagePlay(stage);
  const { running, setNotice, print, launch } = play;
  const pyReady = usePythonReady(setNotice);

  useEffect(() => {
    try {
      localStorage.setItem(draftKey(stage.id), code);
    } catch {
      /* 保存できなくても動作は続ける */
    }
  }, [code, stage.id]);

  // Python の出力の行き先を、画面を閉じたら外す
  useEffect(() => () => setPythonConsole(null), []);

  const lines = useMemo(() => countCodeLines(code), [code]);
  const limited = stage.pythonLineGoal !== null;
  const over = limited && lines > (stage.pythonLineGoal ?? 0);

  const run = useCallback(() => {
    if (running) return;
    setPythonConsole(print);
    const tooLong = limited && lines > (stage.pythonLineGoal ?? 0);
    launch(
      (game) =>
        new PythonProgram({
          code,
          mode: 'tutorial',
          api: game,
          host: getPythonHost(),
          sources: pythonSources('tutorial'),
          initialView: game.initialView(),
          print,
        }),
      () => {
        // 目標の行数以内のときだけ「クリアずみ」にする (ブロック版と同じ考え方)
        if (!tooLong) markCleared(stage.id, { mode: 'python', withinLimit: true, program: code });
        return tooLong;
      },
    );
  }, [stage, code, lines, limited, print, launch, running]);

  const loadSaved = () => {
    const saved = savedProgram(stage.id, 'python');
    if (saved) replaceCode(saved);
  };
  const hasSaved = isCleared(stage.id, 'python') && !!savedProgram(stage.id, 'python');

  const loadFile = async (file: File | undefined) => {
    if (file) replaceCode(await file.text());
  };

  return (
    <StageScreen
      stage={stage}
      play={play}
      canRun={pyReady}
      runLabel={pyReady ? t("▶ 実行") : t("Python を準備中…")}
      onRun={run}
      editor={<PythonEditor value={code} onChange={setCode} revision={revision} readOnly={running} />}
      facts={<StageFacts stage={stage} countLabel={t("行数")} count={lines} limit={limited ? stage.pythonLineGoal : null} over={over} />}
      overTitle={t("行数オーバー！")}
      files={
        <>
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
        </>
      }
    />
  );
}
