import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { GameEnded, ProgramRunner } from '@blockly-chaser/runtime';
import { goalText, groupStages, instantiateStage, parseStage, spawnCandidates, spawnedNow, TutorialGame, type StageDef, type StageOutcome } from './index.js';

const DATA = path.resolve(import.meta.dirname, '../../../data');
const stages: StageDef[] = fs
  .readdirSync(path.join(DATA, 'tutorial_stage_data'))
  .filter((f) => f.endsWith('.json'))
  .map((f) => parseStage(JSON.parse(fs.readFileSync(path.join(DATA, 'tutorial_stage_data', f), 'utf8'))));
const byId = (id: string): StageDef => stages.find((s) => s.id === id)!;

function play(stage: StageDef, opt: { random?: () => number } = {}) {
  const outcomes: StageOutcome[] = [];
  const game = new TutorialGame({
    stage,
    state: instantiateStage(stage, opt.random),
    actionDelayMs: 0,
    cpuDelayMs: 0,
    events: { outcome: (o) => outcomes.push(o) },
  });
  game.start();
  return { game, outcomes };
}

describe('ステージのデータ', () => {
  it('旧版のステージを すべて読み込める', () => {
    expect(stages).toHaveLength(39);
    for (const s of stages) {
      expect(s.cells).toHaveLength(s.height);
      expect(s.cool ?? s.spon.cool).toBeTruthy();
      expect(['gethart', 'puthot']).toContain(s.mode);
    }
  });

  it('どのステージも、ブロックのツールボックス (workspace_xml_data) が存在する', () => {
    for (const s of stages) {
      expect(fs.existsSync(path.join(DATA, 'workspace_xml_data', s.toolbox)), `${s.id} → ${s.toolbox}`).toBe(true);
    }
  });

  it('どの配置でも、プレイヤーは盤面の中の空きマスに置かれ、目標が達成可能な数のアイテムがある', () => {
    for (const s of stages) {
      for (let seed = 1; seed <= 20; seed++) {
        let k = seed;
        const rng = () => ((k = (k * 16807) % 2147483647) / 2147483647);
        const st = instantiateStage(s, rng);
        const { x, y } = st.players.cool;
        expect(st.grid[y]?.[x], `${s.id} cool`).toBe(0);
        if (s.mode === 'gethart') {
          const items = st.grid.flat().filter((c) => c === 3).length;
          expect(items, `${s.id} items`).toBeGreaterThanOrEqual(s.goalItems);
        }
        if (s.mode === 'puthot') expect(st.players.hot.fell, `${s.id} hot`).toBe(false);
      }
    }
  });

  it('ステージ 3-5 のように、まとめて並べられる', () => {
    const groups = groupStages(stages);
    expect(groups[0]!.title).toBe('ステージ 1');
    const numbers = groups.map((g) => Number(g.title.match(/\d+/)![0]));
    expect(numbers).toEqual([...numbers].sort((a, b) => a - b));
    expect(groups.flatMap((g) => g.stages)).toHaveLength(39);
  });

  it('クリア条件の説明文', () => {
    expect(goalText(byId('tutorial_1'))).toEqual(['アイテムを 1 個ゲットしてクリア', 'プログラムブロックを 3 個以下でクリア', '100 ターン以内でクリア']);
  });
});

