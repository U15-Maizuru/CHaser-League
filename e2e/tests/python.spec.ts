import { expect, test } from '@playwright/test';

test('Python: ひとりで練習 — ひな形のコードを実行すると、盤面が進む (Pyodide)', async ({ page }, testInfo) => {
  await page.goto('/create');
  await page.getByRole('tab', { name: 'Python' }).click();
  await expect(page).toHaveURL(/\/create\/python$/);

  // エディタにひな形が入っている
  await expect(page.locator('.cm-content')).toContainText('player.get_ready()');

  // Pyodide の読み込みが終わると、実行できる
  const run = page.getByRole('button', { name: /じっこう/ });
  await expect(run).toBeVisible({ timeout: 60_000 });
  await run.click();

  const turns = page.locator('.turns b');
  await expect(turns).toBeVisible({ timeout: 30_000 });
  const first = Number(await turns.textContent());
  await expect.poll(async () => Number(await turns.textContent()), { timeout: 30_000 }).toBeLessThan(first);
  await page.screenshot({ path: testInfo.outputPath('python-running.png') });

  await page.getByRole('button', { name: /とめる/ }).click();
  await expect(page.getByRole('button', { name: /じっこう/ })).toBeVisible();
  await expect(page.locator('.console')).toContainText('Stop Program');
});

test('Python: 書き間違いは、日本語で教えてくれる', async ({ page }) => {
  await page.goto('/create/python');
  await page.locator('.cm-content').click();
  await page.keyboard.press('Control+A');
  await page.keyboard.type('def main(port, name, host)\n');
  const run = page.getByRole('button', { name: /じっこう/ });
  await expect(run).toBeVisible({ timeout: 60_000 });
  await run.click();
  await expect(page.locator('.console')).toContainText('行の終わりに : が必要', { timeout: 20_000 });
  await expect(run).toBeVisible();
});

test('Python: サーバーのCPU部屋に参加して対戦できる', async ({ page }) => {
  await page.goto('/create/python');
  await page.locator('summary').click(); // 設定は折りたたまれている
  await page.getByRole('tab', { name: 'サーバーで たいせん' }).click();
  await expect(page.getByLabel('へや')).toBeEnabled();
  const run = page.getByRole('button', { name: /じっこう/ });
  await expect(run).toBeVisible({ timeout: 60_000 });
  await run.click();
  const turns = page.locator('.turns b');
  await expect(turns).toBeVisible({ timeout: 30_000 });
  const first = Number(await turns.textContent());
  await expect.poll(async () => Number(await turns.textContent()), { timeout: 40_000 }).toBeLessThan(first);
  await page.getByRole('button', { name: /とめる/ }).click();
});
