// 画面から頼まれる操作の中身。Electron に依存しない (ファイルの保存・タイマーは、受け取った部品を使う) ので、テストできる。
// 本サーバーとの通信は、@league/invite の AdminClient (CLI の `invite remote` と同じもの) を使う。

import { AdminClient, AdminError, type AdminStatus } from '@league/invite/client';
import type { Handlers, Result } from '../shared/ipc.js';
import { SettingsStore, normalizeServerUrl } from './settings.js';

export interface HandlerDeps {
  store: SettingsStore;
  /** 設定が変わったとき (確認の間隔・通知・つなぎ先が変わる) */
  onSettingsChanged: () => void;
  /** 今すぐ確認する */
  checkNow: () => Promise<void>;
  /** いま分かっている確認待ちの件数 */
  getPending: () => number | null;
  /** テスト用: AdminClient の差し替え (fetch を渡す) */
  fetch?: typeof fetch;
}

function failure(e: unknown): { ok: false; error: string; status?: number } {
  if (e instanceof AdminError) return { ok: false, error: e.message, ...(e.status ? { status: e.status } : {}) };
  return { ok: false, error: e instanceof Error ? e.message : String(e) };
}

/** 画面から来た値は、型を信用せずに確かめる */
export function str(v: unknown, name: string): string {
  if (typeof v !== 'string') throw new Error(`${name} が正しくありません`);
  return v;
}

export function optStr(v: unknown, name: string): string | undefined {
  return v === undefined || v === null ? undefined : str(v, name);
}

export function createHandlers(deps: HandlerDeps): Handlers {
  const { store } = deps;

  const clientFor = (baseUrl: string, token: string): AdminClient =>
    new AdminClient({ baseUrl, token, ...(deps.fetch ? { fetch: deps.fetch } : {}) });

  /** 保存済みの設定でつなぐ。設定がなければ、画面が設定へ誘導できるメッセージで止める */
  const client = (): AdminClient => {
    if (!store.configured) throw new Error('サーバーの URL と合言葉を、「サーバー」の「接続」の設定に入れてください');
    return clientFor(store.url, store.secret!);
  };

  const wrap = async <T>(fn: () => Promise<T>): Promise<Result<T>> => {
    try {
      return { ok: true, value: await fn() };
    } catch (e) {
      return failure(e);
    }
  };

  return {
    async getSettings() {
      return store.view();
    },

    saveSettings: (input) =>
      wrap(async () => {
        if (!input || typeof input !== 'object') throw new Error('設定が正しくありません');
        store.update({
          serverUrl: str(input.serverUrl, 'サーバーの URL'),
          ...(input.token !== undefined ? { token: str(input.token, '合言葉') } : {}),
          pollMinutes: Number(input.pollMinutes),
          notify: input.notify === true,
        });
        deps.onSettingsChanged();
        return store.view();
      }),

    testConnection: (input) =>
      wrap<AdminStatus>(async () => {
        const url = normalizeServerUrl(input?.serverUrl);
        const token = optStr(input?.token, '合言葉')?.trim() || store.secret;
        if (!token) throw new Error('管理 API の合言葉を入れてください');
        return await clientFor(url, token).status();
      }),

    status: () => wrap(() => client().status()),

    checkNow: () => deps.checkNow(),

    async getPending() {
      return deps.getPending();
    },
  };
}
