// 代表の候補の統合テスト: 持てる数 (グループ・個人・既定)・エントリー・代表にする・やめる・お休み・試合の記録を見られる人

import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { ANCHORS } from '@league/anchors';
import { PUBLIC_APPLY_GROUP, userIdOf } from '@league/invite';
import type { GameOutcome, PairPlan } from '@league/league';
import { Client, clock, fixture, harness } from './test-harness.js';

/** テストの台帳で、101〜404 の人が入っているグループ */
const GROUP = 1;
const SOURCE = fixture('blockly_template.js');
/** 候補のプログラム (代表と区別するため、末尾にコメントを足す) */
const CANDIDATE_SOURCE = `${SOURCE}\n// 候補\n`;

describe('代表の候補', () => {
  const h = harness();

  async function login(serial: number): Promise<Client> {
    const player = h.anon();
    expect((await player.login(serial)).status).toBe(200);
    return player;
  }

  /** エントリーする (続けてのエントリーの間隔をあけるため、時計を進めてから) */
  async function entry(player: Client, candidate = false, source = candidate ? CANDIDATE_SOURCE : SOURCE) {
    clock.ms += 31_000;
    return player.req('POST', '/api/league/submissions', { language: 'javascript', source, ...(candidate ? { candidate: true } : {}) });
  }

  const setGroup = (candidates: unknown, group = GROUP) => h.admin().req('POST', `/api/admin/groups/${group}`, { candidates });

  it('既定は候補なし。グループで数を決めると、代表のあとで、その数まで候補をエントリーできる。代表は入れ替わらない', async () => {
    await h.start();
    const player = await login(101);
    expect((await player.req('GET', '/api/league/me')).json.candidateLimit).toBe(0);
    expect((await entry(player, true)).status).toBe(403);

    expect((await setGroup(2)).status).toBe(200);
    expect((await player.req('GET', '/api/league/me')).json.candidateLimit).toBe(2);
    // 先に代表が要る
    const before = await entry(player, true);
    expect(before.status).toBe(400);
    expect(before.json.error).toContain('代表');

    const rep = await entry(player);
    expect(rep.status).toBe(201);
    const c1 = await entry(player, true);
    expect(c1.status, JSON.stringify(c1.json)).toBe(201);
    expect(c1.json.entry.candidate).toBe(true);
    expect((await entry(player, true)).status).toBe(201);
    const third = await entry(player, true);
    expect(third.status).toBe(409);
    expect(third.json.error).toContain('2 つまで');

    const me = (await player.req('GET', '/api/league/me')).json;
    const active = me.entries.filter((e: { status: string }) => e.status === 'active');
    expect(active).toHaveLength(3);
    expect(active.filter((e: { candidate?: boolean }) => e.candidate)).toHaveLength(2);
    // 代表のプログラムは残っている
    expect((await player.req('GET', `/api/league/me/entries/${rep.json.entry.id}/source`)).json.source).toBe(SOURCE);
    expect(me.anchorRecords).toEqual({});
  });

  it('代表にする: 候補のプログラムが代表の新しい版になり、前の代表と候補のプログラムは消える', async () => {
    await h.start();
    await setGroup(1);
    const player = await login(101);
    const rep = (await entry(player)).json.entry;
    const cand = (await entry(player, true)).json.entry;
    const r = await player.req('POST', `/api/league/me/candidates/${cand.id}/promote`, {});
    expect(r.status, JSON.stringify(r.json)).toBe(200);
    const next = r.json.entry;
    expect(next.candidate).toBeUndefined();
    expect(next.status).toBe('active');
    expect((await player.req('GET', `/api/league/me/entries/${next.id}/source`)).json.source).toBe(CANDIDATE_SOURCE);
    expect((await player.req('GET', `/api/league/me/entries/${rep.id}/source`)).status).toBe(404);
    expect((await player.req('GET', `/api/league/me/entries/${cand.id}/source`)).status).toBe(404);
    const me = (await player.req('GET', '/api/league/me')).json;
    expect(me.entries.filter((e: { status: string }) => e.status === 'active').map((e: { id: string }) => e.id)).toEqual([next.id]);
    // もう候補ではないので、もう一度は代表にできない
    expect((await player.req('POST', `/api/league/me/candidates/${cand.id}/promote`, {})).status).toBe(404);
  });

  it('やめる: 候補は退役して、プログラムが消える。ほかの人の候補は、やめられない', async () => {
    await h.start();
    await setGroup(1);
    const player = await login(101);
    await entry(player);
    const cand = (await entry(player, true)).json.entry;
    const other = await login(202);
    expect((await other.req('POST', `/api/league/me/candidates/${cand.id}/withdraw`, {})).status).toBe(404);
    expect((await player.req('POST', `/api/league/me/candidates/${cand.id}/withdraw`, {})).status).toBe(200);
    expect((await player.req('GET', `/api/league/me/entries/${cand.id}/source`)).status).toBe(404);
    // 枠が空いたので、また出せる
    expect((await entry(player, true)).status).toBe(201);
  });

  it('一人ずつの数は、グループより優先する。減らすと、多いぶん (古いもの) はお休みし、戻すと試合をする', async () => {
    const config = await h.start();
    await setGroup(2);
    const player = await login(101);
    await entry(player);
    const c1 = (await entry(player, true)).json.entry;
    const c2 = (await entry(player, true)).json.entry;
    const setMine = (candidates: unknown) => h.admin().req('POST', '/api/admin/codes/candidates', { serials: [101], candidates });

    expect((await setMine(1)).json.changed).toBe(1);
    let me = (await player.req('GET', '/api/league/me')).json;
    expect(me.candidateLimit).toBe(1);
    const benched = (id: string) => me.entries.find((e: { id: string }) => e.id === id).benched === true;
    expect(benched(c1.id)).toBe(true);
    expect(benched(c2.id)).toBe(false);
    // 管理アプリの一覧にも出る
    const people = (await h.admin().req('GET', '/api/admin/participants')).json.participants;
    expect(people[0].candidateLimit).toBe(1);
    expect(people[0].candidates.map((c: { id: string; benched?: boolean }) => [c.id, c.benched === true])).toEqual([
      [c2.id, false],
      [c1.id, true],
    ]);
    const issued = (await h.admin().req('GET', '/api/admin/issued')).json;
    expect(JSON.stringify(issued)).toContain('"candidates":1');

    expect((await setMine(null)).json.changed).toBe(1);
    me = (await player.req('GET', '/api/league/me')).json;
    expect(me.candidateLimit).toBe(2);
    expect(benched(c1.id)).toBe(false);

    // 台帳に残る (再起動しても同じ)
    await setMine(0);
    await h.s!.close();
    const { startService } = await import('./app.js');
    h.s = await startService(config, { now: () => clock.ms });
    expect(h.s.ledger.candidateLimitOf(101)).toBe(0);
    expect((await setMine(9)).status).toBe(400);
  });

  it('一般参加のグループは、候補の数だけ変えられる (既定は候補なし)', async () => {
    await h.start();
    expect((await setGroup(1, PUBLIC_APPLY_GROUP)).status).toBe(200);
    const groups = (await h.admin().req('GET', '/api/admin/groups')).json.groups;
    expect(groups.find((g: { id: number }) => g.id === PUBLIC_APPLY_GROUP).candidates).toBe(1);
    const other = await h.admin().req('POST', `/api/admin/groups/${PUBLIC_APPLY_GROUP}`, { name: '別の名前', candidates: 2 });
    expect(other.status).toBe(409);
    expect((await setGroup(null, PUBLIC_APPLY_GROUP)).status).toBe(200);
    expect((await h.admin().req('GET', '/api/admin/groups')).json.groups.find((g: { id: number }) => g.id === PUBLIC_APPLY_GROUP).candidates).toBeUndefined();
    // 一般参加の人は、既定では候補を持てない
    const { client } = await h.joinAs();
    expect((await client.req('GET', '/api/league/me')).json.candidateLimit).toBe(0);
  });

  it('許可待ちの一覧: いまのプログラムは代表。候補も添えて、中身を読める', async () => {
    await h.start();
    await setGroup(1, PUBLIC_APPLY_GROUP);
    const { client } = await h.joinAs();
    expect((await entry(client)).status).toBe(201);
    const cand = (await entry(client, true)).json.entry;
    const reviews = (await h.admin().req('GET', '/api/admin/reviews')).json.reviews;
    expect(reviews).toHaveLength(1);
    expect(reviews[0].entry.id).not.toBe(cand.id);
    expect(reviews[0].candidates.map((c: { id: string }) => c.id)).toEqual([cand.id]);
    const serial = reviews[0].serial as number;
    expect((await h.admin().req('GET', `/api/admin/reviews/${serial}/source`)).json.program.source).toBe(SOURCE);
    expect((await h.admin().req('GET', `/api/admin/reviews/${serial}/source?entry=${cand.id}`)).json.program.source).toBe(CANDIDATE_SOURCE);
    // ほかの人のプログラムは、読めない
    expect((await h.admin().req('GET', `/api/admin/reviews/${serial}/source?entry=u0101x.1`)).json.program).toBeNull();
  });

  it('候補の試合は、本人と管理者だけが見られる (ほかの参加者の一覧・棋譜には出ない)。順位表にものらない', async () => {
    const config = await h.start({ anchors: [ANCHORS.find((a) => a.id === 'wallhug')!], anchorsEnabled: true });
    await setGroup(1);
    const player = await login(101);
    await entry(player);
    const cand = (await entry(player, true)).json.entry;
    const other = await login(202);
    await entry(other);

    // 候補と AI の試合を 1 つ、記録に入れる (実行プログラムの代わりに、リーグに直接)
    const league = h.s!.service.league;
    const anchorId = league.allEntries().find((e) => e.fixed)!.id;
    const plan: PairPlan = { pairId: 'p900', a: cand.id, b: anchorId, seed: 1, estimatedSeconds: 10 };
    const games: [GameOutcome, GameOutcome] = [
      { cool: cand.id, hot: anchorId, winner: 'cool', reason: 'score', durationMs: 1000 },
      { cool: anchorId, hot: cand.id, winner: 'cool', reason: 'score', durationMs: 1000 },
    ];
    league.applyPairResult(plan, games, clock.ms);
    fs.writeFileSync(path.join(config.dataDir, 'pairs', 'p900.json'), JSON.stringify({ id: 'p900', at: clock.ms, a: cand.id, b: anchorId, names: {}, seed: 1, games: [], logs: {} }));

    const ids = async (c: Client, mine = false) => (await c.req('GET', `/api/league/pairs${mine ? '?mine=1' : ''}`)).json.pairs.map((p: { id: string }) => p.id);
    expect(await ids(player)).toContain('p900');
    expect(await ids(player, true)).toContain('p900');
    expect(await ids(other)).not.toContain('p900');
    expect((await other.req('GET', '/api/league/pairs/p900')).status).toBe(404);
    expect((await player.req('GET', '/api/league/pairs/p900')).status).toBe(200);

    // 同じ AI 相手の成績 (代表とくらべるため)
    const me = (await player.req('GET', '/api/league/me')).json;
    expect(me.anchorRecords[cand.id]).toEqual([{ id: anchorId, name: expect.any(String), wins: 1, draws: 0, losses: 1 }]);

    // 順位表には、候補はのらない
    const ranking = (await player.req('GET', '/api/league/ranking')).json;
    const all = [...ranking.ranked, ...ranking.provisional].map((r: { id: string }) => r.id);
    expect(all).not.toContain(cand.id);
    expect(userIdOf(101)).toBe(cand.id.split('.')[0]);
  });
});
