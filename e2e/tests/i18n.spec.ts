import { expect, test } from '@playwright/test';

// 画面の言葉は、「日本語」(漢字まじり) と「にほんご」(ひらがな) を切り替えられる
test('既定は日本語 (漢字まじり)', async ({ page }) => {
  await page.goto('/');
  const nav = page.getByRole('navigation', { name: 'メインメニュー' });
  await expect(nav.getByRole('link', { name: '学ぶ' })).toBeVisible();
  await expect(nav.getByRole('link', { name: '作る' })).toBeVisible();
});

test('にほんごに切り替えると、ひらがなになり、選んだ言語は覚えている', async ({ page }) => {
  // 言葉の切り替えは設定画面だけにある
  await page.goto('/settings');
  await page.getByRole('radio', { name: 'にほんご' }).click();
  const nav = page.getByRole('navigation', { name: 'メインメニュー' });
  await expect(nav.getByRole('link', { name: 'まなぶ' })).toBeVisible();
  await expect(nav.getByRole('link', { name: 'たたかう' })).toBeVisible();

  // 別の画面でも、読み込み直しても、ひらがなのまま
  await page.goto('/learn');
  await expect(page.getByRole('heading', { name: 'まなぶ' })).toBeVisible();
  await expect(page.getByRole('button', { name: /ステージ 1-1/ })).toBeVisible();

  // もとに戻せる
  await page.goto('/settings');
  await page.getByRole('radio', { name: '日本語' }).click();
  await page.goto('/learn');
  await expect(page.getByRole('heading', { name: '学ぶ' })).toBeVisible();
});
