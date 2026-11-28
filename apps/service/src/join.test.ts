// 一般参加と確かめ待ち (組み込みの AI とだけ対戦)・プログラムの印 (エラー・警告) の統合テスト
import { runJob } from '@league/runner';
import { describe, expect, it } from 'vitest';
import { Client, DAY_MS, claimRaw, clock, fixture, harness, reportRaw, runnerOpts } from './test-harness.js';

/** 試合の数を、試合をせずに変える (自動 OK などの条件を試すため。entry() は読み取り専用で返すので、型だけ外す) */
function setGames(h: ReturnType<typeof harness>, entryId: string, games: number): void {
  (h.s!.service.league.entry(entryId) as { games: number }).games = games;
}

describe('一般参加', () => {
  const h = harness();

  it('受付中は「参加する」だけで入れて、そのままログインしている。呼び名で見え、確かめ待ち。参加コードで別の端末からも入れる', async () => {
    await h.start();
    const info = (await h.anon().req('GET', '/api/league/info')).json;
    expect(info.joinOpen).toBe(true);
    // 受け付ける言語も、ログインの前にわかる (「作る」の Python の画面が、参加する前に確かめる)
    expect(info.languages).toContain('javascript');
    const { client, code } = await h.joinAs();
    expect(code).toMatch(/^[0-9A-Z]{5}-[0-9A-Z]{5}$/);
    const me = await client.req('GET', '/api/league/me');
    expect(me.status).toBe(200);
    expect(me.json).toMatchObject({ provisional: true, underReview: true });
    expect(me.json.nickname).toBe(me.json.profile.codename); // 仮ID の名前ではなく、呼び名
    const other = h.anon();
    expect((await other.req('POST', '/api/league/login', { code })).status).toBe(200);
    expect((await other.req('GET', '/api/league/me')).json.userId).toBe(me.json.userId);
  });

  it('受付を閉じていると、参加できない', async () => {
    await h.start({ applyMode: 'off' });
    expect((await h.anon().req('GET', '/api/league/info')).json.joinOpen).toBe(false);
    const r = await h.anon().req('POST', '/api/league/join', {});
    expect(r.status).toBe(403);
    expect(r.json.error).toContain('受け付けていません');
  });

  it('1 日に入れる人数は、全体で上限まで。次の日 (日本時間) には、また入れる', async () => {
    await h.start({ joinMaxPerDay: 2 });
    await h.joinAs();
    await h.joinAs();
    const r = await h.anon().req('POST', '/api/league/join', {});
    expect(r.status).toBe(503);
    expect(r.json.error).toContain('いっぱい');
    const t0 = clock.ms;
    try {
      clock.ms = t0 + DAY_MS;
      await h.joinAs();
    } finally {
      clock.ms = t0;
    }
  });

  it('IP ごとの上限は、ゆるい連打止めだけ (超えたら 429)', async () => {
    await h.start({}, 3);
    for (let i = 0; i < 3; i++) await h.joinAs();
    expect((await h.anon().req('POST', '/api/league/join', {})).status).toBe(429);
  });

  it('人には見えない罠の項目が埋まっていたら、参加した振りをして、何も作らない', async () => {
    await h.start();
    const before = (await h.admin().req('GET', '/api/admin/reviews')).json.reviews.length as number;
    const c = h.anon();
    const r = await c.req('POST', '/api/league/join', { website: 'http://spam.example' });
    expect(r.status).toBe(201);
    expect(r.json.code).toMatch(/^[0-9A-Z]{5}-[0-9A-Z]{5}$/);
    expect((await c.req('GET', '/api/league/me')).status).toBe(401);
    expect((await h.admin().req('GET', '/api/admin/reviews')).json.reviews).toHaveLength(before);
  });
});

