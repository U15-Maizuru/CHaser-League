import { _electron as electron, expect, test, type ElectronApplication } from '@playwright/test';
import { createRequire } from 'node:module';
import path from 'node:path';

// デスクトップ版 (Electron): サーバーと画面を同梱して起動し、アプリの中で動く。
// ブラウザの設定 (デスクトップ / タブレット) には関係ないので、1 回だけ動かす。
const APP = path.resolve(import.meta.dirname, '../../apps/desktop');
const PORT = 3417;
// VS Code などの端末にある ELECTRON_RUN_AS_NODE が残っていると、Electron がただの Node として動いてしまうので外す
const cleanEnv = (extra: Record<string, string>): Record<string, string> => {
  const env = { ...process.env, ...extra } as Record<string, string | undefined>;
  delete env.ELECTRON_RUN_AS_NODE;
  return env as Record<string, string>;
};
// Electron の実行ファイルは、デスクトップ版のパッケージに入っているものを使う
const electronPath = createRequire(path.join(APP, 'package.json'))('electron') as unknown as string;

// CI (Linux のヘッドレス環境) では、サンドボックスと GPU が使えないので、起動のオプションを足す。ふだんの手元 (Windows など) では足さない
const CI_FLAGS = process.env.CI ? ['--no-sandbox', '--disable-gpu', '--disable-dev-shm-usage'] : [];

/**
 * 時間内に終わらなければ、「何が」終わらなかったかを書いたエラーにする。
 * テスト全体の時間切れ (何も分からない) にしないため。時間切れになると、テストは打ち切られて、後始末やログの表示にも届かない
 */
async function within<T>(label: string, ms: number, promise: Promise<T>): Promise<T> {
  let timer: NodeJS.Timeout | undefined;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error(`${ms / 1000} 秒たっても終わりません: ${label}`)), ms);
  });
  try {
    return await Promise.race([promise, timeout]);
  } finally {
    clearTimeout(timer);
  }
}

/** Electron を起動する。出力 (標準出力・エラー出力) を集めて返す (失敗したとき、どこで止まったかを、ログに出すため) */
async function launchApp(port: number) {
  const logs: string[] = [];
  const app = await within(
    'Electron の起動',
    60_000,
    electron.launch({ executablePath: electronPath, args: [...CI_FLAGS, APP], env: cleanEnv({ BLOCKLY_CHASER_PORT: String(port) }) }),
  );
  app.process().stdout?.on('data', (d) => logs.push(String(d)));
  app.process().stderr?.on('data', (d) => logs.push(String(d)));
  return { app, logs };
}

/** アプリを閉じる。終わらなければ、プロセスを止める (終了が終わらないまま、テスト全体が止まらないように) */
async function closeApp(app: ElectronApplication): Promise<void> {
  try {
    await within('アプリを閉じる', 15_000, app.close());
  } catch {
    app.process().kill('SIGKILL');
  }
}

test('デスクトップ版: 起動してホームが出て、まなぶ・対戦のサーバーも同じアプリの中で動く', async ({}, testInfo) => {
  test.skip(testInfo.project.name !== 'desktop', 'ブラウザの設定に関係ないので 1 回だけ');
  test.setTimeout(240_000);

  const { app, logs } = await launchApp(PORT);
  try {
    const win = await within('最初のウィンドウ', 30_000, app.firstWindow());
    await within('題名が「Blockly CHaser」', 20_000, expect(win).toHaveTitle('Blockly CHaser', { timeout: 15_000 }));
    await within('ホームの見出し', 40_000, expect(win.getByRole('heading', { name: 'Blockly CHaser' })).toBeVisible({ timeout: 30_000 }));
    expect(win.url()).toBe(`http://127.0.0.1:${PORT}/`);

    // 画面からは Node の機能が見えない (安全のため)
    expect(await within('画面の確認 (require)', 15_000, win.evaluate(() => typeof (globalThis as { require?: unknown }).require))).toBe('undefined');
    expect(await within('画面の確認 (process)', 15_000, win.evaluate(() => typeof (globalThis as { process?: unknown }).process))).toBe('undefined');

    // 同梱のサーバー (ルーム一覧・ゲームのデータ) が答える
    const rooms = await within('サーバー (/api/rooms)', 20_000, win.evaluate(async () => (await fetch('/api/rooms')).json()));
    expect(Array.isArray(rooms) && rooms.length).toBeGreaterThan(0);

    // まなぶ: ブロックの画面が開く
    await within('「学ぶ」を押す', 20_000, win.getByRole('link', { name: /学ぶ/ }).first().click({ timeout: 15_000 }));
    await within('「ステージ 1-1」を押す', 20_000, win.getByRole('button', { name: /ステージ 1-1/ }).click({ timeout: 15_000 }));
    await within('「始める」を押す', 20_000, win.locator('.detail').getByRole('link', { name: /始める/ }).click({ timeout: 15_000 }));
    await within('ブロックの画面', 40_000, expect(win.locator('.blocklySvg')).toBeVisible({ timeout: 30_000 }));

    // 外のページには移動せず、アプリの外 (ブラウザ) に任せる。
    // 実際にブラウザを呼び出すと、Linux の CI (ブラウザも xdg-open もない) では終わらないことがあるので、呼び出しは何もしないものに差し替えて、
    // 「呼ばれたか」だけを確かめる
    await within(
      '外部ページを開く処理の差し替え',
      15_000,
      app.evaluate(({ shell }) => {
        const g = globalThis as { __opened?: string[] };
        g.__opened = [];
        (shell as unknown as { openExternal: (url: string) => Promise<void> }).openExternal = async (url: string) => void g.__opened!.push(url);
      }),
    );
    const before = app.windows().length;
    await within('外部ページを開く', 15_000, win.evaluate(() => void window.open('https://example.invalid/')));
    await win.waitForTimeout(500);
    expect(app.windows().length).toBe(before);
    expect(win.url()).toContain(`127.0.0.1:${PORT}`);
    expect(await within('開いた先の記録', 15_000, app.evaluate(() => (globalThis as { __opened?: string[] }).__opened))).toEqual(['https://example.invalid/']);
    await within('スクリーンショット', 20_000, win.screenshot({ path: testInfo.outputPath('desktop-app.png') }));
  } catch (e) {
    console.log(`--- Electron の出力 ---\n${logs.join('')}`);
    throw e;
  } finally {
    await closeApp(app);
  }
});

test('デスクトップ版: 3000 番が使われていても、別のポートで起動する', async ({}, testInfo) => {
  test.skip(testInfo.project.name !== 'desktop', 'ブラウザの設定に関係ないので 1 回だけ');
  test.setTimeout(120_000);

  // 先に同じポートを使う
  const { createServer } = await import('node:net');
  const blocker = createServer();
  await new Promise<void>((resolve) => blocker.listen(PORT + 1, resolve));
  const { app, logs } = await launchApp(PORT + 1);
  try {
    const win = await within('最初のウィンドウ', 30_000, app.firstWindow());
    await within('ホームの見出し', 40_000, expect(win.getByRole('heading', { name: 'Blockly CHaser' })).toBeVisible({ timeout: 30_000 }));
    const port = Number(new URL(win.url()).port);
    expect(port).not.toBe(PORT + 1);
    expect(port).toBeGreaterThan(0);
  } catch (e) {
    console.log(`--- Electron の出力 ---\n${logs.join('')}`);
    throw e;
  } finally {
    await closeApp(app);
    blocker.close();
  }
});
