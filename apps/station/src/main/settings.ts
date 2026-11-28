// 設定の保存。URL とスイッチは JSON で、2 つの合言葉は暗号化して、同じファイルに保存する。
// Electron に依存しない (暗号化は TokenCrypto で受け取る) ので、テストできる。

import fs from 'node:fs';
import path from 'node:path';
import type { SettingsInput, SettingsView } from '../shared/ipc.js';

/** 合言葉の暗号化 (本番は、Electron の safeStorage = OS の機能。Windows では、ログインしている利用者だけが戻せる) */
export interface TokenCrypto {
  available(): boolean;
  encrypt(plain: string): Buffer;
  decrypt(data: Buffer): string;
}

interface Stored {
  version: 1;
  serverUrl: string;
  watcherEnabled: boolean;
  runnerEnabled: boolean;
  autoStart: boolean;
  adminTokenEnc?: string;
  runnerTokenEnc?: string;
  /** Bot のイメージを作った、アプリの版 (版が変わったら、作り直す) */
  imagesVersion?: string;
}

const LOCAL_HOSTS = new Set(['localhost', '127.0.0.1', '[::1]']);

/** サーバーの URL を確かめて、正規の形 (末尾の / なし) にする。不正なら Error。合言葉を送るので、https だけ (localhost を除く) */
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
    throw new Error('サーバーの URL は https:// で始めてください (合言葉を守るため)');
  }
  if (url.username || url.password) throw new Error('URL にユーザー名・パスワードは入れないでください');
  return url.origin + (url.pathname === '/' ? '' : url.pathname.replace(/\/+$/, ''));
}

export class SettingsStore {
  private data: Stored = { version: 1, serverUrl: '', watcherEnabled: true, runnerEnabled: true, autoStart: true };

  constructor(
    private readonly file: string,
    private readonly crypto: TokenCrypto,
  ) {
    try {
      const parsed = JSON.parse(fs.readFileSync(file, 'utf8')) as Partial<Stored>;
      this.data = {
        version: 1,
        serverUrl: typeof parsed.serverUrl === 'string' ? parsed.serverUrl : '',
        watcherEnabled: parsed.watcherEnabled !== false,
        runnerEnabled: parsed.runnerEnabled !== false,
        autoStart: parsed.autoStart !== false,
        adminTokenEnc: typeof parsed.adminTokenEnc === 'string' ? parsed.adminTokenEnc : undefined,
        runnerTokenEnc: typeof parsed.runnerTokenEnc === 'string' ? parsed.runnerTokenEnc : undefined,
        imagesVersion: typeof parsed.imagesVersion === 'string' ? parsed.imagesVersion : undefined,
      };
    } catch {
      // まだ保存していない (または読めない) ときは、既定のまま
    }
  }

  view(): SettingsView {
    return {
      serverUrl: this.data.serverUrl,
      watcherEnabled: this.data.watcherEnabled,
      runnerEnabled: this.data.runnerEnabled,
      autoStart: this.data.autoStart,
      hasAdminToken: this.adminToken() !== '',
      hasRunnerToken: this.runnerToken() !== '',
      canStoreTokens: this.crypto.available(),
    };
  }

  private decrypt(enc: string | undefined): string {
    if (!enc || !this.crypto.available()) return '';
    try {
      return this.crypto.decrypt(Buffer.from(enc, 'base64'));
    } catch {
      return ''; // 別の利用者・別の PC に写された、など。入れ直してもらう
    }
  }

  adminToken(): string {
    return this.decrypt(this.data.adminTokenEnc);
  }

  runnerToken(): string {
    return this.decrypt(this.data.runnerTokenEnc);
  }

  imagesVersion(): string | undefined {
    return this.data.imagesVersion;
  }

  setImagesVersion(version: string | undefined): void {
    this.data.imagesVersion = version;
    this.write();
  }

  /** 検査して保存する。不正なら Error (何も保存しない) */
  save(input: SettingsInput): void {
    const serverUrl = normalizeServerUrl(input.serverUrl);
    const admin = input.adminToken?.trim() ?? '';
    const runner = input.runnerToken?.trim() ?? '';
    if ((admin || runner) && !this.crypto.available()) {
      throw new Error('この PC では、合言葉を暗号化して保存できません (Windows のログイン状態を確かめてください)');
    }
    if (admin && runner && admin === runner) {
      throw new Error('2 つの合言葉は、別の値にしてください (片方が漏れても、もう片方の権限が渡らないように)');
    }
    const adminEnc = admin ? this.crypto.encrypt(admin).toString('base64') : this.data.adminTokenEnc;
    const runnerEnc = runner ? this.crypto.encrypt(runner).toString('base64') : this.data.runnerTokenEnc;
    if (input.watcherEnabled && !adminEnc) throw new Error('保守プログラムを動かすには、管理 API の合言葉が要ります');
    if (input.runnerEnabled && !runnerEnc) throw new Error('実行プログラムを動かすには、実行プログラムの合言葉が要ります');
    this.data = {
      ...this.data,
      serverUrl,
      watcherEnabled: input.watcherEnabled,
      runnerEnabled: input.runnerEnabled,
      autoStart: input.autoStart,
      adminTokenEnc: adminEnc,
      runnerTokenEnc: runnerEnc,
    };
    this.write();
  }

  private write(): void {
    fs.mkdirSync(path.dirname(this.file), { recursive: true });
    // 書きかけのファイルが残らないように、いったん別名に書いてから、置き換える
    const tmp = `${this.file}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(this.data, null, 2), { mode: 0o600 });
    fs.renameSync(tmp, this.file);
  }
}
