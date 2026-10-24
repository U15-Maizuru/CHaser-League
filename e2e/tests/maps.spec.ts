import { expect, test, type Page } from '@playwright/test';

const cell = (page: Page, x: number, y: number) => page.locator(`.egrid .ecell[data-x="${x}"][data-y="${y}"]`);

/** 狭い画面では、設定はシートに入っている。開く (広い画面では何もしない) */
async function openSettings(page: Page): Promise<void> {
  const button = page.getByRole('button', { name: /せってい/ });
  if (await button.isVisible()) await button.click();
}

async function closeSheet(page: Page): Promise<void> {
  const dialog = page.getByRole('dialog');
  if (await dialog.isVisible()) await dialog.getByRole('button', { name: 'とじる' }).click();
}

async function box(page: Page, x: number, y: number) {
  const b = await cell(page, x, y).boundingBox();
  return { x: b!.x + b!.width / 2, y: b!.y + b!.height / 2 };
}

test.beforeEach(async ({ page }) => {
  // 前のテストの作りかけが残らないよう、保存を空にして始める
  await page.goto('/');
  await page.evaluate(() => localStorage.removeItem('blockly-chaser.maps.v1'));
});

test('マップを作って、対戦の部屋にできる (ロビーで選ばれた状態で開く)', async ({ page }, testInfo) => {
  await page.goto('/maps');
  await expect(page.getByRole('heading', { name: 'マップ', exact: true })).toBeVisible();

  const name = `e2e-${testInfo.project.name}-${Date.now() % 100000}`;
  await openSettings(page);
  await page.getByLabel('マップの なまえ').fill(name);
  await closeSheet(page);

  // ブロックを1マス、COOL と HOT を1つずつ置く
  await page.getByRole('radio', { name: 'ブロック' }).click();
  await cell(page, 3, 3).click();
  await expect(cell(page, 3, 3)).toHaveClass(/tile--block/);
  await page.getByRole('radio', { name: 'COOL' }).click();
  await cell(page, 1, 1).click();
  await page.getByRole('radio', { name: 'HOT' }).click();
  await cell(page, 13, 15).click();
  await expect(cell(page, 1, 1)).toHaveClass(/tile--cool/);
  await expect(cell(page, 13, 15)).toHaveClass(/tile--hot/);

  await page.screenshot({ path: testInfo.outputPath('editor.png') });

  await page.getByRole('button', { name: /たいせんの へやを つくる/ }).click();
  await expect(page).toHaveURL(/\/battle\?select=upload_/);
  await expect(page.getByRole('heading', { name })).toBeVisible();
});

test('なぞって塗れて、1回なぞった分がまとめて元に戻る', async ({ page }) => {
  await page.goto('/maps');
  await page.getByRole('radio', { name: 'アイテム' }).click();
  const a = await box(page, 2, 5);
  const b = await box(page, 6, 5);
  await page.mouse.move(a.x, a.y);
  await page.mouse.down();
  await page.mouse.move(b.x, b.y, { steps: 12 });
  await page.mouse.up();
  await expect(page.locator('.egrid .tile--item')).toHaveCount(5);

  await page.getByRole('button', { name: '元に戻す' }).click();
  await expect(page.locator('.egrid .tile--item')).toHaveCount(0);
  await page.getByRole('button', { name: 'やり直す' }).click();
  await expect(page.locator('.egrid .tile--item')).toHaveCount(5);
});

