import { describe, expect, it } from 'vitest';
import { fromLegacyMap } from '@blockly-chaser/engine';
import { LocalGame, ProgramRunner, type GameEvents, type GameResultEvent, type GameApi } from './index.js';

const state = (rows: number[][], turns = 20) => fromLegacyMap(rows, turns);

function run(code: string, api: GameApi, opt?: { stepMode?: boolean }) {
  const out: string[] = [];
  const marks: (string | null)[] = [];
  const runner = new ProgramRunner(code, api, { print: (t) => out.push(t), highlight: (id) => marks.push(id) }, { tickMs: 0, ...opt });
  runner.start();
  return { runner, out, marks, text: () => out.join('') };
}

describe('LocalGame + ProgramRunner', () => {
  it('get_ready → 移動 → 周辺情報を文字列で受け取れる', async () => {
    const game = new LocalGame({ state: state([[4, 3, 0, 0, 5]]), cpuDelayMs: 0 });
    game.start();
    const { runner, text } = run(
      'var a = get_ready(); alert(a); var b = move_player("right"); alert(b); alert(b[4] == 0);',
      game,
    );
    await runner.finished;
    // 範囲外は 2、右隣はアイテム(3)
    expect(text()).toContain('222203');
    expect(game.state.players.cool.score).toBe(1);
  });

  it('get_ready なしで行動すると、わかりやすいエラーで止まる', async () => {
    const game = new LocalGame({ state: state([[4, 0, 0, 0, 5]]), cpuDelayMs: 0 });
    game.start();
    const { runner, text } = run('move_player("right");', game);
    expect(await runner.finished).toBe('error');
    expect(text()).toContain('自分のターンを待つ');
  });

  it('壁に入ると負け、結果が通知されてプログラムも終わる', async () => {
    const events: GameResultEvent[] = [];
    const ev: GameEvents = { result: (r) => events.push(r) };
    const game = new LocalGame({ state: state([[4, 2, 0, 0, 5]]), cpuDelayMs: 0, events: ev });
    game.start();
    const { runner } = run('while (true) { get_ready(); move_player("right"); }', game);
    expect(await runner.finished).toBe('complete');
    expect(events).toEqual([{ winner: 'hot', info: 'ブロック衝突により' }]);
  });

  it('CPU と交互に進み、決められたターンで終わる(スコア判定)', async () => {
    const events: GameResultEvent[] = [];
    const game = new LocalGame({
      state: state(
        [
          [4, 0, 0, 0, 0],
          [0, 0, 0, 0, 0],
          [0, 0, 0, 0, 0],
          [0, 0, 0, 0, 0],
          [0, 0, 0, 0, 5],
        ],
        3,
      ),
      opponent: { kind: 'idle' },
      cpuDelayMs: 0,
      events: { result: (r) => events.push(r) },
    });
    game.start();
    // 下→上→下… と往復して3ターン消化
    const { runner } = run('var d = ["bottom","top"]; for (var i = 0; i < 10; i++) { get_ready(); move_player(d[i % 2]); }', game);
    await runner.finished;
    expect(events).toEqual([{ winner: 'draw', info: 'スコアより' }]);
  });

  it('アイテムを取るとスコアが増え、取った回数で勝てる', async () => {
    const events: GameResultEvent[] = [];
    const game = new LocalGame({
      state: state([[4, 3, 0, 0, 5], [0, 0, 0, 0, 0]], 1),
      opponent: { kind: 'idle' },
      cpuDelayMs: 0,
      events: { result: (r) => events.push(r) },
    });
    game.start();
    const { runner } = run('get_ready(); move_player("right"); while (true) { get_ready(); look("top"); }', game);
    await runner.finished;
    expect(events).toEqual([{ winner: 'cool', info: 'スコアより' }]);
  });

  it('ブロックごとの強調と、alert の出力がフックに届く', async () => {
    const game = new LocalGame({ state: state([[4, 0, 0, 0, 5]]), cpuDelayMs: 0 });
    game.start();
    const { runner, marks } = run('highlightBlock("b1"); alert("hi"); highlightBlock("b2");', game);
    await runner.finished;
    expect(marks.filter(Boolean)).toEqual(['b1', 'b2']);
    expect(marks.at(-1)).toBeNull(); // 終了時に解除される
  });

  it('stop() で、通信待ちのプログラムも止まる', async () => {
    // 相手が先手でなかなか動かない(CPU の待ちが長い) → get_ready で待たされる
    const game = new LocalGame({ state: state([[4, 0, 0, 0, 5]]), opponent: { kind: 'idle' }, cpuDelayMs: 100000 });
    game.start();
    const { runner, text } = run('get_ready(); move_player("right"); get_ready(); get_ready();', game);
    await new Promise((r) => setTimeout(r, 30));
    runner.stop();
    expect(await runner.finished).toBe('stopped');
    expect(text()).toContain('Stop Program');
  });

  it('無限ループでも stop() で止められる', async () => {
    const game = new LocalGame({ state: state([[4, 0, 0, 0, 5]]), cpuDelayMs: 0 });
    game.start();
    const { runner } = run('while (true) { var x = 1; }', game);
    await new Promise((r) => setTimeout(r, 30));
    runner.stop();
    expect(await runner.finished).toBe('stopped');
  });

  it('構文エラーのコードは error で終わる', async () => {
    const game = new LocalGame({ state: state([[4, 0, 0, 0, 5]]), cpuDelayMs: 0 });
    const { runner, text } = run('this is not javascript', game);
    expect(await runner.finished).toBe('error');
    expect(text()).toContain('Error');
  });

  it('方向が不正だとエラー', async () => {
    const game = new LocalGame({ state: state([[4, 0, 0, 0, 5]]), cpuDelayMs: 0 });
    game.start();
    const { runner, text } = run('get_ready(); move_player("up");', game);
    expect(await runner.finished).toBe('error');
    expect(text()).toContain('方向');
  });
});
