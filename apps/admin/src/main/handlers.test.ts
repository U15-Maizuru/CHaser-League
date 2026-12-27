import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { AUTO_RESTORE_COOLDOWN_MS, autoRestoreIfEmpty, BackupManager, clampBackupHours, hasContent } from '@league/ops';
import type { Handlers } from '../shared/ipc.js';
import { createHandlers, type HandlerDeps } from './handlers.js';
import { SettingsStore, type TokenCrypto } from './settings.js';

const crypto: TokenCrypto = {
  available: () => true,
  encrypt: (s) => Buffer.from(s).reverse(),
  decrypt: (b) => Buffer.from(b).reverse().toString(),
};

let dir: string;
beforeEach(() => void (dir = fs.mkdtempSync(path.join(os.tmpdir(), 'admin-handlers-'))));
afterEach(() => fs.rmSync(dir, { recursive: true, force: true }));

interface Call {
  method: string;
  url: string;
  auth: string | undefined;
  body: unknown;
}

function setup(over: { configured?: boolean; respond?: (c: Call) => { status?: number; json: unknown } } = {}) {
  const store = new SettingsStore({ file: path.join(dir, 'settings.json'), crypto });
  if (over.configured !== false) store.update({ serverUrl: 'https://league.example', token: 'tok', pollMinutes: 1, notify: true });
  const calls: Call[] = [];
  const saved: { defaultName: string; content: string; filter: { name: string; extension: string } }[] = [];
  let changed = 0;
  let checked = 0;
  let cancelSave = false;
  const respond: (c: Call) => { status?: number; json: unknown } = over.respond ?? (() => ({ json: { ok: true } }));
  const fakeFetch = (async (url: string, init: RequestInit = {}) => {
    const headers = init.headers as Record<string, string>;
    const call: Call = { method: init.method ?? 'GET', url, auth: headers.Authorization, body: init.body ? JSON.parse(String(init.body)) : undefined };
    calls.push(call);
    const r = respond(call);
    return new Response(JSON.stringify(r.json), { status: r.status ?? 200 });
  }) as typeof fetch;
  const backups = new BackupManager({ dir: path.join(dir, 'backups'), now: () => Date.UTC(2026, 10, 20, 3, 0, 5) });
  const deps: HandlerDeps = {
    store,
    fetch: fakeFetch,
    now: () => Date.UTC(2026, 10, 20, 3, 0), // 日本時間 2026-11-20 12:00
    saveFile: async (o) => {
      saved.push(o);
      return cancelSave ? null : { path: `C:\\out\\${o.defaultName}` };
    },
    onSettingsChanged: () => void changed++,
    checkNow: async () => void checked++,
    getPending: () => 4,
    backups: () => backups,
    getBackupError: () => null,
  };
  const handlers: Handlers = createHandlers(deps);
  return { handlers, store, backups, calls, saved, changes: () => changed, checks: () => checked, cancel: () => void (cancelSave = true) };
}

describe('設定', () => {
  it('getSettings: 合言葉は画面に渡さない (あるかどうかだけ)', async () => {
    const t = setup();
    const s = await t.handlers.getSettings();
    expect(s).toMatchObject({ serverUrl: 'https://league.example', hasToken: true });
    expect(JSON.stringify(s)).not.toContain('tok"');
  });

  it('saveSettings: 保存して、監視をやり直させる。不正な URL・型は断る (変更も通知もしない)', async () => {
    const t = setup({ configured: false });
    const ok = await t.handlers.saveSettings({ serverUrl: 'https://a.example/', token: 'x', pollMinutes: 3, notify: false });
    expect(ok).toMatchObject({ ok: true, value: { serverUrl: 'https://a.example', hasToken: true, pollMinutes: 3, notify: false } });
    expect(t.changes()).toBe(1);

    const bad = await t.handlers.saveSettings({ serverUrl: 'http://evil.example', pollMinutes: 1, notify: true });
    expect(bad).toMatchObject({ ok: false, error: expect.stringContaining('https://') });
    const wrong = await t.handlers.saveSettings({ serverUrl: 123 as unknown as string, pollMinutes: 1, notify: true });
    expect(wrong.ok).toBe(false);
    expect(await t.handlers.saveSettings(null as never)).toMatchObject({ ok: false });
    expect(t.changes()).toBe(1);
    expect(t.store.url).toBe('https://a.example');
  });

  it('testConnection: 保存せずに、つながるかを確かめる。合言葉を省くと、保存済みを使う', async () => {
    const t = setup({ respond: () => ({ json: { ok: true, diskBytes: 5, reviewCount: 2, issuedCount: 7, joinOpen: true } }) });
    const r = await t.handlers.testConnection({ serverUrl: 'https://other.example', token: 'new' });
    expect(r).toMatchObject({ ok: true, value: { reviewCount: 2, issuedCount: 7 } });
    expect(t.calls[0]).toMatchObject({ url: 'https://other.example/api/admin/status', auth: 'Bearer new' });
    expect(t.store.url).toBe('https://league.example'); // 保存していない

    await t.handlers.testConnection({ serverUrl: 'https://other.example' });
    expect(t.calls[1]!.auth).toBe('Bearer tok');

    expect(await t.handlers.testConnection({ serverUrl: 'http://evil.example', token: 'x' })).toMatchObject({ ok: false });
    expect((await setup({ configured: false }).handlers.testConnection({ serverUrl: 'https://a.example' })).ok).toBe(false); // 合言葉がない
  });
});

