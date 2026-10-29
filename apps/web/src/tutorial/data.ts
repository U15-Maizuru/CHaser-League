// チュートリアルのステージとツールボックス。data/ にあるものを画面に同梱する (サーバーなしでも遊べる)。

import { groupStages, parseStage, type StageDef, type StageGroup } from '@blockly-chaser/tutorial';

const stageFiles = import.meta.glob('@data/tutorial_stage_data/*.json', { eager: true, import: 'default' }) as Record<string, Parameters<typeof parseStage>[0]>;
const toolboxFiles = import.meta.glob('@data/workspace_xml_data/*.xml', { eager: true, query: '?raw', import: 'default' }) as Record<string, string>;

export const STAGES: StageDef[] = Object.values(stageFiles).map(parseStage);
export const STAGE_GROUPS: StageGroup[] = groupStages(STAGES);

/** 並んだ順の、全ステージ (「つぎのステージ」を決めるのに使う) */
export const STAGE_ORDER: StageDef[] = STAGE_GROUPS.flatMap((g) => g.stages);

export function findStage(id: string | undefined): StageDef | undefined {
  return STAGES.find((s) => s.id === id);
}

export function nextStage(id: string): StageDef | undefined {
  const i = STAGE_ORDER.findIndex((s) => s.id === id);
  return i >= 0 ? STAGE_ORDER[i + 1] : undefined;
}

/** ステージ用のツールボックス (ブロックの一覧)。ファイル名は stage.toolbox */
export function toolboxFor(stage: StageDef): string | undefined {
  const key = Object.keys(toolboxFiles).find((k) => k.endsWith('/' + stage.toolbox));
  return key ? toolboxFiles[key] : undefined;
}
