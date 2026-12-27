// 常設の PC (Windows) 用アプリのメイン。トレイに常駐して、保守プログラム (watcher) と実行プログラム (runner) を、
// 別々の子プロセス・別々の合言葉で動かし、見張る。
//
//   - 合言葉は、このメインだけが持つ。OS の機能 (safeStorage) で暗号化して保存し、画面へは返さない。
//     子プロセスには、そのプログラムの分だけを環境変数で渡す (保守プログラムに実行プログラムの合言葉は渡さない。その逆も)
//   - 子プロセスは、Electron 自身を Node として使って動かす (ELECTRON_RUN_AS_NODE)。Node の別途のインストールは要らない
//   - ウィンドウを閉じても、トレイで動き続ける。終了は、トレイの「終了」

import { app, BrowserWindow, ipcMain, Menu, nativeImage, Notification, safeStorage, session, shell, Tray } from 'electron';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { EVENT_LOG, EVENT_STATE, type LogLine, type ServiceName, type ServiceStatus, type SettingsInput, type StationState } from '../shared/ipc.js';
import { STATE_PREFIX, type WatchState } from '../../../watcher/src/state.js';
import { FinishNotice, summarize } from '../shared/summary.js';
import { proxyEnvFor } from './proxy.js';
import { SettingsStore } from './settings.js';
import { runOnce, Service, type Spawner } from './supervisor.js';

const TITLE = 'CHaser League 常設 PC';
const SMOKE = process.argv.includes('--smoke');
const HIDDEN = process.argv.includes('--hidden');
const LOG_KEEP = 500;

let win: BrowserWindow | null = null;
let tray: Tray | null = null;
let quitting = false;
/** 子プロセスを全部止める (起動したあとに入る) */
let stopAll: (() => Promise<void>) | null = null;

const iconPath = path.join(__dirname, 'icon.png');
/** 子プロセスのスクリプト (lib/) と、Bot のイメージの素材 (docker/ py/ js/) を置いたフォルダ。素材は、docker build が読むので、asar の外に置く */
const engineDir = (): string => (app.isPackaged ? path.join(process.resourcesPath, 'engine') : path.join(__dirname, 'engine'));

const logs: LogLine[] = [];
let logFile = '';
function log(source: LogLine['source'], text: string): void {
  const line: LogLine = { at: Date.now(), source, text };
  logs.push(line);
  if (logs.length > LOG_KEEP) logs.shift();
  win?.webContents.send(EVENT_LOG, line);
  try {
    // 肥大化しないよう、2MB を超えたら、前の分は 1 世代だけ残して入れ替える
    if (fs.existsSync(logFile) && fs.statSync(logFile).size > 2_000_000) fs.renameSync(logFile, `${logFile}.old`);
    fs.appendFileSync(logFile, `${new Date(line.at).toISOString()} [${source}] ${text}\n`);
  } catch {
    // 記録できなくても、動き続ける
  }
}

