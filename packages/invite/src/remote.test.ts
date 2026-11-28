import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { runRemote, type RemoteContext } from './remote.ts';

let dir: string;
beforeEach(() => void (dir = fs.mkdtempSync(path.join(os.tmpdir(), 'invite-remote-'))));
afterEach(() => fs.rmSync(dir, { recursive: true, force: true }));

interface Call {
  method: string;
  url: string;
  auth: string | undefined;
  body: unknown;
}

/** 管理 API のふりをする fetch。respond で、返す JSON と状態を決める */
function harness(respond: (c: Call) => { status?: number; json: unknown }, env: Record<string, string | undefined> = {}) {
  const calls: Call[] = [];
  let out = '';
  let err = '';
  const fakeFetch = (async (url: string, init: RequestInit = {}) => {
    const headers = init.headers as Record<string, string>;
    const call: Call = { method: init.method ?? 'GET', url, auth: headers.Authorization, body: init.body ? JSON.parse(String(init.body)) : undefined };
    calls.push(call);
    const r = respond(call);
    return new Response(JSON.stringify(r.json), { status: r.status ?? 200 });
  }) as typeof fetch;
  const ctx: RemoteContext = {
    out: (t) => (out += t),
    err: (t) => (err += t),
    env: { LEAGUE_URL: 'https://league.example/', LEAGUE_ADMIN_TOKEN: 'tok', ...env },
    now: 0,
    fetch: fakeFetch,
  };
  return { ctx, calls, text: () => ({ out, err }) };
}

