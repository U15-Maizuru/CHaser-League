// リーグの管理アプリ (Electron)。本サーバーの管理 API につないで、招待コードの発行・申請の承認・参加者の対応をする。
//
//   - 合言葉 (管理 API のトークン) は、このメインだけが持つ。OS の機能 (safeStorage) で暗号化して保存する
//   - 画面は Node の機能を持たせない (contextIsolation / sandbox)。外のページには移動させない
//   - ウィンドウを閉じても、タスクトレイに残って、確認待ちの申請と、実行プログラムの通信を定期的に見に行く。
//     変わったら通知を出す (通知には件数だけを入れる。ニックネームは外の人が自由に書いたものなので、通知には出さない)
//   - 起動引数 --smoke: 設定を一時フォルダにして、画面が立ち上がるかだけ確かめて終了する (動作確認用)

import { app, BrowserWindow, dialog, ipcMain, Menu, nativeImage, net, Notification, safeStorage, shell, Tray, type IpcMainInvokeEvent, type MenuItemConstructorOptions } from 'electron';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { strToU8, zipSync } from 'fflate';
import { AdminClient } from '@league/invite/client';
import { EVENT_NAVIGATE, EVENT_PENDING, METHODS, type NavigatePage, type SavedFile } from '../shared/ipc.js';
import { autoRestoreIfEmpty, BackupManager, ExpiryAlert, fetchBackupUnlessEmpty, RunnerAlert, ServerEmptyAgainError } from '@league/ops';
import { createHandlers } from './handlers.js';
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

  watcher = new PendingWatcher({
    check: async () => {
      if (!store.configured) return null;
      const adminClient = new AdminClient({ baseUrl: store.url, token: store.secret!, timeoutMs: 15_000, fetch: serverFetch });
      const status = await adminClient.status();
      void maintainBackups(adminClient, status.empty);
      agentAlert.update(status.agent, status.now); // 保守プログラムの報告が途絶えたことと、戻ったことを、1 回ずつ知らせる
      runnerAlert.update(status.runner, status.now); // 実行プログラムの止まったことと、戻ったことを、1 回ずつ知らせる
      expiryAlert.update(status.expires, status.now); // 公開と受付の期限の 1 日前を、1 回ずつ知らせる
      // 確認待ち = 確かめ待ちの人 + 本人が出した、ニックネームの申請 (メニューのバッジ・トレイ・通知に使う)
      return status.reviewCount + (status.nameRequestCount ?? 0);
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

/** 確認のたびに呼ぶ。サーバーのデータが空なら、最新のバックアップから自動で戻す。そうでなければ、間隔が来ていれば、バックアップを取る */
async function maintainBackups(client: AdminClient, empty: boolean): Promise<void> {
  if (maintaining) return;
  maintaining = true;
  try {
    const manager = currentBackups();
    const settings = store.backup;
    if (empty) {
      if (!settings.autoRestore) return;
      const name = await autoRestoreIfEmpty(client, manager);
      if (name) notify(`サーバーのデータが空だったので、PC のバックアップ (${name}) から自動で戻しました`, () => showWindow('home'));
    } else if (manager.due(settings.hours)) {
      await manager.run(settings.keep, () => fetchBackupUnlessEmpty(client));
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

/** 動作確認 (--smoke): 画面が立ち上がり、プリロードの窓口が使えて、最初の設定の画面が出ることだけ確かめて終わる */
async function runSmoke(w: BrowserWindow): Promise<void> {
  const script = `(async () => {
    const bridge = typeof window.adminBridge?.getSettings;
    const settings = await window.adminBridge.getSettings();
    return { bridge, settings, text: document.body.innerText, isolated: typeof window.require === 'undefined' && typeof window.process === 'undefined' };
  })()`;
  interface SmokeResult {
    bridge: string;
    settings: unknown;
    text: string;
    isolated: boolean;
  }
  const probe = async (): Promise<SmokeResult> => (await w.webContents.executeJavaScript(script)) as SmokeResult;
  try {
    let result = await probe();
    for (let i = 0; i < 50 && !result.text.includes('サーバーの URL'); i++) {
      await new Promise((r) => setTimeout(r, 100)); // 画面 (React) が描かれるまで待つ
      result = await probe();
    }
    let ok = result.bridge === 'function' && result.isolated && result.text.includes('サーバーの URL');
    console.log(`[smoke] ${ok ? 'OK' : 'NG'} ${JSON.stringify({ bridge: result.bridge, isolated: result.isolated, settings: result.settings, title: w.getTitle() })}`);
    if (!ok) console.log(`[smoke] 画面の文字: ${result.text.slice(0, 200)}`);
    // 本物のサーバーにつないだ通しの確認 (環境変数があるときだけ)
    const server = process.env.LEAGUE_ADMIN_SMOKE_SERVER;
    const token = process.env.LEAGUE_ADMIN_SMOKE_TOKEN;
    if (ok && server && token) ok = await runSmokeServer(w, server, token);
    // 画面の見た目の確認用に、各画面のスクリーンショットを撮る (LEAGUE_ADMIN_SMOKE_SHOTS=保存先のフォルダ)
    const shots = process.env.LEAGUE_ADMIN_SMOKE_SHOTS;
    if (ok && shots) await captureTabs(w, shots);
    app.exit(ok ? 0 : 1);
  } catch (e) {
    console.error('[smoke] NG', e);
    app.exit(1);
  }
}

/** メニューの各画面と、画面の中の区切りを順に開いて、PNG で保存する (見た目の確認用) */
async function captureTabs(w: BrowserWindow, dir: string): Promise<void> {
  fs.mkdirSync(dir, { recursive: true });
  w.setContentSize(1100, 1300); // 縦に長い画面も、全部写るように
  // 設定を、画面を通さずに保存した直後なので、画面を読み込み直して、保存した設定を読ませる
  await new Promise<void>((resolve) => {
    w.webContents.once('did-finish-load', () => resolve());
    w.webContents.reload();
  });
  await new Promise((r) => setTimeout(r, 800));
  // メニューと、画面の中の区切り (SubTabs) を、文字で探して押す
  const click = (selector: string, label: string): Promise<boolean> =>
    w.webContents.executeJavaScript(
      `(() => { const b = [...document.querySelectorAll(${JSON.stringify(selector)})].find((x) => x.textContent.startsWith(${JSON.stringify(label)})); if (!b || b.disabled) return false; b.click(); return true; })()`,
    ) as Promise<boolean>;
  /** 画面の中の区切り (SubTabs の下線のタブ) と、どちらにするかの切り替え (.seg) */
  const TAB = '.tabs__item, .seg__item';
  // [メニュー, 区切り] の順。区切りがないものは、メニューだけ
  const shotsList: [string, string?][] = [
    ['ホーム'],
    ['コード発行', '申請の承認'],
    ['コード発行', '一括発行'],
    ['参加者', '一覧'],
    ['参加者', '代理提出'],
    ['グループ'],
    ['ランキング', 'ランキング'],
    ['ランキング', '組み込みの AI'],
    ['サーバー', '公開と受付'],
    ['サーバー', '試合'],
    ['サーバー', 'お知らせ'],
    ['サーバー', 'スマホ'],
    ['サーバー', 'データ'],
    ['サーバー', '接続'],
  ];
  for (const [i, [label, sub]] of shotsList.entries()) {
    let clicked = await click('.nav__item', label);
    if (clicked && sub) {
      await new Promise((r) => setTimeout(r, 300));
      clicked = (await click(TAB, sub)) || clicked;
    }
    await new Promise((r) => setTimeout(r, 700)); // 一覧を取って、描かれるまで待つ
    const image = await w.webContents.capturePage();
    const name = sub ? `${label}-${sub}` : label;
    const file = path.join(dir, `${String(i + 1).padStart(2, '0')}-${name}.png`);
    fs.writeFileSync(file, image.toPNG());
    console.log(`[smoke-shot] ${clicked ? 'OK' : '押せませんでした'} ${file} (${image.getSize().width}x${image.getSize().height})`);
  }

  const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));
  const shot = async (n: string): Promise<void> => {
    const image = await w.webContents.capturePage();
    const file = path.join(dir, `${n}.png`);
    fs.writeFileSync(file, image.toPNG());
    console.log(`[smoke-shot] OK ${file}`);
  };
  /** 参加者の一覧を開く */
  const openPeople = async (): Promise<void> => {
    await click('.nav__item', '参加者');
    await wait(300);
    await click(TAB, '一覧');
    await wait(700);
  };
  /** 参加者の一覧で、表示中をすべて選ぶ (選べたか) */
  const selectAll = async (): Promise<boolean> => {
    const ok = (await w.webContents.executeJavaScript(`(() => { const b = document.querySelector('thead input[type=checkbox]'); if (!b) return false; if (!b.checked) b.click(); return true; })()`)) as boolean;
    await wait(700); // 描画が追いついてから撮る (短いと、選ぶ前の画面が撮れる)
    return ok;
  };
  /** 参加者の一覧で、text を含む行を開く (1 人の対応は、行を開いた中で行う) */
  const openRow = (text: string): Promise<boolean> =>
    w.webContents.executeJavaScript(
      `(() => { const tr = [...document.querySelectorAll('tr.row--openable')].find((x) => x.textContent.includes(${JSON.stringify(text)})); const b = tr && tr.querySelector('.row__open'); if (!b) return false; b.click(); return true; })()`,
    ) as Promise<boolean>;

  // 行を開いて、「コードを見る」(開いた中の「招待コード」に、コードが出る)
  await openPeople();
  if ((await openRow('')) && (await wait(300), await click('.row--detail .btn', 'コードを見る'))) {
    let found = false;
    for (let i = 0; i < 50 && !found; i++) {
      await wait(200);
      found = (await w.webContents.executeJavaScript(`!!document.querySelector('.row--detail .code--big')`)) as boolean;
    }
    console.log(`[smoke-code] ${found ? '出た' : '出ない'}`);
    await shot('90-参加者-コードを見る');
    await click('.row__open', '閉じる');
    await wait(200);
  }

  // 選んだ状態・失効の確認の画面・招待カード (表示中をすべて選ぶ → 失効させる → やめる → 招待カードを印刷)
  await openPeople();
  if (await selectAll()) {
    await shot('91-参加者-選んだ状態');
    if (await click('.btn', '失効させる')) {
      await wait(300);
      await shot('92-参加者-失効の確認');
      await click('.dialog .btn', 'やめる');
      await wait(200);
    }
    if (await click('.btn', '招待カードを印刷')) {
      await wait(900);
      await shot('93-参加者-招待カード');
      await click('.btn', '一覧にもどる');
    }
  }

  // 代理提出は、入力した状態も撮る (人を選ぶ → ブロックのファイル (.blch) を渡して変換 → 貼り付けに入れ直す → 許可に印をつける → 提出)
  await click('.nav__item', '参加者');
  await wait(300);
  await click(TAB, '代理提出');
  await wait(700);
  const filled = (await w.webContents.executeJavaScript(`(() => {
    const row = [...document.querySelectorAll('.pick__row')].find((x) => !x.disabled);
    if (!row) return false;
    row.click();
    return true;
  })()`)) as boolean;
  await wait(200);
  // ブロックのファイル (.blch) を、ファイル入力に渡して、JavaScript に変換されるかを確かめる (リーグの画面のテストと同じ、ずっと上に動く Bot)
  const program = {
    blocks: {
      languageVersion: 0,
      blocks: [{ type: 'infinite_loop', x: 20, y: 20, inputs: { infinite_loop_content: { block: { type: 'get_ready', next: { block: { type: 'move_player', fields: { move: '"top"' } } } } } } }],
    },
  };
  const blch = Buffer.from(zipSync({ 'program.json': strToU8(JSON.stringify(program)), 'info.json': strToU8('{"version":"3.0.0-alpha.0"}') })).toString('base64');
  await w.webContents.executeJavaScript(`(() => {
    const input = document.querySelector('input[type=file]');
    const bytes = Uint8Array.from(atob(${JSON.stringify(blch)}), (c) => c.charCodeAt(0));
    const dt = new DataTransfer();
    dt.items.add(new File([bytes], 'bot.blch'));
    input.files = dt.files;
    input.dispatchEvent(new Event('change', { bubbles: true }));
  })()`);
  let converted = '';
  for (let i = 0; i < 100 && !converted; i++) {
    await wait(200); // 変換の部品 (Blockly) を読み込むので、少し待つ
    converted = (await w.webContents.executeJavaScript(`(document.querySelector('.preview') || {}).textContent || (document.querySelector('.notice--error') || {}).textContent || ''`)) as string;
  }
  console.log(`[smoke-blch] ${JSON.stringify(converted.slice(0, 160))}`);
  await wait(600); // 描き直しを待ってから撮る
  await shot('96-参加者-代理提出-blch');
  // 次の貼り付けの確認のために、入れ直す
  await w.webContents.executeJavaScript(`(() => { const b = [...document.querySelectorAll('.btn')].find((x) => x.textContent === '入れ直す'); if (b) b.click(); })()`);
  await wait(200);
  await w.webContents.executeJavaScript(`(() => {
    const area = document.querySelector('textarea');
    if (!area) return;
    const set = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value').set;
    set.call(area, 'get_ready();\\nmove_player("top");\\n');
    area.dispatchEvent(new Event('input', { bubbles: true }));
  })()`);
  await wait(200);
  await w.webContents.executeJavaScript(`(() => { const c = document.querySelector('.step__permit input'); if (c) c.click(); })()`);
  await wait(500);
  const state = (await w.webContents.executeJavaScript(`(() => {
    const c = document.querySelector('.step__permit input');
    const b = [...document.querySelectorAll('.btn--primary')].find((x) => x.textContent.includes('の提出として登録する'));
    return { checked: !!c && c.checked, buttonEnabled: !!b && !b.disabled, label: b ? b.textContent : null };
  })()`)) as { checked: boolean; buttonEnabled: boolean; label: string | null };
  console.log(`[smoke-proxy] 人を選んだ: ${filled} / 許可: ${state.checked} / ボタン: ${state.buttonEnabled} (${state.label})`);
  await shot('97-参加者-代理提出-入力後');
  if (state.buttonEnabled) {
    await w.webContents.executeJavaScript(`(() => { [...document.querySelectorAll('.btn--primary')].find((x) => x.textContent.includes('の提出として登録する')).click(); })()`);
    await wait(1500);
    await shot('98-参加者-代理提出-提出後');
  }

  // 「注意」の確認の画面 (対戦から外す): 赤 (元に戻せない) ではなく、橙 (あとで戻せる) で出ること
  await openPeople();
  if ((await openRow('対戦中')) && (await wait(300), await click('.row--detail .btn', '対戦から外す'))) {
    await wait(500);
    await shot('94-参加者-対戦から外す-確認');
    await click('.dialog .btn', 'やめる');
    await wait(200);
  }

  // 最後に、実際に失効させる (確認の画面で「失効させて、プログラムを消す」を押す)。結果のメッセージと、行の状態を撮る
  await openPeople();
  if ((await selectAll()) && (await click('.btn', '失効させる'))) {
    await wait(300);
    await click('.dialog .btn', '失効させて');
    await wait(1500);
    await shot('95-参加者-失効のあと');
  }
}

/** 動作確認 (--smoke + LEAGUE_ADMIN_SMOKE_SERVER / _TOKEN): 画面と同じ窓口 (adminBridge) から、本物のサーバーを操作する */
async function runSmokeServer(w: BrowserWindow, server: string, token: string): Promise<boolean> {
  const script = `(async () => {
    const b = window.adminBridge;
    const out = {};
    out.save = await b.saveSettings({ serverUrl: ${JSON.stringify(server)}, token: ${JSON.stringify(token)}, pollMinutes: 1, notify: false });
    out.status = await b.status();
    out.issue = await b.issue(['スモークA', 'スモークB'], { days: 3, groupName: 'スモーク' });
    out.dup = await b.issue(['スモークa']);
    out.bad = await b.issue(['うざい']);
    out.groups = await b.groups();
    const serial = out.issue.value.entries[0].serial;
    out.issued = await b.issued();
    out.code = await b.code(serial);
    out.revoke = await b.revokeMany([serial]);
    out.after = await b.code(serial);
    out.pair = await b.pairCode();
    out.devices = await b.devices();
    out.delBad = await b.deleteDevice('../x');
    out.wrong = await b.testConnection({ serverUrl: ${JSON.stringify(server)}, token: 'x'.repeat(40) });
    out.settings = await b.getSettings();
    return out;
  })()`;
  try {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const r = (await w.webContents.executeJavaScript(script)) as Record<string, any>;
    const settingsFile = fs.readFileSync(path.join(app.getPath('userData'), 'settings.json'), 'utf8');
    const checks: [string, boolean][] = [
      ['設定を保存できる', r.save.ok === true && r.save.value.hasToken === true],
      ['合言葉が、ファイルに平文で残らない', !settingsFile.includes(token) && settingsFile.includes('tokenEnc')],
      ['合言葉が、画面に渡らない', !JSON.stringify(r.settings).includes(token)],
      ['状況を取れる', r.status.ok === true && typeof r.status.value.diskBytes === 'number'],
      ['一括発行できる', r.issue.ok === true && r.issue.value.entries.length === 2 && /^[0-9A-Z]{5}-[0-9A-Z]{5}$/.test(r.issue.value.entries[0].code)],
      ['重複を断る', r.dup.ok === false && r.dup.error.includes('もう使われている')],
      ['NG ワードを断る', r.bad.ok === false && r.bad.error.includes('うざい')],
      ['グループの一覧に出る', r.groups.ok === true && r.groups.value.some((g: { name: string; active: number }) => g.name === 'スモーク' && g.active === 2)],
      ['発行済みの一覧に出る', r.issued.ok === true && r.issued.value.filter((x: { nickname: string }) => x.nickname.startsWith('スモーク')).length === 2],
      ['コードを再表示できる', r.code.ok === true && r.code.value.code === r.issue.value.entries[0].code],
      ['失効できる', r.revoke.ok === true && r.revoke.value.revoked === 1 && r.after.ok === true && r.after.value.status === 'revoked'],
      [
        'スマホの登録コードを出せる (QR に使うアドレスは、サーバーの /manage/#pair=)',
        r.pair.ok === true && r.pair.value.url === `${server.replace(/\/+$/, '')}/manage/#pair=${encodeURIComponent(r.pair.value.code)}` && r.pair.value.expiresAt > Date.now(),
      ],
      ['登録したスマホの一覧を取れる', r.devices.ok === true && Array.isArray(r.devices.value.devices) && r.devices.value.max === 5],
      ['スマホの解除は、形の違う ID を送らない', r.delBad.ok === false],
      ['違う合言葉は断る', r.wrong.ok === false && r.wrong.status === 401],
    ];
    for (const [name, pass] of checks) console.log(`[smoke-server] ${pass ? 'OK' : 'NG'} ${name}`);
    return checks.every(([, pass]) => pass);
  } catch (e) {
    console.error('[smoke-server] NG', e);
    return false;
  }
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