async function main(): Promise<void> {
  await app.whenReady();
  app.setAppUserModelId('League.Station'); // Windows の通知に、アプリの名前を出すため
  const userData = app.getPath('userData');
  logFile = path.join(userData, 'logs', 'station.log');
  fs.mkdirSync(path.dirname(logFile), { recursive: true });

  const store = new SettingsStore(path.join(userData, 'settings.json'), {
    available: () => safeStorage.isEncryptionAvailable(),
    encrypt: (plain) => safeStorage.encryptString(plain),
    decrypt: (data) => safeStorage.decryptString(data),
  });

  const spawner: Spawner = (script, env) =>
    spawn(process.execPath, [path.join(engineDir(), 'lib', script)], {
      cwd: userData,
      env: { ...baseEnv(), ...env, ELECTRON_RUN_AS_NODE: '1' },
      windowsHide: true,
      stdio: ['ignore', 'pipe', 'pipe'],
    });

  /**
   * 子プロセスに足す、プロキシの環境変数。子プロセスの Node は、Windows のプロキシ設定を見ないので、
   * ここ (Chromium の機能) で、サーバーへの経路を解決して、渡す。環境変数 HTTPS_PROXY が決めてあれば、それに従う。
   * 設定が変わっても追いつけるよう、動かし直すとき・待機に入るときに、読み直す
   */
  let proxyEnv: Record<string, string> = {};
  let lastProxyNote = '';
  const refreshProxy = async (): Promise<void> => {
    const url = store.view().serverUrl;
    if (!url) return;
    const r = await proxyEnvFor(url, (u) => session.defaultSession.resolveProxy(u), process.env);
    proxyEnv = r.env;
    if (r.note !== lastProxyNote) {
      lastProxyNote = r.note;
      log('station', r.note);
    }
  };

  const statuses: Record<ServiceName | 'images', ServiceStatus> = {
    watcher: { state: 'stopped', message: '止まっています' },
    runner: { state: 'stopped', message: '止まっています' },
    images: { state: 'stopped', message: '' },
  };
  /** 保守プログラムから届いた、最後の状態 */
  let watch: WatchState | null = null;
  const finishNotice = new FinishNotice();
  const summary = () => summarize(watch, statuses.watcher, statuses.runner);
  const onWatchState = (json: string): void => {
    try {
      watch = JSON.parse(json) as WatchState | null;
    } catch {
      return; // 途中で切れた行は、次を待つ
    }
    push();
    if (finishNotice.update(watch)) {
      const s = summary();
      log('station', `${s.title}。${s.detail}`);
      if (Notification.isSupported()) {
        const n = new Notification({ title: s.title, body: s.detail });
        n.on('click', () => showWindow());
        n.show();
      }
    }
  };

  const state = (): StationState => ({
    summary: summary(),
    settings: store.view(),
    watcher: statuses.watcher,
    runner: statuses.runner,
    images: statuses.images,
    version: app.getVersion(),
  });
  const push = (): void => {
    win?.webContents.send(EVENT_STATE, state());
    updateTray(statuses, summary().title);
  };
  const setStatus = (name: ServiceName | 'images', s: ServiceStatus): void => {
    statuses[name] = s;
    if (name === 'watcher' && s.state !== 'running') watch = null; // 動き直したら、届くのを待つ (古い状態で「切ってもよい」と出さない)
    push();
    // つながらなくて待っているあいだに、プロキシの設定を読み直す (次の試しで、新しい設定を使う)
    if (s.state === 'waiting') void refreshProxy();
  };

  const watcher = new Service({
    spawn: spawner,
    script: 'watcher.mjs',
    env: () => ({ ...proxyEnv, LEAGUE_SERVICE_URL: store.view().serverUrl, LEAGUE_ADMIN_TOKEN: store.adminToken(), WATCHER_DATA_DIR: path.join(userData, 'watcher'), WATCHER_ID: os.hostname() }),
    onStatus: (s) => setStatus('watcher', s),
    onLine: (t) => (t.startsWith(STATE_PREFIX) ? onWatchState(t.slice(STATE_PREFIX.length)) : log('watcher', t)),
  });
  const runner = new Service({
    spawn: spawner,
    script: 'runner.mjs',
    env: () => ({ ...proxyEnv, LEAGUE_SERVICE_URL: store.view().serverUrl, LEAGUE_RUNNER_TOKEN: store.runnerToken(), LEAGUE_RUNNER_ID: os.hostname() }),
    onStatus: (s) => setStatus('runner', s),
    onLine: (t) => log('runner', t),
  });

  /** Bot のイメージを作る。作れたら、アプリの版を覚える (次からは、版が変わるまで作らない) */
  let building: Promise<boolean> | null = null;
  const buildImages = (): Promise<boolean> => {
    building ??= (async () => {
      setStatus('images', { state: 'starting', message: 'Bot のイメージを作っています (初回は数分かかります)…' });
      log('images', 'Bot のイメージを作ります');
      const code = await runOnce(spawner, 'build-images.mjs', {}, (t) => log('images', t));
      if (code === 0) {
        store.setImagesVersion(app.getVersion());
        setStatus('images', { state: 'running', message: 'できています' });
        return true;
      }
      setStatus('images', { state: 'error', message: 'イメージを作れませんでした。Docker Desktop が動いているか、ネットにつながるかを確かめてください' });
      return false;
    })().finally(() => (building = null));
    return building;
  };

  /** いまの設定どおりに、各プログラムを動かす・止める */
  const apply = async (): Promise<void> => {
    const v = store.view();
    await refreshProxy();
    if (v.watcherEnabled && v.hasAdminToken && v.serverUrl) await watcher.restart();
    else await watcher.stop();
    if (v.runnerEnabled && v.hasRunnerToken && v.serverUrl) {
      await runner.stop();
      if (store.imagesVersion() === app.getVersion() || (await buildImages())) runner.start();
      else setStatus('runner', { state: 'error', message: 'Bot のイメージがないので、動かせません' });
    } else {
      await runner.stop();
    }
  };

  const applyLoginItem = (): void => {
    if (!app.isPackaged) return; // 開発中は、登録しない
    app.setLoginItemSettings({ openAtLogin: store.view().autoStart, args: ['--hidden'] });
  };

  const handlers: Record<string, (...args: never[]) => unknown> = {
    state: () => state(),
    logs: () => logs,
    save: async (input: SettingsInput) => {
      try {
        store.save(input);
      } catch (e) {
        return { error: e instanceof Error ? e.message : String(e) };
      }
      applyLoginItem();
      push();
      void apply();
      return {};
    },
    rebuildImages: async () => {
      const wasRunning = statuses.runner.state !== 'stopped';
      await runner.stop();
      if ((await buildImages()) && wasRunning) void apply();
    },
    openDataFolder: () => shell.openPath(userData),
  };
  for (const [name, fn] of Object.entries(handlers)) ipcMain.handle(`station:${name}`, (_e, ...args) => (fn as (...a: unknown[]) => unknown)(...args));

  stopAll = async () => void (await Promise.all([watcher.stop(), runner.stop()]));
  createTray(() => showWindow(), () => app.quit());
  createWindow();
  if (SMOKE) {
    win?.webContents.once('did-finish-load', () => {
      console.log('[smoke] ok');
      app.quit();
    });
    return;
  }
  applyLoginItem();

  const v = store.view();
  // 設定がまだなら、ウィンドウを開いて、入れてもらう。あるなら、そのまま動かす (ログイン時の自動起動は、ウィンドウを出さない)
  if (!v.serverUrl || (!v.hasAdminToken && !v.hasRunnerToken) || !HIDDEN) showWindow();
  log('station', `${TITLE} ${app.getVersion()} を起動しました`);
  void apply();
}

