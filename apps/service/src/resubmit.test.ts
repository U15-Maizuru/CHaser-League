// プログラムを入れ替えたときの、古いプログラムの扱い
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { startService, type RunningService } from './app.js';
import { Client, clock, fixture, makeConfig, now } from './test-harness.js';

describe('プログラムの入れ替え', () => {
  let s: RunningService;
  let base: string;

  beforeAll(async () => {
    s = await startService(makeConfig(), { now });
    base = `http://localhost:${s.port}`;
  });
  afterAll(async () => {
    await s.close();
  });

  it('入れ替えると、古いプログラムのソースは消える。成績の行 (一覧) は残り、新しい方のソースは見られる', async () => {
    const c = new Client(base);
    await c.login(101);
    const first = await c.req('POST', '/api/league/submissions', { language: 'javascript', source: fixture('blockly_template.js') });
    expect(first.status).toBe(201);
    clock.ms += 10 * 60_000; // 続けての提出の待ち時間を過ぎる
    const second = await c.req('POST', '/api/league/submissions', { language: 'javascript', source: fixture('blockly_random.js') });
    expect(second.status).toBe(201);

    const oldId = first.json.entry.id as string;
    const newId = second.json.entry.id as string;
    expect(newId).not.toBe(oldId);
    expect((await c.req('GET', `/api/league/me/entries/${oldId}/source`)).status).toBe(404);
    expect((await c.req('GET', `/api/league/me/entries/${newId}/source`)).json.source).toBe(fixture('blockly_random.js'));

    const me = await c.req('GET', '/api/league/me');
    const old = (me.json.entries as { id: string; status: string; language: string | null }[]).find((e) => e.id === oldId);
    expect(old).toMatchObject({ status: 'retired', language: null });
  });
});
