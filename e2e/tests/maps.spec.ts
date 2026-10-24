import { expect, test } from '@playwright/test';

test('マップを作って、対戦の部屋にできる (ロビーで選ばれた状態で開く)', async ({ page }, testInfo) => {
  await page.goto('/maps');
  await expect(page.getByRole('heading', { name: 'マップ' })).toBeVisible();

  const name = `e2e-${testInfo.project.name}-${Date.now() % 100000}`;
  await page.getByLabel('マップの なまえ').fill(name);

  // ブロックを1マス、COOL と HOT を1つずつ置く
  const cell = (x: number, y: number) => page.locator(`.ecell[data-x="${x}"][data-y="${y}"]`);
  await page.getByRole('radio', { name: /ブロック/ }).click();
  await cell(3, 3).click();
  await expect(cell(3, 3).locator('img')).toBeVisible();
  await page.getByRole('radio', { name: /COOL/ }).click();
  await cell(1, 1).click();
  await page.getByRole('radio', { name: /HOT/ }).click();
  await cell(13, 15).click();
  await expect(page.getByText('いちが きまっていません')).toHaveCount(0);

  await page.screenshot({ path: testInfo.outputPath('editor.png') });

  await page.getByRole('button', { name: /たいせんの へやを つくる/ }).click();
  await expect(page).toHaveURL(/\/battle\?select=upload_/);
  await expect(page.getByRole('heading', { name })).toBeVisible();
});

test('なぞって塗れて、元に戻せる', async ({ page }) => {
  await page.goto('/maps');
  await page.getByRole('radio', { name: /アイテム/ }).click();
  const a = await page.locator('.ecell[data-x="2"][data-y="5"]').boundingBox();
  const b = await page.locator('.ecell[data-x="6"][data-y="5"]').boundingBox();
  await page.mouse.move(a!.x + a!.width / 2, a!.y + a!.height / 2);
  await page.mouse.down();
  await page.mouse.move(b!.x + b!.width / 2, b!.y + b!.height / 2, { steps: 12 });
  await page.mouse.up();
  for (let x = 2; x <= 6; x++) await expect(page.locator(`.ecell[data-x="${x}"][data-y="5"] img`)).toBeVisible();

  // 1回なぞった分が、まとめて元に戻る
  await page.getByRole('button', { name: '元に戻す' }).click();
  await expect(page.locator('.ecell--item')).toHaveCount(0);
  await page.getByRole('button', { name: 'やり直す' }).click();
  await expect(page.locator('.ecell--item')).toHaveCount(5);
});

test('ミラーでは、反対側にも塗られる', async ({ page }) => {
  await page.goto('/maps');
  await page.getByRole('radio', { name: 'ミラー' }).click();
  await page.getByRole('radio', { name: /ブロック/ }).click();
  await page.locator('.ecell[data-x="2"][data-y="4"]').click();
  await expect(page.locator('.ecell[data-x="12"][data-y="4"] img')).toBeVisible();
});

test('不正なマップは、理由つきで断られる', async ({ page }) => {
  await page.goto('/maps');
  await page.getByLabel('マップの なまえ').fill('');
  await page.getByRole('button', { name: /たいせんの へやを つくる/ }).click();
  await expect(page.getByRole('status').filter({ hasText: 'なまえ' })).toBeVisible();
});
