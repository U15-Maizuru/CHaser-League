// プリロード: 画面 (renderer) に、メインへ頼む窓口 (window.adminBridge) だけを渡す。
// 画面は Node の機能を持たない (contextIsolation / sandbox)。ここで渡す操作の一覧は shared/ipc.ts にある。

import { contextBridge, ipcRenderer, type IpcRendererEvent } from 'electron';
import { EVENT_NAVIGATE, EVENT_PENDING, METHODS, type AdminBridge, type NavigatePage } from '../shared/ipc.js';

const bridge: Record<string, unknown> = {};
for (const method of METHODS) {
  bridge[method] = (...args: unknown[]) => ipcRenderer.invoke(`admin:${method}`, ...args);
}

function subscribe<T>(channel: string, callback: (value: T) => void): () => void {
  const listener = (_event: IpcRendererEvent, value: T): void => callback(value);
  ipcRenderer.on(channel, listener);
  return () => void ipcRenderer.removeListener(channel, listener);
}

bridge.onPending = (callback: (count: number | null) => void) => subscribe<number | null>(EVENT_PENDING, callback);
bridge.onNavigate = (callback: (page: NavigatePage) => void) => subscribe<NavigatePage>(EVENT_NAVIGATE, callback);

contextBridge.exposeInMainWorld('adminBridge', bridge as unknown as AdminBridge);
