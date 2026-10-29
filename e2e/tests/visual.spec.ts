import { expect, test } from '@playwright/test';

// 各画面のスクリーンショットを撮る (見た目の確認用)。「ページ全体がスクロールしない」「はみ出さない」だけを機械的に確かめる。
const PAGES: { name: string; path: string; ready: string }[] = [
  { name: 'home', path: '/', ready: '.home-cards' },
  { name: 'learn', path: '/learn', ready: '.stage' },
  { name: 'stage', path: '/learn/tutorial_1', ready: '.blocklySvg' },
  { name: 'stage-random', path: '/learn/tutorial_14', ready: '.blocklySvg' },
  { name: 'create', path: '/create', ready: '.blocklySvg' },
  { name: 'python', path: '/create/python', ready: '.cm-content' },
  { name: 'battle', path: '/battle', ready: '.cards__item' },
  { name: 'maps', path: '/maps', ready: '.egrid' },
  { name: 'settings', path: '/settings', ready: '.settings__body' },
];

for (const p of PAGES) {
  test(`画面: ${p.name} — はみ出さず、ページ全体はスクロールしない`, async ({ page }, testInfo) => {
    await page.goto(p.path);
    await page.locator(p.ready).first().waitFor({ timeout: 30_000 });
    await page.waitForTimeout(500);
    await page.screenshot({ path: testInfo.outputPath(`${p.name}.png`) });

    // ページ全体 (document) がスクロールできる状態になっていない = 画面に固定されている
    const overflow = await page.evaluate(() => ({
      docH: document.documentElement.scrollHeight - window.innerHeight,
      docW: document.documentElement.scrollWidth - window.innerWidth,
    }));
    expect(overflow.docH, 'たてに はみでている').toBeLessThanOrEqual(1);
    expect(overflow.docW, 'よこに はみでている').toBeLessThanOrEqual(1);
  });
}

test('画面: 対戦の主催者 (準備) — はみ出さない', async ({ page }, testInfo) => {
  await page.goto(`/battle/host?room=auto_001&token=visual${testInfo.project.name.replace(/\W/g, '')}`);
  await expect(page.getByText(/🤖 CPU/)).toBeVisible();
  await page.waitForTimeout(500);
  await page.screenshot({ path: testInfo.outputPath('host.png') });
  const h = await page.evaluate(() => document.documentElement.scrollHeight - window.innerHeight);
  expect(h).toBeLessThanOrEqual(1);
});

test('画面: まなぶの一覧 (ランダム配置のステージを選んだところ) — はみ出さない', async ({ page }, testInfo) => {
  await page.goto('/learn');
  await page.getByRole('button', { name: /ステージ 4-1/ }).click();
  await page.waitForTimeout(400);
  await page.screenshot({ path: testInfo.outputPath('learn-random.png') });
  const h = await page.evaluate(() => document.documentElement.scrollHeight - window.innerHeight);
  expect(h).toBeLessThanOrEqual(1);
});
