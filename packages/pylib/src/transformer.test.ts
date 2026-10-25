// チュートリアル(Pythonで解く)用の変換器 (py/transformer.py) のテスト (旧版 tool/tutorial_transformer.test.js の移植)。
// 手元の CPython を呼んで確認する。python が見つからない環境ではスキップする。
// CPython と Pyodide (Python 3.12) は AST の細かい点が異なりうるため、ブラウザでの確認も別に行う (e2e)。

import { spawnSync } from 'node:child_process';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

const PY_DIR = path.resolve(import.meta.dirname, '../py');

function findPython(): string | null {
  for (const cmd of ['python', 'python3', 'py']) {
    const r = spawnSync(cmd, ['--version'], { encoding: 'utf8' });
    if (!r.error && r.status === 0) return cmd;
  }
  return null;
}
const PYTHON = findPython();

const DRIVER = `
import sys, json
sys.path.insert(0, ${JSON.stringify(PY_DIR)})
import transformer as t
lib = open(${JSON.stringify(path.join(PY_DIR, 'pyCHaser.tutorial.py'))}, encoding='utf-8').read()
req = json.loads(sys.stdin.read())

def respond(code):
    return req.get('response') or [0, 2, 0, 0, 4, 0, 0, 0, 0]

loaded = json.loads(t.tutorial_load(req['source'], lib, json.dumps(req['init']) if req.get('init') else None))
out = {'loaded': loaded, 'codes': [], 'end': None}
if loaded['ok']:
    t.tutorial_new_turn()
    value = None
    for _ in range(req.get('limit', 100)):
        done, v = json.loads(t.tutorial_step(value))
        if done:
            out['end'] = v
            break
        out['codes'].append(v)
        value = respond(v)
    ns = t._tutorial_state['main'].__globals__
    out['globals'] = {k: ns.get(k) for k in req.get('watch', [])}
print(json.dumps(out, ensure_ascii=False))
`;

interface Result {
  loaded: { ok: boolean; message?: string };
  codes: string[];
  end: { finished?: boolean; error?: string } | null;
  globals: Record<string, unknown>;
}

function run(source: string, extra: Record<string, unknown> = {}): Result {
  const r = spawnSync(PYTHON!, ['-c', DRIVER], {
    input: JSON.stringify({ source, ...extra }),
    encoding: 'utf8',
    env: { ...process.env, PYTHONIOENCODING: 'utf-8', PYTHONUTF8: '1' },
  });
  expect(r.status, r.stderr).toBe(0);
  // 生徒コードの print() は標準出力に出るので、最後の1行 (結果の JSON) だけを読む
  const lines = r.stdout.trim().split('\n');
  return JSON.parse(lines[lines.length - 1]!);
}

