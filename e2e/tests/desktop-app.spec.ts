import { _electron as electron, expect, test } from '@playwright/test';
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

/** Electron を起動する。出力 (標準出力・エラー出力) を集めて返す (失敗したとき、どこで止まったかを、ログに出すため) */
async function launchApp(port: number) {
  const logs: string[] = [];
  const app = await electron.launch({ executablePath: electronPath, args: [...CI_FLAGS, APP], env: cleanEnv({ BLOCKLY_CHASER_PORT: String(port) }), timeout: 60_000 });
  app.process().stdout?.on('data', (d) => logs.push(String(d)));
  app.process().stderr?.on('data', (d) => logs.push(String(d)));
  return { app, logs };
}

test('デスクトップ版: 起動してホームが出て、まなぶ・対戦のサーバーも同じアプリの中で動く', async ({}, testInfo) => {
  test.skip(testInfo.project.name !== 'desktop', 'ブラウザの設定に関係ないので 1 回だけ');
  test.setTimeout(120_000);

  const { app, logs } = await launchApp(PORT);
  try {
    const win = await app.firstWindow();
    await expect(win).toHaveTitle('Blockly CHaser');
    await expect(win.getByRole('heading', { name: 'Blockly CHaser' })).toBeVisible({ timeout: 30_000 });
    expect(win.url()).toBe(`http://127.0.0.1:${PORT}/`);

    // 画面からは Node の機能が見えない (安全のため)
    expect(await win.evaluate(() => typeof (globalThis as { require?: unknown }).require)).toBe('undefined');
    expect(await win.evaluate(() => typeof (globalThis as { process?: unknown }).process)).toBe('undefined');

    // 同梱のサーバー (ルーム一覧・ゲームのデータ) が答える
    const rooms = await win.evaluate(async () => (await fetch('/api/rooms')).json());
    expect(Array.isArray(rooms) && rooms.length).toBeGreaterThan(0);

    // まなぶ: ブロックの画面が開く
    await win.getByRole('link', { name: /学ぶ/ }).first().click();
    await win.getByRole('button', { name: /ステージ 1-1/ }).click();
    await win.locator('.detail').getByRole('link', { name: /始める/ }).click();
    await expect(win.locator('.blocklySvg')).toBeVisible({ timeout: 30_000 });

    // 外のページには移動せず、アプリの外 (ブラウザ) に任せる
    const before = app.windows().length;
    await win.evaluate(() => void window.open('https://example.invalid/'));
    await win.waitForTimeout(500);
    expect(app.windows().length).toBe(before);
    expect(win.url()).toContain(`127.0.0.1:${PORT}`);
    await win.screenshot({ path: testInfo.outputPath('desktop-app.png') });
  } catch (e) {
    console.log(`--- Electron の出力 ---
${logs.join('')}`);
    throw e;
  } finally {
    await app.close();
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
    const win = await app.firstWindow();
    await expect(win.getByRole('heading', { name: 'Blockly CHaser' })).toBeVisible({ timeout: 30_000 });
    const port = Number(new URL(win.url()).port);
    expect(port).not.toBe(PORT + 1);
    expect(port).toBeGreaterThan(0);
  } catch (e) {
    console.log(`--- Electron の出力 ---
${logs.join('')}`);
    throw e;
  } finally {
    await app.close();
    blocker.close();
  }
});
