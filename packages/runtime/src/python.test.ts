import { afterEach, describe, expect, it } from 'vitest';
import { fromLegacyMap } from '@blockly-chaser/engine';
import { CPythonHost, findPython, readSources } from './cpython-host.test-support.js';
import { LocalGame, PythonProgram, type GameApi, type GameResultEvent } from './index.js';

const PYTHON = findPython();
const hosts: CPythonHost[] = [];
afterEach(() => {
  for (const h of hosts.splice(0)) h.terminate();
});

function run(code: string, api: GameApi, opt: { mode?: 'net' | 'tutorial'; join?: { roomId: string; name: string }; initialView?: string; callTimeoutMs?: number } = {}) {
  const host = new CPythonHost(PYTHON!);
  hosts.push(host);
  const out: string[] = [];
  const mode = opt.mode ?? 'net';
  const program = new PythonProgram({
    code,
    mode,
    api,
    host,
    sources: readSources(mode),
    print: (t) => out.push(t),
    ...(opt.join ? { join: opt.join } : {}),
    ...(opt.initialView ? { initialView: opt.initialView } : {}),
    ...(opt.callTimeoutMs ? { callTimeoutMs: opt.callTimeoutMs } : {}),
  });
  program.start();
  return { program, host, out, text: () => out.join('\n') };
}

/** 呼ばれた順に記録するだけの GameApi。結果は固定の周辺情報 */
function recorder(view = '000040000') {
  const calls: string[] = [];
  let remaining = Infinity;
  const done = () => {
    if (--remaining < 0) throw Object.assign(new Error('終了'), { name: 'GameEnded' });
  };
  void done;
  const api: GameApi = {
    join: (room, name) => calls.push(`join ${room} ${name}`),
    getReady: async () => (calls.push('gr'), view),
    walk: async (d) => (calls.push(`w ${d}`), view),
    put: async (d) => (calls.push(`p ${d}`), view),
    look: async (d) => (calls.push(`l ${d}`), view),
    search: async (d) => (calls.push(`s ${d}`), view),
    leave: () => calls.push('leave'),
  };
  return { api, calls, limit: (n: number) => (remaining = n) };
}

const DEFAULT_PLAYER = `import argparse
from lib.pyCHaser import *

player = None
map_info = []

def main(port, name, host):
    global player, map_info
    player = Client(port=port, name=name, host=host)
    while True:
        map_info = player.get_ready()
        if map_info[Up] != Block:
            player.walk(Up)
        else:
            player.walk(Right)
`;

describe.skipIf(!PYTHON)('PythonProgram (CPython)', () => {
  it('net: 生徒の while True を1ターンずつ動かし、命令コードを GameApi に対応づける', async () => {
    const results: GameResultEvent[] = [];
    const game = new LocalGame({
      state: fromLegacyMap([[0, 0, 0, 0, 0], [0, 0, 4, 0, 0], [0, 0, 0, 0, 5]], 3),
      opponent: { kind: 'idle' },
      cpuDelayMs: 0,
      events: { result: (r) => results.push(r) },
    });
    game.start();
    const { program, text } = run(DEFAULT_PLAYER, game, { join: { roomId: 'x', name: 'n' } });
    expect(await program.finished).toBe('complete');
    // 上に壁があれば右へ歩く、というプログラム。壁には入らず、3ターンで終わって引き分け
    expect(results).toEqual([{ winner: 'draw', info: 'スコアより' }]);
    expect(text()).toContain('Program complete');
  }, 30_000);

  it('net: 結果の周辺情報が Python のリストとして届き、Up などの定数で読める', async () => {
    const { api, calls } = recorder('020040000');
    const code = `from lib.pyCHaser import *
player = None

def main(port, name, host):
    global player
    player = Client(port=port, name=name, host=host)
    while True:
        info = player.get_ready()
        if info[Up] == Block:
            player.look(Left)
            player.search(Down)
            player.put(Right)
        else:
            player.walk(Up)
`;
    const { program } = run(code, api, { join: { roomId: 'room?tok', name: 'テスト' } });
    await new Promise((r) => setTimeout(r, 1500));
    program.stop();
    await program.finished;
    expect(calls.slice(0, 6)).toEqual(['join room?tok テスト', 'gr', 'l left', 's bottom', 'p right', 'gr']);
  }, 30_000);

  it('net: 関数の中の行動 (def) も命令コードになる', async () => {
    const { api, calls } = recorder();
    const code = `from lib.pyCHaser import *
player = None

def main(port, name, host):
    global player
    player = Client(port=port, name=name, host=host)
    while True:
        def go(d):
            return player.walk(d)
        player.get_ready()
        go(Left)
`;
    const { program } = run(code, api);
    await new Promise((r) => setTimeout(r, 1200));
    program.stop();
    await program.finished;
    expect(calls.slice(0, 3)).toEqual(['gr', 'w left', 'gr']);
  }, 30_000);

  it('net: 構文エラーは日本語で出て error で終わる', async () => {
    const { api } = recorder();
    const { program, text } = run('def main(port, name, host)\n    pass\n', api);
    expect(await program.finished).toBe('error');
    expect(text()).toMatch(/行の終わりに : が必要/);
  }, 30_000);

  it('net: 実行時エラーは error で終わる', async () => {
    const { api } = recorder();
    const code = `from lib.pyCHaser import *
player = None

def main(port, name, host):
    global player
    player = Client(port=port, name=name, host=host)
    while True:
        info = player.get_ready()
        print(nothing)
`;
    const { program, text } = run(code, api);
    expect(await program.finished).toBe('error');
    expect(text()).toMatch(/nothing という名前はまだ決まっていません/);
  }, 30_000);

  it('net: 行動せずに止まらないコードは、時間切れで止まる', async () => {
    const { api } = recorder();
    const code = `from lib.pyCHaser import *
player = None

def main(port, name, host):
    global player
    player = Client(port=port, name=name, host=host)
    while True:
        player.get_ready()
        while True:
            pass
`;
    const { program, text } = run(code, api, { callTimeoutMs: 800 });
    expect(await program.finished).toBe('error');
    expect(text()).toContain('実行に時間がかかりすぎた');
  }, 30_000);

  it('stop() で止められる', async () => {
    const { api } = recorder();
    const { program, text } = run(DEFAULT_PLAYER, api);
    await new Promise((r) => setTimeout(r, 400));
    program.stop();
    expect(await program.finished).toBe('stopped');
    expect(text()).toContain('Stop Program');
  }, 30_000);

  it('tutorial: トップレベルの walk(Up) を、命令として進める。map_info の初期値も使える', async () => {
    const { api, calls } = recorder('222000000');
    const code = `walk(Up)
if map_info[Up] == Block:
    walk(Right)
look(Down)
`;
    const { program } = run(code, api, { mode: 'tutorial', initialView: '222000000' });
    expect(await program.finished).toBe('complete');
    // walk(Up) の結果 (222000000) で map_info が更新される → 上はブロック(2) → 右へ
    expect(calls).toEqual(['w top', 'w right', 'l bottom', 'leave']);
  }, 30_000);

  it('tutorial: エラーの行番号は生徒のコードのまま', async () => {
    const { api } = recorder();
    const { program, text } = run('walk(Up)\nprint(nothing)\n', api, { mode: 'tutorial' });
    expect(await program.finished).toBe('error');
    expect(text()).toMatch(/^2行目: nothing という名前/);
  }, 30_000);
});
