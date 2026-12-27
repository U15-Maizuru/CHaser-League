// 主催者の仕組み (docs/league/organizer.md) の統合テスト: 主催者コード・パスキー・担当の中か・上限・固定・名前の申請・戻したあと・通知・画面の守り。
import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { startService } from './app.js';
import type { PushPayload, PushResult, PushSender, PushTarget } from './push.js';
import { SoftPasskey, type PasskeyOptionsJSON } from './test-passkey.js';
import { ADMIN, Client, DAY_MS, clock, fixture, harness, makeConfig, now } from './test-harness.js';

class FakeSender implements PushSender {
  readonly publicKey = 'BFakePublicKeyForTestsBFakePublicKeyForTestsBFakePublicKeyForTestsBFakePublicKey00';
  sent: { target: PushTarget; payload: PushPayload }[] = [];
  async send(target: PushTarget, payload: PushPayload): Promise<PushResult> {
    this.sent.push({ target, payload });
    return 'ok';
  }
}

/** 主催者の画面の代わり: 証しを Authorization で送り、送り元 (Origin) を付ける */
class Organizer {
  token = '';
  constructor(
    readonly base: string,
    readonly passkey: SoftPasskey,
  ) {}
  async req(method: string, pathname: string, body?: unknown, headers: Record<string, string> = {}) {
    const res = await fetch(this.base + pathname, {
      method,
      headers: {
        ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}),
        ...(method !== 'GET' ? { Origin: this.base } : {}),
        ...(this.token ? { Authorization: `Bearer ${this.token}` } : {}),
        ...headers,
      },
      ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
    });
    const text = await res.text();
    let json: any = null;
    try {
      json = JSON.parse(text);
    } catch {
      json = text;
    }
    return { status: res.status, json, headers: res.headers };
  }
  /** 主催者コードで、最初のパスキーを登録する */
  async register(code: string) {
    const o = await this.req('POST', '/api/organizer/register/options', { code });
    if (o.status !== 200) return o;
    const r = await this.req('POST', '/api/organizer/register/verify', { response: this.passkey.register(o.json.options as PasskeyOptionsJSON), name: '自分のPC' });
    if (r.status === 201) this.token = r.json.token as string;
    return r;
  }
  async login() {
    const o = await this.req('POST', '/api/organizer/login/options', {});
    const r = await this.req('POST', '/api/organizer/login/verify', { response: this.passkey.assert(o.json.options as PasskeyOptionsJSON) });
    if (r.status === 200) this.token = r.json.token as string;
    return r;
  }
  async stepUp() {
    const o = await this.req('POST', '/api/organizer/step-up/options', {});
    return this.req('POST', '/api/organizer/step-up/verify', { response: this.passkey.assert(o.json.options as PasskeyOptionsJSON) });
  }
}