describe('確かめ待ち', () => {
  const h = harness();

  async function submit(c: Client, source = fixture('blockly_template.js'), language = 'javascript') {
    const r = await c.req('POST', '/api/league/submissions', { language, source });
    expect(r.status, JSON.stringify(r.json)).toBe(201);
    return r.json.entry as { id: string };
  }

  it('確かめ待ちの人は、組み込みの AI とだけ対戦し、どの順位表にものらない。OK を出すと、ほかの参加者とも対戦する', async () => {
    await h.start();
    const { client } = await h.joinAs();
    const entry = await submit(client);
    const e = h.s!.service.league.entry(entry.id)!;
    expect(h.s!.service.league.isAnchorsOnly(e)).toBe(true);
    // 参加者 2 人だけでは、確かめ待ちの人とは組まれない
    const p = new Client(h.url());
    await p.login(101);
    await submit(p);
    expect((await claimRaw(h.s!)).json).toMatchObject({ job: null });
    // 順位表 (ほかの人から見ても、管理者以外) にはのらない
    const rows = (await p.req('GET', '/api/league/ranking')).json;
    expect([...rows.ranked, ...rows.provisional].some((r: { id: string }) => r.id === entry.id)).toBe(false);

    const list = (await h.admin().req('GET', '/api/admin/reviews')).json.reviews as { serial: number; entry: { id: string } | null; cause: string }[];
    const mine = list.find((r) => r.entry?.id === entry.id)!;
    expect(mine.cause).toBe('join');
    const src = await h.admin().req('GET', `/api/admin/reviews/${mine.serial}/source`);
    expect(src.json.program).toMatchObject({ entryId: entry.id, language: 'javascript' });

    expect((await h.admin().req('POST', `/api/admin/reviews/${mine.serial}/ok`, {})).status).toBe(200);
    expect(h.s!.service.league.isAnchorsOnly(e)).toBe(false);
    expect((await claimRaw(h.s!)).json!.job).not.toBeNull();
    expect((await client.req('GET', '/api/league/me')).json.underReview).toBe(false);
  });

  it('エントリーのソースに強い警告が出たら、配ったコードの人でも、試合を止める。弱いものは印だけ', async () => {
    await h.start({ languages: ['javascript', 'python'] });
    const c = new Client(h.url());
    await c.login(101);
    await submit(c, 'import os\nfrom lib.pyCHaser import *\n', 'python');
    expect((await c.req('GET', '/api/league/me')).json.underReview).toBe(false);
    clock.ms += 60_000; // 続けてのエントリーの間隔
    await submit(c, 'import socket\nfrom lib.pyCHaser import *\n', 'python');
    // 強い警告: 試合を全部止める (組み込みの AI とも対戦しない)
    expect((await c.req('GET', '/api/league/me')).json).toMatchObject({ underReview: true, stopped: true });

    const r = ((await h.admin().req('GET', '/api/admin/reviews')).json.reviews as { serial: number; cause: string; flags: { level: string; detail: string; held?: boolean }[] }[]).find((x) => x.serial === 101)!;
    expect(r.cause).toBe('warning');
    expect(r.flags[0]).toMatchObject({ level: 'warning', held: true });
    expect(r.flags[0]!.detail).toContain('socket');
    expect(r.flags.some((f) => f.detail.includes('os') && !f.held)).toBe(true);
    expect((await h.admin().req('GET', '/api/admin/status')).json.reviewCount).toBeGreaterThanOrEqual(1);
  });

  it('試合のログに、外とつながろうとした跡があれば、試合を止める。時間切れなどはエラーの印だけ', async () => {
    await h.start();
    const a = new Client(h.url());
    await a.login(101);
    const ea = await submit(a);
    const b = new Client(h.url());
    await b.login(202);
    await submit(b);
    const job = (await claimRaw(h.s!)).json!.job!;
    const report = await runJob(job, runnerOpts(h.s!));
    if (!report.ok) throw new Error(report.error);
    const side = job.a.entryId === ea.id ? 'cool' : 'hot'; // 1 試合目で a が先手なら cool
    report.games[0].logs[side] = 'Traceback (most recent call last):\nOSError: [Errno 101] Network is unreachable';
    expect((await reportRaw(h.s!, job.jobId, report)).status).toBe(200);
    expect((await a.req('GET', '/api/league/me')).json).toMatchObject({ underReview: true, stopped: true });
    expect((await b.req('GET', '/api/league/me')).json.underReview).toBe(false);
    const flags = h.s!.service.flags.of((await a.req('GET', '/api/league/me')).json.userId as string);
    expect(flags[0]).toMatchObject({ level: 'warning', kind: 'network', held: true, pairId: expect.any(String) });
  }, 60_000);
});

