// リーグの管理アプリ (Electron)。本サーバーの管理 API につないで、参加コードの発行・申請の承認・参加者の対応をする。
//
//   - 合言葉 (管理 API のトークン) は、このメインだけが持つ。OS の機能 (safeStorage) で暗号化して保存する
//   - 画面は Node の機能を持たせない (contextIsolation / sandbox)。外のページには移動させない
//   - ウィンドウを閉じても、タスクトレイに残って、確認待ちと、実行プログラムの通信を定期的に見に行く。
//     変わったら通知を出す (通知には件数だけを入れる。ニックネームは外の人が自由に書いたものなので、通知には出さない)
//   - 起動引数 --smoke: 設定を一時フォルダにして、画面が立ち上がるかだけ確かめて終了する (動作確認用)

import { app, BrowserWindow, dialog, ipcMain, Menu, nativeImage, net, Notification, safeStorage, shell, Tray, type IpcMainInvokeEvent, type MenuItemConstructorOptions } from 'electron';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { AdminClient, type AdminStatus } from '@league/invite/client';
import { EVENT_NAVIGATE, EVENT_PENDING, METHODS, type NavigatePage, type SavedFile } from '../shared/ipc.js';
import { autoRestoreIfEmpty, BackupAgeAlert, BackupManager, ExpiryAlert, fetchBackupUnlessEmpty, RevocationBackup, RunnerAlert, ServerEmptyAgainError, WaitingAlert, waitingText } from '@league/ops';
import { alertMemory } from './alertMemory.js';
import { createHandlers } from './handlers.js';
import { runSmoke } from './smoke.js';
import { proxyAwareFetch } from './netFetch.js';
import { SettingsStore, type TokenCrypto } from './settings.js';
import { PendingWatcher } from './watcher.js';

const TITLE = 'リーグの管理';
const SMOKE = process.argv.includes('--smoke');

const rendererDir = path.join(__dirname, 'renderer');
const iconPath = path.join(__dirname, 'icon.png');

// Linux の CI (root で動く仮想ディスプレイ) では、Chromium のサンドボックスが使えない。普段は使わない
if (process.env.LEAGUE_ADMIN_NO_SANDBOX) app.commandLine.appendSwitch('no-sandbox');
if (SMOKE) app.setPath('userData', fs.mkdtempSync(path.join(os.tmpdir(), 'league-admin-smoke-')));

let win: BrowserWindow | null = null;
let tray: Tray | null = null;
let quitting = false;
let smokeStarted = false;
let lastCount: number | null = null;
let lastError: string | null = null;
/** 直近の自動バックアップ・自動の復元の失敗 (うまくいったら null) */
let backupError: string | null = null;

const crypto: TokenCrypto = {
  available: () => safeStorage.isEncryptionAvailable(),
  encrypt: (plain) => safeStorage.encryptString(plain),
  decrypt: (data) => safeStorage.decryptString(data),
};

/**
 * サーバーとの通信。Chromium の通信の層 (net.fetch) を通すので、OS のプロキシ設定・PAC に従う
 * (メインの fetch は Node のもので、プロキシ設定を使わない。学校などの、プロキシが要る環境でつながらなくなる)。
 * app の ready の前には使えない (通信は、画面と見張りが動き出してからなので問題ない)
 */
const serverFetch = proxyAwareFetch((input, init) => net.fetch(input, init));
let store: SettingsStore;
let watcher: PendingWatcher;
/** 実行プログラムが止まったことを、1 回だけ知らせる */
let runnerAlert: RunnerAlert;
/** 保守プログラム (常設の PC) からの報告が途絶えたときの知らせ。実行プログラムと同じ決まり (一度も通信がなければ、知らせない) */
let agentAlert: RunnerAlert;
/** ランキングの公開・一般参加の受付が、期限の 1 日前になったことを、1 回だけ知らせる */
let expiryAlert: ExpiryAlert;
/** 試合をする PC を動かせるときだけ動かす設定のとき、試合を待っている人がいることを、1 日 1 回まで知らせる */
let waitingAlert: WaitingAlert;
/** 最後のバックアップから 7 日たったことを知らせる */
let backupAgeAlert: BackupAgeAlert;

