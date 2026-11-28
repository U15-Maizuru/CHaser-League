// ログインを残す長さ (グループ・一人ずつ) と、「ログアウトさせる」の統合テスト

import { afterEach, describe, expect, it } from 'vitest';
import { startService, type RunningService } from './app.js';
import { BROWSER_SESSION_CAP_MS, SessionSigner, sessionTerms } from './session.js';
import { ADMIN, Client, SECRET, clock, makeConfig, now } from './test-harness.js';

const HOUR = 3_600_000;
const DAY = 24 * HOUR;

describe('ログインを残す長さと、ログアウトさせる', () => {
  let s: RunningService | null = null;
  afterEach(async () => {
    await s?.close();
    s = null;
  });
  const url = (): string => `http://localhost:${s!.port}`;
  const admin = (): Client => new Client(url(), ADMIN);
  const anon = (): Client => new Client(url());

  async function start(): Promise<void> {
    s = await startService(makeConfig(), { now });
  }
  /** 一括発行して、コードと通し番号を返す */
  async function issue(labels: string[], groupName: string): Promise<{ serial: number; code: string }[]> {
    const r = await admin().req('POST', '/api/admin/issue', { labels, groupName });
    expect(r.status).toBe(201);
    return r.json.entries;
  }
  const groupIdOf = async (name: string): Promise<number> => ((await admin().req('GET', '/api/admin/groups')).json.groups as { id: number; name: string }[]).find((g) => g.name === name)!.id;
  /** ログインして、Set-Cookie の Max-Age (秒。なければ null = ブラウザを閉じるまで) を返す */
  async function loginMaxAge(player: Client, code: string): Promise<number | null> {
    const r = await player.req('POST', '/api/league/login', { code });
    expect(r.status).toBe(200);
    const m = /Max-Age=(\d+)/i.exec(r.headers.get('set-cookie') ?? '');
    return m ? Number(m[1]) : null;
  }
  const meStatus = async (player: Client): Promise<number> => (await player.req('GET', '/api/league/me')).status;

  it('決めていなければ、サーバーの既定 (7 日) 覚える。グループで決めると、そのグループの人に効く', async () => {
    await start();
    const [a] = await issue(['あか'], '日ごろ');
    expect(await loginMaxAge(anon(), a!.code)).toBe(7 * 24 * 3600);

    const [b] = await issue(['あお'], '講習会');
    const gid = await groupIdOf('講習会');
    expect((await admin().req('POST', `/api/admin/groups/${gid}`, { loginKeep: 'browser' })).status).toBe(200);
    expect(await loginMaxAge(anon(), b!.code)).toBeNull(); // Max-Age なし = ブラウザを閉じるまで
    expect(await loginMaxAge(anon(), a!.code)).toBe(7 * 24 * 3600); // ほかのグループは、そのまま
    const g = ((await admin().req('GET', '/api/admin/groups')).json.groups as { name: string; loginKeep?: unknown }[]).find((x) => x.name === '講習会')!;
    expect(g.loginKeep).toBe('browser');
  });

  it('「ブラウザを閉じるまで」でも、サーバーは 12 時間で切る (閉じ忘れても残らない)', async () => {
    await start();
    const [a] = await issue(['あか'], '講習会');
    await admin().req('POST', `/api/admin/groups/${await groupIdOf('講習会')}`, { loginKeep: 'browser' });
    const player = anon();
    await loginMaxAge(player, a!.code);
    clock.ms += BROWSER_SESSION_CAP_MS - HOUR;
    expect(await meStatus(player)).toBe(200);
    clock.ms += 2 * HOUR;
    expect(await meStatus(player)).toBe(401);
  });

  it('一人ずつの設定は、グループの設定より優先する。null で、グループに従う。決めたあとの変更は、次のログインから効く', async () => {
    await start();
    const [a, b] = await issue(['あか', 'あお'], '講習会');
    const gid = await groupIdOf('講習会');
    await admin().req('POST', `/api/admin/groups/${gid}`, { loginKeep: 2 });
    expect(await loginMaxAge(anon(), a!.code)).toBe(2 * 24 * 3600);

    const set = (loginKeep: unknown) => admin().req('POST', '/api/admin/codes/login-keep', { serials: [a!.serial], loginKeep });
    expect((await set(1)).json.changed).toBe(1);
    expect(await loginMaxAge(anon(), a!.code)).toBe(24 * 3600);
    expect(await loginMaxAge(anon(), b!.code)).toBe(2 * 24 * 3600); // 決めていない人は、グループのまま
    expect((await set(1)).json.changed).toBe(0); // 同じ値は、変えない
    const row = ((await admin().req('GET', '/api/admin/issued')).json.issued as { serial: number; loginKeep?: unknown }[]).find((v) => v.serial === a!.serial)!;
    expect(row.loginKeep).toBe(1);

    expect((await set(null)).json.changed).toBe(1);
    expect(await loginMaxAge(anon(), a!.code)).toBe(2 * 24 * 3600);

    // すでにあるログインは、設定を変えても、そのまま (すぐ切りたいときは、ログアウトさせる)
    const player = anon();
    await loginMaxAge(player, a!.code);
    await admin().req('POST', `/api/admin/groups/${gid}`, { loginKeep: 'browser' });
    expect(await meStatus(player)).toBe(200);
    await admin().req('POST', `/api/admin/groups/${gid}`, { loginKeep: null }); // 決めない = サーバーの既定に戻す
    expect(await loginMaxAge(anon(), a!.code)).toBe(7 * 24 * 3600);
  });

  it('不正な指定は断る (日数の範囲外・文字・発行していない番号)', async () => {
    await start();
    const [a] = await issue(['あか'], '講習会');
    const gid = await groupIdOf('講習会');
    for (const bad of [0, 31, 1.5, 'forever', true]) {
      expect((await admin().req('POST', `/api/admin/groups/${gid}`, { loginKeep: bad })).status).toBe(400);
      expect((await admin().req('POST', '/api/admin/codes/login-keep', { serials: [a!.serial], loginKeep: bad })).status).toBe(400);
    }
    expect((await admin().req('POST', '/api/admin/codes/login-keep', { serials: [a!.serial] })).status).toBe(400); // 指定がない
    expect((await admin().req('POST', '/api/admin/codes/login-keep', { serials: [1], loginKeep: 1 })).status).toBe(404);
    expect((await admin().req('POST', '/api/admin/groups', { name: '新', loginKeep: 'x' })).status).toBe(400);
    expect((await admin().req('POST', '/api/admin/groups', { name: '新', loginKeep: 'browser' })).status).toBe(201);
    expect((await admin().req('POST', '/api/admin/groups/9999/cut-sessions', {})).status).toBe(404);
    expect((await admin().req('POST', '/api/admin/codes/cut-sessions', { serials: [1] })).status).toBe(404);
    expect((await anon().req('POST', '/api/admin/codes/cut-sessions', { serials: [a!.serial] })).status).toBe(401); // 合言葉がない
  });

  it('選んだ人をログアウトさせる: その人の、いまあるログインだけが使えなくなり、コードでまたログインできる', async () => {
    await start();
    const [a, b] = await issue(['あか', 'あお'], '講習会');
    const pa = anon();
    const pa2 = anon(); // 同じ人の、別の端末
    const pb = anon();
    await pa.req('POST', '/api/league/login', { code: a!.code });
    await pa2.req('POST', '/api/league/login', { code: a!.code });
    await pb.req('POST', '/api/league/login', { code: b!.code });

    clock.ms += 1000;
    const r = await admin().req('POST', '/api/admin/codes/cut-sessions', { serials: [a!.serial] });
    expect(r.json.cut).toBe(1);
    expect(await meStatus(pa)).toBe(401);
    expect(await meStatus(pa2)).toBe(401);
    expect(await meStatus(pb)).toBe(200);

    clock.ms += 1000;
    const again = anon();
    expect((await again.req('POST', '/api/league/login', { code: a!.code })).status).toBe(200);
    expect(await meStatus(again)).toBe(200);
  });

  it('グループの全員をログアウトさせる: ほかのグループは、そのまま。あとから入った人も、ログインできる', async () => {
    await start();
    const [a, b] = await issue(['あか', 'あお'], '講習会');
    const [c] = await issue(['みどり'], '日ごろ');
    const players = [anon(), anon(), anon()];
    await players[0]!.req('POST', '/api/league/login', { code: a!.code });
    await players[1]!.req('POST', '/api/league/login', { code: b!.code });
    await players[2]!.req('POST', '/api/league/login', { code: c!.code });

    clock.ms += 1000;
    expect((await admin().req('POST', `/api/admin/groups/${await groupIdOf('講習会')}/cut-sessions`, {})).status).toBe(200);
    expect(await meStatus(players[0]!)).toBe(401);
    expect(await meStatus(players[1]!)).toBe(401);
    expect(await meStatus(players[2]!)).toBe(200);

    clock.ms += 1000;
    const again = anon();
    expect((await again.req('POST', '/api/league/login', { code: a!.code })).status).toBe(200);
    expect(await meStatus(again)).toBe(200);
  });

  it('失効した人は、切る数に入らない。再起動しても、設定と切った印が残る', async () => {
    const config = makeConfig();
    s = await startService(config, { now });
    const [a, b] = await issue(['あか', 'あお'], '講習会');
    await admin().req('POST', '/api/admin/revoke', { serial: b!.serial });
    const player = anon();
    await player.req('POST', '/api/league/login', { code: a!.code });
    await admin().req('POST', '/api/admin/codes/login-keep', { serials: [a!.serial], loginKeep: 'browser' });
    clock.ms += 1000;
    expect((await admin().req('POST', '/api/admin/codes/cut-sessions', { serials: [a!.serial, b!.serial] })).json.cut).toBe(1);

    await s.close();
    s = await startService(config, { now });
    const sameBrowser = anon(); // 再起動で、ポートが変わるので、同じ Cookie を持つ新しい接続で確かめる
    sameBrowser.cookie = player.cookie;
    expect(await meStatus(sameBrowser)).toBe(401);
    clock.ms += 1000;
    expect(await loginMaxAge(anon(), a!.code)).toBeNull();
  });
});