describe('確かめ待ちの組み直し (自動 OK・強い警告で止める・一般参加の一時停止)', () => {
  const h = harness();

  async function submit(c: Client, source = fixture('blockly_template.js'), language = 'javascript') {
    const r = await c.req('POST', '/api/league/submissions', { language, source });
    expect(r.status, JSON.stringify(r.json)).toBe(201);
    return r.json.entry as { id: string };
  }

  it('一般参加の人は、入って 1 日たち、いまのプログラムで AI と 10 試合すると、自動で OK になる', async () => {
    await h.start();
    const { client } = await h.joinAs();
    const entry = await submit(client);
    setGames(h, entry.id, 10);
    expect(h.s!.reviews.autoApprove()).toBe(0); // まだ 1 日たっていない
    const t0 = clock.ms;
    try {
      clock.ms = t0 + DAY_MS;
      setGames(h, entry.id, 9);
      expect(h.s!.reviews.autoApprove()).toBe(0); // 試合が足りない
      setGames(h, entry.id, 10);
      expect(h.s!.reviews.autoApprove()).toBe(1);
      expect((await client.req('GET', '/api/league/me')).json.underReview).toBe(false);
    } finally {
      clock.ms = t0;
    }
  });

  it('運営の人が戻した人は、自動では OK にならない', async () => {
    await h.start();
    const { client } = await h.joinAs();
    const entry = await submit(client);
    setGames(h, entry.id, 10);
    const serial = ((await h.admin().req('GET', '/api/admin/reviews')).json.reviews as { serial: number }[])[0]!.serial;
    await h.admin().req('POST', `/api/admin/reviews/${serial}/ok`, {});
    await h.admin().req('POST', `/api/admin/reviews/${serial}/hold`, {});
    const t0 = clock.ms;
    try {
      clock.ms = t0 + 2 * DAY_MS;
      expect(h.s!.reviews.autoApprove()).toBe(0);
    } finally {
      clock.ms = t0;
    }
  });

  it('一般参加の人に強い警告が出たら、試合を止め (自動 OK にもならない)、一般参加を 6 時間止める。管理アプリで再開できる', async () => {
    await h.start();
    const { client } = await h.joinAs();
    const entry = await submit(client, 'var p = require("child_process");\n' + fixture('blockly_template.js'));
    expect((await client.req('GET', '/api/league/me')).json).toMatchObject({ underReview: true, stopped: true });
    const r = ((await h.admin().req('GET', '/api/admin/reviews')).json.reviews as { cause: string; entry: { id: string } | null }[]).find((x) => x.entry?.id === entry.id)!;
    expect(r.cause).toBe('warning');
    setGames(h, entry.id, 10);
    const t0 = clock.ms;
    try {
      // 一般参加は止まっている
      expect((await h.anon().req('GET', '/api/league/info')).json.joinOpen).toBe(false);
      expect((await h.anon().req('POST', '/api/league/join', {})).status).toBe(403);
      expect((await h.admin().req('GET', '/api/admin/status')).json.joinPausedUntil).toBe(t0 + 6 * 3_600_000);
      // 6 時間たてば、また入れる。止めた人は、自動 OK にならない
      clock.ms = t0 + 6 * 3_600_000;
      expect((await h.anon().req('GET', '/api/league/info')).json.joinOpen).toBe(true);
      clock.ms = t0 + 2 * DAY_MS;
      expect(h.s!.reviews.autoApprove()).toBe(0);
    } finally {
      clock.ms = t0;
    }
    // 運営の人が、早めに再開する
    h.s!.join.pauseAfterWarning();
    expect((await h.anon().req('GET', '/api/league/info')).json.joinOpen).toBe(false);
    const st = await h.admin().req('POST', '/api/admin/settings', { resumeJoin: true });
    expect(st.json.joinPausedUntil).toBeNull();
    expect((await h.anon().req('GET', '/api/league/info')).json.joinOpen).toBe(true);
  });

  it('講習会などのコードの人に強い警告が出ても、一般参加は止めない (試合は止める)', async () => {
    await h.start();
    const c = new Client(h.url());
    await c.login(101);
    await submit(c, 'var p = require("child_process");\n' + fixture('blockly_template.js'));
    expect((await c.req('GET', '/api/league/me')).json.stopped).toBe(true);
    expect((await h.anon().req('GET', '/api/league/info')).json.joinOpen).toBe(true);
  });
});