/** 子プロセスに渡す環境変数。リーグの合言葉は、ここでは渡さない (それぞれに必要な分だけを、別に渡す) */
function baseEnv(): Record<string, string> {
  const env: Record<string, string> = {};
  for (const [k, v] of Object.entries(process.env)) {
    if (v !== undefined && !k.startsWith('LEAGUE_') && !k.startsWith('WATCHER_') && k !== 'ELECTRON_RUN_AS_NODE') env[k] = v;
  }
  return env;
}

function createWindow(): void {
  win = new BrowserWindow({
    width: 760,
    height: 820,
    minWidth: 560,
    minHeight: 520,
    title: TITLE,
    show: false,
    backgroundColor: '#f5f7fb',
    icon: nativeImage.createFromPath(iconPath),
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  });
  win.setMenuBarVisibility(false);
  void win.loadFile(path.join(__dirname, 'renderer', 'index.html'));
  // 画面から、外へは出さない (外のページを、合言葉を扱うウィンドウで開かない)
  win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  win.webContents.on('will-navigate', (e) => e.preventDefault());
  win.on('close', (e) => {
    // 閉じても、トレイで動き続ける
    if (!quitting && tray) {
      e.preventDefault();
      win?.hide();
    }
  });
}

function showWindow(): void {
  if (!win) return;
  if (win.isMinimized()) win.restore();
  win.show();
  win.focus();
}

function createTray(onOpen: () => void, onQuit: () => void): void {
  try {
    tray = new Tray(nativeImage.createFromPath(iconPath).resize({ width: 16, height: 16 }));
  } catch {
    tray = null;
    return;
  }
  tray.setToolTip(TITLE);
  tray.on('click', onOpen);
  tray.setContextMenu(
    Menu.buildFromTemplate([
      { label: '開く', click: onOpen },
      { type: 'separator' },
      { label: '終了 (保守プログラムと実行プログラムも止まります)', click: onQuit },
    ]),
  );
}

function updateTray(s: Record<ServiceName | 'images', ServiceStatus>, title: string): void {
  const mark = (x: ServiceStatus): string => (x.state === 'running' ? '動作中' : x.state === 'stopped' ? '停止' : x.state === 'error' ? '要確認' : '待機中');
  tray?.setToolTip(`${TITLE}\n${title}\n保守プログラム: ${mark(s.watcher)}\n実行プログラム: ${mark(s.runner)}`);
}

app.on('window-all-closed', () => {
  if (!tray) app.quit();
});
// 終了の前に、子プロセスを止める (Windows は、親が終わっても、子は止まらないので)。トレイの「終了」以外 (Windows の終了など) でも通る
let stopping = false;
app.on('before-quit', (e) => {
  quitting = true;
  if (stopping || !stopAll) return;
  e.preventDefault();
  stopping = true;
  void stopAll().finally(() => app.quit());
});

if (!SMOKE && !app.requestSingleInstanceLock()) {
  app.quit();
} else {
  app.on('second-instance', () => showWindow());
  void main();
}
