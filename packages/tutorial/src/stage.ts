// チュートリアルのステージ定義 (旧版 load_data/tutorial_stage_data/*.json と tutorial_board.js の makeTable)。

import { parseMapFile, Terrain, type GameState, type MapFile, type Pos, type TerrainCode } from '@blockly-chaser/engine';

/** gethart: アイテムを N 個とる / puthot: HOT のいるマスにブロックを置く */
export type StageMode = 'gethart' | 'puthot';

export interface StageDef {
  id: string;
  name: string;
  /** 一覧に出る短い説明 */
  info: string;
  level: number;
  mode: StageMode;
  /** gethart のとき、クリアに必要なアイテムの数 */
  goalItems: number;
  /** この数以下のブロックでクリアすると「目標達成」 */
  blockLimit: number;
  /** ステージ用のツールボックス (ブロックの一覧) のファイル名。例: "01.xml" */
  toolbox: string;
  width: number;
  height: number;
  /** 動けるターン数 (プレイヤーの行動の回数) */
  turns: number;
  cells: TerrainCode[][];
  cool: Pos | null;
  hot: Pos | null;
  /** 相手の CPU。tutorial 専用の 1〜3 段階 (本番の CPU とは別物) */
  cpu: { level: number } | null;
  /** 開き直すたびに配置が変わるステージ (配置の候補から、毎回ひとつ選ぶ) */
  variant: boolean;
  spon: {
    cool: Pos[] | null;
    hot: Pos[] | null;
    /** 候補ごとの、アイテム/ブロックを置く位置 [行, 列] のリスト (旧版のデータの並びのまま) */
    item: [number, number][][] | null;
    block: [number, number][][] | null;
  };
  /** Python で解くときの、行数の目標 */
  pythonLineGoal: number | null;
}

interface RawStage {
  name: string;
  stage_id: string;
  info?: string;
  level?: number;
  mode: StageMode;
  get_hart_value?: number;
  block_limit?: number;
  load_workspace: string;
  map: MapFile;
  cpu?: { level: number };
  variant_stage?: boolean;
  spon_cool?: boolean;
  spon_cool_pos?: [number, number][];
  spon_hot?: boolean;
  spon_hot_pos?: [number, number][];
  spon_item?: boolean;
  spon_item_pos?: [number, number][][];
  spon_block?: boolean;
  spon_block_pos?: [number, number][][];
  python_line_goal?: number;
}

export function parseStage(raw: RawStage): StageDef {
  const m = parseMapFile(raw.map);
  const pos = (list?: [number, number][]): Pos[] | null => (list ? list.map(([x, y]) => ({ x, y })) : null);
  return {
    id: raw.stage_id,
    name: raw.name,
    info: raw.info ?? '',
    level: raw.level ?? 0,
    mode: raw.mode,
    goalItems: raw.get_hart_value ?? 1,
    blockLimit: raw.block_limit ?? 999,
    toolbox: raw.load_workspace,
    width: m.width,
    height: m.height,
    turns: m.turnMax,
    cells: m.cells,
    cool: m.cool,
    hot: m.hot,
    cpu: raw.cpu ? { level: raw.cpu.level } : null,
    variant: raw.variant_stage === true,
    spon: {
      // cool / hot の位置は [x, y]。アイテム・ブロックの位置は [行, 列] で、並びが逆 (旧版のデータの約束)
      cool: raw.spon_cool ? pos(raw.spon_cool_pos) : null,
      hot: raw.spon_hot ? pos(raw.spon_hot_pos) : null,
      item: raw.spon_item ? (raw.spon_item_pos ?? null) : null,
      block: raw.spon_block ? (raw.spon_block_pos ?? null) : null,
    },
    pythonLineGoal: raw.python_line_goal ?? null,
  };
}

/** {n} などを埋める文の組み立て。画面側が言語に合わせたものを渡す (既定は日本語のまま埋めるだけ) */
export type Format = (ja: string, vars?: Record<string, string | number>) => string;
const plain: Format = (ja, vars = {}) => ja.replace(/\{(\w+)\}/g, (_, k: string) => String(vars[k] ?? ''));

/** 画面や設定に出す、クリア条件の説明 */
export function goalText(stage: StageDef, f: Format = plain): string[] {
  const lines: string[] = [];
  lines.push(stage.mode === 'gethart' ? f('アイテムを {n} 個ゲットしてクリア', { n: stage.goalItems }) : f('HOT にブロックを置いてクリア'));
  if (stage.blockLimit < 999) lines.push(f('プログラムブロックを {n} 個以下でクリア', { n: stage.blockLimit }));
  lines.push(f('{n} ターン以内でクリア', { n: stage.turns }));
  return lines;
}

