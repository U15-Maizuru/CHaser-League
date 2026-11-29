// プリロード: 画面 (renderer) に、メインへ頼む窓口 (window.stationBridge) だけを渡す。画面は Node の機能を持たない。

import { contextBridge, ipcRenderer, type IpcRendererEvent } from 'electron';
import { EVENT_LOG, EVENT_STATE, METHODS, type StationBridge } from '../shared/ipc.js';

const bridge: Record<string, unknown> = {};
for (const method of METHODS) bridge[method] = (...args: unknown[]) => ipcRenderer.invoke(`station:${method}`, ...args);

function subscribe<T>(channel: string, callback: (value: T) => void): () => void {
  const listener = (_event: IpcRendererEvent, value: T): void => callback(value);
  ipcRenderer.on(channel, listener);
  return () => void ipcRenderer.removeListener(channel, listener);
}
bridge.onState = (cb: (v: unknown) => void) => subscribe(EVENT_STATE, cb);
bridge.onLog = (cb: (v: unknown) => void) => subscribe(EVENT_LOG, cb);

contextBridge.exposeInMainWorld('stationBridge', bridge as unknown as StationBridge);