describe('remote', () => {
  it('issue: ニックネームの一覧を送り、コードを表と CSV (BOM つき) に出す。警告も出す', async () => {
    const names = path.join(dir, 'names.txt');
    fs.writeFileSync(names, 'たろう\r\n\r\n山田太郎\n');
    const h = harness(() => ({
      status: 201,
      json: {
        ok: true,
        entries: [
          { serial: 11, nickname: 'たろう', code: 'AAAAA-BBBBB', expiresAt: Date.UTC(2026, 11, 20, 15, 0) }, // 日本時間 12/21 0:00 = その前日の終わり
          { serial: 12, nickname: '山田太郎', code: 'CCCCC-DDDDD', expiresAt: null },
        ],
        warnings: [{ index: 2, nickname: '山田太郎', message: '本名かもしれません' }],
      },
    }));
    const csv = path.join(dir, 'codes.csv');
    expect(await runRemote(['issue', '--labels', names, '--days', '14', '--group', '講習会A', '--out', csv], h.ctx)).toBe(0);
    expect(h.calls[0]).toMatchObject({ method: 'POST', url: 'https://league.example/api/admin/issue', auth: 'Bearer tok' });
    expect(h.calls[0]!.body).toEqual({ labels: ['たろう', '山田太郎'], groupName: '講習会A', days: 14 }); // 空行は除く
    const { out, err } = h.text();
    expect(out).toContain('AAAAA-BBBBB');
    expect(out).toContain('2026-12-20');
    expect(out).toContain('期限なし');
    expect(err).toContain('警告 2 人目「山田太郎」');
    const text = fs.readFileSync(csv, 'utf8');
    expect(text.startsWith('﻿nickname,code,expires')).toBe(true);
    expect(text).toContain('たろう,AAAAA-BBBBB,2026-12-20');
  });

  it('issue: --no-expiry を送る。--group を省くと、グループを送らない (公開申請のグループ)。--labels がない・空・数が不正なときは、サーバーに送らず止まる', async () => {
    const names = path.join(dir, 'names.txt');
    fs.writeFileSync(names, 'たろう\n');
    const h = harness(() => ({ status: 201, json: { ok: true, entries: [], warnings: [] } }));
    await runRemote(['issue', '--labels', names, '--group', '講習会A', '--no-expiry'], h.ctx);
    expect(h.calls[0]!.body).toEqual({ labels: ['たろう'], groupName: '講習会A', noExpiry: true });
    await runRemote(['issue', '--labels', names], h.ctx);
    expect(h.calls[1]!.body).toEqual({ labels: ['たろう'] });

    const h2 = harness(() => ({ json: {} }));
    expect(await runRemote(['issue', '--group', '講習会A'], h2.ctx)).toBe(1);
    expect(h2.text().err).toContain('--labels');
    const empty = path.join(dir, 'empty.txt');
    fs.writeFileSync(empty, '\n\n');
    expect(await runRemote(['issue', '--labels', empty, '--group', '講習会A'], h2.ctx)).toBe(1);
    expect(await runRemote(['issue', '--labels', names, '--group', '講習会A', '--days', 'x'], h2.ctx)).toBe(1);
    expect(h2.calls).toHaveLength(0);
  });

  it('issue: サーバーが検査で断ったとき、その理由 (行ごと) をそのまま出す。CSV は作らない', async () => {
    const names = path.join(dir, 'names.txt');
    fs.writeFileSync(names, 'うざい\n');
    const h = harness(() => ({ status: 400, json: { ok: false, error: 'ニックネームに問題があります\n  1 人目「うざい」: そのニックネームは使えません' } }));
    const csv = path.join(dir, 'codes.csv');
    expect(await runRemote(['issue', '--labels', names, '--group', '講習会A', '--out', csv], h.ctx)).toBe(1);
    expect(h.text().err).toContain('1 人目「うざい」');
    expect(fs.existsSync(csv)).toBe(false);
  });

  it('list: 発行したコードを表にする (コードそのものは出ない)', async () => {
    const h = harness(() => ({
      json: {
        ok: true,
        issued: [
          { serial: 12, nickname: 'はな', group: 1, groupName: '講習会A', issuedAt: Date.UTC(2026, 10, 18, 3, 0), expiresAt: null, revokedAt: 1, status: 'revoked' },
          { serial: 11, nickname: 'たろう', group: 1, groupName: '講習会A', issuedAt: Date.UTC(2026, 10, 18, 3, 0), expiresAt: Date.UTC(2026, 11, 20, 15, 0), status: 'active' },
        ],
      },
    }));
    expect(await runRemote(['list'], h.ctx)).toBe(0);
    expect(h.calls[0]).toMatchObject({ method: 'GET', url: 'https://league.example/api/admin/issued' });
    const { out } = h.text();
    for (const s of ['12', 'はな', '講習会A', '2026-11-18 12:00', '期限なし', '失効', 'たろう', '2026-12-20', '有効']) expect(out).toContain(s);

    const none = harness(() => ({ json: { ok: true, issued: [] } }));
    await runRemote(['list'], none.ctx);
    expect(none.text().out).toContain('ありません');
  });

  it('revoke: 通し番号を数値で送る', async () => {
    const h = harness(() => ({ json: { ok: true } }));
    expect(await runRemote(['revoke', '--serial', '77'], h.ctx)).toBe(0);
    expect(h.calls[0]!.body).toEqual({ serial: 77 });
    expect(await runRemote(['revoke', '--serial', 'x'], h.ctx)).toBe(1);
    expect(await runRemote(['revoke'], h.ctx)).toBe(1);
    expect(h.calls).toHaveLength(1);
  });

  it('pending / applications: 申請を表にする (警告と却下の理由も)。--state を確かめる', async () => {
    const h = harness(() => ({
      json: {
        ok: true,
        applications: [
          { id: 'ABCD2345', nickname: 'やまだたろう', state: 'pending', createdAt: Date.UTC(2026, 10, 18, 3, 0), warnings: ['name-like'] },
          { id: 'EFGH6789', nickname: 'ほし', state: 'rejected', createdAt: 0, reason: 'ほかの人と紛らわしい', warnings: [] },
        ],
      },
    }));
    expect(await runRemote(['pending'], h.ctx)).toBe(0);
    expect(h.calls[0]).toMatchObject({ method: 'GET', url: 'https://league.example/api/admin/applications?state=pending' });
    const { out } = h.text();
    for (const s of ['ABCD2345', 'やまだたろう', '確認待ち', '2026-11-18 12:00', '警告:', '却下', '理由: ほかの人と紛らわしい']) expect(out).toContain(s);

    await runRemote(['applications'], h.ctx);
    expect(h.calls[1]!.url).toContain('state=all');
    expect(await runRemote(['applications', '--state', 'x'], h.ctx)).toBe(1);
    expect(h.calls).toHaveLength(2);

    const none = harness(() => ({ json: { ok: true, applications: [] } }));
    await runRemote(['pending'], none.ctx);
    expect(none.text().out).toContain('ありません');
  });

  it('approve / reject: ID を URL に入れ、直したニックネーム・理由を送る。--id がなければ送らない', async () => {
    const h = harness((c) => ({ json: { ok: true, application: { id: 'ABCD2345', nickname: 'ほし', state: c.url.endsWith('/approve') ? 'approved' : 'rejected', createdAt: 0, serial: 77, warnings: [] } } }));
    expect(await runRemote(['approve', '--id', 'ABCD2345', '--nickname', 'ほし'], h.ctx)).toBe(0);
    expect(h.calls[0]).toMatchObject({ method: 'POST', url: 'https://league.example/api/admin/applications/ABCD2345/approve', body: { nickname: 'ほし' } });
    expect(h.text().out).toContain('通し番号 77');
    await runRemote(['approve', '--id', 'ABCD2345'], h.ctx);
    expect(h.calls[1]!.body).toEqual({});
    expect(await runRemote(['reject', '--id', 'ABCD2345', '--reason', '紛らわしい'], h.ctx)).toBe(0);
    expect(h.calls[2]).toMatchObject({ url: 'https://league.example/api/admin/applications/ABCD2345/reject', body: { reason: '紛らわしい' } });
    expect(await runRemote(['approve'], h.ctx)).toBe(1);
    expect(h.text().err).toContain('--id');
    expect(h.calls).toHaveLength(3);
  });

  it('合言葉・URL がないとき、合言葉が違うとき、サーバーのエラーは、分かる言葉で止まる', async () => {
    const noToken = harness(() => ({ json: {} }), { LEAGUE_ADMIN_TOKEN: undefined });
    expect(await runRemote(['list'], noToken.ctx)).toBe(1);
    expect(noToken.text().err).toContain('合言葉がありません');
    expect(noToken.calls).toHaveLength(0);

    const noUrl = harness(() => ({ json: {} }), { LEAGUE_URL: undefined });
    expect(await runRemote(['list'], noUrl.ctx)).toBe(1);
    expect(noUrl.text().err).toContain('URL');

    const wrong = harness(() => ({ status: 401, json: { ok: false } }));
    expect(await runRemote(['list'], wrong.ctx)).toBe(1);
    expect(wrong.text().err).toContain('合言葉が違います');

    const server = harness(() => ({ status: 409, json: { ok: false, error: 'すでに失効しています' } }));
    expect(await runRemote(['revoke', '--serial', '5'], server.ctx)).toBe(1);
    expect(server.text().err).toContain('すでに失効しています');
  });

  it('合言葉は --token-file からも読める。知らないコマンドは止まる', async () => {
    const f = path.join(dir, 'token.txt');
    fs.writeFileSync(f, 'from-file\n');
    const h = harness(() => ({ json: { ok: true, issued: [] } }), { LEAGUE_ADMIN_TOKEN: undefined });
    await runRemote(['list', '--token-file', f], h.ctx);
    expect(h.calls[0]!.auth).toBe('Bearer from-file');
    expect(await runRemote(['bogus', '--token-file', f], h.ctx)).toBe(1);
    expect(h.text().err).toContain('知らないコマンド');
  });
});