describe('一般参加の人の名前・参加コード・グループ', () => {
  const h = harness();

  it('一般参加の人は、ニックネームを申し込めない (呼び名だけ)。講習会などの人は申し込める。グループで「使わない」にもできる', async () => {
    await h.start();
    const { client } = await h.joinAs();
    expect((await client.req('GET', '/api/league/me')).json.nicknameAllowed).toBe(false);
    const r = await client.req('POST', '/api/league/me/nickname', { nickname: 'はやぶさ' });
    expect(r.status).toBe(403);

    const c = new Client(h.url());
    await c.login(101);
    expect((await c.req('GET', '/api/league/me')).json.nicknameAllowed).toBe(true);
    const groups = (await h.admin().req('POST', '/api/admin/groups/1', { allowNickname: false })).json.groups as { id: number; noNickname?: true }[];
    expect(groups.find((g) => g.id === 1)!.noNickname).toBe(true);
    expect(groups.find((g) => g.id === 0)!.noNickname).toBe(true); // 一般参加のグループは、いつも
    expect((await c.req('GET', '/api/league/me')).json.nicknameAllowed).toBe(false);
    expect((await c.req('POST', '/api/league/me/nickname', { nickname: 'はやぶさ' })).status).toBe(403);
  });

  it('ログインしている本人は、自分の参加コードをもう一度見られる。ログインしていなければ見られない', async () => {
    await h.start();
    const { client, code } = await h.joinAs();
    expect((await client.req('GET', '/api/league/me/code')).json.code).toBe(code);
    expect((await h.anon().req('GET', '/api/league/me/code')).status).toBe(401);
  });

  it('一般参加の人のログインは 30 日残す (講習会などは、グループの設定)', async () => {
    await h.start();
    const { client } = await h.joinAs();
    const serial = parseInt(((await client.req('GET', '/api/league/me')).json.userId as string).slice(1), 36);
    expect(h.s!.ledger.loginKeepOf(serial)).toBe(30);
    expect(h.s!.ledger.loginKeepOf(101)).toBeUndefined();
  });

  it('講習会のグループへ移すと、一般参加の確かめ待ちが外れ、ニックネームを申し込めるようになる', async () => {
    await h.start();
    const { client } = await h.joinAs();
    const serial = parseInt(((await client.req('GET', '/api/league/me')).json.userId as string).slice(1), 36);
    expect((await h.admin().req('POST', '/api/admin/codes/move', { serials: [serial], group: 1 })).status).toBe(200);
    expect((await client.req('GET', '/api/league/me')).json).toMatchObject({ underReview: false, nicknameAllowed: true });
  });

  it('一般参加の人は、14 日ログインがなければお休みになり、そのあいだは順位表にのらない。ログインすれば戻る', async () => {
    await h.start();
    const { client } = await h.joinAs();
    const entry = (await client.req('POST', '/api/league/submissions', { language: 'javascript', source: fixture('blockly_template.js') })).json.entry as { id: string };
    const serial = parseInt(((await client.req('GET', '/api/league/me')).json.userId as string).slice(1), 36);
    await h.admin().req('POST', `/api/admin/reviews/${serial}/ok`, {});
    setGames(h, entry.id, 3); // 順位表 (暫定) にのる
    const p = new Client(h.url());
    await p.login(101);
    const listed = async (): Promise<boolean> => {
      const rows = (await p.req('GET', '/api/league/ranking')).json;
      return [...rows.ranked, ...rows.provisional].some((r: { id: string }) => r.id === entry.id);
    };
    expect(await listed()).toBe(true);
    const t0 = clock.ms;
    try {
      clock.ms = t0 + 15 * DAY_MS;
      await p.login(101); // 見る人のログインを新しくする
      expect(await listed()).toBe(false);
      expect(h.s!.service.league.isResting(entry.id, clock.ms)).toBe(true);
      await client.req('GET', '/api/league/me'); // 本人が開くと、戻る
      expect(await listed()).toBe(true);
    } finally {
      clock.ms = t0;
    }
  });

  it('一般参加の人が見るときは、ほかの人のニックネームを、公開の順位表と同じ決まりで見せる (「参加者みんな」では見えない)', async () => {
    await h.start();
    const c = new Client(h.url());
    await c.login(101);
    const entry = (await c.req('POST', '/api/league/submissions', { language: 'javascript', source: fixture('blockly_template.js') })).json.entry as { id: string };
    setGames(h, entry.id, 3);
    const { client: stranger } = await h.joinAs();
    const nameSeen = async (): Promise<string> => {
      const rows = (await stranger.req('GET', '/api/league/ranking')).json;
      return [...rows.ranked, ...rows.provisional].find((r: { id: string }) => r.id === entry.id)!.name as string;
    };
    expect(await nameSeen()).not.toBe('たろう'); // 既定 (自分のグループの人だけ)
    expect((await c.req('POST', '/api/league/me/profile', { nickname: 'all' })).status).toBe(200);
    expect(await nameSeen()).not.toBe('たろう'); // 参加者みんな: コードを配った人たちだけ
    expect((await c.req('POST', '/api/league/me/profile', { nickname: 'public' })).status).toBe(200);
    expect(await nameSeen()).toBe('たろう'); // だれでも
  });
});