// 二重に起動すると、同じ設定ファイルを取り合う。2つ目は、開いているウィンドウを前に出すだけにする
if (!SMOKE && !app.requestSingleInstanceLock()) {
  app.quit();
} else {
  app.on('second-instance', () => showWindow());
  void boot();
}

async function boot(): Promise<void> {
  await app.whenReady();
  app.setAppUserModelId('League.Admin'); // Windows の通知に、アプリの名前を出すため

  store = new SettingsStore({ file: path.join(app.getPath('userData'), 'settings.json'), crypto });
  store.load();

  runnerAlert = new RunnerAlert({
    onStale: (minutes) => {
      if (store.poll.notify) notify(`試合の実行プログラムとの通信が、${minutes} 分前から途絶えています。試合が進んでいないかもしれません`, () => showWindow('home'));
    },
    onRecovered: () => {
      if (store.poll.notify) notify('試合の実行プログラムとの通信が戻りました');
    },
  });

  agentAlert = new RunnerAlert({
    onStale: (minutes) => {
      if (store.poll.notify) notify(`保守プログラム (常設の PC) からの報告が、${minutes} 分前から途絶えています。バックアップと自動復元が止まっているかもしれません`, () => showWindow('home'));
    },
    onRecovered: () => {
      if (store.poll.notify) notify('保守プログラムからの報告が戻りました');
    },
  });

  expiryAlert = new ExpiryAlert({
    onSoon: (key, hours) => {
      if (store.poll.notify) {
        const what = key === 'publicRanking' ? 'ランキングの公開' : '一般参加の受付';
        notify(`${what}が、あと約 ${hours} 時間で終わります。続けるなら、「サーバー」で期限を延ばしてください`, () => showWindow('home'));
      }
    },
  });

  // 知らせた時刻は、サーバーの URL ごとに覚える (起動し直しても、同じことを何度も知らせない)
  const memory = (kind: string) => alertMemory(path.join(app.getPath('userData'), 'alerts.json'), () => `${kind}:${store.url}`);
  waitingAlert = new WaitingAlert({ onWaiting: (count, ms) => notify(waitingText(count, ms), () => showWindow('home')), memory: memory('waiting') });
  backupAgeAlert = new BackupAgeAlert({ onOld: (days) => notify(`最後のバックアップから ${days} 日たちました`, () => showWindow('home')), memory: memory('backup') });

  watcher = new PendingWatcher({
    check: async () => {
      if (!store.configured) return null;
      const adminClient = new AdminClient({ baseUrl: store.url, token: store.secret!, timeoutMs: 15_000, fetch: serverFetch });
      const status = await adminClient.status();
      void maintainBackups(adminClient, status);
      if (status.matchPc === 'whenever') {
        // PC を止めてあるのは、ふつうのこと。代わりに、待っている人がいることを知らせる
        agentAlert.reset();
        runnerAlert.reset();
        if (store.poll.notify) waitingAlert.update(status);
      } else {
        agentAlert.update(status.agent, status.now); // 保守プログラムの報告が途絶えたことと、戻ったことを、1 回ずつ知らせる
        runnerAlert.update(status.runner, status.now); // 実行プログラムの止まったことと、戻ったことを、1 回ずつ知らせる
      }
      if (store.poll.notify) backupAgeAlert.update(status.lastBackupAt, status.now);
      expiryAlert.update(status.expires, status.now); // 公開と受付の期限の 1 日前を、1 回ずつ知らせる
      // 確認待ち = 許可待ちの人 + 本人が出した、ニックネームの申請 + 主催者が作った講座 (承認待ち)。メニューのバッジ・トレイ・通知に使う
      return status.reviewCount + (status.nameRequestCount ?? 0) + (status.pendingGroupCount ?? 0);
    },
    onCount: (count) => {
      lastCount = count;
      if (count !== null) lastError = null;
      refreshIndicators();
      win?.webContents.send(EVENT_PENDING, count);
    },
    onNotify: (count) => notify(`確認待ちが増えました (${count} 件)`, () => showWindow('reviews')),
    onError: (message) => {
      lastError = message;
      refreshIndicators();
      if (store.poll.notify) notify(message === null ? 'サーバーにつながりました' : `サーバーにつながりません: ${message}`);
    },
  });

  const handlers = createHandlers({
    store,
    fetch: serverFetch,
    saveFile,
    onSettingsChanged: () => {
      runnerAlert.reset();
      agentAlert.reset();
      expiryAlert.reset();
      watcher.start(store.poll.minutes, store.poll.notify);
    },
    checkNow: () => watcher.checkNow(),
    getPending: () => lastCount,
    backups: currentBackups,
    getBackupError: () => backupError,
    openDir: (dir) => {
      fs.mkdirSync(dir, { recursive: true });
      void shell.openPath(dir);
    },
  });

  for (const method of METHODS) {
    ipcMain.handle(`admin:${method}`, (event, ...args: unknown[]) => {
      assertTrusted(event);
      return (handlers[method] as (...a: unknown[]) => unknown)(...args);
    });
  }

  Menu.setApplicationMenu(buildMenu());
  createTray();
  createWindow();
  app.on('activate', () => showWindow());
  watcher.start(store.poll.minutes, store.poll.notify);
}

