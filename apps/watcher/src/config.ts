// 保守プログラムの設定 (環境変数)。

import os from 'node:os';
import path from 'node:path';

export interface WatcherConfig {
  serviceUrl: string;
  adminToken: string;
  /** バックアップなどを置くフォルダ (サーバーごとに分ける) */
  dataDir: string;
  intervalMs: number;
  /** 管理アプリに出す名前 (省略時は、マシンの名前) */
  agentId: string | null;
}

export class ConfigError extends Error {}

/** サーバーの URL から、フォルダ名にできる文字列 (別のサーバーのバックアップを、取り違えて戻さないため) */
export function hostFolder(url: string): string {
  return url.replace(/^https?:\/\//, '').replace(/[^A-Za-z0-9.-]+/g, '_').slice(0, 80) || 'unconfigured';
}

export function loadConfig(env: NodeJS.ProcessEnv = process.env, baseDir = process.cwd()): WatcherConfig {
  const serviceUrl = env.LEAGUE_SERVICE_URL?.replace(/\/+$/, '');
  const adminToken = env.LEAGUE_ADMIN_TOKEN;
  if (!serviceUrl || !adminToken) throw new ConfigError('LEAGUE_SERVICE_URL と LEAGUE_ADMIN_TOKEN を設定してください');
  if (!serviceUrl.startsWith('https://') && !/^http:\/\/(localhost|127\.0\.0\.1)(:|\/|$)/.test(serviceUrl)) {
    throw new ConfigError('合言葉を送るので、LEAGUE_SERVICE_URL は https にしてください (localhost を除く)');
  }
  const seconds = env.WATCHER_INTERVAL_SECONDS === undefined ? 60 : Number(env.WATCHER_INTERVAL_SECONDS);
  if (!Number.isFinite(seconds) || seconds < 10 || seconds > 3600) throw new ConfigError('WATCHER_INTERVAL_SECONDS は、10〜3600 にしてください');
  const root = env.WATCHER_DATA_DIR ? path.resolve(baseDir, env.WATCHER_DATA_DIR) : path.join(baseDir, 'data');
  return { serviceUrl, adminToken, dataDir: path.join(root, hostFolder(serviceUrl)), intervalMs: Math.round(seconds * 1000), agentId: env.WATCHER_ID?.slice(0, 64) || null };
}

export const defaultAgentId = (): string => os.hostname();
