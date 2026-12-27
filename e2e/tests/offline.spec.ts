import { expect, test, type Page } from '@playwright/test';

const HEAVY = /\/(pyodide\/(?!worker\.js)|kuromoji\/)/;

/** Service Worker が保存した、大きいファイル (Python の実行環境・漢字の読みの辞書) */
const savedHeavy = (page: Page): Promise<string[]> =>
  page.evaluate(async () => {
    const found: string[] = [];
    for (const key of await caches.keys()) for (const req of await (await caches.open(key)).keys()) found.push(new URL(req.url).pathname);
    return found.filter((p) => /^\/(pyodide\/(?!worker\.js)|kuromoji\/)/.test(p));
  });

/** 画面を開き、Service Worker が画面のファイルを保存し終わって、ページを受け持つまで待つ */
async function openWithServiceWorker(page: Page): Promise<void> {
  await page.goto('/');
  await expect.poll(() => page.evaluate(() => !!navigator.serviceWorker.controller), { timeout: 60_000 }).toBe(true);
}

/** ステージ 1-1 を Python で解く */
async function solveWithPython(page: Page): Promise<void> {
  await page.goto('/learn');
  await page.getByRole('tab', { name: /Pythonで解く/ }).click();
  await page.goto('/learn/tutorial_1');
  await page.locator('.cm-content').click();
  await page.keyboard.press('Control+A');
  await page.keyboard.type('walk(Up); walk(Up)');
  const run = page.getByRole('button', { name: /実行/ });
  await expect(run).toBeVisible({ timeout: 60_000 });
  await run.click();
  await expect(page.getByRole('dialog')).toContainText('ステージクリア！', { timeout: 30_000 });
}

// 公開しているサーバーの通信量には、月ごとの上限がある。開いただけの人に、使わない大きいファイル (約 30MB) を送らない
test('画面を開いただけでは、Python の実行環境と辞書を取りに行かない', async ({ page, context }) => {
  const heavy: string[] = [];
  context.on('request', (r) => {
    if (HEAVY.test(r.url())) heavy.push(r.url());
  });
  await openWithServiceWorker(page);
  await page.goto('/learn');
  await expect(page.getByRole('heading', { name: '学ぶ' })).toBeVisible();
  await page.goto('/learn/tutorial_1');
  await expect(page.locator('.blocklySvg')).toBeVisible();
  expect(heavy).toEqual([]);
  expect(await savedHeavy(page)).toEqual([]);
});

// オフライン (PWA): いちど開いたあとは、ネットワークがなくても、まなぶとひとりでの練習が使える。Python は、いちど使ったあと
test('オフラインでも、まなぶ (ブロックと、いちど使った Python) が動く', async ({ page, context }, testInfo) => {
  test.setTimeout(180_000);
  await openWithServiceWorker(page);
  await solveWithPython(page);
  await expect.poll(async () => (await savedHeavy(page)).filter((p) => p.startsWith('/pyodide/')).length, { timeout: 60_000 }).toBeGreaterThanOrEqual(5);

  await context.setOffline(true);

  // ページの移動 (ブラウザのアドレスから直接開くのと同じ) が、保存した index.html で開く
  await page.goto('/learn');
  await expect(page.getByRole('heading', { name: '学ぶ' })).toBeVisible();

  // ブロックで解く: ステージ 1-1
  await page.getByRole('tab', { name: /ブロックで解く/ }).click();
  await page.goto('/learn/tutorial_1');
  await expect(page.locator('.blocklySvg')).toBeVisible();

  // Python で解く
  await solveWithPython(page);
  await page.screenshot({ path: testInfo.outputPath('offline-clear.png') });
});

test('manifest と Service Worker が配信される', async ({ request }) => {
  const manifest = await (await request.get('/manifest.webmanifest')).json();
  expect(manifest.name).toBe('Blockly CHaser');
  expect(manifest.display).toBe('standalone');
  for (const icon of manifest.icons) expect((await request.get(icon.src)).ok(), icon.src).toBe(true);

  const sw = await (await request.get('/sw.js')).text();
  expect(sw).toContain('/pyodide/pyodide.asm.wasm');
  expect(sw).toContain('/index.html');
  expect(sw).not.toContain('__PRECACHE__');
});
