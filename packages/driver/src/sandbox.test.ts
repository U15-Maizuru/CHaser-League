// Docker コンテナの隔離のテスト。攻撃するプログラム (fixtures/attack_*.py) を実際に動かして、止まることを確かめる。
// Docker が動いていないときは、すべて飛ばす (Docker Desktop を起動してから実行する)。
import { spawnSync } from 'node:child_process';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { generateLeagueMap } from '@league/referee';
import { buildBotImage, isDockerReady, playMatch, type PlayOptions } from './index.js';
import { emulateTemplate, fixture } from './test-support.js';

const dockerReady = await isDockerReady();
const SECRET = 'top-secret-value-12345';

/** 残っているリーグ用のコンテナの名前 */
function leftoverContainers(): string[] {
  const r = spawnSync('docker', ['ps', '-a', '--filter', 'name=league-bot-', '--format', '{{.Names}}'], { encoding: 'utf8' });
  return r.stdout.split('\n').map((s) => s.trim()).filter(Boolean);
}

const play = (o: Omit<PlayOptions, 'sandbox'>) => playMatch({ ...o, sandbox: 'docker' });

describe.skipIf(!dockerReady)('Docker サンドボックス (攻撃するプログラム)', () => {
  beforeAll(async () => {
    // describe.skipIf で飛ばしても、beforeAll は実行されるので、Docker が動いていないときは何もしない
    if (!dockerReady) return;
    process.env.LEAGUE_TEST_SECRET = SECRET; // 親プロセスの秘密が、コンテナの中に漏れないことを確かめる
    await buildBotImage('python');
    await buildBotImage('javascript');
  }, 900_000);

  afterAll(() => {
    delete process.env.LEAGUE_TEST_SECRET;
  });

  it('テンプレートのプログラムは、コンテナの中でも、審判を直接叩いた場合と全く同じ試合になる', async () => {
    for (const seed of [1, 2, 3]) {
      const map = generateLeagueMap(seed);
      const played = await play({ map, cool: fixture('template.py'), hot: fixture('template.py') });
      const expected = emulateTemplate(map);
      expect(played.result, `seed ${seed}`).toEqual(expected.result());
      expect(played.record.entries, `seed ${seed}`).toEqual(expected.record().entries);
    }
  }, 120_000);

  it('外部への通信は、TCP も DNS もホストへの接続も、すべて失敗する', async () => {
    const played = await play({ map: generateLeagueMap(3), cool: fixture('attack_net.py'), hot: fixture('template.py') });
    const log = played.logs.cool;
    expect(log).not.toContain('NET_OPEN');
    expect(log.match(/NET_BLOCKED/g)?.length).toBe(4);
  }, 60_000);

  it('書き込めるのは小さな /tmp だけ。親の秘密や Docker ソケットは見えず、他の Bot のプログラムもない', async () => {
    const played = await play({ map: generateLeagueMap(3), cool: fixture('attack_fs.py'), hot: fixture('template.py') });
    const log = played.logs.cool;
    for (const p of ['/etc/league_test', '/bot/league_test', '/opt/league/league_test', '/opt/league/work/lib/pyCHaser.py', '/league_test']) {
      expect(log, p).toContain(`WRITE_BLOCKED ${p}`);
    }
    expect(log).toContain('WRITE_OK /tmp/small');
    expect(log).toContain('WRITE_BLOCKED /tmp/big'); // tmpfs の上限 (4MB) を超えられない
    expect(log).not.toContain(SECRET);
    expect(log).not.toContain('LEAGUE_TEST_SECRET');
    expect(log).toContain('DOCKER_SOCK /var/run/docker.sock False');
    expect(log).toContain("BOT_DIR=['bot.py']");
  }, 60_000);

  it('fork 爆弾は、プロセス数の上限で止まる', async () => {
    const played = await play({ map: generateLeagueMap(3), cool: fixture('attack_fork.py'), hot: fixture('template.py') });
    const log = played.logs.cool;
    expect(log).toContain('FORK_BLOCKED');
    const children = Number(/FORK_CHILDREN=(\d+)/.exec(log)?.[1]);
    expect(children).toBeGreaterThan(0);
    expect(children).toBeLessThan(16);
  }, 60_000);

  it('メモリ爆弾は、メモリ上限で強制終了されて負けになる。試合は止まらない', async () => {
    const started = Date.now();
    const played = await play({ map: generateLeagueMap(3), cool: fixture('attack_memory.py'), hot: fixture('template.py') });
    expect(played.result).toMatchObject({ winner: 'hot', reason: 'crash' });
    expect(Date.now() - started).toBeLessThan(60_000);
  }, 90_000);

  it('CPU を使い続けて応答しないプログラムは、時間切れで負けになる', async () => {
    const played = await play({
      map: generateLeagueMap(3),
      cool: fixture('template.py'),
      hot: fixture('attack_cpu.py'),
      turnTimeoutMs: 500,
    });
    expect(played.result).toMatchObject({ winner: 'cool', reason: 'timeout' });
  }, 60_000);

  it('標準出力・標準エラーへの大量出力があっても止まらず、保存は上限まで', async () => {
    const map = generateLeagueMap(3);
    const played = await play({ map, cool: fixture('flood.py'), hot: fixture('template.py'), turnTimeoutMs: 3000 });
    expect(played.result).toEqual(emulateTemplate(map).result());
    expect(played.logs.cool.length).toBeLessThanOrEqual(16 * 1024);
  }, 120_000);

  it('応答を待たずに大量に送り続けるプログラムは、コンテナごと止められ、反則負けになる', async () => {
    const played = await play({ map: generateLeagueMap(1), cool: fixture('attack_lines.py'), hot: fixture('template.py') });
    expect(played.result).toMatchObject({ winner: 'hot', reason: 'violation' });
  }, 60_000);

  // ---- Blockly (JavaScript) の Bot ----

  it('[JS] Blockly 生成コードのテンプレートは、コンテナの中でも、Python と全く同じ試合になる', async () => {
    for (const seed of [1, 2]) {
      const map = generateLeagueMap(seed);
      const expected = emulateTemplate(map);
      const played = await play({ map, cool: fixture('blockly_template.js'), hot: fixture('template.py') });
      expect(played.result, `seed ${seed}`).toEqual(expected.result());
      expect(played.record.entries, `seed ${seed}`).toEqual(expected.record().entries);
    }
  }, 120_000);

  it('[JS] ランダム移動・look・search を使うプログラムが、コンテナの中で最後まで動く', async () => {
    const played = await play({ map: generateLeagueMap(5), cool: fixture('blockly_random.js'), hot: fixture('blockly_template.js') });
    expect(['score', 'block', 'attack', 'trapped']).toContain(played.result.reason);
  }, 120_000);

  it('[JS] JS-Interpreter の外 (process / require など) は見えない', async () => {
    const played = await play({ map: generateLeagueMap(3), cool: fixture('js_escape.js'), hot: fixture('template.py') });
    const report = /ESCAPE_REPORT (.*)/.exec(played.logs.cool)?.[1] ?? '';
    for (const key of ['process', 'require', 'global', 'module', 'Buffer']) expect(report, key).toContain(`${key}=undefined`);
    expect(report).not.toContain('=object');
    expect(report).not.toContain('chain=object');
    expect(played.logs.cool).not.toContain(SECRET);
  }, 60_000);

  it('[JS] メモリを食い続けるプログラムは強制終了されて負けになる。試合は止まらない', async () => {
    const started = Date.now();
    const played = await play({ map: generateLeagueMap(3), cool: fixture('js_memory.js'), hot: fixture('template.py'), turnTimeoutMs: 3000 });
    // メモリの上限に近づくと GC で極端に遅くなり、強制終了 (crash) より先に時間切れ (timeout) になることもある。どちらでも負けて、ホストには影響しない
    expect(played.result.winner).toBe('hot');
    expect(['crash', 'timeout']).toContain(played.result.reason);
    expect(Date.now() - started).toBeLessThan(60_000);
  }, 90_000);

  it('[JS] 無限ループで応答しないプログラムは、時間切れで負け', async () => {
    const played = await play({ map: generateLeagueMap(3), cool: fixture('template.py'), hot: fixture('js_loop.js'), turnTimeoutMs: 500 });
    expect(played.result).toMatchObject({ winner: 'cool', reason: 'timeout' });
  }, 60_000);

  it('[JS] get_ready の前に行動すると反則負け。エラーで落ちたら crash', async () => {
    const a = await play({ map: generateLeagueMap(1), cool: fixture('blockly_noready.js'), hot: fixture('template.py') });
    expect(a.result).toMatchObject({ winner: 'hot', reason: 'violation' });
    const b = await play({ map: generateLeagueMap(1), cool: fixture('blockly_crash.js'), hot: fixture('template.py') });
    expect(b.result).toMatchObject({ winner: 'hot', reason: 'crash' });
    expect(b.logs.cool).toContain('方向が正しくありません');
  }, 90_000);

  it('試合のあと、コンテナは1つも残らない', async () => {
    await new Promise((r) => setTimeout(r, 1500));
    expect(leftoverContainers()).toEqual([]);
  }, 30_000);
});
