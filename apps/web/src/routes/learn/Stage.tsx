import { useCallback, useEffect, useMemo, useState } from 'react';
import { Link, useParams } from 'react-router';
import * as Blockly from 'blockly/core';
import { ProgramRunner } from '@blockly-chaser/runtime';
import type { StageDef } from '@blockly-chaser/tutorial';
import { downloadBlob, exportBlch, importProgramFile, LoadError, loadProgramText } from '../../blockly/files';
import { generateRunnableCode } from '../../blockly/setup';
import { useWorkspace } from '../../blockly/useWorkspace';
import { isCleared, markCleared, readMode, savedProgram } from '../../lib/progress';
import { loadSettings } from '../../lib/settings';
import { findStage, toolboxFor } from '../../tutorial/data';
import { StagePythonView } from './StagePython';
import { StageFacts } from './StageParts';
import { StageScreen } from './StageScreen';
import { useStagePlay } from './useStagePlay';
import '../Create.css';
import './learn.css';
import { t } from '../../i18n';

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
  const play = useStagePlay(stage);
  const { running, setNotice, print, launch } = play;
  const [blockCount, setBlockCount] = useState(0);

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

  const run = useCallback(() => {
    if (!workspace) return;
    const over = workspace.getAllBlocks(false).length > stage.blockLimit;
    launch(
      (game) => {
        // 自分の番を待たなくても読めるように、周辺情報を最初に渡す
        const code = `map_info = "${game.initialView()}";\n` + generateRunnableCode(workspace);
        return new ProgramRunner(code, game, { print, highlight: (id) => workspace.highlightBlock(id ?? ''), prompt: async (m) => window.prompt(m) ?? '' }, { stepMode: settings.slowMode });
      },
      () => {
        // 目標のブロック数以内でクリアしたときだけ「クリアずみ」にする (旧版と同じ)
        if (!over) {
          markCleared(stage.id, {
            withinLimit: true,
            ...(settings.autoSave ? { program: JSON.stringify(Blockly.serialization.workspaces.save(workspace)) } : {}),
          });
        }
        return over;
      },
    );
  }, [workspace, stage, settings.autoSave, settings.slowMode, print, launch]);

  const save = () => {
    if (!workspace) return;
    const name = window.prompt(t("ファイル名を入力してください"), stage.id);
    if (name) void exportBlch(workspace, name).then((zip) => downloadBlob(zip, `${name}.blch`, 'application/zip'));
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
    <StageScreen
      stage={stage}
      play={play}
      canRun={!!workspace}
      runLabel={t("▶ 実行")}
      onRun={run}
      editorRef={containerRef}
      facts={<StageFacts stage={stage} countLabel={t("ブロック")} count={blockCount} limit={limited ? stage.blockLimit : null} over={over} />}
      overTitle={t("ブロック数オーバー！")}
      files={
        <>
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
        </>
      }
    />
  );
}