describe('TutorialGame', () => {
  it('ステージ 1-1: 上へ2回歩いてアイテムをとるとクリア', async () => {
    const { game, outcomes } = play(byId('tutorial_1'));
    await game.walk('top');
    expect(outcomes).toEqual([]);
    await expect(game.walk('top')).rejects.toBeInstanceOf(GameEnded);
    expect(outcomes).toEqual([{ kind: 'clear' }]);
  });

  it('ブロックにぶつかるとそこで止まる (負けではなく失敗)', async () => {
    const stage = parseStage({
      name: 't', stage_id: 't', mode: 'gethart', get_hart_value: 1, load_workspace: '01.xml',
      map: { name: 't', turnMax: 10, width: 5, height: 5, rows: ['.....', '.....', '..#*.', '.....', '.....'], cool: { x: 1, y: 2 } },
    });
    const { game, outcomes } = play(stage);
    await expect(game.walk('right')).rejects.toBeInstanceOf(GameEnded);
    expect(outcomes).toEqual([{ kind: 'fail', reason: 'blocked' }]);
  });

  it('盤面の外へ出ると失敗', async () => {
    const stage = parseStage({
      name: 't', stage_id: 't', mode: 'gethart', get_hart_value: 1, load_workspace: '01.xml',
      map: { name: 't', turnMax: 10, width: 5, height: 5, rows: ['.....', '.....', '.....', '.....', '....*'], cool: { x: 0, y: 0 } },
    });
    const { game, outcomes } = play(stage);
    await expect(game.walk('left')).rejects.toBeInstanceOf(GameEnded);
    expect(outcomes).toEqual([{ kind: 'fail', reason: 'out' }]);
  });

  it('ターンを使い切ると失敗', async () => {
    const stage = parseStage({
      name: 't', stage_id: 't', mode: 'gethart', get_hart_value: 1, load_workspace: '01.xml',
      map: { name: 't', turnMax: 2, width: 5, height: 5, rows: ['.....', '.....', '.....', '.....', '....*'], cool: { x: 0, y: 0 } },
    });
    const { game, outcomes } = play(stage);
    await game.walk('right');
    await expect(game.walk('right')).rejects.toBeInstanceOf(GameEnded);
    expect(outcomes).toEqual([{ kind: 'fail', reason: 'turns' }]);
  });

  it('まわりをブロックで囲んでしまうと失敗 (自縛)', async () => {
    const stage = parseStage({
      name: 't', stage_id: 't', mode: 'gethart', get_hart_value: 5, load_workspace: '01.xml',
      map: { name: 't', turnMax: 50, width: 5, height: 5, rows: ['.....', '..#..', '.#.#.', '.....', '....*'], cool: { x: 2, y: 2 } },
    });
    const { game, outcomes } = play(stage);
    await expect(game.put('bottom')).rejects.toBeInstanceOf(GameEnded);
    expect(outcomes).toEqual([{ kind: 'fail', reason: 'trapped' }]);
  });

  it('HOT にブロックを置くステージ (puthot) をクリアできる', async () => {
    const stage = parseStage({
      name: 't', stage_id: 't', mode: 'puthot', load_workspace: '01.xml',
      map: { name: 't', turnMax: 10, width: 5, height: 5, rows: ['.....', '.....', '.....', '.....', '.....'], cool: { x: 0, y: 2 }, hot: { x: 3, y: 2 } },
    });
    const { game, outcomes } = play(stage);
    await game.walk('right');
    await game.walk('right');
    await expect(game.put('right')).rejects.toBeInstanceOf(GameEnded);
    expect(outcomes).toEqual([{ kind: 'clear' }]);
  });

  it('CPU のいないステージは、get_ready なしで続けて行動できる', async () => {
    const { game } = play(byId('tutorial_1'));
    expect(game.initialView()).toHaveLength(9);
    await expect(game.look('top')).resolves.toHaveLength(9);
    await expect(game.look('top')).resolves.toHaveLength(9);
  });

  it('CPU のいるステージは、自分の番を待たずに続けて行動すると止まる', async () => {
    const stage = stages.find((s) => s.cpu && s.mode === 'gethart')!;
    const { game, outcomes } = play(stage);
    await game.getReady();
    await game.look('top');
    await expect(game.look('top')).rejects.toBeInstanceOf(GameEnded);
    expect(outcomes).toEqual([{ kind: 'fail', reason: 'order' }]);
  });

  it('CPU のいるステージは、get_ready で自分の番を待てば進められる', async () => {
    const stage = stages.find((s) => s.cpu)!;
    const { game } = play(stage);
    for (let i = 0; i < 3; i++) {
      await game.getReady();
      await game.look('top');
    }
    expect(game.finished).toBe(false);
  });

  it('実行器で、ブロックの生成コードそのままのプログラムを動かしてクリアできる', async () => {
    const { game, outcomes } = play(byId('tutorial_1'));
    const out: string[] = [];
    const runner = new ProgramRunner(
      `map_info = "${game.initialView()}";\nmap_info = move_player("top");\nmap_info = move_player("top");\nalert("おわり");\n`,
      game,
      { print: (t) => out.push(t) },
      { tickMs: 0 },
    );
    runner.start();
    await runner.finished;
    expect(outcomes).toEqual([{ kind: 'clear' }]);
  });
});

describe('ランダムに配置が決まるステージ', () => {
  const variants = stages.filter((s) => s.variant);

  it('配置が変わるステージは12個ある (旧版のデータ)', () => {
    expect(variants).toHaveLength(12);
  });

  it('候補の場所は、固定のステージでは空', () => {
    for (const s of stages.filter((x) => !x.variant)) expect(spawnCandidates(s)).toEqual([]);
  });

  it('ステージ 4-1: アイテムの候補は4か所で、決まった場所はその中にある', () => {
    const s = byId('tutorial_14');
    const cands = spawnCandidates(s).filter((c) => c.kind === 'item');
    expect(cands).toHaveLength(4);
    for (let i = 0; i < 4; i++) {
      const state = instantiateStage(s, () => i / 4);
      const now = spawnedNow(s, state);
      expect(now).toHaveLength(1);
      expect(cands.some((c) => c.x === now[0]!.x && c.y === now[0]!.y)).toBe(true);
    }
  });

  it('どの配置が決まっても、決まった場所はかならず候補に含まれる', () => {
    for (const s of variants) {
      const cands = new Set(spawnCandidates(s).map((c) => c.x + ',' + c.y));
      for (const r of [0, 0.3, 0.6, 0.99]) {
        const now = spawnedNow(s, instantiateStage(s, () => r));
        expect(now.length).toBeGreaterThan(0);
        for (const p of now) expect(cands.has(p.x + ',' + p.y)).toBe(true);
      }
    }
  });
});