describe('主催者', () => {
  const h = harness();
  let sender: FakeSender;

  async function start() {
    const config = makeConfig();
    sender = new FakeSender();
    h.s = await startService(config, { now, push: sender, organizerLimit: 1000 });
    return config;
  }
  const newOrganizer = () => new Organizer(h.url(), new SoftPasskey(h.url(), 'localhost'));
  /** 管理者が主催者を作り、主催者がパスキーを登録して、ログインした状態にする */
  async function organizer(settings: Record<string, unknown> = {}, extra: Record<string, unknown> = {}) {
    const r = await h.admin().req('POST', '/api/admin/organizers', { name: `先生${Math.random().toString(36).slice(2, 6)}`, settings, ...extra });
    expect(r.status, JSON.stringify(r.json)).toBe(201);
    const org = newOrganizer();
    expect((await org.register(r.json.code.code as string)).status).toBe(201);
    return { org, id: r.json.code.organizerId as string, code: r.json.code.code as string };
  }
  /** 主催者がグループを作る (G3 ならすぐ使える) */
  async function group(org: Organizer, name = `講座${Math.random().toString(36).slice(2, 6)}`) {
    const r = await org.req('POST', '/api/organizer/groups', { name, validityDays: 30 });
    expect(r.status, JSON.stringify(r.json)).toBe(201);
    return r.json.group.id as number;
  }
  async function issue(org: Organizer, groupId: number, labels: string[]) {
    return org.req('POST', '/api/organizer/issue', { group: groupId, labels });
  }

  it('主催者コードは 1 回きりで、登録するとログインの証しが出る。管理者の一覧に、登録したことが出る。主催者コードは保存されない', async () => {
    const config = await start();
    const r = await h.admin().req('POST', '/api/admin/organizers', { name: '山田先生' });
    expect(r.json.code.code).toMatch(/^[A-Z2-9]{5}-[A-Z2-9]{5}-[A-Z2-9]{5}$/);
    expect(r.json.organizers[0]).toMatchObject({ name: '山田先生', state: 'unregistered', settings: { freeGroups: false, issueCap: 50 } });
    expect(r.json.organizers[0].expiresAt - now()).toBe(90 * DAY_MS);
    const org = newOrganizer();
    // 小文字・区切りなしでも通る
    expect((await org.register((r.json.code.code as string).toLowerCase().replace(/-/g, ''))).status).toBe(201);
    expect(org.token).toMatch(/^[A-Za-z0-9_-]{40,}$/);
    // 2 回目は通らない
    expect((await newOrganizer().register(r.json.code.code as string)).status).toBe(401);
    const list = (await h.admin().req('GET', '/api/admin/organizers')).json;
    expect(list.organizers[0]).toMatchObject({ state: 'active', passkeys: 1, codeExpiresAt: null });
    expect(list.audit.map((a: any) => a.action)).toContain('register');
    expect(fs.readFileSync(path.join(config.dataDir, 'organizers.json'), 'utf8')).not.toContain(r.json.code.code);
    // 72 時間で切れる
    const r2 = await h.admin().req('POST', '/api/admin/organizers', { name: '鈴木先生' });
    clock.ms += 73 * 3_600_000;
    expect((await newOrganizer().register(r2.json.code.code as string)).status).toBe(401);
    clock.ms -= 73 * 3_600_000;
  });

  it('パスキーでログインできる。本人の確かめ (UV) がない・ほかのサイトでの答え・登録していないパスキーは通らない', async () => {
    await start();
    const { org } = await organizer();
    org.token = '';
    expect((await org.login()).status).toBe(200);
    const o = await org.req('POST', '/api/organizer/login/options', {});
    expect((await org.req('POST', '/api/organizer/login/verify', { response: org.passkey.assert(o.json.options, { uv: false }) })).status).toBe(401);
    const o2 = await org.req('POST', '/api/organizer/login/options', {});
    expect((await org.req('POST', '/api/organizer/login/verify', { response: org.passkey.assert(o2.json.options, { origin: 'https://evil.example' }) })).status).toBe(401);
    const stranger = newOrganizer();
    expect((await stranger.login()).status).toBe(401);
    // 同じ challenge は 2 回使えない
    const o3 = await org.req('POST', '/api/organizer/login/options', {});
    const answer = org.passkey.assert(o3.json.options);
    expect((await org.req('POST', '/api/organizer/login/verify', { response: answer })).status).toBe(200);
    expect((await org.req('POST', '/api/organizer/login/verify', { response: answer })).status).toBe(401);
  });

  it('守り: 証しなし・クッキーだけでは通らない。送り元が違う書き換えは断る。管理の合言葉・主催者の証しは、互いの API で通らない。応答は no-store', async () => {
    await start();
    const { org } = await organizer({ freeGroups: true });
    const me = await org.req('GET', '/api/organizer/me');
    expect(me.status).toBe(200);
    expect(me.headers.get('cache-control')).toBe('no-store');
    const anon = new Organizer(h.url(), org.passkey);
    expect((await anon.req('GET', '/api/organizer/me')).status).toBe(401);
    expect((await anon.req('GET', '/api/organizer/me', undefined, { Cookie: `league_session=x; league_mobile=y` })).status).toBe(401);
    expect((await org.req('POST', '/api/organizer/groups', { name: 'x' }, { Origin: 'https://evil.example' })).status).toBe(403);
    expect((await org.req('POST', '/api/organizer/groups', { name: 'x' }, { Origin: '' })).status).toBe(403);
    // 管理の合言葉で主催者の API、主催者の証しで管理・スマホの API
    expect((await anon.req('GET', '/api/organizer/me', undefined, { Authorization: `Bearer ${ADMIN}` })).status).toBe(401);
    expect((await new Client(h.url(), org.token).req('GET', '/api/admin/status')).status).toBe(401);
    expect((await new Client(h.url(), org.token).req('GET', '/api/mobile/me')).status).toBe(401);
    // ログアウトすると、その証しは使えない
    expect((await org.req('POST', '/api/organizer/logout', {})).status).toBe(200);
    expect((await org.req('GET', '/api/organizer/me')).status).toBe(401);
  });

  it('ログインは 15 分操作がないと切れ、12 時間で切れる', async () => {
    await start();
    const { org } = await organizer();
    clock.ms += 14 * 60_000;
    expect((await org.req('GET', '/api/organizer/me')).status).toBe(200);
    clock.ms += 16 * 60_000;
    expect((await org.req('GET', '/api/organizer/me')).status).toBe(401);
    expect((await org.login()).status).toBe(200);
    for (let i = 0; i < 52; i++) {
      clock.ms += 14 * 60_000;
      await org.req('GET', '/api/organizer/me');
    }
    expect((await org.req('GET', '/api/organizer/me')).status).toBe(401);
  });

  it('G2: 作った講座は承認待ちで、発行できない。管理者が承認すると発行でき、主催者に通知が届く。G3 はすぐ発行できる', async () => {
    await start();
    const { org } = await organizer();
    const sub = { endpoint: 'https://push.example.com/o1', keys: { p256dh: 'p', auth: 'a' } };
    expect((await org.req('POST', '/api/organizer/push/subscribe', { subscription: sub })).status).toBe(200);
    const g = await group(org, '春の講座');
    const me = (await org.req('GET', '/api/organizer/me')).json.me;
    expect(me.groups[0]).toMatchObject({ name: '春の講座', pending: true });
    expect((await h.admin().req('GET', '/api/admin/status')).json.pendingGroupCount).toBe(1);
    expect((await issue(org, g, ['あおい'])).status).toBe(409);
    expect((await h.admin().req('POST', `/api/admin/groups/${g}/approve`, {})).status).toBe(200);
    expect(sender.sent.map((s) => s.payload.title)).toContain('講座が承認されました');
    expect((await h.admin().req('GET', '/api/admin/status')).json.pendingGroupCount).toBe(0);
    const r = await issue(org, g, ['あおい']);
    expect(r.status).toBe(201);
    expect(r.json.entries[0].code).toMatch(/^[0-9A-Z-]+$/);
    // 管理アプリのグループの一覧に、担当が出る
    const groups = (await h.admin().req('GET', '/api/admin/groups')).json.groups as any[];
    expect(groups.find((x) => x.id === g).organizer).toMatchObject({ pending: false });

    const free = await organizer({ freeGroups: true });
    const g3 = await group(free.org);
    expect((await issue(free.org, g3, ['みどり'])).status).toBe(201);
  });

  it('コードを出す・発行するには、その場の確かめ直しが要る (5 分続けて効く)', async () => {
    await start();
    const { org } = await organizer({ freeGroups: true });
    const g = await group(org);
    clock.ms += 6 * 60_000; // 登録のときの確かめが切れる
    expect((await issue(org, g, ['あおい'])).status).toBe(428);
    expect((await org.stepUp()).status).toBe(200);
    const r = await issue(org, g, ['あおい']);
    expect(r.status).toBe(201);
    const serial = r.json.entries[0].serial as number;
    clock.ms += 4 * 60_000;
    expect((await org.req('GET', `/api/organizer/codes/${serial}`)).status).toBe(200);
    clock.ms += 2 * 60_000;
    expect((await org.req('GET', `/api/organizer/codes/${serial}`)).status).toBe(428);
    expect((await org.req('POST', '/api/organizer/cards', { serials: [serial] })).status).toBe(428);
    // 記録に、コードの再表示が残る
    const audit = (await h.admin().req('GET', '/api/admin/organizers')).json.audit as any[];
    expect(audit.some((a) => a.action === 'code-show' && a.target === String(serial))).toBe(true);
  });

  it('上限: 期限が切れていない人だけを数える。超える発行は 1 人も発行しない。止めた人は数えず、戻すときと延ばすときも上限で確かめる', async () => {
    await start();
    const { org, id } = await organizer({ freeGroups: true, issueCap: 3 });
    const g = await group(org);
    expect((await issue(org, g, ['あ1', 'あ2', 'あ3', 'あ4'])).status).toBe(409);
    expect((await org.req('GET', `/api/organizer/people?group=${g}`)).json.people).toEqual([]);
    const r = await issue(org, g, ['あ1', 'あ2', 'あ3']);
    expect(r.status).toBe(201);
    const [s1] = (r.json.entries as { serial: number }[]).map((e) => e.serial);
    expect((await issue(org, g, ['あ4'])).status).toBe(409);
    // 止めると数えない → 1 人発行できる
    expect((await org.req('POST', '/api/organizer/people/stop', { serials: [s1] })).json.changed).toBe(1);
    expect((await issue(org, g, ['あ4'])).status).toBe(201);
    // 戻すと上限を超えるので、断る
    expect((await org.req('POST', '/api/organizer/people/unstop', { serials: [s1] })).status).toBe(409);
    // 止めた人を延ばして戻すのも、上限で断る
    expect((await org.req('POST', '/api/organizer/people/extend', { serials: [s1], days: 30 })).status).toBe(409);
    // 管理者が上限を上げると、戻せる
    await h.admin().req('POST', `/api/admin/organizers/${id}`, { settings: { issueCap: 10 } });
    expect((await org.req('POST', '/api/organizer/people/unstop', { serials: [s1] })).json.changed).toBe(1);
    // 止めた人は、そのコードでログインできない
    const stopped = await org.req('POST', '/api/organizer/people/stop', { serials: [s1] });
    expect(stopped.status).toBe(200);
    const codeOf = (r.json.entries as { serial: number; code: string }[])[0]!.code;
    expect((await h.anon().req('POST', '/api/league/login', { code: codeOf })).status).toBe(401);
  });

  it('担当の外: ほかのグループ・一般参加のグループ・ほかの主催者の人には、何もできない (あるかどうかも見せない)', async () => {
    await start();
    const a = await organizer({ freeGroups: true });
    const b = await organizer({ freeGroups: true });
    const ga = await group(a.org);
    const gb = await group(b.org);
    const sb = (await issue(b.org, gb, ['びー'])).json.entries[0].serial as number;
    // 台帳の、管理者のグループ (ID 1) の人 101
    for (const [method, p, body] of [
      ['GET', `/api/organizer/people?group=${gb}`, undefined],
      ['GET', '/api/organizer/people?group=1', undefined],
      ['GET', '/api/organizer/people?group=0', undefined],
      ['GET', `/api/organizer/codes/${sb}`, undefined],
      ['GET', '/api/organizer/codes/101', undefined],
      ['POST', '/api/organizer/people/stop', { serials: [sb] }],
      ['POST', '/api/organizer/people/stop', { serials: [101] }],
      ['POST', '/api/organizer/people/logout', { serials: [101] }],
      ['POST', '/api/organizer/people/move', { serials: [sb], group: ga }],
      ['POST', `/api/organizer/groups/${gb}`, { name: '乗っ取り' }],
      ['POST', `/api/organizer/groups/${gb}/delete`, {}],
      ['POST', '/api/organizer/groups/1/logout', {}],
      ['POST', `/api/organizer/names/${sb}/approve`, {}],
      ['POST', `/api/organizer/people/${sb}/rename`, { nickname: 'かえた' }],
      ['GET', `/api/organizer/ranking?group=${gb}`, undefined],
    ] as const) {
      const r = await a.org.req(method, p, body);
      expect(r.status, `${method} ${p}`).toBe(404);
    }
    // 自分の人を、ほかの主催者のグループへは移せない
    const sa = (await issue(a.org, ga, ['えー'])).json.entries[0].serial as number;
    expect((await a.org.req('POST', '/api/organizer/people/move', { serials: [sa], group: gb })).status).toBe(404);
    // 一般参加のグループは、担当にできない
    expect((await h.admin().req('POST', `/api/admin/organizers/${a.id}/groups`, { group: 0 })).status).toBe(409);
    // 一覧を見たあとで担当の外に移された人は、操作のときに断る
    expect((await h.admin().req('POST', '/api/admin/codes/move', { serials: [sa], group: 1 })).status).toBe(200);
    expect((await a.org.req('POST', '/api/organizer/people/logout', { serials: [sa] })).status).toBe(404);
  });

  it('期限の固定: 固定された人は延ばせないが、止めることはできる。止めたものを戻すのは固定に従う。グループの既定の期限も固定できる', async () => {
    await start();
    const { org } = await organizer({ freeGroups: true });
    const g = await group(org);
    const s = (await issue(org, g, ['こてい'])).json.entries[0].serial as number;
    expect((await h.admin().req('POST', '/api/admin/codes/expiry-lock', { serials: [s], locked: true })).json.changed).toBe(1);
    const p = (await org.req('GET', `/api/organizer/people?group=${g}`)).json.people[0];
    expect(p.expiryLocked).toBe(true);
    expect((await org.req('POST', '/api/organizer/people/extend', { serials: [s], days: 100 })).status).toBe(409);
    expect((await org.req('POST', '/api/organizer/people/stop', { serials: [s] })).json.changed).toBe(1);
    expect((await org.req('POST', '/api/organizer/people/unstop', { serials: [s] })).status).toBe(409);
    expect((await h.admin().req('POST', `/api/admin/groups/${g}/expiry-lock`, { locked: true })).status).toBe(200);
    expect((await org.req('POST', `/api/organizer/groups/${g}`, { validityDays: 365 })).status).toBe(409);
    expect((await org.req('POST', `/api/organizer/groups/${g}`, { name: '名前は変えられる' })).status).toBe(200);
    expect((await org.req('POST', '/api/organizer/issue', { group: g, labels: ['ついか'], days: 365 })).status).toBe(409);
    expect((await org.req('POST', '/api/organizer/issue', { group: g, labels: ['ついか'] })).status).toBe(201);
  });

  it('名前の申請: 主催者のグループのものは、管理者の確認待ちから外れ、主催者が承認する。主催者を止めると、管理者に戻る', async () => {
    await start();
    const { org, id } = await organizer({ freeGroups: true });
    const g = await group(org);
    const r = await org.req('POST', '/api/organizer/issue', { group: g, labels: ['かり1'], provisional: true });
    const child = h.anon();
    expect((await child.req('POST', '/api/league/login', { code: r.json.entries[0].code })).status).toBe(200);
    expect((await child.req('POST', '/api/league/me/nickname', { nickname: 'ほしぞら' })).status).toBe(200);
    expect((await h.admin().req('GET', '/api/admin/name-requests')).json.requests).toEqual([]);
    expect((await h.admin().req('GET', '/api/admin/status')).json.nameRequestCount).toBe(0);
    const people = (await org.req('GET', `/api/organizer/people?group=${g}`)).json.people;
    expect(people[0].nameRequest).toMatchObject({ nickname: 'ほしぞら' });
    expect(people[0].lastLoginAt).not.toBeNull();
    // 止めると、管理者に戻る
    await h.admin().req('POST', `/api/admin/organizers/${id}/stop`, {});
    expect((await h.admin().req('GET', '/api/admin/name-requests')).json.requests).toHaveLength(1);
    expect((await org.req('GET', '/api/organizer/me')).status).toBe(401);
    await h.admin().req('POST', `/api/admin/organizers/${id}/resume`, {});
    expect((await org.login()).status).toBe(200);
    expect((await h.admin().req('GET', '/api/admin/name-requests')).json.requests).toEqual([]);
    expect((await org.req('POST', `/api/organizer/names/${people[0].serial}/approve`, {})).status).toBe(200);
    const after = (await org.req('GET', `/api/organizer/people?group=${g}`)).json.people[0];
    expect(after).toMatchObject({ nickname: 'ほしぞら', provisional: false, nameRequest: null });
  });

  it('主催者に返す形には、警告の印・メモ・プログラムが入らない。対戦の状態は、本人の画面と同じ文', async () => {
    await start();
    const { org } = await organizer({ freeGroups: true });
    const g = await group(org);
    await issue(org, g, ['みせる']);
    const p = (await org.req('GET', `/api/organizer/people?group=${g}`)).json.people[0];
    expect(Object.keys(p).sort()).toEqual(
      ['candidates', 'codename', 'entry', 'expiresAt', 'expiryLocked', 'group', 'lastLoginAt', 'loginKeep', 'nameRequest', 'nickname', 'nicknameScope', 'playText', 'provisional', 'provisionalExpiresAt', 'rankingScope', 'serial', 'status'].sort(),
    );
    expect(p.playText).toBe('未エントリー');
    expect(JSON.stringify(p)).not.toMatch(/flag|warning|note|source|excluded|underReview/);
  });

  it('いちばん新しいバックアップ (latest) で戻したときは、主催者は止まらず、そのままログインできる。台帳の入っていないバックアップなら、止める', async () => {
    const config = await start();
    const { org, id } = await organizer();
    const backup = (await h.admin().req('GET', '/api/admin/backup')).json.backup;
    const restoreAndRestart = async (b: unknown) => {
      await h.admin().req('POST', '/api/admin/restore', { backup: b, confirm: true, latest: true });
      await h.s!.close();
      h.s = await startService(config, { now, push: sender, organizerLimit: 1000 });
      org.passkey.origin = h.url();
      return (await new Organizer(h.url(), org.passkey).login()).status;
    };
    expect(await restoreAndRestart(backup)).toBe(200);
    const { 'organizers.json': _o, ...files } = backup.files;
    expect(await restoreAndRestart({ ...backup, files })).toBe(403);
    expect((await h.admin().req('GET', '/api/admin/organizers')).json.organizers[0]).toMatchObject({ id, state: 'held' });
  });

  it('主催者を止める・設定を変える・消すと、資格を取り上げた時刻が状況に出る (保守プログラムが、すぐにバックアップを取り直すため)', async () => {
    await start();
    const { id } = await organizer();
    const at = async () => (await h.admin().req('GET', '/api/admin/status')).json.accessRevokedAt as number;
    let last = await at(); // 主催者コードを使い切ったとき
    expect(last).toBeTypeOf('number');
    for (const [path, body] of [['', { termDays: 3 }], ['/stop', {}], ['/delete', {}]] as const) {
      clock.ms += 1000;
      await h.admin().req('POST', `/api/admin/organizers/${id}${path}`, body);
      expect(await at()).toBeGreaterThan(last);
      last = await at();
    }
  });

  it('古いバックアップで戻したあと (latest なし): 主催者は全部「見直し待ち」になり、管理者が再開するまでログインできない。バックアップに主催者の台帳が入る', async () => {
    const config = await start();
    const { org, id } = await organizer();
    const backup = (await h.admin().req('GET', '/api/admin/backup')).json.backup;
    expect(backup.files['organizers.json'].organizers).toHaveLength(1);
    await h.admin().req('POST', '/api/admin/restore', { backup, confirm: true });
    await h.s!.close();
    h.s = await startService(config, { now, push: sender, organizerLimit: 1000 });
    const list = (await h.admin().req('GET', '/api/admin/organizers')).json.organizers;
    expect(list[0]).toMatchObject({ id, state: 'held' });
    org.passkey.origin = h.url(); // 起動し直したので、ポートが変わった
    const again = new Organizer(h.url(), org.passkey);
    const r = await again.login();
    expect(r.status).toBe(403);
    expect(r.json.error).toContain('戻した');
    await h.admin().req('POST', `/api/admin/organizers/${id}/resume`, {});
    expect((await again.login()).status).toBe(200);
  });

  it('通知: 名前の申請は件数だけで、1 時間に 1 回まで。上限の 8 割で主催者と管理者に知らせる。止めると通知の登録が消える', async () => {
    await start();
    const { org, id } = await organizer({ freeGroups: true, issueCap: 5 });
    await org.req('POST', '/api/organizer/push/subscribe', { subscription: { endpoint: 'https://push.example.com/x', keys: { p256dh: 'p', auth: 'a' } } });
    const g = await group(org);
    const r = await org.req('POST', '/api/organizer/issue', { group: g, labels: ['つ1', 'つ2', 'つ3', 'つ4'], provisional: true });
    const codes = (r.json.entries as { code: string }[]).map((e) => e.code);
    const check = () => h.s!.organizerNotifier!.check();
    const titles = () => sender.sent.filter((x) => x.target.endpoint === 'https://push.example.com/x').map((x) => x.payload);
    check();
    expect(titles().map((p) => p.title)).toContain('発行の上限に近づいています'); // 5 人の 8 割 = 4 人
    const ask = async (c: string, nickname: string) => {
      const child = h.anon();
      await child.req('POST', '/api/league/login', { code: c });
      expect((await child.req('POST', '/api/league/me/nickname', { nickname })).status).toBe(200);
    };
    await ask(codes[0]!, 'ほんとうのな');
    check();
    const names = () => titles().filter((p) => p.title === '名前の申請があります');
    expect(names()).toHaveLength(1);
    expect(names()[0]!.body).toBe('名前の申請が 1 件あります');
    expect(JSON.stringify(sender.sent)).not.toContain('ほんとうのな');
    await ask(codes[1]!, 'べつのな');
    check();
    expect(names()).toHaveLength(1); // 1 時間たつまでは送らない
    clock.ms += 61 * 60_000;
    expect((await org.login()).status).toBe(200);
    check();
    expect(names()).toHaveLength(2);
    expect(names()[1]!.body).toBe('名前の申請が 2 件あります');
    // 止めると、通知の登録が消える
    await h.admin().req('POST', `/api/admin/organizers/${id}/stop`, {});
    expect((await h.admin().req('GET', '/api/admin/organizers')).json.organizers.find((o: any) => o.id === id).pushCount).toBe(0);
  });

  it('通知: 管理者へ、発行とコードの再表示を 1 日 1 回まとめて知らせる (数だけ)', async () => {
    await start();
    const { org } = await organizer({ freeGroups: true });
    const toAdmins: { title: string; body: string }[] = [];
    (h.s!.organizerNotifier as unknown as { d: { notifyAdmins: (p: { title: string; body: string }) => void } }).d.notifyAdmins = (p) => void toAdmins.push(p);
    const check = () => h.s!.organizerNotifier!.check();
    check(); // ここから数え始める
    clock.ms += 1000;
    const g = await group(org);
    const r = await org.req('POST', '/api/organizer/issue', { group: g, labels: ['まとめ1', 'まとめ2'], provisional: true });
    expect(r.status).toBe(201);
    expect((await org.req('GET', `/api/organizer/codes/${r.json.entries[0].serial}`)).status).toBe(200);
    check();
    expect(toAdmins.filter((p) => p.title.includes('まとめ'))).toHaveLength(0); // 同じ日のうちは送らない
    clock.ms += 86_400_000;
    check();
    const digest = toAdmins.filter((p) => p.title.includes('まとめ'));
    expect(digest).toHaveLength(1);
    expect(digest[0]!.body).toBe('主催者 1 人が、2 人ぶん発行し、コードを 1 回再表示しました');
    expect(JSON.stringify(digest)).not.toContain('まとめ1');
    check();
    expect(toAdmins.filter((p) => p.title.includes('まとめ'))).toHaveLength(1);
  });

  it('対戦の記録: 担当の講座の人が出たものだけ。Bot のログは外す。名前は講座の参加者に見せるもの', async () => {
    const config = await start();
    const entryOf = async (org: Organizer) => {
      const g = await group(org);
      const r = await issue(org, g, [`きし${Math.random().toString(36).slice(2, 5)}`]);
      expect(r.status, JSON.stringify(r.json)).toBe(201);
      const child = h.anon();
      expect((await child.req('POST', '/api/league/login', { code: r.json.entries[0].code })).status).toBe(200);
      const sub = await child.req('POST', '/api/league/submissions', { language: 'javascript', source: fixture('blockly_template.js') });
      expect(sub.status, JSON.stringify(sub.json)).toBe(201);
      return { g, entryId: sub.json.entry.id as string };
    };
    const a = await organizer({ freeGroups: true });
    const b = await organizer({ freeGroups: true });
    const mine = await entryOf(a.org);
    const theirs = await entryOf(b.org);
    const write = (id: string, entryId: string) =>
      fs.writeFileSync(path.join(config.dataDir, 'pairs', `${id}.json`), JSON.stringify({ id, at: now(), a: entryId, b: 'x', names: { [entryId]: 'そのまま', x: 'x' }, seed: 1, games: [], logs: { [entryId]: ['ひみつの出力', 'ひみつの出力'] } }));
    write('p1', mine.entryId);
    write('p2', theirs.entryId);
    const p1 = await a.org.req('GET', '/api/organizer/pairs/p1');
    expect(p1.status).toBe(200);
    expect(p1.json.pair.logs).toEqual({});
    expect(JSON.stringify(p1.json)).not.toContain('ひみつの出力');
    expect((await a.org.req('GET', '/api/organizer/pairs/p2')).status).toBe(404);
    expect((await a.org.req('GET', '/api/organizer/pairs/nothing')).status).toBe(404);
    expect((await a.org.req('GET', `/api/organizer/pairs?group=${mine.g}`)).status).toBe(200);
    expect((await a.org.req('GET', `/api/organizer/pairs?group=${theirs.g}`)).status).toBe(404);
  });

  it('入口 (主催者コード・パスキーのログイン) は、失敗が続くと断る', async () => {
    const config = makeConfig();
    sender = new FakeSender();
    h.s = await startService(config, { now, push: sender, organizerLimit: 3 });
    const org = newOrganizer();
    for (let i = 0; i < 3; i++) expect((await org.req('POST', '/api/organizer/register/options', { code: 'AAAAA-AAAAA-AAAAA' })).status).toBe(401);
    expect((await org.req('POST', '/api/organizer/register/options', { code: 'AAAAA-AAAAA-AAAAA' })).status).toBe(429);
  });

  /** ログインしている端末で一時コードを出す (確かめ直しが効いていること) */
  async function deviceCode(org: Organizer): Promise<string> {
    const r = await org.req('POST', '/api/organizer/device-code', {});
    expect(r.status, JSON.stringify(r.json)).toBe(200);
    return r.json.code as string;
  }
  /** 新しい端末で、一時コードからパスキーを作る */
  async function addDevice(code: string, pk = new SoftPasskey(h.url(), 'localhost'), over: { aaguid?: string } = {}, name = '家のPC') {
    const dev = new Organizer(h.url(), pk);
    const o = await dev.req('POST', '/api/organizer/device/options', { code });
    if (o.status !== 200) return { res: o, dev };
    const r = await dev.req('POST', '/api/organizer/device/verify', { response: pk.register(o.json.options as PasskeyOptionsJSON, over), name });
    if (r.status === 201) dev.token = r.json.token as string;
    return { res: r, dev, options: o.json.options };
  }

  it('一時コード: 出すには確かめ直しが要る。新しい端末にパスキーを作れる (1 回きり・10 分・出し直すと前のは使えない)。5 つまで。最後の 1 つは消せない', async () => {
    await start();
    const { org } = await organizer();
    clock.ms += 6 * 60_000;
    expect((await org.req('POST', '/api/organizer/device-code', {})).status).toBe(428);
    expect((await org.stepUp()).status).toBe(200);
    const code = await deviceCode(org);
    expect(code).toMatch(/^[A-Z2-9]{4}-[A-Z2-9]{4}$/);
    const second = await addDevice(code.toLowerCase().replace('-', ' '));
    expect(second.res.status, JSON.stringify(second.res.json)).toBe(201);
    // この端末に作るように、ブラウザに伝える
    expect(second.options.hints).toEqual(['client-device']);
    // 足したパスキーでもログインできる
    expect((await new Organizer(h.url(), second.dev.passkey).login()).status).toBe(200);
    // 1 回きり
    expect((await addDevice(code)).res.status).toBe(401);
    // 出し直すと、前のは使えない・10 分で切れる
    const old = await deviceCode(org);
    const fresh = await deviceCode(org);
    expect((await addDevice(old)).res.status).toBe(401);
    clock.ms += 10 * 60_000;
    expect((await addDevice(fresh)).res.status).toBe(401);
    // 主催者コードを入れたときは、そう知らせる
    expect((await second.dev.req('POST', '/api/organizer/device/options', { code: 'ABCDE-FGHJK-LMNPQ' })).json.error).toMatch(/主催者コード/);
    // 名前を書かなければ、保存先の名前になる (鍵の種類の ID から)
    expect((await org.stepUp()).status).toBe(200);
    const google = await addDevice(await deviceCode(org), undefined, { aaguid: 'ea9b8d66-4d01-1d21-3ce4-b6b48cb575d4' }, '');
    expect(google.res.status).toBe(201);
    const me1 = (await org.req('GET', '/api/organizer/me')).json.me;
    expect(me1.passkeys.at(-1)).toMatchObject({ name: 'Google パスワード マネージャー', kind: 'Google パスワード マネージャー' });
    expect(me1.passkeys[0].kind).toBeNull();
    // 5 つまで
    for (let i = 0; i < 2; i++) expect((await addDevice(await deviceCode(org))).res.status).toBe(201);
    expect((await addDevice(await deviceCode(org))).res.status).toBe(409);
    // 消すにも確かめ直しが要る
    clock.ms += 6 * 60_000;
    const id2 = second.dev.passkey.credentialId;
    expect((await org.req('POST', `/api/organizer/passkeys/${id2}/delete`, {})).status).toBe(428);
    expect((await org.stepUp()).status).toBe(200);
    const me = (await org.req('POST', `/api/organizer/passkeys/${id2}/delete`, {})).json.me;
    expect(me.passkeys).toHaveLength(4);
    expect((await new Organizer(h.url(), second.dev.passkey).login()).status).toBe(401);
    // 1 つだけになったら、消せない
    for (const p of me.passkeys.slice(1)) await org.req('POST', `/api/organizer/passkeys/${p.id}/delete`, {});
    expect((await org.req('POST', `/api/organizer/passkeys/${me.passkeys[0].id}/delete`, {})).status).toBe(409);
  });

  it('一時コード: パスキーを作らずに、この場だけ入れる。確かめ直しも一時コードで (ほかの主催者のコードは通らない)。止めた主催者のコードは使えない', async () => {
    await start();
    const { org, id } = await organizer({ freeGroups: true });
    const g = await group(org);
    const shared = new Organizer(h.url(), new SoftPasskey(h.url(), 'localhost'));
    const r = await shared.req('POST', '/api/organizer/device/login', { code: await deviceCode(org) });
    expect(r.status).toBe(200);
    expect(r.json.viaCode).toBe(true);
    shared.token = r.json.token as string;
    expect((await shared.req('GET', '/api/organizer/me')).json.viaCode).toBe(true);
    expect((await org.req('GET', '/api/organizer/me')).json.viaCode).toBe(false);
    // 入ってすぐは、確かめ直しが効いている
    expect((await issue(shared, g, ['a'])).status).toBe(201);
    // 5 分たつと、一時コードで確かめ直す
    clock.ms += 6 * 60_000;
    const need = await issue(shared, g, ['b']);
    expect(need.status).toBe(428);
    expect(need.json.error).toMatch(/一時コード/);
    const other = await organizer();
    expect((await other.org.stepUp()).status).toBe(200);
    expect((await shared.req('POST', '/api/organizer/step-up/code', { code: await deviceCode(other.org) })).status).toBe(401);
    expect((await org.stepUp()).status).toBe(200);
    expect((await shared.req('POST', '/api/organizer/step-up/code', { code: await deviceCode(org) })).status).toBe(200);
    expect((await issue(shared, g, ['b'])).status).toBe(201);
    // 止めた主催者のコードは使えない (止めると、出ていたコードも消える)
    const left = await deviceCode(org);
    expect((await h.admin().req('POST', `/api/admin/organizers/${id}/stop`, {})).status).toBe(200);
    expect((await new Organizer(h.url(), new SoftPasskey(h.url(), 'localhost')).req('POST', '/api/organizer/device/login', { code: left })).status).toBe(401);
    // 記録に残る
    const audit = (await h.admin().req('GET', `/api/admin/organizers/${id}/audit`)).json.audit.map((e: { action: string }) => e.action);
    expect(audit).toEqual(expect.arrayContaining(['device-code', 'device-login']));
  });

  it('主催者の画面のビルドがあれば /organize で配り、CSP・枠に入れさせない・no-store が付く', async () => {
    const config = makeConfig();
    fs.mkdirSync(config.organizeWebDist, { recursive: true });
    fs.writeFileSync(path.join(config.organizeWebDist, 'index.html'), '<!doctype html><title>organize</title>');
    fs.writeFileSync(path.join(config.organizeWebDist, 'sw.js'), '// sw');
    h.s = await startService(config, { now, push: new FakeSender() });
    const page = await fetch(`${h.url()}/organize/`);
    expect(page.status).toBe(200);
    expect(page.headers.get('cache-control')).toBe('no-store');
    const csp = page.headers.get('content-security-policy') ?? '';
    expect(csp).toContain("frame-ancestors 'none'");
    expect(csp).toContain("script-src 'self'");
    expect(csp).toContain("worker-src 'self'");
    expect(page.headers.get('x-frame-options')).toBe('DENY');
    expect((await fetch(`${h.url()}/organize/sw.js`)).headers.get('cache-control')).toBe('no-cache');
  });
});
