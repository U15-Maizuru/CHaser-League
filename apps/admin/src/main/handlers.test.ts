import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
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
  let changed = 0;
  let checked = 0;
  const respond: (c: Call) => { status?: number; json: unknown } = over.respond ?? (() => ({ json: { ok: true } }));
  const fakeFetch = (async (url: string, init: RequestInit = {}) => {
    const headers = init.headers as Record<string, string>;
    const call: Call = { method: init.method ?? 'GET', url, auth: headers.Authorization, body: init.body ? JSON.parse(String(init.body)) : undefined };
    calls.push(call);
    const r = respond(call);
    return new Response(JSON.stringify(r.json), { status: r.status ?? 200 });
  }) as typeof fetch;
  const deps: HandlerDeps = {
    store,
    fetch: fakeFetch,
    onSettingsChanged: () => void changed++,
    checkNow: async () => void checked++,
    getPending: () => 4,
  };
  const handlers: Handlers = createHandlers(deps);
  return { handlers, store, calls, changes: () => changed, checks: () => checked };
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
    const t = setup({ respond: () => ({ json: { ok: true, diskBytes: 5, pendingCount: 2, issuedCount: 7, applyOpen: true } }) });
    const r = await t.handlers.testConnection({ serverUrl: 'https://other.example', token: 'new' });
    expect(r).toMatchObject({ ok: true, value: { pendingCount: 2, issuedCount: 7 } });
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
    const t = setup({ respond: () => ({ json: { ok: true, pendingCount: 3 } }) });
    expect(await t.handlers.status()).toEqual({ ok: true, value: { pendingCount: 3 } });
    expect(t.calls[0]).toMatchObject({ method: 'GET', url: 'https://league.example/api/admin/status', auth: 'Bearer tok' });
  });

  it('サーバーのエラーは、状態コードつきで返す (例外にしない)', async () => {
    const t = setup({ respond: () => ({ status: 401, json: { ok: false } }) });
    expect(await t.handlers.status()).toMatchObject({ ok: false, status: 401, error: expect.stringContaining('合言葉が違います') });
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