describe('操作', () => {
  it('設定がないとき、サーバーに送らず「設定で入れてください」と返す', async () => {
    const t = setup({ configured: false });
    expect(await t.handlers.status()).toMatchObject({ ok: false, error: expect.stringContaining('設定') });
    expect(t.calls).toHaveLength(0);
  });

  it('状況: 保存済みの URL・合言葉でサーバーを呼ぶ (ok は除く)', async () => {
    const t = setup({ respond: () => ({ json: { ok: true, reviewCount: 3 } }) });
    expect(await t.handlers.status()).toEqual({ ok: true, value: { reviewCount: 3 } });
    expect(t.calls[0]).toMatchObject({ method: 'GET', url: 'https://league.example/api/admin/status', auth: 'Bearer tok' });
  });

  it('サーバーのエラーは、状態コードつきで返す (例外にしない)', async () => {
    const t = setup({ respond: (c) => (c.url.endsWith('/status') ? { status: 401, json: { ok: false } } : { status: 404, json: { ok: false, error: 'その参加者はいません' } }) });
    expect(await t.handlers.status()).toMatchObject({ ok: false, status: 401, error: expect.stringContaining('合言葉が違います') });
    expect(await t.handlers.approveReview(999)).toEqual({ ok: false, error: 'その参加者はいません', status: 404 });
  });

  it('許可待ち: 一覧・プログラム・許可・取り消し。許可と取り消しのあとは、一覧を読み直して返す', async () => {
    const review = { serial: 7, userId: 'u0007', codename: 'あおいきつね', nickname: null, groupName: '公開', cause: 'join', since: 1, selfJoined: true, entry: null, flags: [] };
    const t = setup({ respond: (c) => ({ json: c.url.endsWith('/source') ? { ok: true, program: { entryId: 'u0007.1', language: 'python', source: 'x' } } : { ok: true, reviews: [review] } }) });
    expect(await t.handlers.reviews()).toMatchObject({ ok: true, value: [{ serial: 7 }] });
    expect(t.calls[0]).toMatchObject({ method: 'GET', url: 'https://league.example/api/admin/reviews', auth: 'Bearer tok' });
    expect(await t.handlers.reviewSource(7)).toMatchObject({ ok: true, value: { source: 'x' } });
    expect(t.calls[1]).toMatchObject({ url: 'https://league.example/api/admin/reviews/7/source' });
    expect(await t.handlers.approveReview(7)).toMatchObject({ ok: true, value: [{ serial: 7 }] });
    expect(t.calls.slice(2, 4).map((c) => [c.method, c.url.replace('https://league.example/api/admin', '')])).toEqual([
      ['POST', '/reviews/7/ok'],
      ['GET', '/reviews'],
    ]);
    await t.handlers.holdReview(7);
    expect(t.calls[4]).toMatchObject({ method: 'POST', url: 'https://league.example/api/admin/reviews/7/hold' });
  });

  it('issue: 指定したものだけを送る。グループは ID か名前。検査で断られたときは、理由 (行ごと) をそのまま返す', async () => {
    const t = setup({
      respond: (c) =>
        (c.body as { labels: string[] }).labels.includes('うざい')
          ? { status: 400, json: { ok: false, error: 'ニックネームに問題があります\n  1 人目「うざい」: そのニックネームは使えません' } }
          : { status: 201, json: { ok: true, entries: [{ serial: 1, nickname: 'たろう', code: 'AAAAA-BBBBB', expiresAt: null }], warnings: [] } },
    });
    expect(await t.handlers.issue(['たろう'], { days: 14, group: 3 })).toMatchObject({ ok: true, value: { entries: [{ nickname: 'たろう' }] } });
    await t.handlers.issue(['たろう'], { noExpiry: true, groupName: '講習会' });
    await t.handlers.issue(['たろう'], { groupName: 5 as never });
    expect(t.calls.map((c) => c.body)).toEqual([
      { labels: ['たろう'], days: 14, group: 3 },
      { labels: ['たろう'], noExpiry: true, groupName: '講習会' },
      { labels: ['たろう'] }, // 文字でないものは、送らない
    ]);
    await t.handlers.issue(['A-01'], { groupName: '講習会', provisional: true }); // 仮ID
    expect(t.calls.at(-1)!.body).toEqual({ labels: ['A-01'], groupName: '講習会', provisional: true });
    await t.handlers.issue(['A-02'], { groupName: '講習会', provisional: true, provisionalDays: 7 }); // 仮IDの期限
    expect(t.calls.at(-1)!.body).toEqual({ labels: ['A-02'], groupName: '講習会', provisional: true, provisionalDays: 7 });
    await t.handlers.issue(['A-03'], { groupName: '講習会', provisional: true, provisionalDays: null }); // 期限なし
    expect(t.calls.at(-1)!.body).toMatchObject({ provisionalDays: null });
    await t.handlers.issue(['はと'], { groupName: '講習会', provisionalDays: 7 }); // 仮IDでなければ、送らない
    expect(t.calls.at(-1)!.body).toEqual({ labels: ['はと'], groupName: '講習会' });
    const ng = await t.handlers.issue(['うざい']);
    expect(ng).toMatchObject({ ok: false, status: 400, error: expect.stringContaining('1 人目「うざい」') });
  });

  it('groups: グループの一覧を見る', async () => {
    const t = setup({ respond: () => ({ json: { ok: true, groups: [{ id: 0, name: '公開申請' }] } }) });
    expect(await t.handlers.groups()).toMatchObject({ ok: true, value: [{ id: 0 }] });
    expect(t.calls[0]!.url).toBe('https://league.example/api/admin/groups');
  });

  it('グループ: 作る・名前と有効日数を変える・消す。形が違うものは送らない', async () => {
    const t = setup({ respond: () => ({ json: { ok: true, groups: [{ id: 1, name: '講習会' }] } }) });
    await t.handlers.createGroup('講習会');
    await t.handlers.createGroup('大会', null);
    await t.handlers.createGroup('短期', 7);
    await t.handlers.updateGroup(1, { name: '講習会2' });
    await t.handlers.updateGroup(1, { validityDays: null });
    expect(await t.handlers.deleteGroup(1)).toEqual({ ok: true, value: [{ id: 1, name: '講習会' }] });
    expect(t.calls.map((c) => [c.method, c.url.replace('https://league.example/api/admin', ''), c.body ?? null])).toEqual([
      ['POST', '/groups', { name: '講習会' }],
      ['POST', '/groups', { name: '大会', validityDays: null }],
      ['POST', '/groups', { name: '短期', validityDays: 7 }],
      ['POST', '/groups/1', { name: '講習会2' }],
      ['POST', '/groups/1', { validityDays: null }],
      ['POST', '/groups/1/delete', {}],
    ]);
    expect(await t.handlers.createGroup(5 as never)).toMatchObject({ ok: false });
    expect(await t.handlers.createGroup('a', 1.5)).toMatchObject({ ok: false });
    expect(await t.handlers.createGroup('a', '7' as never)).toMatchObject({ ok: false });
    expect(await t.handlers.updateGroup('1' as never, { name: 'a' })).toMatchObject({ ok: false });
    expect(await t.handlers.updateGroup(1, { name: 5 as never })).toMatchObject({ ok: false });
    expect(await t.handlers.updateGroup(1, { validityDays: 'x' as never })).toMatchObject({ ok: false });
    expect(await t.handlers.deleteGroup('1' as never)).toMatchObject({ ok: false });
    expect(t.calls).toHaveLength(6);
  });

  it('参加者の付け直しと除外・期限の延長・グループへ移す', async () => {
    const t = setup({ respond: () => ({ json: { ok: true, participants: [], entries: [], moved: 2 } }) });
    await t.handlers.renameParticipant('u1', 'ひろし');
    expect(t.calls[0]).toMatchObject({ method: 'POST', url: 'https://league.example/api/admin/participants/u1/nickname', body: { nickname: 'ひろし' } });
    await t.handlers.setParticipantExcluded('u1', true, { note: '運営のメモ', message: '' });
    expect(t.calls[1]).toMatchObject({ url: 'https://league.example/api/admin/participants/u1/excluded' });
    expect(t.calls[1]!.body).toEqual({ excluded: true, note: '運営のメモ' }); // 空の文は送らない
    await t.handlers.extendCodes({ serials: [1, 2], days: 30 });
    expect(t.calls[2]).toMatchObject({ url: 'https://league.example/api/admin/codes/extend', body: { serials: [1, 2], days: 30 } });
    await t.handlers.extendCodes({ serials: [1, 2], noExpiry: true });
    expect(t.calls[3]!.body).toEqual({ serials: [1, 2], noExpiry: true });
    await t.handlers.extendCodes({ serials: [1] });
    expect(t.calls[4]!.body).toEqual({ serials: [1] }); // それぞれのグループの既定
    expect(await t.handlers.moveCodes([5, 6], 1)).toEqual({ ok: true, value: 2 });
    expect(t.calls[5]).toMatchObject({ url: 'https://league.example/api/admin/codes/move', body: { serials: [5, 6], group: 1 } });
    expect(await t.handlers.renameParticipant(5 as never, 'a')).toMatchObject({ ok: false });
    expect(await t.handlers.setParticipantExcluded('u1', 'x' as never)).toMatchObject({ ok: false });
    expect(await t.handlers.extendCodes({ serials: [1], days: 1.5 })).toMatchObject({ ok: false });
    expect(await t.handlers.moveCodes([1], 'x' as never)).toMatchObject({ ok: false });
    expect(t.calls).toHaveLength(6);
  });

  it('ニックネームの申請 (本人が出したもの): 一覧・承認・直して承認・却下・まとめて承認', async () => {
    const t = setup({ respond: (c) => ({ json: c.url.endsWith('/approve-all') ? { ok: true, approved: 2, skipped: [{ serial: 7, requested: 'x', reason: 'r' }] } : { ok: true, requests: [] } }) });
    expect(await t.handlers.nameRequests()).toEqual({ ok: true, value: [] });
    expect(t.calls[0]).toMatchObject({ method: 'GET', url: 'https://league.example/api/admin/name-requests' });
    expect(await t.handlers.approveNameRequest(5)).toEqual({ ok: true, value: null });
    expect(t.calls[1]).toMatchObject({ method: 'POST', url: 'https://league.example/api/admin/name-requests/5/approve', body: {} });
    await t.handlers.approveNameRequest(5, 'はやて');
    expect(t.calls[2]!.body).toEqual({ nickname: 'はやて' });
    expect(await t.handlers.rejectNameRequest(5, '別の名前に')).toEqual({ ok: true, value: null });
    expect(t.calls[3]).toMatchObject({ url: 'https://league.example/api/admin/name-requests/5/reject', body: { reason: '別の名前に' } });
    await t.handlers.rejectNameRequest(5);
    expect(t.calls[4]!.body).toEqual({});
    expect(await t.handlers.approveAllNameRequests()).toEqual({ ok: true, value: { approved: 2, skipped: [{ serial: 7, requested: 'x', reason: 'r' }] } });
    expect(t.calls[5]).toMatchObject({ url: 'https://league.example/api/admin/name-requests/approve-all', body: {} });
    await t.handlers.approveAllNameRequests([1, 2]);
    expect(t.calls[6]!.body).toEqual({ serials: [1, 2] });
    // 形が違うものは、送らない
    expect(await t.handlers.approveNameRequest('5' as never)).toMatchObject({ ok: false });
    expect(await t.handlers.approveNameRequest(5, 3 as never)).toMatchObject({ ok: false });
    expect(await t.handlers.rejectNameRequest(1.5)).toMatchObject({ ok: false });
    expect(await t.handlers.rejectNameRequest(5, 3 as never)).toMatchObject({ ok: false });
    expect(await t.handlers.approveAllNameRequests([])).toMatchObject({ ok: false });
    expect(await t.handlers.approveAllNameRequests(['1'] as never)).toMatchObject({ ok: false });
    expect(t.calls).toHaveLength(7);
  });

  it('試合の順番の優先 (選んだ人・グループ)', async () => {
    const t = setup({ respond: () => ({ json: { ok: true, changed: 2 } }) });
    expect(await t.handlers.setPriority([5, 6], true)).toEqual({ ok: true, value: 2 });
    expect(await t.handlers.setGroupPriority(3, false)).toEqual({ ok: true, value: 2 });
    expect(t.calls.map((c) => [c.url.replace('https://league.example/api/admin', ''), c.body])).toEqual([
      ['/codes/priority', { serials: [5, 6], priority: true }],
      ['/groups/3/priority', { priority: false }],
    ]);
    expect(await t.handlers.setPriority([5], 'x' as never)).toMatchObject({ ok: false });
    expect(await t.handlers.setPriority([], true)).toMatchObject({ ok: false });
    expect(await t.handlers.setGroupPriority('3' as never, true)).toMatchObject({ ok: false });
    expect(t.calls).toHaveLength(2);
  });

  it('ログインを残す長さ (グループ・一人ずつ) と、ログアウトさせる', async () => {
    const t = setup({ respond: () => ({ json: { ok: true, groups: [], changed: 2, cut: 3 } }) });
    await t.handlers.createGroup('A', 7, 'browser');
    expect(t.calls[0]).toMatchObject({ url: 'https://league.example/api/admin/groups', body: { name: 'A', validityDays: 7, loginKeep: 'browser' } });
    await t.handlers.updateGroup(1, { loginKeep: null });
    expect(t.calls[1]).toMatchObject({ url: 'https://league.example/api/admin/groups/1', body: { loginKeep: null } });
    expect(await t.handlers.cutGroupSessions(1)).toEqual({ ok: true, value: null });
    expect(t.calls[2]).toMatchObject({ method: 'POST', url: 'https://league.example/api/admin/groups/1/cut-sessions' });
    expect(await t.handlers.setLoginKeep([5, 6], 3)).toEqual({ ok: true, value: 2 });
    expect(t.calls[3]).toMatchObject({ url: 'https://league.example/api/admin/codes/login-keep', body: { serials: [5, 6], loginKeep: 3 } });
    await t.handlers.setLoginKeep([5], null);
    expect(t.calls[4]!.body).toEqual({ serials: [5], loginKeep: null });
    expect(await t.handlers.cutSessions([5, 6])).toEqual({ ok: true, value: 3 });
    expect(t.calls[5]).toMatchObject({ url: 'https://league.example/api/admin/codes/cut-sessions', body: { serials: [5, 6] } });
    // 形が違うものは、送らない
    expect(await t.handlers.createGroup('A', 7, 'x' as never)).toMatchObject({ ok: false });
    expect(await t.handlers.updateGroup(1, { loginKeep: 0 as never })).toMatchObject({ ok: false });
    expect(await t.handlers.cutGroupSessions('1' as never)).toMatchObject({ ok: false });
    expect(await t.handlers.setLoginKeep([5], 31 as never)).toMatchObject({ ok: false });
    expect(await t.handlers.setLoginKeep([5], undefined as never)).toMatchObject({ ok: false });
    expect(await t.handlers.setLoginKeep([], 1)).toMatchObject({ ok: false });
    expect(await t.handlers.cutSessions('x' as never)).toMatchObject({ ok: false });
    expect(t.calls).toHaveLength(6);
  });

  it('選んだコードの、まとめての失効 (プログラムも消える)・まとめての再表示 (参加カードの印刷用)・一覧', async () => {
    const t = setup({
      respond: (c) =>
        c.url.endsWith('/issued')
          ? { json: { ok: true, issued: [] } }
          : c.url.includes('/codes/') && c.method === 'GET'
            ? { json: { ok: true, code: { serial: Number(c.url.split('/').pop()), nickname: 'a', code: 'X', expiresAt: null, status: 'active' } } }
            : { json: { ok: true, revoked: 2, erasedPrograms: 3 } },
    });
    expect(await t.handlers.revokeMany([1, 2, 3])).toEqual({ ok: true, value: { revoked: 2, erasedPrograms: 3 } });
    expect(t.calls[0]).toMatchObject({ method: 'POST', url: 'https://league.example/api/admin/codes/revoke', body: { serials: [1, 2, 3] } });
    // 選んだ順に、1 件ずつ取る
    expect(await t.handlers.codes([5, 4])).toMatchObject({ ok: true, value: [{ serial: 5 }, { serial: 4 }] });
    expect(t.calls.slice(1).map((c) => c.url)).toEqual(['https://league.example/api/admin/codes/5', 'https://league.example/api/admin/codes/4']);
    expect(await t.handlers.code(9)).toMatchObject({ ok: true, value: { serial: 9 } });
    expect(await t.handlers.issued()).toEqual({ ok: true, value: [] });
    // 形が違うもの・空・多すぎるものは、送らない
    for (const bad of [[], 'x', [1.5], ['1'], null]) {
      expect(await t.handlers.revokeMany(bad as never), JSON.stringify(bad)).toMatchObject({ ok: false });
      expect(await t.handlers.codes(bad as never), JSON.stringify(bad)).toMatchObject({ ok: false });
      expect(await t.handlers.moveCodes(bad as never, 1), JSON.stringify(bad)).toMatchObject({ ok: false });
    }
    expect(await t.handlers.codes(Array.from({ length: 501 }, (_, i) => i + 1))).toMatchObject({ ok: false });
    expect(await t.handlers.code(1.5)).toMatchObject({ ok: false });
    expect(t.calls).toHaveLength(5);
  });

  it('公開と受付: 時間 (0〜720 の整数) だけをサーバーに送る。公開で名前を出さない: 真偽の値だけを送る', async () => {
    const st = { always: false, until: null, active: false };
    const t = setup({ respond: () => ({ json: { ok: true, publicRanking: st, join: st, participants: [] } }) });
    expect(await t.handlers.leagueSettings()).toMatchObject({ ok: true, value: { publicRanking: st, join: st } });
    await t.handlers.setPublicRanking(24);
    await t.handlers.setJoinOpen(0);
    await t.handlers.setParticipantHidden('u1', true);
    expect(t.calls.map((c) => [c.method, c.url.replace('https://league.example/api/admin', ''), c.body ?? null])).toEqual([
      ['GET', '/settings', null],
      ['POST', '/settings', { publicRankingHours: 24 }],
      ['POST', '/settings', { joinHours: 0 }],
      ['POST', '/participants/u1/hidden', { hidden: true }],
    ]);
    for (const bad of [-1, 721, 1.5, '3']) {
      expect(await t.handlers.setPublicRanking(bad as never)).toMatchObject({ ok: false });
      expect(await t.handlers.setJoinOpen(bad as never)).toMatchObject({ ok: false });
    }
    expect(await t.handlers.setParticipantHidden('u1', 'x' as never)).toMatchObject({ ok: false });
    expect(t.calls).toHaveLength(4);
  });

  it('運営の操作: 対戦から外すまでの日数・一時停止・お知らせ・連絡先。型の違うものは、サーバーに送らない', async () => {
    const t = setup({ respond: () => ({ json: { ok: true, paused: true } }) });
    expect(await t.handlers.saveLeagueSettings(60)).toMatchObject({ ok: true, value: { paused: true } });
    await t.handlers.setPaused(true);
    await t.handlers.setMatchPc('whenever');
    await t.handlers.setNotice('メンテナンスをします', 3);
    await t.handlers.setNotice('');
    await t.handlers.setContact({ operator: '教室', email: 'a@example.org' });
    expect(t.calls.map((c) => [c.url.replace('https://league.example/api/admin', ''), c.body])).toEqual([
      ['/settings', { activeWithinDays: 60 }],
      ['/settings', { paused: true }],
      ['/settings', { matchPc: 'whenever' }],
      ['/notice', { text: 'メンテナンスをします', hours: 3 }],
      ['/notice', { text: '' }],
      ['/contact', { operator: '教室', email: 'a@example.org', formUrl: '' }],
    ]);
    expect(await t.handlers.saveLeagueSettings(1.5)).toMatchObject({ ok: false });
    expect(await t.handlers.setPaused('x' as never)).toMatchObject({ ok: false });
    expect(await t.handlers.setMatchPc('x' as never)).toMatchObject({ ok: false });
    expect(await t.handlers.setNotice(5 as never)).toMatchObject({ ok: false });
    expect(await t.handlers.setNotice('a', 1.5)).toMatchObject({ ok: false });
    expect(await t.handlers.setContact({ email: 5 } as never)).toMatchObject({ ok: false });
    expect(t.calls).toHaveLength(6);
  });

  it('順位表: 見る。CSV (BOM つき、順位・暫定) に、日付つきの名前で保存する', async () => {
    const row = (rank: number, name: string) => ({ rank, id: name, name, rating: 1600, rd: 50, score: 1500, games: 9, wins: 5, draws: 1, losses: 3 });
    const t = setup({ respond: () => ({ json: { ok: true, ranked: [row(1, 'たろう')], provisional: [row(0, 'はな')], anchors: [{ ...row(0, 'スカウト'), level: 2, style: '偵察', summary: '' }] } }) });
    expect(await t.handlers.ranking()).toMatchObject({ ok: true, value: { ranked: [{ name: 'たろう' }] } });
    expect(await t.handlers.saveRankingCsv()).toEqual({ ok: true, value: { path: 'C:\\out\\ranking-20261120.csv' } });
    expect(t.saved[0]!.content).toContain('1,たろう,1600,9,5,1,3');
    expect(t.saved[0]!.content).toContain('(暫定),はな');
  });

  it('グループの中の順位表: グループを付けて読む。CSV のファイル名に、グループの名前 (使えない文字は _) が入る', async () => {
    const row = (rank: number, name: string) => ({ rank, id: name, name, rating: 1600, rd: 50, score: 1500, games: 9, wins: 5, draws: 1, losses: 3, overallRank: 7 });
    const t = setup({
      respond: (c) => (c.url.endsWith('/groups') ? { json: { ok: true, groups: [{ id: 2, name: '舞鶴 11/3' }] } } : { json: { ok: true, ranked: [row(1, 'たろう')], provisional: [], anchors: [] } }),
    });
    expect(await t.handlers.ranking(2)).toMatchObject({ ok: true, value: { ranked: [{ name: 'たろう', overallRank: 7 }] } });
    expect(t.calls[0]!.url).toBe('https://league.example/api/admin/ranking?group=2');
    expect(await t.handlers.saveRankingCsv(2)).toEqual({ ok: true, value: { path: 'C:\\out\\ranking-舞鶴_11_3-20261120.csv' } });
    expect(t.saved[0]!.content).toContain('1,7,たろう,1600');
    // 形が違うものは、送らない
    const before = t.calls.length;
    expect(await t.handlers.ranking('2' as never)).toMatchObject({ ok: false });
    expect(await t.handlers.saveRankingCsv(-1)).toMatchObject({ ok: false });
    expect(t.calls).toHaveLength(before);
  });

  it('グループの設定: 参加者にグループの中の順位を見せるかを送る。形が違えば送らない', async () => {
    const t = setup({ respond: () => ({ json: { ok: true, groups: [] } }) });
    await t.handlers.updateGroup(1, { showRanking: false });
    expect(t.calls[0]).toMatchObject({ url: 'https://league.example/api/admin/groups/1', body: { showRanking: false } });
    expect(await t.handlers.updateGroup(1, { showRanking: 'no' as never })).toMatchObject({ ok: false });
    expect(t.calls).toHaveLength(1);
  });

  it('グループの設定: 順位表と名前を見せる範囲 (最初の値と上限) を送る。最初の値が上限より広い・知らない値は、送らない', async () => {
    const t = setup({ respond: () => ({ json: { ok: true, groups: [] } }) });
    await t.handlers.updateGroup(1, { visibility: { rankingDefault: 'group', rankingMax: 'all' } });
    expect(t.calls[0]).toMatchObject({ body: { visibility: { rankingDefault: 'group', rankingMax: 'all' } } });
    expect(await t.handlers.updateGroup(1, { visibility: { rankingDefault: 'public', rankingMax: 'group' } })).toMatchObject({ ok: false });
    expect(await t.handlers.updateGroup(1, { visibility: { nicknameMax: 'none' as never } })).toMatchObject({ ok: false });
    expect(t.calls).toHaveLength(1);
  });

  it('掲示用の順位表: posting=1 を付けて読み、CSV のファイル名に「掲示用」が入る', async () => {
    const row = (rank: number, name: string) => ({ rank, id: name, name, rating: 1600, rd: 50, score: 1500, games: 9, wins: 5, draws: 1, losses: 3 });
    const t = setup({ respond: () => ({ json: { ok: true, ranked: [row(1, 'あおいイルカ')], provisional: [], anchors: [] } }) });
    expect(await t.handlers.ranking(undefined, true)).toMatchObject({ ok: true });
    expect(t.calls[0]!.url).toBe('https://league.example/api/admin/ranking?posting=1');
    expect(await t.handlers.saveRankingCsv(undefined, true)).toEqual({ ok: true, value: { path: 'C:\\out\\ranking-掲示用-20261120.csv' } });
    expect(await t.handlers.ranking(undefined, 'yes' as never)).toMatchObject({ ok: false });
  });

  it('代理エントリー: 参加者・言語・プログラムをサーバーに送る。プログラムが空・だれかが選ばれていなければ、送らない', async () => {
    const t = setup({ respond: () => ({ status: 201, json: { ok: true, participants: [] } }) });
    expect(await t.handlers.submitForParticipant('u1', 'python', 'print(1)')).toEqual({ ok: true, value: [] });
    expect(t.calls[0]).toMatchObject({ method: 'POST', url: 'https://league.example/api/admin/participants/u1/submission', body: { language: 'python', source: 'print(1)' } });
    expect(await t.handlers.submitForParticipant('u1', 'python', '  ')).toMatchObject({ ok: false });
    expect(await t.handlers.submitForParticipant('', 'python', 'x')).toMatchObject({ ok: false });
    expect(await t.handlers.submitForParticipant('u1', 5 as never, 'x')).toMatchObject({ ok: false });
    expect(t.calls).toHaveLength(1);
  });

  it('組み込みの AI の登録・差し替え・削除: 型を確かめてから送る。差し替えでソースを省くと、送らない', async () => {
    const t = setup({ respond: () => ({ json: { ok: true } }) });
    const input = { key: 'sample', name: 'サンプル', style: '見本', summary: '説明', rating: 1600, language: 'python', source: 'print(1)' };
    expect(await t.handlers.addAnchor(input)).toMatchObject({ ok: true });
    expect(t.calls[0]).toMatchObject({ url: 'https://league.example/api/admin/anchors', body: input });
    const { key: _key, source: _source, ...rest } = input;
    await t.handlers.updateAnchor('sample', rest);
    expect(t.calls[1]).toMatchObject({ url: 'https://league.example/api/admin/anchors/sample', body: rest });
    expect(t.calls[1]!.body).not.toHaveProperty('source');
    await t.handlers.deleteAnchor('sample');
    expect(t.calls[2]).toMatchObject({ url: 'https://league.example/api/admin/anchors/sample/delete' });
    expect(await t.handlers.addAnchor({ ...input, source: undefined } as never)).toMatchObject({ ok: false });
    expect(await t.handlers.addAnchor({ ...input, rating: '1600' } as never)).toMatchObject({ ok: false });
    expect(t.calls).toHaveLength(3);
  });

  it('組み込みの AI の定義ファイル: サーバーから取って、<ID>.anchor.json に、読み直せる JSON で保存する', async () => {
    const definition = { key: 'sample', name: 'サンプル', style: '見本', summary: '説明', rating: 1600, language: 'python', source: 'print(1)\n' };
    const t = setup({ respond: () => ({ json: { ok: true, definition } }) });
    expect(await t.handlers.saveAnchorDefinition('sample')).toEqual({ ok: true, value: { path: 'C:\\out\\sample.anchor.json' } });
    expect(t.calls[0]).toMatchObject({ method: 'GET', url: 'https://league.example/api/admin/anchors/sample/definition' });
    expect(JSON.parse(t.saved[0]!.content)).toEqual(definition);
    expect(await t.handlers.saveAnchorDefinition(5 as never)).toMatchObject({ ok: false });
    expect(t.calls).toHaveLength(1);
  });

  it('組み込みの AI: 使う・使わないの真偽の値だけを送る', async () => {
    const t = setup({ respond: () => ({ json: { ok: true } }) });
    await t.handlers.setAnchorsEnabled(false);
    expect(t.calls[0]).toMatchObject({ url: 'https://league.example/api/admin/settings', body: { anchorsEnabled: false } });
    expect(await t.handlers.setAnchorsEnabled('no' as never)).toMatchObject({ ok: false });
    expect(t.calls).toHaveLength(1);
  });

  it('画面から来た値の型を確かめる (サーバーには送らない)', async () => {
    const t = setup();
    expect(await t.handlers.approveReview('7' as never)).toMatchObject({ ok: false });
    expect(await t.handlers.holdReview(0)).toMatchObject({ ok: false });
    expect(await t.handlers.reviewSource(1.5)).toMatchObject({ ok: false });
    expect(await t.handlers.setParticipantExcluded('u1', true, { note: 5 } as never)).toMatchObject({ ok: false });
    expect(await t.handlers.issue('たろう' as never)).toMatchObject({ ok: false });
    expect(await t.handlers.issue([1] as never)).toMatchObject({ ok: false });
    expect(await t.handlers.saveCsv([])).toMatchObject({ ok: false });
    expect(await t.handlers.saveCsv([{ serial: 1, nickname: 5, code: 'x', expiresAt: null }] as never)).toMatchObject({ ok: false });
    expect(t.calls).toHaveLength(0);
  });

  it('saveCsv: BOM つきの CSV を、日付 (日本時間) つきの名前で保存する。取り消したら null', async () => {
    const t = setup();
    const entries = [{ serial: 1, nickname: 'たろう', code: 'AAAAA-BBBBB', expiresAt: Date.UTC(2026, 11, 20, 15, 0) }];
    const r = await t.handlers.saveCsv(entries);
    expect(r).toEqual({ ok: true, value: { path: 'C:\\out\\codes-20261120.csv' } });
    expect(t.saved[0]!.filter).toEqual({ name: 'CSV', extension: 'csv' });
    expect(t.saved[0]!.content.startsWith('﻿nickname,code,expires\r\n')).toBe(true);
    expect(t.saved[0]!.content).toContain('たろう,AAAAA-BBBBB,2026-12-20');

    t.cancel();
    expect(await t.handlers.saveCsv(entries)).toEqual({ ok: true, value: null });
  });

  it('checkNow は、見張りに頼む', async () => {
    const t = setup();
    await t.handlers.checkNow();
    expect(t.checks()).toBe(1);
  });

  it('getPending は、いま分かっている件数を返す (画面が開いたときに取る)', async () => {
    const t = setup();
    expect(await t.handlers.getPending()).toBe(4);
  });
});