test('直線・四角・塗りつぶしの道具が使える', async ({ page }) => {
  await page.goto('/maps');
  await page.getByRole('radio', { name: 'ブロック' }).click();

  // 四角 (中まで塗る): (2,2) から (4,3) まで = 6 マス
  await page.getByRole('radio', { name: '四角' }).click();
  let a = await box(page, 2, 2);
  let b = await box(page, 4, 3);
  await page.mouse.move(a.x, a.y);
  await page.mouse.down();
  await page.mouse.move(b.x, b.y, { steps: 6 });
  await page.mouse.up();
  await expect(page.locator('.egrid .tile--block')).toHaveCount(6);

  // 直線: (0,8) から (6,8) まで = 7 マス
  await page.getByRole('radio', { name: '直線' }).click();
  a = await box(page, 0, 8);
  b = await box(page, 6, 8);
  await page.mouse.move(a.x, a.y);
  await page.mouse.down();
  await page.mouse.move(b.x, b.y, { steps: 6 });
  await page.mouse.up();
  await expect(page.locator('.egrid .tile--block')).toHaveCount(13);

  // 塗りつぶし: 空き地を全部アイテムにする。ブロックは変わらない
  await page.getByRole('radio', { name: 'アイテム' }).click();
  await page.getByRole('radio', { name: 'ぬりつぶし' }).click();
  await cell(page, 14, 16).click();
  await expect(page.locator('.egrid .tile--block')).toHaveCount(13);
  await expect(page.locator('.egrid .tile--item')).toHaveCount(15 * 17 - 13);
});

test('ミラーでは、反対側にも塗られる', async ({ page }) => {
  await page.goto('/maps');
  await page.getByRole('radio', { name: 'ミラー' }).click();
  await page.getByRole('radio', { name: 'ブロック' }).click();
  await cell(page, 2, 4).click();
  await expect(cell(page, 12, 4)).toHaveClass(/tile--block/);
});

test('作りかけは自動で残り、開き直しても続きから編集できる', async ({ page }) => {
  await page.goto('/maps');
  await page.getByRole('radio', { name: 'ブロック' }).click();
  await cell(page, 5, 5).click();
  await expect(cell(page, 5, 5)).toHaveClass(/tile--block/);
  await page.waitForTimeout(700); // 自動保存は少し間をおいて行われる
  await page.reload();
  await expect(cell(page, 5, 5)).toHaveClass(/tile--block/);
});

test('マイマップに保存して、あとで開ける', async ({ page }, testInfo) => {
  await page.goto('/maps');
  const name = `mine-${testInfo.project.name}`;
  await openSettings(page);
  await page.getByLabel('マップの なまえ').fill(name);
  await closeSheet(page);
  await page.getByRole('radio', { name: 'ブロック' }).click();
  await cell(page, 4, 4).click();
  await page.getByRole('button', { name: /ほぞん/ }).click();
  await expect(page.getByRole('status').filter({ hasText: 'マイマップに ほぞん' })).toBeVisible();

  // 全部消してから、マイマップから開く
  await openSettings(page);
  await page.getByRole('button', { name: 'ぜんぶ けす' }).click();
  await closeSheet(page);
  await expect(page.locator('.egrid .tile--block')).toHaveCount(0);
  await page.getByRole('button', { name: /マイマップ/ }).click();
  await page.getByRole('dialog').getByText(name).waitFor();
  await page.getByRole('dialog').getByRole('button', { name: 'ひらく' }).first().click();
  await expect(page.locator('.egrid .tile--block')).toHaveCount(1);
});

test('チェック: アイテムが無いと、教えてくれる', async ({ page }) => {
  await page.goto('/maps');
  await openSettings(page);
  await expect(page.getByText('アイテムが ひとつも ありません')).toBeVisible();
});

test('拡大すると、手のひらで動かせる。ぴったりに戻すと手のひらは使えない', async ({ page }) => {
  await page.goto('/maps');
  const hand = page.getByRole('radio', { name: '動かす' });
  await expect(hand).toBeDisabled();
  await page.getByRole('button', { name: '大きくする' }).click();
  await expect(hand).toBeEnabled();
  await hand.click();
  await expect(page.locator('.mcanvas--hand')).toBeVisible();
  await page.getByRole('button', { name: 'ぴったりに もどす' }).click();
  await expect(hand).toBeDisabled();
});

test('不正なマップは、理由つきで断られる', async ({ page }) => {
  await page.goto('/maps');
  await openSettings(page);
  await page.getByLabel('マップの なまえ').fill('');
  await closeSheet(page);
  await page.getByRole('button', { name: /たいせんの へやを つくる/ }).click();
  await expect(page.getByRole('status').filter({ hasText: 'なまえ' })).toBeVisible();
});
