// Blockly CHaser デスクトップ版 (Electron)。
// サーバー (対戦・CPU・マップ) と画面を同梱して、アプリの中で起動する。
//   - ポートは 3000 を優先 (同じネットワークの端末からアドレスを打って接続できる)。使用中なら空いているポートを使う
//   - 画面は、安全のため Node の機能を持たせない (contextIsolation / sandbox)。外部のページには移動させない
//   - 画面のファイル (web/) とゲームのデータ (data/) は、配布版では resources/ の下、開発中はリポジトリの中を使う

import { app, BrowserWindow, dialog, Menu, shell, type MenuItemConstructorOptions } from 'electron';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { lanUrls } from './addresses.js';

const here = path.dirname(fileURLToPath(import.meta.url));
const PREFERRED_PORT = Number(process.env.BLOCKLY_CHASER_PORT ?? 3000);

// 配布版は resources/{web,data}、開発中は dist/ から見たリポジトリの位置
const resources = app.isPackaged ? process.resourcesPath : path.resolve(here, '../../..');
process.env.WEB_DIST ??= app.isPackaged ? path.join(resources, 'web') : path.join(resources, 'apps/web/dist');
process.env.DATA_DIR ??= path.join(resources, 'data');

// Linux の CI (root で動く仮想ディスプレイ) では、Chromium のサンドボックスが使えないので、環境変数で切る。普段は使わない
if (process.env.BLOCKLY_CHASER_NO_SANDBOX) app.commandLine.appendSwitch('no-sandbox');

type Running = { port: number; close(): Promise<void> };
let server: Running | null = null;
let win: BrowserWindow | null = null;

// 二重に起動すると、同じポートの取り合いになる。2つ目は、開いているウィンドウを前に出すだけにする
if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  app.on('second-instance', () => {
    if (win) {
      if (win.isMinimized()) win.restore();
      win.focus();
    }
  });
  void boot();
}

async function startServer(): Promise<Running> {
  // 環境変数 (WEB_DIST / DATA_DIR) を決めてから読み込む (サーバーの設定は読み込み時に決まる)
  const { startServer: start } = await import('@blockly-chaser/server');
  try {
    return await start({ port: PREFERRED_PORT });
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code !== 'EADDRINUSE') throw e;
    return await start({ port: 0 });
  }
}

async function boot(): Promise<void> {
  await app.whenReady();
  try {
    server = await startServer();
  } catch (e) {
    dialog.showErrorBox('Blockly CHaser', `サーバーを起動できませんでした。\n${e instanceof Error ? e.message : String(e)}`);
    app.quit();
    return;
  }
  Menu.setApplicationMenu(buildMenu());
  openWindow();
  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) openWindow();
  });
}

function origin(): string {
  return `http://127.0.0.1:${server?.port}`;
}

function openWindow(): void {
  win = new BrowserWindow({
    width: 1400,
    height: 900,
    minWidth: 800,
    minHeight: 560,
    title: 'Blockly CHaser',
    backgroundColor: '#f5f7fb',
    webPreferences: { contextIsolation: true, nodeIntegration: false, sandbox: true, spellcheck: false },
  });
  // 画面の外のページは、ブラウザで開く (アプリの中では開かない)
  win.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https?:/.test(url)) void shell.openExternal(url);
    return { action: 'deny' };
  });
  win.webContents.on('will-navigate', (event, url) => {
    if (!url.startsWith(origin())) {
      event.preventDefault();
      if (/^https?:/.test(url)) void shell.openExternal(url);
    }
  });
  void win.loadURL(origin());
  win.on('closed', () => {
    win = null;
  });
}

function showAddresses(): void {
  const urls = lanUrls(os.networkInterfaces(), server?.port ?? PREFERRED_PORT);
  const options = {
    type: 'info' as const,
    title: '他の端末から接続する',
    message: '同じネットワークの端末 (タブレットなど) のブラウザで、次のアドレスを開くと遊べます。',
    detail: urls.length ? urls.join('\n') : 'ネットワークに接続されていないため、アドレスが見つかりません。',
    buttons: ['閉じる'],
  };
  if (win) void dialog.showMessageBox(win, options);
  else void dialog.showMessageBox(options);
}

function buildMenu(): Menu {
  const template: MenuItemConstructorOptions[] = [
    {
      label: 'ファイル',
      submenu: [{ label: '他の端末から接続するアドレス', click: showAddresses }, { type: 'separator' }, { label: '終了', role: 'quit' }],
    },
    {
      label: '表示',
      submenu: [
        { label: '拡大', role: 'zoomIn', accelerator: 'CommandOrControl+=' },
        { label: '縮小', role: 'zoomOut' },
        { label: '元の大きさ', role: 'resetZoom' },
        { type: 'separator' },
        { label: '全画面', role: 'togglefullscreen' },
        { label: '再読み込み', role: 'reload' },
        ...(app.isPackaged ? [] : ([{ label: '開発者ツール', role: 'toggleDevTools' }] as MenuItemConstructorOptions[])),
      ],
    },
  ];
  return Menu.buildFromTemplate(template);
}

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit();
});

app.on('before-quit', () => {
  void server?.close();
});