describe('完全バックアップ', () => {
  it('saveBackup: サーバーの完全バックアップ (ok を除く) を、JSON で保存する', async () => {
    const t = setup({ respond: () => ({ json: { ok: true, backup: { format: 'league-backup', version: 1, files: {} } } }) });
    const r = await t.handlers.saveBackup();
    expect(r).toMatchObject({ ok: true, value: { path: 'C:\\out\\league-backup-20261120.json' } });
    expect(JSON.parse(t.saved[0]!.content)).toEqual({ format: 'league-backup', version: 1, files: {} });
    expect(t.calls[0]!.url).toBe('https://league.example/api/admin/backup');
  });
});

const FULL = { format: 'league-backup', version: 1, createdAt: 1, includesPairs: false, files: { 'league.json': {}, 'submissions/u1.1.json': {} } };

describe('自動バックアップと復元', () => {
  const respond = (empty: boolean) => (c: Call) => {
    if (c.url.endsWith('/status')) return { json: { ok: true, empty } };
    if (c.url.endsWith('/backup')) return { json: { ok: true, backup: FULL } };
    if (c.url.endsWith('/restore')) return { json: { ok: true, restored: (c.body as { confirm: boolean }).confirm, summary: { createdAt: 1, includesPairs: false, submissions: 1, applications: 0, pairs: 0, hasLeague: true } } };
    return { status: 404, json: { ok: false } };
  };

  it('backupNow: PC のフォルダに残す。同じ中身なら、増やさない', async () => {
    const t = setup({ respond: respond(false) });
    await t.handlers.backupNow();
    await t.handlers.backupNow();
    const status = await t.handlers.backupStatus();
    expect(status.files.map((f) => f.name)).toEqual(['league-backup-20261120-120005.json']);
    expect(status).toMatchObject({ hours: 6, keep: 30, autoRestore: true });
  });

  it('backupNow: サーバーのデータが空なら、取らない (まともなバックアップを押し出さないため)', async () => {
    const t = setup({ respond: respond(true) });
    const r = await t.handlers.backupNow();
    expect(r.ok).toBe(false);
    expect((await t.handlers.backupStatus()).files).toEqual([]);
  });

  it('古い順に、keep 個まで残す', async () => {
    let n = 0;
    const m = new BackupManager({ dir: path.join(dir, 'k'), now: () => Date.UTC(2026, 10, 20, 3, 0, n++) });
    for (let i = 0; i < 4; i++) await m.run(2, async () => ({ ...FULL, files: { ...FULL.files, [`submissions/u${i}.json`]: {} } }));
    expect(m.list().map((f) => f.name)).toEqual(['league-backup-20261120-120003.json', 'league-backup-20261120-120002.json']);
  });

  it('due: 間隔が来たときだけ。0 は自動で取らない', async () => {
    const m = new BackupManager({ dir: path.join(dir, 'd'), now: () => Date.UTC(2026, 10, 20, 3, 0, 0) });
    expect(m.due(6)).toBe(true);
    await m.run(5, async () => FULL);
    expect(m.due(6)).toBe(false);
    expect(m.due(0)).toBe(false);
    expect(clampBackupHours(1000)).toBe(168);
  });

  it('previewRestore: 確認だけ (confirm なし)。restoreBackup: 先にいまの状態をバックアップして、戻す (confirm あり)', async () => {
    const t = setup({ respond: respond(false) });
    await t.handlers.backupNow();
    const name = (await t.handlers.backupStatus()).files[0]!.name;
    const p = await t.handlers.previewRestore(name);
    expect(p).toMatchObject({ ok: true, value: { summary: { submissions: 1 } } });
    expect(t.calls.filter((c) => c.url.endsWith('/restore')).map((c) => (c.body as { confirm: boolean }).confirm)).toEqual([false]);
    const r = await t.handlers.restoreBackup(name);
    expect(r.ok).toBe(true);
    expect(t.calls.filter((c) => c.url.endsWith('/restore')).at(-1)!.body).toMatchObject({ confirm: true, latest: true }); // いちばん新しいもの: スマホを止めない
    expect(t.calls.filter((c) => c.url.endsWith('/restore')).map((c) => (c.body as { confirm: boolean }).confirm)).toEqual([false, true]);
  });

  it('バックアップの名前は、フォルダの外を指せない', async () => {
    const t = setup({ respond: respond(false) });
    expect((await t.handlers.previewRestore('../settings.json')).ok).toBe(false);
  });

  it('autoRestoreIfEmpty: 空のサーバーに、最新の中身のあるバックアップを戻す。空でなければ何もしない', async () => {
    const t = setup({ respond: respond(false) });
    await t.handlers.backupNow();
    const calls: boolean[] = [];
    const fake = (empty: boolean) =>
      ({
        status: async () => ({ empty }),
        restore: async (_b: unknown, confirm: boolean) => void calls.push(confirm),
      }) as never;
    expect(await autoRestoreIfEmpty(fake(false), t.backups)).toBeNull();
    expect(await autoRestoreIfEmpty(fake(true), t.backups)).toBe('league-backup-20261120-120005.json');
    expect(calls).toEqual([true]);
  });

  it('autoRestoreIfEmpty: 戻した直後にまた空なら、続けて戻さない (再起動の繰り返しを防ぐ)。待ち時間が過ぎれば、また戻す', async () => {
    const t = setup({ respond: respond(false) });
    await t.handlers.backupNow();
    let now = Date.UTC(2026, 10, 23, 3, 0, 0);
    const m = new BackupManager({ dir: t.backups.dir, now: () => now });
    const calls: boolean[] = [];
    const empty = { status: async () => ({ empty: true }), restore: async (_b: unknown, c: boolean) => void calls.push(c) } as never;
    expect(await autoRestoreIfEmpty(empty, m)).not.toBeNull();
    await expect(autoRestoreIfEmpty(empty, m)).rejects.toThrow('また空');
    expect(calls).toEqual([true]);
    now += AUTO_RESTORE_COOLDOWN_MS + 1;
    expect(await autoRestoreIfEmpty(empty, m)).not.toBeNull();
    expect(calls).toEqual([true, true]);
  });

  it('hasContent: 参加者・申請・台帳のどれもないバックアップは、戻す価値がない', () => {
    expect(hasContent({ files: { 'league.json': {} } })).toBe(false);
    expect(hasContent({ files: { 'invite-ledger.json': { entries: [{}] } } })).toBe(true);
    expect(hasContent(FULL)).toBe(true);
  });
});