describe('セッションの署名と、残す長さの換算', () => {
  it('発行時刻 (iat) を持つ。iat のない古い Cookie は、0 として読める', () => {
    const signer = new SessionSigner(SECRET);
    const t = signer.sign({ userId: 'u1', serial: 5, exp: now() + DAY, iat: now() });
    expect(signer.verify(t, now())).toEqual({ userId: 'u1', serial: 5, exp: now() + DAY, iat: now() });

    // iat のない形 (この変更の前に発行された Cookie) を、同じ鍵で署名して作る
    const body = Buffer.from(JSON.stringify({ u: 'u1', s: 5, e: now() + DAY })).toString('base64url');
    const sig = (signer as unknown as { mac(b: string): Buffer }).mac(body).toString('base64url');
    expect(signer.verify(`${body}.${sig}`, now())?.iat).toBe(0);
  });

  it('残す長さを、Cookie の有効期限と、ブラウザを閉じても残すかに直す', () => {
    expect(sessionTerms(undefined, 7)).toEqual({ ttlMs: 7 * DAY, persistent: true });
    expect(sessionTerms(3, 7)).toEqual({ ttlMs: 3 * DAY, persistent: true });
    expect(sessionTerms('browser', 7)).toEqual({ ttlMs: BROWSER_SESSION_CAP_MS, persistent: false });
  });
});
