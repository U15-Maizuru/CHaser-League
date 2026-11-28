// 設定の保存。サーバーの URL・確認の間隔・通知の有無は JSON で、合言葉は暗号化して同じファイルに保存する。
// Electron に依存しない (暗号化は TokenCrypto で受け取る) ので、テストできる。

import fs from 'node:fs';
import path from 'node:path';
import type { BackupSettingsInput, SettingsInput, SettingsView } from '../shared/ipc.js';
import { BACKUP_HOURS_DEFAULT, BACKUP_KEEP_DEFAULT, clampBackupHours, clampBackupKeep } from '@league/ops';

/** 合言葉の暗号化 (本番は、Electron の safeStorage = OS の機能) */
export interface TokenCrypto {
  available(): boolean;
  encrypt(plain: string): Buffer;
  decrypt(data: Buffer): string;
}

export const DEFAULT_POLL_MINUTES = 1;
export const MIN_POLL_MINUTES = 1;
export const MAX_POLL_MINUTES = 60;

interface Stored {
  version: 1;
  serverUrl: string;
  pollMinutes: number;
  notify: boolean;
  backupHours?: number;
  backupKeep?: number;
  autoRestore?: boolean;
  /** 暗号化した合言葉 (base64) */
  tokenEnc?: string;
}

/** 手元の確認用 (localhost) だけ、http を許す。それ以外は https のみ (合言葉が、そのまま流れないように) */
const LOCAL_HOSTS = new Set(['localhost', '127.0.0.1', '[::1]']);

/** サーバーの URL を確かめて、正規の形 (末尾の / なし) にする。不正なら Error */
export function normalizeServerUrl(input: unknown): string {
  if (typeof input !== 'string') throw new Error('サーバーの URL を入れてください');
  const text = input.trim().replace(/\/+$/, '');
  let url: URL;
  try {
    url = new URL(text);
  } catch {
    throw new Error('サーバーの URL の形が正しくありません (例 https://example.onrender.com)');
  }
  if (url.protocol !== 'https:' && !(url.protocol === 'http:' && LOCAL_HOSTS.has(url.hostname))) {
    throw new Error('サーバーの URL は https:// で始めてください (合言葉を守るため。手元の確認 (localhost) だけ http:// が使えます)');
  }
  if (url.username || url.password) throw new Error('URL にユーザー名・パスワードは入れないでください');
  // 末尾の / は、パスがないときだけ除く。パス (/prefix) がある URL は、そのまま使う
  return url.origin + (url.pathname === '/' ? '' : url.pathname.replace(/\/+$/, ''));
}

export function clampPollMinutes(v: unknown): number {
  const n = typeof v === 'number' ? Math.round(v) : Number.NaN;
  if (!Number.isFinite(n)) return DEFAULT_POLL_MINUTES;
  return Math.min(Math.max(n, MIN_POLL_MINUTES), MAX_POLL_MINUTES);
}

export class SettingsStore {
  private serverUrl = '';
  private token: string | null = null;
  private pollMinutes = DEFAULT_POLL_MINUTES;
  private notify = true;
  private backupHours = BACKUP_HOURS_DEFAULT;
  private backupKeep = BACKUP_KEEP_DEFAULT;
  private autoRestore = true;

  private readonly file: string;
  private readonly crypto: TokenCrypto;

  constructor(options: { file: string; crypto: TokenCrypto }) {
    this.file = options.file;
    this.crypto = options.crypto;
  }

  /** ファイルから読む。ないとき・壊れているとき・合言葉を復号できないときは、その項目だけ空のまま */
  load(): void {
    let stored: Partial<Stored> = {};
    try {
      stored = JSON.parse(fs.readFileSync(this.file, 'utf8')) as Partial<Stored>;
    } catch {
      return;
    }
    if (typeof stored.serverUrl === 'string') this.serverUrl = stored.serverUrl;
    this.pollMinutes = clampPollMinutes(stored.pollMinutes);
    if (typeof stored.notify === 'boolean') this.notify = stored.notify;
    if (stored.backupHours !== undefined) this.backupHours = clampBackupHours(stored.backupHours);
    if (stored.backupKeep !== undefined) this.backupKeep = clampBackupKeep(stored.backupKeep);
    if (typeof stored.autoRestore === 'boolean') this.autoRestore = stored.autoRestore;
    if (typeof stored.tokenEnc === 'string' && this.crypto.available()) {
      try {
        this.token = this.crypto.decrypt(Buffer.from(stored.tokenEnc, 'base64'));
      } catch {
        this.token = null; // 別のユーザー・別の PC で作ったファイルなど。入れ直してもらう
      }
    }
  }

  view(): SettingsView {
    return {
      serverUrl: this.serverUrl,
      hasToken: this.token !== null,
      tokenPersisted: this.crypto.available(),
      pollMinutes: this.pollMinutes,
      notify: this.notify,
    };
  }

  get url(): string {
    return this.serverUrl;
  }

  get secret(): string | null {
    return this.token;
  }

  /** 設定がそろっているか (サーバーの URL と合言葉) */
  get configured(): boolean {
    return this.serverUrl !== '' && this.token !== null;
  }

  get poll(): { minutes: number; notify: boolean } {
    return { minutes: this.pollMinutes, notify: this.notify };
  }

  /** 自動バックアップの設定 */
  get backup(): BackupSettingsInput {
    return { hours: this.backupHours, keep: this.backupKeep, autoRestore: this.autoRestore };
  }

  updateBackup(input: BackupSettingsInput): void {
    this.backupHours = clampBackupHours(input.hours);
    this.backupKeep = clampBackupKeep(input.keep);
    this.autoRestore = input.autoRestore === true;
    this.persist();
  }

  /** 検査して、保存する。不正な入力のときは Error を投げて、何も変えない */
  update(input: SettingsInput): void {
    const serverUrl = normalizeServerUrl(input.serverUrl);
    const token = input.token === undefined || input.token.trim() === '' ? this.token : input.token.trim();
    if (token === null) throw new Error('管理 API の合言葉を入れてください');
    this.serverUrl = serverUrl;
    this.token = token;
    this.pollMinutes = clampPollMinutes(input.pollMinutes);
    this.notify = input.notify === true;
    this.persist();
  }

  private persist(): void {
    const stored: Stored = { version: 1, serverUrl: this.serverUrl, pollMinutes: this.pollMinutes, notify: this.notify, backupHours: this.backupHours, backupKeep: this.backupKeep, autoRestore: this.autoRestore };
    // 暗号化できないときは、合言葉をディスクに書かない (アプリを閉じると忘れる)
    if (this.token !== null && this.crypto.available()) stored.tokenEnc = this.crypto.encrypt(this.token).toString('base64');
    fs.mkdirSync(path.dirname(this.file), { recursive: true });
    const tmp = `${this.file}.tmp-${process.pid}`;
    fs.writeFileSync(tmp, JSON.stringify(stored, null, 2) + '\n', 'utf8');
    fs.renameSync(tmp, this.file);
  }
}