describe('保守プログラム (常設の PC)', () => {
  const NAME = 'league-backup-20261123-120000.json';
  const view = { agentId: 'station-1', lastSeenAt: 1, backups: [], notes: [], lastRestore: null, restoreRequest: null };
  const respond = (c: Call) => {
    if (c.url.endsWith('/agent/restore-request')) return { json: { ok: true, request: { name: (c.body as { name: string }).name, requestedAt: 1 } } };
    if (c.url.endsWith('/agent')) return { json: { ok: true, agent: view } };
    if (c.url.endsWith('/watch') && c.method === 'GET') return { json: { ok: true, watch: null } };
    if (c.url.endsWith('/watch')) return { json: { ok: true, watch: c.body } };
    return { status: 404, json: { ok: false } };
  };

  it('agentView: 保守プログラムの状態を見る', async () => {
    const t = setup({ respond });
    expect(await t.handlers.agentView()).toMatchObject({ ok: true, value: { agentId: 'station-1' } });
  });

  it('requestAgentRestore: バックアップの名前を送って、依頼を出す。名前が文字でなければ、送らない', async () => {
    const t = setup({ respond });
    expect((await t.handlers.requestAgentRestore(NAME)).ok).toBe(true);
    expect(t.calls.find((c) => c.url.endsWith('/agent/restore-request'))?.body).toEqual({ name: NAME });
    const before = t.calls.length;
    expect((await t.handlers.requestAgentRestore(5 as never)).ok).toBe(false);
    expect(t.calls.length).toBe(before);
  });

  it('watchSettings / setWatchSettings: 保守プログラムの設定を、サーバーで見る・決める', async () => {
    const t = setup({ respond });
    expect(await t.handlers.watchSettings()).toEqual({ ok: true, value: null });
    const r = await t.handlers.setWatchSettings({ backupHours: 12, backupKeep: 10, autoRestore: false });
    expect(r).toEqual({ ok: true, value: { backupHours: 12, backupKeep: 10, autoRestore: false } });
    expect((await t.handlers.setWatchSettings(null as never)).ok).toBe(false);
  });
});