describe.skipIf(!PYTHON)('チュートリアル用の変換器 (CPython)', () => {
  it('行動呼び出しが順番に命令コードになる', () => {
    const r = run('walk(Up)\nwalk(Right)\nlook(Left)\nsearch(Down)\nput(Up)\nget_ready()\n');
    expect(r.codes).toEqual(['wu', 'wr', 'll', 'sd', 'pu', 'gr']);
    expect(r.end).toEqual({ finished: true });
  });

  it('for / while の中の行動', () => {
    const r = run('for i in range(3):\n    walk(Right)\nn = 0\nwhile n < 2:\n    walk(Down)\n    n += 1\n');
    expect(r.codes).toEqual(['wr', 'wr', 'wr', 'wd', 'wd']);
  });

  it('行動を含まないプログラムも、空のプログラムも正常に終わる', () => {
    expect(run('x = 5\ny = x + 1\n')).toMatchObject({ codes: [], end: { finished: true } });
    expect(run('').end).toEqual({ finished: true });
  });

  it('def の中の行動と global 変数 (トップレベルの変数を関数から更新できる)', () => {
    const src = ['count = 0', 'def go(d):', '    global count', '    count += 1', '    return walk(d)', 'i = 0', 'while i < 2:', '    go(Down)', '    i += 1', ''].join('\n');
    const r = run(src, { watch: ['count', 'i'] });
    expect(r.codes).toEqual(['wd', 'wd']);
    expect(r.globals).toEqual({ count: 2, i: 2 });
  });

  it('関数の入れ子: 行動を間接的に呼ぶ関数も進められる', () => {
    expect(run('def a():\n    walk(Up)\ndef b():\n    a()\n    a()\nb()\n').codes).toEqual(['wu', 'wu']);
  });

  it('結果が map_info / look_info / search_info に自動で入る', () => {
    const nine = [1, 2, 3, 4, 5, 6, 7, 8, 9];
    const r = run('get_ready()\nlook(Left)\nsearch(Down)\n', { response: nine, watch: ['map_info', 'look_info', 'search_info'] });
    expect(r.globals).toEqual({ map_info: nine, look_info: nine, search_info: nine });
  });

  it('初期の map_info を渡せる。無ければ 0 が9個', () => {
    expect(run('x = 1\n', { init: Array(9).fill(3), watch: ['map_info'] }).globals.map_info).toEqual(Array(9).fill(3));
    expect(run('x = 1\n', { watch: ['map_info'] }).globals.map_info).toEqual(Array(9).fill(0));
  });

  it('戻り値でも受け取れる', () => {
    expect(run('r = walk(Up)\n', { response: Array(9).fill(9), watch: ['r'] }).globals.r).toEqual(Array(9).fill(9));
  });

  it('生徒が walk などと同じ名前の関数を作った場合は行動として扱わない', () => {
    const r = run('def look(x):\n    return x\nv = look(7)\nwalk(Up)\n', { watch: ['v'] });
    expect(r.codes).toEqual(['wu']);
    expect(r.globals.v).toBe(7);
  });

  it('実行時エラーは日本語で、行番号は生徒のコードと一致する', () => {
    const r = run('walk(Up)\nprint(nothing)\n');
    expect(r.codes).toEqual(['wu']);
    expect(r.end?.error).toMatch(/^2行目: nothing という名前はまだ決まっていません/);
    expect(r.end?.error).toMatch(/NameError/);
  });

  it('方向の指定ミスは日本語のエラーになる', () => {
    const r = run('walk(Up)\nwalk(99)\n');
    expect(r.codes).toEqual(['wu']);
    expect(r.end?.error).toMatch(/^2行目: walk \/ look \/ search \/ put には/);
  });

  it('構文エラー: 字下げ・コロン・カッコ・全角', () => {
    expect(run('  walk(Up)\n').loaded.message).toMatch(/^1行目: 余分な字下げ/);
    expect(run('for i in range(3)\n    walk(Up)\n').loaded.message).toMatch(/^1行目: 行の終わりに : が必要/);
    expect(run('walk(Up\n').loaded.message).toMatch(/^1行目: カッコが閉じられていません/);
    expect(run('walk(Up)\nx = 1　\n').loaded.message).toMatch(/^2行目: 全角/);
  });

  it('yield / await / async / トップレベルの return は受け付けない', () => {
    expect(run('yield 1\n').loaded.message).toMatch(/yield は使えません/);
    expect(run('await x\n').loaded.message).toMatch(/await は使えません/);
    expect(run('async def f():\n    pass\n').loaded.message).toMatch(/async は使えません/);
    expect(run('return 3\n').loaded.message).toMatch(/return は def/);
  });

  it('def の中の return は使える', () => {
    expect(run('def f(x):\n    return x + 1\nv = f(1)\n', { watch: ['v'] }).globals.v).toBe(2);
  });

  it('内包表記・lambda の中の行動は分かりやすいエラーになる', () => {
    expect(run('x = [walk(d) for d in [1, 3]]\n').loaded.message).toMatch(/for 文で書いてみましょう/);
    expect(run('f = lambda: walk(Up)\nf()\n').loaded.message).toMatch(/ラムダ/);
  });

  it('walk を呼び出さずに値として使うとエラーになる', () => {
    expect(run('f = walk\nf(Up)\n').loaded.message).toMatch(/^1行目: walk は walk\(\.\.\.\) のように/);
  });

  it('break を for/while の外で使うとエラーになる (行番号は元のまま)', () => {
    expect(run('walk(Up)\nbreak\n').loaded.message).toMatch(/^2行目: break や continue/);
  });

  it('対戦用の変換 (transform_code_net) は、行動を yield from に包む', () => {
    const src = ['def main(port, name, host):', '    player = Client(port=port, name=name, host=host)', '    while True:', '        info = player.get_ready()', '        player.walk(Up)', ''].join('\n');
    const script = `
import sys
sys.path.insert(0, ${JSON.stringify(PY_DIR)})
import transformer as t
print(t.transform_code_net(${JSON.stringify(src)}))
`;
    const r = spawnSync(PYTHON!, ['-c', script], { encoding: 'utf8', env: { ...process.env, PYTHONIOENCODING: 'utf-8' } });
    expect(r.status, r.stderr).toBe(0);
    expect(r.stdout).toMatch(/yield from player\.get_ready\(\)/);
    expect(r.stdout).toMatch(/yield from player\.walk\(Up\)/);
  });
});
