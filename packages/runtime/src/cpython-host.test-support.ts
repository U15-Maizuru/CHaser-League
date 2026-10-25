// テスト用: 手元の CPython を子プロセスとして動かし、PyHost として使う。
// ブラウザでは同じ Python のコード (pylib/py) を Pyodide が動かす。ここでは JS 側の進め方だけを速く確かめる。

import { spawn, spawnSync, type ChildProcessWithoutNullStreams } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { PyHost, PythonSources } from './python.js';

export const PY_DIR = path.resolve(import.meta.dirname, '../../pylib/py');

export function findPython(): string | null {
  for (const cmd of ['python', 'python3', 'py']) {
    const r = spawnSync(cmd, ['--version'], { encoding: 'utf8' });
    if (!r.error && r.status === 0) return cmd;
  }
  return null;
}

export function readSources(mode: 'net' | 'tutorial'): PythonSources {
  const read = (f: string): string => fs.readFileSync(path.join(PY_DIR, f), 'utf8');
  return { transformer: read('transformer.py'), host: read('host.py'), lib: read(mode === 'net' ? 'pyCHaser.net.py' : 'pyCHaser.tutorial.py') };
}

const RUNNER = `
import sys, json, os
proto = sys.stdout
sys.stdout = sys.stderr
g = {}

def handle(cmd, p):
    if cmd == 'load':
        if p['mode'] == 'net':
            os.makedirs('lib', exist_ok=True)
            open('lib/pyCHaser.py', 'w', encoding='utf-8').write(p['lib'])
        exec(p['transformer'], g)
        exec(p['hostCode'], g)
        init = json.dumps(p['initialMapInfo']) if p.get('initialMapInfo') else None
        return json.loads(g['host_load'](p['mode'], p['code'], p['lib'], init))
    if cmd == 'newTurn':
        g['host_new_turn']()
        return True
    if cmd == 'step':
        value = json.dumps(p['value']) if p.get('value') is not None else None
        return json.loads(g['host_step'](value))
    raise ValueError(cmd)

for line in sys.stdin:
    req = json.loads(line)
    try:
        out = {'id': req['id'], 'ok': True, 'result': handle(req['cmd'], req['payload'])}
    except Exception as e:
        out = {'id': req['id'], 'ok': False, 'error': repr(e)}
    proto.write(json.dumps(out, ensure_ascii=False) + '\\n')
    proto.flush()
`;

export class CPythonHost implements PyHost {
  private child: ChildProcessWithoutNullStreams;
  private seq = 0;
  private pending = new Map<number, { resolve: (v: any) => void; reject: (e: Error) => void }>();
  private buffer = '';
  readonly stderr: string[] = [];
  terminated = false;

  constructor(python: string) {
    const cwd = fs.mkdtempSync(path.join(os.tmpdir(), 'blockly-chaser-py-'));
    this.child = spawn(python, ['-u', '-c', RUNNER], { cwd, env: { ...process.env, PYTHONIOENCODING: 'utf-8', PYTHONUTF8: '1' } });
    this.child.stdout.setEncoding('utf8');
    this.child.stderr.setEncoding('utf8');
    this.child.stdout.on('data', (chunk: string) => {
      this.buffer += chunk;
      let i: number;
      while ((i = this.buffer.indexOf('\n')) >= 0) {
        const line = this.buffer.slice(0, i);
        this.buffer = this.buffer.slice(i + 1);
        const msg = JSON.parse(line) as { id: number; ok: boolean; result?: unknown; error?: string };
        const p = this.pending.get(msg.id);
        this.pending.delete(msg.id);
        if (p) msg.ok ? p.resolve(msg.result) : p.reject(new Error(msg.error));
      }
    });
    this.child.stderr.on('data', (s: string) => this.stderr.push(s));
  }

  call<T>(cmd: string, payload: Record<string, unknown>, timeoutMs?: number): Promise<T> {
    if (this.terminated) return Promise.reject(Object.assign(new Error('terminated'), { code: 'terminated' }));
    return new Promise<T>((resolve, reject) => {
      const id = ++this.seq;
      let timer: ReturnType<typeof setTimeout> | undefined;
      if (timeoutMs) {
        timer = setTimeout(() => {
          // 先に時間切れとして失敗させてから止める (止めると、待っている呼び出しが terminated で失敗してしまうため)
          this.pending.delete(id);
          reject(Object.assign(new Error('timeout'), { code: 'timeout' }));
          this.terminate();
        }, timeoutMs);
      }
      this.pending.set(id, {
        resolve: (v) => {
          clearTimeout(timer);
          resolve(v);
        },
        reject: (e) => {
          clearTimeout(timer);
          reject(e);
        },
      });
      this.child.stdin.write(JSON.stringify({ id, cmd, payload }) + '\n');
    });
  }

  terminate(): void {
    if (this.terminated) return;
    this.terminated = true;
    this.child.stdin.end();
    // Windows では child.kill() だけだと、止まらずに動き続けることがある (無限ループのコードのとき)。木ごと強制終了する
    if (process.platform === 'win32' && this.child.pid) spawnSync('taskkill', ['/pid', String(this.child.pid), '/T', '/F']);
    else this.child.kill('SIGKILL');
    for (const p of this.pending.values()) p.reject(Object.assign(new Error('terminated'), { code: 'terminated' }));
    this.pending.clear();
  }
}