describe('スマホの登録', () => {
  const DEVICE = { id: 'a1b2c3d4e5f6', name: 'Android のスマホ', createdAt: 1, lastSeenAt: 2, pushEnabled: true, held: false };
  const respond = (c: Call) => {
    if (c.method === 'POST' && c.url.endsWith('/devices/pair-code')) return { status: 201, json: { ok: true, code: 'AbC-def_123456789xyz', expiresAt: 1_700_000_000_000 } };
    if (c.method === 'GET' && c.url.endsWith('/devices')) return { json: { ok: true, devices: [DEVICE], audit: [{ at: 3, device: DEVICE.id, name: DEVICE.name, action: 'pause', detail: '' }], max: 5 } };
    if (c.method === 'POST' && /\/devices\/[0-9a-f]+\/delete$/.test(c.url)) return { json: { ok: true, devices: [] } };
    if (c.method === 'POST' && /\/devices\/[0-9a-f]+\/resume$/.test(c.url)) return { json: { ok: true, devices: [DEVICE] } };
    return { status: 404, json: { ok: false } };
  };

  it('pairCode: 管理の合言葉で登録コードを出す。スマホで開くアドレス (コードは # の後ろ) を作る', async () => {
    const t = setup({ respond });
    const r = await t.handlers.pairCode();
    expect(r).toEqual({
      ok: true,
      value: { code: 'AbC-def_123456789xyz', expiresAt: 1_700_000_000_000, url: 'https://league.example/manage/#pair=AbC-def_123456789xyz' },
    });
    const call = t.calls.find((c) => c.url.endsWith('/devices/pair-code'))!;
    expect(call.auth).toBe('Bearer tok');
  });

  it('pairCode: 設定がなければ、サーバーに送らない', async () => {
    const t = setup({ configured: false, respond });
    expect((await t.handlers.pairCode()).ok).toBe(false);
    expect(t.calls).toHaveLength(0);
  });

  it('devices: 登録したスマホと、スマホからの操作の記録を見る', async () => {
    const t = setup({ respond });
    expect(await t.handlers.devices()).toEqual({
      ok: true,
      value: { devices: [DEVICE], audit: [{ at: 3, device: DEVICE.id, name: DEVICE.name, action: 'pause', detail: '' }], max: 5 },
    });
  });

  it('deleteDevice: 登録を解除する。ID の形が違うもの (パスをすり替える文字を含む) は、サーバーに送らない', async () => {
    const t = setup({ respond });
    expect(await t.handlers.deleteDevice(DEVICE.id)).toEqual({ ok: true, value: [] });
    expect(t.calls.some((c) => c.url.endsWith(`/devices/${DEVICE.id}/delete`))).toBe(true);
    const before = t.calls.length;
    for (const bad of ['', '../admin/restore', 'XYZ', 'a b', 5 as never, 'a'.repeat(33)]) {
      expect((await t.handlers.deleteDevice(bad)).ok, String(bad)).toBe(false);
    }
    expect(t.calls.length).toBe(before);
  });

  it('resumeDevice: 戻したあとに止めていたスマホを再開する。ID の形が違うものは、サーバーに送らない', async () => {
    const t = setup({ respond });
    expect(await t.handlers.resumeDevice(DEVICE.id)).toEqual({ ok: true, value: [DEVICE] });
    expect(t.calls.some((c) => c.url.endsWith(`/devices/${DEVICE.id}/resume`))).toBe(true);
    const before = t.calls.length;
    for (const bad of ['', '../admin/restore', 'a b']) expect((await t.handlers.resumeDevice(bad)).ok).toBe(false);
    expect(t.calls.length).toBe(before);
  });
});

