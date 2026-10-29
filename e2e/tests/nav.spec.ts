import { expect, test } from '@playwright/test';

// 作業画面を広げるため、左のメニューはたためる。たたんだことは読み込み直しても覚えている。
test('左のメニューをたたんで、また開ける', async ({ page }, testInfo) => {
  await page.goto('/create');
  const nav = page.getByRole('navigation', { name: 'メインメニュー' });
  const fold = nav.getByRole('button', { name: 'メニューをたたむ' });

  // 縦向きタブレットはメニューが下の帯なので、たたむボタンは出ない
  if (testInfo.project.name === 'tablet-portrait') {
    await expect(fold).toBeHidden();
    return;
  }

  const mainWidth = async () => (await page.locator('.main').boundingBox())!.width;
  const before = await mainWidth();

  await fold.click();
  await expect(nav.getByRole('link', { name: '作る' })).toBeHidden();
  expect(await mainWidth()).toBeGreaterThan(before);

  await page.reload();
  const unfold = nav.getByRole('button', { name: 'メニューを開く' });
  await expect(unfold).toBeVisible();
  await unfold.click();
  await expect(nav.getByRole('link', { name: '作る' })).toBeVisible();
  expect(await mainWidth()).toBeCloseTo(before, 0);
});
