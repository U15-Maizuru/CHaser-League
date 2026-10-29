import { expect, test } from '@playwright/test';

// オフライン (PWA): いちど開いたあとは、ネットワークがなくても、まなぶとひとりでの練習が使える
test('オフラインでも、まなぶ (ブロック・Python) が動く', async ({ page, context }, testInfo) => {
  test.setTimeout(180_000);
  await page.goto('/');
  // Service Worker が、画面のファイルと Python の実行環境を保存し終わるまで待つ
  await page.evaluate(async () => {
    const reg = await navigator.serviceWorker.ready;
    if (!reg.active) throw new Error('Service Worker が有効になりません');
  });
  await expect
    .poll(async () => page.evaluate(async () => (await (await caches.keys()).length)), { timeout: 60_000 })
    .toBeGreaterThan(0);
  // いまのページが Service Worker の管理下に入る (最初の読み込みは管理外なので、読み込み直す)
  await page.reload();
  await expect.poll(() => page.evaluate(() => !!navigator.serviceWorker.controller)).toBe(true);

  await context.setOffline(true);

  // ページの移動 (ブラウザのアドレスから直接開くのと同じ) が、保存した index.html で開く
  await page.goto('/learn');
  await expect(page.getByRole('heading', { name: '学ぶ' })).toBeVisible();

  // ブロックで解く: ステージ 1-1
  await page.goto('/learn/tutorial_1');
  await expect(page.locator('.blocklySvg')).toBeVisible();

  // Python で解く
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