describe('主催者', () => {
  const ORG = {
    id: 'ab12',
    name: '舞鶴講座',
    createdAt: 1,
    expiresAt: 2,
    state: 'unregistered',
    self: false,
    keepInAdminQueue: false,
    settings: { freeGroups: false, issueCap: 50 },
    groups: [],
    pendingGroups: [],
    activeCount: 0,
    passkeys: 0,
    codeExpiresAt: 3,
    lastLoginAt: null,
    pushCount: 0,
  };
  const list = { organizers: [ORG], audit: [] };
  const respond = (c: Call) => {
    if (c.method === 'GET' && c.url.endsWith('/organizers')) return { json: { ok: true, ...list } };
    if (c.method === 'POST' && c.url.endsWith('/organizers')) return { status: 201, json: { ok: true, code: { organizerId: 'ab12', code: 'AAAAA-BBBBB-CCCCC', expiresAt: 9 }, ...list } };
    if (c.method === 'POST' && c.url.endsWith('/codes/expiry-lock')) return { json: { ok: true, changed: 2 } };
    if (c.method === 'POST') return { json: { ok: true, ...list } };
    return { status: 404, json: { ok: false } };
  };

  it('createOrganizer: 主催者コードを受け取る。余計な値は送らない', async () => {
    const t = setup({ respond });
    const r = await t.handlers.createOrganizer({ name: '舞鶴講座', settings: { issueCap: 30 }, groups: [3], extra: 'x' } as never);
    expect(r).toEqual({ ok: true, value: { ...list, code: { organizerId: 'ab12', code: 'AAAAA-BBBBB-CCCCC', expiresAt: 9 } } });
    expect(t.calls.at(-1)!.body).toEqual({ name: '舞鶴講座', settings: { issueCap: 30 }, groups: [3] });
  });

  it('ID・グループ・操作の形が違うものは、サーバーに送らない', async () => {
    const t = setup({ respond });
    expect((await t.handlers.organizerAction('ab12', 'stop')).ok).toBe(true);
    expect(t.calls.at(-1)!.url).toMatch(/\/organizers\/ab12\/stop$/);
    const before = t.calls.length;
    expect((await t.handlers.organizerAction('../devices', 'stop')).ok).toBe(false);
    expect((await t.handlers.organizerAction('ab12', 'code' as never)).ok).toBe(false);
    expect((await t.handlers.assignOrganizerGroup('ab12', 0)).ok).toBe(false);
    expect((await t.handlers.approveOrganizerGroup('1' as never)).ok).toBe(false);
    expect((await t.handlers.updateOrganizer('ab12', { settings: { issueCap: '5' } } as never)).ok).toBe(false);
    expect((await t.handlers.setGroupExpiryLock(3, 'yes' as never)).ok).toBe(false);
    expect((await t.handlers.setExpiryLock([], true)).ok).toBe(false);
    expect(t.calls.length).toBe(before);
  });

  it('setExpiryLock: 変えた数を返す', async () => {
    const t = setup({ respond });
    expect(await t.handlers.setExpiryLock([1, 2], true)).toEqual({ ok: true, value: 2 });
    expect(t.calls.at(-1)!.body).toEqual({ serials: [1, 2], locked: true });
  });
});