/** ステージの盤面を作る。配置が変わるステージは、乱数で候補をひとつ選ぶ */
export function instantiateStage(stage: StageDef, random: () => number = Math.random): GameState {
  const pick = <T>(list: T[]): T => list[Math.floor(random() * list.length)]!;
  const cells = stage.cells.map((r) => r.slice());
  let cool = stage.cool;
  let hot = stage.hot;

  if (stage.spon.cool?.length) cool = pick(stage.spon.cool);
  if (stage.spon.hot?.length) hot = pick(stage.spon.hot);
  if (stage.spon.block?.length) {
    for (const [row, col] of pick(stage.spon.block)) if (cells[row]?.[col] !== undefined) cells[row]![col] = Terrain.Block;
  }
  if (stage.spon.item?.length) {
    for (const [row, col] of pick(stage.spon.item)) if (cells[row]?.[col] !== undefined) cells[row]![col] = Terrain.Item;
  }
  if (!cool) throw new Error(`ステージ ${stage.id} に cool の初期位置がありません`);

  return {
    width: stage.width,
    height: stage.height,
    grid: cells,
    turnsLeft: stage.turns,
    players: {
      cool: { x: cool.x, y: cool.y, score: 0, fell: false },
      // HOT がいないステージは、盤面の外にいる(見えない・当たらない)ものとして扱う
      hot: hot ? { x: hot.x, y: hot.y, score: 0, fell: false } : { x: -1, y: -1, score: 0, fell: true },
    },
  };
}

export interface StageGroup {
  title: string;
  stages: StageDef[];
}

const numberOf = (s: string, re: RegExp): number | null => {
  const m = s.match(re);
  return m ? parseInt(m[1]!, 10) : null;
};

/** 「ステージ 3-5」を「ステージ 3」の下にまとめ、番号順に並べる (旧版のステージ選択と同じ) */
export function groupStages(stages: StageDef[]): StageGroup[] {
  const groups = new Map<string, StageDef[]>();
  for (const s of stages) {
    const title = s.name.match(/^(ステージ\s*\d+)/)?.[1] ?? s.name;
    groups.set(title, [...(groups.get(title) ?? []), s]);
  }
  const byGroup = (a: string, b: string): number => {
    const an = numberOf(a, /(\d+)/);
    const bn = numberOf(b, /(\d+)/);
    return an !== null && bn !== null ? an - bn : a.localeCompare(b, 'ja', { numeric: true });
  };
  const byStage = (a: StageDef, b: StageDef): number => {
    const an = numberOf(a.name, /-(\d+)$/);
    const bn = numberOf(b.name, /-(\d+)$/);
    return an !== null && bn !== null ? an - bn : a.name.localeCompare(b.name, 'ja', { numeric: true });
  };
  return [...groups.keys()]
    .sort(byGroup)
    .map((title) => ({ title, stages: groups.get(title)!.sort(byStage) }));
}

export interface SpawnMark {
  x: number;
  y: number;
  kind: 'item' | 'block' | 'cool' | 'hot';
}

/** 配置が変わるステージで、「ここに出るかもしれない」場所の全部 (重なりなし)。固定のステージでは空 */
export function spawnCandidates(stage: StageDef): SpawnMark[] {
  if (!stage.variant) return [];
  const seen = new Set<string>();
  const out: SpawnMark[] = [];
  const add = (x: number, y: number, kind: SpawnMark['kind']): void => {
    const key = `${kind}:${x},${y}`;
    if (!seen.has(key)) {
      seen.add(key);
      out.push({ x, y, kind });
    }
  };
  // アイテム・ブロックの位置は [行, 列]
  for (const set of stage.spon.item ?? []) for (const [row, col] of set) add(col, row, 'item');
  for (const set of stage.spon.block ?? []) for (const [row, col] of set) add(col, row, 'block');
  for (const p of stage.spon.cool ?? []) add(p.x, p.y, 'cool');
  for (const p of stage.spon.hot ?? []) add(p.x, p.y, 'hot');
  return out;
}

/** instantiateStage で、今回ランダムに決まった場所 (盤面に「ポン」と出すのに使う) */
export function spawnedNow(stage: StageDef, state: GameState): { x: number; y: number }[] {
  if (!stage.variant) return [];
  const out: { x: number; y: number }[] = [];
  for (let y = 0; y < state.grid.length; y++) {
    for (let x = 0; x < state.grid[y]!.length; x++) if (state.grid[y]![x] !== stage.cells[y]?.[x]) out.push({ x, y });
  }
  if (stage.spon.cool?.length) out.push({ x: state.players.cool.x, y: state.players.cool.y });
  if (stage.spon.hot?.length && !state.players.hot.fell) out.push({ x: state.players.hot.x, y: state.players.hot.y });
  return out;
}