/** 完全バックアップを残すフォルダ。サーバーごとに分ける (別のサーバーのバックアップを、取り違えて戻さないため) */
function currentBackups(): BackupManager {
  const host =
    store.url
      .replace(/^https?:\/\//, '')
      .replace(/[^A-Za-z0-9.-]+/g, '_')
      .slice(0, 80) || 'unconfigured';
  return new BackupManager({ dir: path.join(app.getPath('userData'), 'backups', host) });
}

let maintaining = false;
const revocationBackup = new RevocationBackup();

/** 確認のたびに呼ぶ。サーバーのデータが空なら、最新のバックアップから自動で戻す。そうでなければ、間隔が来ているか、スマホの解除・主催者の停止などのあとなら、バックアップを取る */
async function maintainBackups(client: AdminClient, { empty, accessRevokedAt }: Pick<AdminStatus, 'empty' | 'accessRevokedAt'>): Promise<void> {
  if (maintaining) return;
  maintaining = true;
  try {
    const manager = currentBackups();
    const settings = store.backup;
    if (empty) {
      if (!settings.autoRestore) return;
      const name = await autoRestoreIfEmpty(client, manager);
      if (name) notify(`サーバーのデータが空だったので、PC のバックアップ (${name}) から自動で戻しました`, () => showWindow('home'));
    } else if (manager.due(settings.hours) || revocationBackup.due(accessRevokedAt)) {
      const done = await manager.run(settings.keep, () => fetchBackupUnlessEmpty(client));
      if (done !== null) revocationBackup.done(accessRevokedAt);
    }
    backupError = null;
  } catch (e) {
    const message = e instanceof Error ? e.message : String(e);
    // 「また空になっている」は、バックアップの失敗ではない。見出しの「失敗」を付けずに、そのまま知らせる
    const text = e instanceof ServerEmptyAgainError ? message : `バックアップに失敗しました: ${message}`;
    if (backupError === null) notify(text, () => showWindow('home'));
    backupError = message;
  } finally {
    maintaining = false;
  }
}

/** 自分の画面 (このアプリのファイル) からの呼び出しだけを受け付ける */
function assertTrusted(event: IpcMainInvokeEvent): void {
  const url = event.senderFrame?.url ?? '';
  if (!win || event.sender !== win.webContents || !url.startsWith(pathToFileURL(rendererDir).href)) {
    throw new Error('許可されていない呼び出しです');
  }
}

async function saveFile(options: { defaultName: string; content: string; filter: { name: string; extension: string } }): Promise<SavedFile> {
  const dialogOptions = {
    defaultPath: path.join(app.getPath('documents'), options.defaultName),
    filters: [{ name: options.filter.name, extensions: [options.filter.extension] }],
  };
  const r = win ? await dialog.showSaveDialog(win, dialogOptions) : await dialog.showSaveDialog(dialogOptions);
  if (r.canceled || !r.filePath) return null;
  fs.writeFileSync(r.filePath, options.content, 'utf8');
  return { path: r.filePath };
}

function notify(body: string, onClick?: () => void): void {
  if (!Notification.isSupported()) return;
  const n = new Notification({ title: TITLE, body });
  if (onClick) n.on('click', onClick);
  n.show();
}

function showWindow(page?: NavigatePage): void {
  if (!win) createWindow();
  if (!win) return;
  if (win.isMinimized()) win.restore();
  win.show();
  win.focus();
  if (page) win.webContents.send(EVENT_NAVIGATE, page);
}

/** トレイの説明・ウィンドウの題に、確認待ちの件数 (つながらないときはその旨) を出す */
function refreshIndicators(): void {
  const status = lastError !== null ? '接続エラー' : lastCount === null ? '' : lastCount > 0 ? `確認待ち ${lastCount} 件` : '確認待ちなし';
  tray?.setToolTip(status ? `${TITLE} - ${status}` : TITLE);
  win?.setTitle(lastCount !== null && lastCount > 0 ? `(${lastCount}) ${TITLE}` : TITLE);
}

function createTray(): void {
  try {
    const icon = nativeImage.createFromPath(iconPath).resize({ width: 16, height: 16 });
    tray = new Tray(icon);
  } catch {
    tray = null; // トレイが使えない環境。ウィンドウを閉じたら、終了する
    return;
  }
  tray.setToolTip(TITLE);
  tray.on('click', () => showWindow());
  tray.setContextMenu(Menu.buildFromTemplate([{ label: '開く', click: () => showWindow() }, { label: '今すぐ確認する', click: () => void watcher.checkNow() }, { type: 'separator' }, { label: '終了', click: () => app.quit() }]));
}

function createWindow(): void {
  win = new BrowserWindow({
    width: 1100,
    height: 780,
    minWidth: 760,
    minHeight: 520,
    title: TITLE,
    show: !SMOKE,
    backgroundColor: '#f5f7fb',
    icon: nativeImage.createFromPath(iconPath),
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      spellcheck: false,
    },
  });
  const w = win;
  // 画面の題は、メインが決める (確認待ちの件数を出すため)
  w.on('page-title-updated', (event) => event.preventDefault());
  // 画面の外のページは、ブラウザで開く (アプリの中では開かない)
  w.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https:/.test(url)) void shell.openExternal(url);
    return { action: 'deny' };
  });
  w.webContents.on('will-navigate', (event, url) => {
    event.preventDefault();
    if (/^https:/.test(url)) void shell.openExternal(url);
  });
  // 閉じても、トレイに残る (確認待ちの通知を続けるため)。終了は、トレイかメニューから
  w.on('close', (event) => {
    if (!quitting && tray && !SMOKE) {
      event.preventDefault();
      w.hide();
    }
  });
  w.on('closed', () => {
    win = null;
  });
  w.webContents.on('did-finish-load', () => {
    w.webContents.send(EVENT_PENDING, lastCount);
    if (SMOKE && !smokeStarted) {
      smokeStarted = true; // 動作確認の途中で画面を読み込み直しても、確認をやり直さない
      void runSmoke(w);
    }
  });
  void w.loadFile(path.join(rendererDir, 'index.html'));
}

function buildMenu(): Menu {
  const template: MenuItemConstructorOptions[] = [
    {
      label: 'ファイル',
      submenu: [{ label: '接続の設定', click: () => showWindow('settings') }, { label: '今すぐ確認する', click: () => void watcher.checkNow() }, { type: 'separator' }, { label: '終了', click: () => app.quit() }],
    },
    {
      label: '表示',
      submenu: [
        { label: '拡大', role: 'zoomIn', accelerator: 'CommandOrControl+=' },
        { label: '縮小', role: 'zoomOut' },
        { label: '元の大きさ', role: 'resetZoom' },
        { type: 'separator' },
        { label: '再読み込み', role: 'reload' },
        ...(app.isPackaged ? [] : ([{ label: '開発者ツール', role: 'toggleDevTools' }] as MenuItemConstructorOptions[])),
      ],
    },
  ];
  return Menu.buildFromTemplate(template);
}

// トレイがあるときは、ウィンドウを全部閉じても終了しない (終了は、トレイかメニューから)
app.on('window-all-closed', () => {
  if (!tray) app.quit();
});

app.on('before-quit', () => {
  quitting = true;
  watcher?.stop();
});
