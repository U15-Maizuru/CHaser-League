import type { AdminBridge } from '../shared/ipc';

declare global {
  interface Window {
    /** プリロードが渡す、メインへの窓口 (src/preload/preload.ts) */
    adminBridge: AdminBridge;
  }
}

export {};
