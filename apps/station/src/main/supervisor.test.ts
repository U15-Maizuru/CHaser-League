import { EventEmitter } from 'node:events';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ServiceStatus } from '../shared/ipc.js';
import { restartDelayMs, runOnce, Service, type ChildLike } from './supervisor.js';

class FakeChild extends EventEmitter implements ChildLike {
  stdout = new EventEmitter() as unknown as ChildLike['stdout'];
  stderr = new EventEmitter() as unknown as ChildLike['stderr'];
  killed = false;
  kill(): boolean {
    this.killed = true;
    queueMicrotask(() => this.emit('exit', null));
    return true;
  }
  say(text: string): void {
    (this.stdout as unknown as EventEmitter).emit('data', Buffer.from(text));
  }
  exit(code: number): void {
    this.emit('exit', code);
  }
}

function setup() {
  const children: FakeChild[] = [];
  const envs: Record<string, string>[] = [];
  const statuses: ServiceStatus[] = [];
  const lines: string[] = [];
  let token = 'a';
  const service = new Service({
    spawn: (_script, env) => {
      envs.push(env);
      const c = new FakeChild();
      children.push(c);
      return c;
    },
    script: 'x.mjs',
    env: () => ({ TOKEN: token }),
    onStatus: (s) => statuses.push(s),
    onLine: (l) => lines.push(l),
  });
  return { service, children, envs, statuses, lines, setToken: (t: string) => (token = t) };
}

describe('restartDelayMs', () => {
  it('5 秒から倍々で、最大 1 分', () => {
    expect([1, 2, 3, 4, 5, 6, 20].map(restartDelayMs)).toEqual([5000, 10000, 20000, 40000, 60000, 60000, 60000]);
  });
});

describe('Service', () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it('起動して、5 秒生きていたら「動いています」になる', () => {
    const { service, children } = setup();
    service.start();
    expect(service.status.state).toBe('starting');
    vi.advanceTimersByTime(5_000);
    expect(service.status.state).toBe('running');
    expect(children).toHaveLength(1);
  });

  it('落ちたら、間をあけて起こし直す。続けて落ちると、間が伸びる', () => {
    const { service, children } = setup();
    service.start();
    children[0]!.exit(1);
    expect(service.status.state).toBe('waiting');
    expect(service.status.message).toContain('5 秒後');
    vi.advanceTimersByTime(4_999);
    expect(children).toHaveLength(1);
    vi.advanceTimersByTime(1);
    expect(children).toHaveLength(2);
    children[1]!.exit(1);
    expect(service.status.message).toContain('10 秒後');
  });

  it('1 分以上動いたあとに落ちたら、失敗の数え直し', () => {
    const { service, children } = setup();
    service.start();
    children[0]!.exit(1);
    vi.advanceTimersByTime(5_000); // 2 回目の起動
    vi.advanceTimersByTime(61_000);
    children[1]!.exit(1);
    expect(service.status.message).toContain('5 秒後');
  });

  it('設定の間違いで終わったら、起こし直さずに、理由を出す', () => {
    const { service, children } = setup();
    service.start();
    children[0]!.say('[設定] LEAGUE_SERVICE_URL と LEAGUE_ADMIN_TOKEN を設定してください\n');
    children[0]!.exit(1);
    expect(service.status.state).toBe('error');
    expect(service.status.message).toContain('設定:');
    vi.advanceTimersByTime(10 * 60_000);
    expect(children).toHaveLength(1);
  });

  it('Docker が動いていないときは、理由を出して、待って、もう一度試す', () => {
    const { service, children } = setup();
    service.start();
    children[0]!.say('[起動] Docker が動いていません。提出プログラムは Docker の中でしか動かしません\n');
    children[0]!.exit(1);
    expect(service.status.state).toBe('waiting');
    expect(service.status.message).toContain('Docker Desktop');
    vi.advanceTimersByTime(5_000);
    expect(children).toHaveLength(2);
  });

  it('出力は、1 行ずつ渡す (改行コードの違いも吸収する)', () => {
    const { service, children, lines } = setup();
    service.start();
    children[0]!.say('一行目\r\n二行目\n\n');
    expect(lines).toEqual(['一行目', '二行目']);
  });

  it('止めたら、子プロセスを止めて、起こし直さない', async () => {
    const { service, children } = setup();
    service.start();
    vi.advanceTimersByTime(5_000);
    await service.stop();
    expect(children[0]!.killed).toBe(true);
    expect(service.status.state).toBe('stopped');
    vi.advanceTimersByTime(10 * 60_000);
    expect(children).toHaveLength(1);
  });

  it('待機中に止めたら、起こし直しの予約も消える', async () => {
    const { service, children } = setup();
    service.start();
    children[0]!.exit(1);
    await service.stop();
    vi.advanceTimersByTime(10 * 60_000);
    expect(children).toHaveLength(1);
  });

  it('起こし直すとき、環境変数は、そのときの値を使う', async () => {
    const { service, envs, setToken } = setup();
    service.start();
    setToken('b');
    await service.restart();
    expect(envs.map((e) => e.TOKEN)).toEqual(['a', 'b']);
  });

  it('起動そのものに失敗したら、待って、もう一度試す', () => {
    const statuses: ServiceStatus[] = [];
    let n = 0;
    const service = new Service({
      spawn: () => {
        n += 1;
        throw new Error('ENOENT');
      },
      script: 'x',
      env: () => ({}),
      onStatus: (s) => statuses.push(s),
      onLine: () => {},
    });
    service.start();
    expect(service.status.state).toBe('waiting');
    expect(service.status.message).toContain('ENOENT');
    vi.advanceTimersByTime(5_000);
    expect(n).toBe(2);
  });
});

describe('runOnce', () => {
  it('終了コードを返し、出力を 1 行ずつ渡す', async () => {
    const c = new FakeChild();
    const lines: string[] = [];
    const p = runOnce(() => c, 'x', {}, (l) => lines.push(l));
    c.say('a\nb\n');
    c.exit(0);
    expect(await p).toBe(0);
    expect(lines).toEqual(['a', 'b']);
  });
  it('起動できなければ -1', async () => {
    const lines: string[] = [];
    const code = await runOnce(() => { throw new Error('no'); }, 'x', {}, (l) => lines.push(l));
    expect(code).toBe(-1);
    expect(lines).toEqual(['no']);
  });
});
