// 画面から頼まれる操作の中身。Electron に依存しない (ファイルの保存・タイマーは、受け取った部品を使う) ので、テストできる。
// 本サーバーとの通信は、@league/invite の AdminClient (CLI の `invite remote` と同じもの) を使う。

import { AdminClient, AdminError, entriesToCsv, type AdminStatus } from '@league/invite/client';
import type { Handlers, Result, SavedFile } from '../shared/ipc.js';
import { SettingsStore, normalizeServerUrl } from './settings.js';

export interface HandlerDeps {
  store: SettingsStore;
  /** ファイルを保存する。保存の画面で取り消したら null */
  saveFile: (options: { defaultName: string; content: string; filter: { name: string; extension: string } }) => Promise<SavedFile>;
  /** 設定が変わったとき (確認の間隔・通知・つなぎ先が変わる) */
  onSettingsChanged: () => void;
  /** 今すぐ確認する */
  checkNow: () => Promise<void>;
  /** いま分かっている確認待ちの件数 */
  getPending: () => number | null;
  /** テスト用: AdminClient の差し替え (fetch を渡す) */
  fetch?: typeof fetch;
  /** テスト用: 今の時刻 */
  now?: () => number;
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

/** ファイル名に付ける日付 (日本時間の YYYYMMDD) */
function stamp(now: number): string {
  return new Date(now + 9 * 3_600_000).toISOString().slice(0, 10).replace(/-/g, '');
}

export function createHandlers(deps: HandlerDeps): Handlers {
  const { store } = deps;
  const now = deps.now ?? Date.now;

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

    applications: (state) =>
      wrap(async () => {
        if (state !== 'pending' && state !== 'approved' && state !== 'rejected' && state !== 'all') throw new Error('状態の指定が正しくありません');
        return await client().applications(state);
      }),

    approve: (id, nickname) => wrap(() => client().approve(str(id, 'ID'), optStr(nickname, 'ニックネーム'))),

    reject: (id, reason) => wrap(() => client().reject(str(id, 'ID'), optStr(reason, '理由'))),

    issue: (labels, options) =>
      wrap(async () => {
        if (!Array.isArray(labels) || labels.some((l) => typeof l !== 'string')) throw new Error('ニックネームの一覧が正しくありません');
        const o = options ?? {};
        return await client().issue(labels, {
          ...(o.noExpiry ? { noExpiry: true } : {}),
          ...(typeof o.days === 'number' ? { days: o.days } : {}),
          ...(typeof o.group === 'number' ? { group: o.group } : {}),
          ...(typeof o.groupName === 'string' ? { groupName: o.groupName } : {}),
        });
      }),

    groups: () => wrap(() => client().groups()),

    createGroup: (name, validityDays) =>
      wrap(async () => {
        if (typeof name !== 'string') throw new Error('グループの名前が正しくありません');
        if (validityDays !== undefined && validityDays !== null && (typeof validityDays !== 'number' || !Number.isInteger(validityDays))) throw new Error('有効日数は、整数か、期限なしにしてください');
        return await client().createGroup(name, validityDays);
      }),

    updateGroup: (id, changes) =>
      wrap(async () => {
        if (typeof id !== 'number' || !Number.isInteger(id)) throw new Error('グループが正しくありません');
        const c = changes ?? {};
        if (c.name !== undefined && typeof c.name !== 'string') throw new Error('グループの名前が正しくありません');
        if (c.validityDays !== undefined && c.validityDays !== null && (typeof c.validityDays !== 'number' || !Number.isInteger(c.validityDays))) throw new Error('有効日数は、整数か、期限なしにしてください');
        return await client().updateGroup(id, { ...(c.name !== undefined ? { name: c.name } : {}), ...(c.validityDays !== undefined ? { validityDays: c.validityDays } : {}) });
      }),

    deleteGroup: (id) =>
      wrap(async () => {
        if (typeof id !== 'number' || !Number.isInteger(id)) throw new Error('グループが正しくありません');
        return await client().deleteGroup(id);
      }),

    saveCsv: (entries) =>
      wrap(async () => {
        if (!Array.isArray(entries) || entries.length === 0) throw new Error('保存するコードがありません');
        const rows = entries.map((e) => ({
          serial: Number(e.serial),
          nickname: str(e.nickname, 'ニックネーム'),
          code: str(e.code, 'コード'),
          expiresAt: e.expiresAt === null ? null : Number(e.expiresAt),
        }));
        return await deps.saveFile({
          defaultName: `codes-${stamp(now())}.csv`,
          content: entriesToCsv(rows),
          filter: { name: 'CSV', extension: 'csv' },
        });
      }),

    checkNow: () => deps.checkNow(),

    async getPending() {
      return deps.getPending();
    },
  };
}
