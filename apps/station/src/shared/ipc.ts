// メインと画面のあいだでやり取りするものの形。

import type { Summary } from './summary.js';

export type ServiceName = 'watcher' | 'runner';
export type ServiceState = 'stopped' | 'starting' | 'running' | 'waiting' | 'error';

export interface ServiceStatus {
  state: ServiceState;
  /** 画面に出す説明 (「Docker が動いていません。30 秒後にもう一度試します」など) */
  message: string;
}

export interface SettingsView {
  serverUrl: string;
  watcherEnabled: boolean;
  runnerEnabled: boolean;
  /** ログインしたとき、自動で起動する */
  autoStart: boolean;
  /** 合言葉は、画面へは返さない。入っているかだけ */
  hasAdminToken: boolean;
  hasRunnerToken: boolean;
  /** 合言葉を保存できるか (OS の暗号化が使えるか) */
  canStoreTokens: boolean;
}

export interface SettingsInput {
  serverUrl: string;
  watcherEnabled: boolean;
  runnerEnabled: boolean;
  autoStart: boolean;
  /** 空・未指定なら、いまの合言葉を残す */
  adminToken?: string;
  runnerToken?: string;
}

export interface StationState {
  /** 画面のいちばん上に出す、いまの状態 (試合をしているか・PC を切ってもよいか) */
  summary: Summary;
  settings: SettingsView;
  watcher: ServiceStatus;
  runner: ServiceStatus;
  /** Bot のイメージの状態 */
  images: ServiceStatus;
  version: string;
}

export interface LogLine {
  at: number;
  source: ServiceName | 'images' | 'station';
  text: string;
}

export const METHODS = ['state', 'save', 'logs', 'rebuildImages', 'openDataFolder'] as const;
export type Method = (typeof METHODS)[number];
export const EVENT_STATE = 'station:state';
export const EVENT_LOG = 'station:log';

export interface StationBridge {
  state(): Promise<StationState>;
  /** 保存して、いまの設定で、各プログラムを起こし直す。失敗は { error } */
  save(input: SettingsInput): Promise<{ error?: string }>;
  logs(): Promise<LogLine[]>;
  rebuildImages(): Promise<void>;
  openDataFolder(): Promise<void>;
  onState(callback: (state: StationState) => void): () => void;
  onLog(callback: (line: LogLine) => void): () => void;
}
