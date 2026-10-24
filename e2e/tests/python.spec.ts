import { expect, test } from '@playwright/test';

test('Python: ひとりで練習 — ひな形のコードを実行すると、盤面が進む (Pyodide)', async ({ page }, testInfo) => {
  await page.goto('/create');
  await page.getByRole('tab', { name: 'Python' }).click();
  await expect(page).toHaveURL(/\/create\/python$/);

  // エディタにひな形が入っている
  await expect(page.locator('.cm-content')).toContainText('player.get_ready()');

  // Pyodide の読み込みが終わると、実行できる
  const run = page.getByRole('button', { name: /実行/ });
  await expect(run).toBeVisible({ timeout: 60_000 });
  await run.click();

  const turns = page.locator('.turns b');
  await expect(turns).toBeVisible({ timeout: 30_000 });
  const first = Number(await turns.textContent());
  await expect.poll(async () => Number(await turns.textContent()), { timeout: 30_000 }).toBeLessThan(first);
  await page.screenshot({ path: testInfo.outputPath('python-running.png') });

  await page.getByRole('button', { name: /止める/ }).click();
  await expect(page.getByRole('button', { name: /実行/ })).toBeVisible();
  await expect(page.locator('.console')).toContainText('Stop Program');
});

test('Python: 書き間違いは、日本語で教えてくれる', async ({ page }) => {
  await page.goto('/create/python');
  await page.locator('.cm-content').click();
  await page.keyboard.press('Control+A');
  await page.keyboard.type('def main(port, name, host)\n');
  const run = page.getByRole('button', { name: /実行/ });
  await expect(run).toBeVisible({ timeout: 60_000 });
  await run.click();
  await expect(page.locator('.console')).toContainText('行の終わりに : が必要', { timeout: 20_000 });
  await expect(run).toBeVisible();
});

test('Python: サーバーのCPU部屋に参加して対戦できる', async ({ page }) => {
  await page.goto('/create/python');
  await page.locator('summary').click(); // 設定は折りたたまれている
  await page.getByRole('tab', { name: 'サーバーで対戦' }).click();
  await expect(page.getByLabel('部屋')).toBeEnabled();
  const run = page.getByRole('button', { name: /実行/ });
  await expect(run).toBeVisible({ timeout: 60_000 });
  await run.click();
  const turns = page.locator('.turns b');
  await expect(turns).toBeVisible({ timeout: 30_000 });
  const first = Number(await turns.textContent());
  await expect.poll(async () => Number(await turns.textContent()), { timeout: 40_000 }).toBeLessThan(first);
  await page.getByRole('button', { name: /止める/ }).click();
});

test('まなぶ(Python): ステージ 1-1 を Python で解くとクリアでき、一覧にクリアずみが付く', async ({ page }, testInfo) => {
  await page.goto('/learn');
  await page.getByRole('tab', { name: /Pythonで解く/ }).click();
  await page.goto('/learn/tutorial_1');
  await expect(page.locator('.cm-content')).toBeVisible();
  await page.locator('.cm-content').click();
  await page.keyboard.press('Control+A');
  // 改行の入力は、タブレット設定 (モバイルのキー処理) だと速く打つと落ちることがあるので、1行に書く
  await page.keyboard.type('walk(Up); walk(Up)');
  const run = page.getByRole('button', { name: /実行/ });
  await expect(run).toBeVisible({ timeout: 60_000 });
  await run.click();
  await expect(page.getByRole('dialog')).toContainText('ステージクリア！', { timeout: 30_000 });
  await page.screenshot({ path: testInfo.outputPath('learn-python-clear.png') });

  await page.goto('/learn');
  await expect(page.getByRole('tab', { name: /Pythonで解く/ })).toHaveAttribute('aria-selected', 'true');
  await expect(page.getByLabel('クリアした数')).toContainText('1 /');
});

test('まなぶ(Python): 届かないコードは、クリアにならず、最初からやり直せる', async ({ page }) => {
  await page.goto('/learn');
  await page.getByRole('tab', { name: /Pythonで解く/ }).click();
  await page.goto('/learn/tutorial_1');
  await page.locator('.cm-content').click();
  await page.keyboard.press('Control+A');
  await page.keyboard.type('walk(Up)\n');
  const run = page.getByRole('button', { name: /実行/ });
  await expect(run).toBeVisible({ timeout: 60_000 });
  await run.click();
  await expect(page.locator('.console')).toContainText('Program complete', { timeout: 30_000 });
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await page.getByRole('button', { name: /最初から/ }).click();
  await expect(run).toBeEnabled();
});
