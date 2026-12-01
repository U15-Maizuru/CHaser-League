// ニックネームの申請の統合テスト: 本人が申し込み、管理者が承認・直して承認・却下・まとめて承認する

import { afterEach, describe, expect, it } from 'vitest';
import { startService, type RunningService } from './app.js';
import { ADMIN, Client, makeConfig, now } from './test-harness.js';

describe('ニックネームの申請', () => {
  let s: RunningService | null = null;
  afterEach(async () => {
    await s?.close();
    s = null;
  });
  const url = (): string => `http://localhost:${s!.port}`;
  const admin = (): Client => new Client(url(), ADMIN);
  const anon = (): Client => new Client(url());
  type Req = { serial: number; current: string; provisional: boolean; requested: string; warnings: string[]; renameCount: number; codename: string };
  const list = async (): Promise<Req[]> => (await admin().req('GET', '/api/admin/name-requests')).json.requests;
  const me = async (p: Client) => (await p.req('GET', '/api/league/me')).json;
  const ask = (p: Client, nickname: unknown) => p.req('POST', '/api/league/me/nickname', { nickname });

  /** 仮IDで発行して、ログインした人たち */
  async function temps(labels: string[]): Promise<{ serial: number; code: string; player: Client }[]> {
    s = s ?? (await startService(makeConfig(), { now }));
    const r = await admin().req('POST', '/api/admin/issue', { labels, groupName: '講習会', provisional: true });
    expect(r.status, JSON.stringify(r.json)).toBe(201);
    const out: { serial: number; code: string; player: Client }[] = [];
    for (const e of r.json.entries as { serial: number; code: string }[]) {
      const player = anon();
      expect((await player.req('POST', '/api/league/login', { code: e.code })).status).toBe(200);
      out.push({ ...e, player });
    }
    return out;
  }

  it('最初のニックネームを申し込む: 承認されるまでは、仮IDのまま (呼び名で出る)。管理者の一覧に出る', async () => {
    const [a] = await temps(['A-01', 'A-02']);
    const before = await me(a!.player);
    expect(before.provisional).toBe(true);
    expect(before.nameRequest).toBeNull();

    const r = await ask(a!.player, 'はやぶさ');
    expect(r.status, JSON.stringify(r.json)).toBe(200);
    expect(r.json.nameRequest).toEqual({ nickname: 'はやぶさ', state: 'pending' });
    const after = await me(a!.player);
    expect(after.nameRequest).toEqual({ nickname: 'はやぶさ', state: 'pending' });
    expect(after.provisional).toBe(true); // まだ
    expect(after.nickname).toBe(before.nickname); // 呼び名のまま

    const rows = await list();
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ serial: a!.serial, current: 'A-01', provisional: true, requested: 'はやぶさ', warnings: [], renameCount: 0, codename: before.nickname });
    expect((await admin().req('GET', '/api/admin/status')).json.nameRequestCount).toBe(1);
    expect((await anon().req('POST', '/api/league/me/nickname', { nickname: 'あ' })).status).toBe(401);
    expect((await anon().req('GET', '/api/admin/name-requests')).status).toBe(401);
  });

  it('確認待ちの申請は、出し直すと置き換わる (入れ間違いを直せる)。前の名前は、ほかの人が使える。取り下げもできる', async () => {
    const [a, b] = await temps(['A-01', 'A-02']);
    await ask(a!.player, 'はやぶさ');
    expect((await ask(b!.player, 'ハヤブサ')).status).toBe(409); // 先に申し込んだ人が優先 (表記ゆれも同じ)
    await ask(a!.player, 'つばめ');
    expect(await list()).toMatchObject([{ requested: 'つばめ' }]);
    expect((await ask(b!.player, 'はやぶさ')).status).toBe(200); // 空いた

    expect((await a!.player.req('POST', '/api/league/me/nickname/cancel', {})).status).toBe(200);
    expect((await me(a!.player)).nameRequest).toBeNull();
    expect(await list()).toMatchObject([{ requested: 'はやぶさ' }]);
  });

  it('使えない名前は、申し込めない (形・NG ワード・使用済み・いまと同じ)', async () => {
    const [a, b] = await temps(['A-01', 'A-02']);
    expect((await ask(a!.player, 'うざい')).status).toBe(400);
    expect((await ask(a!.player, 'a@example.com')).status).toBe(400);
    expect((await ask(a!.player, '')).status).toBe(400);
    expect((await ask(a!.player, 5)).status).toBe(400);
    expect((await ask(a!.player, 'A-02')).status).toBe(409); // 発行済みの名前 (仮ID も)
    expect((await ask(a!.player, 'A-01')).status).toBe(200); // 自分の仮ID は、そのまま使ってもよい
    // 名前が決まった人が、いまと同じ名前を出しても、意味がない
    expect((await admin().req('POST', `/api/admin/name-requests/${b!.serial}/approve`, {})).status).toBe(404); // 申請がないものは、承認できない
    await ask(b!.player, 'そら');
    await admin().req('POST', `/api/admin/name-requests/${b!.serial}/approve`, {});
    expect((await ask(b!.player, 'そら')).status).toBe(400);
    expect((await ask(b!.player, 'ソラ')).status).toBe(200); // 表記を変えるだけなら、出せる
  });

  it('承認すると、名前が決まる: 仮IDの印と期限が外れ、画面・ランキングの名前が変わる。回数が増える', async () => {
    const [a] = await temps(['A-01']);
    await ask(a!.player, 'はやぶさ');
    const approved = await admin().req('POST', `/api/admin/name-requests/${a!.serial}/approve`, {});
    expect(approved.status, JSON.stringify(approved.json)).toBe(200);
    expect(approved.json.requests).toEqual([]);
    const after = await me(a!.player);
    expect(after).toMatchObject({ nickname: 'はやぶさ', provisional: false, nameRequest: null });
    const row = ((await admin().req('GET', '/api/admin/issued')).json.issued as { serial: number; nickname: string; provisional?: boolean; provisionalExpiresAt?: number }[]).find((v) => v.serial === a!.serial)!;
    expect(row).toMatchObject({ nickname: 'はやぶさ' });
    expect(row.provisional).toBeUndefined();
    expect(row.provisionalExpiresAt).toBeUndefined();

    // 付け直しの申請: もう一度出して、承認する。回数が数えられる (管理者に見える)
    await ask(a!.player, 'つばめ');
    expect((await list())[0]).toMatchObject({ current: 'はやぶさ', provisional: false, requested: 'つばめ', renameCount: 1 });
    await admin().req('POST', `/api/admin/name-requests/${a!.serial}/approve`, {});
    await ask(a!.player, 'ひばり');
    expect((await list())[0]!.renameCount).toBe(2);
    expect((await me(a!.player)).nickname).toBe('つばめ');
  });

  it('直して承認できる (検査を通ったものだけ)。却下すると、理由が本人に見える。出し直せる', async () => {
    const [a, b] = await temps(['A-01', 'A-02']);
    await ask(a!.player, 'はやぶさ');
    await ask(b!.player, 'そら');
    expect((await admin().req('POST', `/api/admin/name-requests/${a!.serial}/approve`, { nickname: 'うざい' })).status).toBe(400);
    expect((await list()).map((r) => r.serial)).toContain(a!.serial); // 失敗したら、申請は残る
    expect((await admin().req('POST', `/api/admin/name-requests/${a!.serial}/approve`, { nickname: 'はやて' })).status).toBe(200);
    expect((await me(a!.player)).nickname).toBe('はやて');

    expect((await admin().req('POST', `/api/admin/name-requests/${b!.serial}/reject`, { reason: '別の名前にしてね' })).status).toBe(200);
    expect((await me(b!.player)).nameRequest).toEqual({ nickname: 'そら', state: 'rejected', reason: '別の名前にしてね' });
    expect((await me(b!.player)).provisional).toBe(true);
    expect(await list()).toEqual([]); // 却下したものは、確認待ちに出ない
    expect((await admin().req('POST', `/api/admin/name-requests/${b!.serial}/reject`, {})).status).toBe(404); // もう確認待ちではない
    expect((await ask(b!.player, 'そらまめ')).json.nameRequest).toEqual({ nickname: 'そらまめ', state: 'pending' });
  });

  it('まとめて承認: 警告のないものだけ。警告のあるものは、確認待ちに残る', async () => {
    const [a, b, c] = await temps(['A-01', 'A-02', 'A-03']);
    await ask(a!.player, 'はやぶさ');
    await ask(b!.player, 'そら');
    await ask(c!.player, '田中太郎'); // 本名らしい (漢字だけ) → 警告
    const rows = await list();
    expect(rows.find((r) => r.serial === c!.serial)!.warnings).toHaveLength(1);

    const r = await admin().req('POST', '/api/admin/name-requests/approve-all', {});
    expect(r.status, JSON.stringify(r.json)).toBe(200);
    expect(r.json).toEqual({ ok: true, approved: 2, skipped: [] });
    expect((await list()).map((x) => x.serial)).toEqual([c!.serial]);
    expect((await me(a!.player)).nickname).toBe('はやぶさ');
    expect((await me(c!.player)).provisional).toBe(true);

    // 警告のあるものを選んで、まとめて承認しようとすると、理由つきで断る
    const picked = await admin().req('POST', '/api/admin/name-requests/approve-all', { serials: [c!.serial] });
    expect(picked.json.approved).toBe(0);
    expect(picked.json.skipped).toMatchObject([{ serial: c!.serial, requested: '田中太郎' }]);
    // 1 件ずつ確かめて、承認できる
    expect((await admin().req('POST', `/api/admin/name-requests/${c!.serial}/approve`, {})).status).toBe(200);
    expect((await admin().req('POST', '/api/admin/name-requests/approve-all', { serials: 'x' })).status).toBe(400);
  });

  it('管理者が、直接付け直すと、確認待ちの申請は片づく。失効した人の申請は、一覧に出ない', async () => {
    const [a, b] = await temps(['A-01', 'A-02']);
    await ask(a!.player, 'はやぶさ');
    await ask(b!.player, 'そら');
    const userId = (await me(a!.player)).userId as string;
    expect((await admin().req('POST', `/api/admin/participants/${userId}/nickname`, { nickname: 'みずき' })).status).toBe(200);
    expect((await me(a!.player)).nameRequest).toBeNull();
    expect((await me(a!.player)).nickname).toBe('みずき');

    await admin().req('POST', '/api/admin/revoke', { serial: b!.serial });
    expect(await list()).toEqual([]);
    expect((await admin().req('GET', '/api/admin/status')).json.nameRequestCount).toBe(0);
  });
});
