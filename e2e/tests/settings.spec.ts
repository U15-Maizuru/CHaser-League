import { expect, test } from '@playwright/test';
import { inFlyout } from './blockly';

// 音の再生を記録するために、Audio を差し替える (実際には鳴らさない)
const SPY = () => {
  const log: { url: string; volume: number; loop: boolean }[] = [];
  (window as unknown as { __audio: typeof log }).__audio = log;
  class FakeAudio {
    volume = 1;
    loop = false;
    constructor(public url: string) {}
    play() {
      log.push({ url: this.url, volume: this.volume, loop: this.loop });
      return Promise.resolve();
    }
    pause() {}
    addEventListener() {}
  }
  (window as unknown as { Audio: unknown }).Audio = FakeAudio;
};

const audioLog = (page: import('@playwright/test').Page) => page.evaluate(() => (window as unknown as { __audio: { url: string; volume: number }[] }).__audio);

test('設定: 項目が並び、ナビから開ける', async ({ page }) => {
  await page.goto('/');
  await page.getByRole('navigation', { name: 'メインメニュー' }).getByRole('link', { name: '設定' }).click();
  await expect(page).toHaveURL(/\/settings$/);
  await expect(page.getByRole('heading', { name: '音', exact: true })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'データのリセット' })).toBeVisible();
});

test('設定: ブロックの見た目は Scratch風が最初で、クラシックに切り替えられる', async ({ page }) => {
  // Scratch風: 分類は色の丸で、ブロックの一覧はひと続き (形は zelos)。
  // 作業場が狭いと (横向きのタブレット) 一覧は閉じているので、分類を押して開く (広いときは、押しても開いたまま)
  await page.goto('/create');
  await page.locator('.blocklySvg').first().waitFor();
  await expect(page.locator('.categoryBubble').first()).toBeVisible();
  await page.locator('.blocklyToolboxCategory').first().click();
  await expect(inFlyout(page, '自分のターンを待つ')).toBeVisible();
  await expect(page.locator('.zelos-renderer').first()).toBeAttached();

  await page.goto('/settings');
  const look = page.getByRole('radiogroup', { name: 'ブロックの見た目' });
  await expect(look.getByRole('radio', { name: 'Scratch風' })).toHaveAttribute('aria-checked', 'true');
  await look.getByRole('radio', { name: 'クラシック' }).click();
  const saved = await page.evaluate(() => JSON.parse(localStorage.getItem('blockly-chaser.settings.v1') ?? '{}'));
  expect(saved.blockLook).toBe('classic');

  // クラシック: 分類を押すまで、ブロックの一覧は開かない (形は geras)
  await page.goto('/create');
  await page.locator('.blocklySvg').first().waitFor();
  await expect(page.locator('.categoryBubble')).toHaveCount(0);
  await expect(page.locator('.geras-renderer').first()).toBeAttached();
  await expect(page.locator('.zelos-renderer')).toHaveCount(0);
  await expect(inFlyout(page, '自分のターンを待つ')).toHaveCount(0);
  await page.locator('.blocklyToolboxCategory').first().click();
  await expect(inFlyout(page, '自分のターンを待つ')).toBeVisible();
});

test('設定: 音の設定は保存され、読み込み直しても残る', async ({ page }) => {
  await page.goto('/settings');
  await page.getByRole('checkbox', { name: /BGM と効果音を出す/ }).uncheck();
  await expect(page.getByLabel('音量', { exact: true })).toBeDisabled();
  await page.reload();
  await expect(page.getByRole('checkbox', { name: /BGM と効果音を出す/ })).not.toBeChecked();
  const saved = await page.evaluate(() => JSON.parse(localStorage.getItem('blockly-chaser.settings.v1') ?? '{}'));
  expect(saved.sound).toBe(false);
});

test('設定: 試し聴きは、選んだ曲を設定の音量で鳴らす', async ({ page }) => {
  await page.addInitScript(SPY);
  await page.goto('/settings');
  await page.getByLabel('音量', { exact: true }).fill('30');
  await page.getByRole('button', { name: /試し聴き/ }).first().click();
  const log = await audioLog(page);
  expect(log).toHaveLength(1);
  expect(log[0]!.url).toBe('/sound/01.mp3');
  expect(log[0]!.volume).toBeCloseTo(0.3);
});

test('設定: 旧版の保存 (SOUND_STATUS など) を引き継ぐ', async ({ page }) => {
  await page.addInitScript(() => {
    localStorage.setItem('SOUND_STATUS', 'off');
    localStorage.setItem('SOUND_VOLUME', '20');
    localStorage.setItem('LOWSPEED_MODE', 'on');
  });
  await page.goto('/settings');
  await expect(page.getByRole('checkbox', { name: /BGM と効果音を出す/ })).not.toBeChecked();
  await expect(page.getByRole('checkbox', { name: /ゆっくり実行する/ })).toBeChecked();
});

test('設定: プログラミングのデータをリセットできる', async ({ page }) => {
  await page.addInitScript(() => {
    if (!localStorage.getItem('LastRun')) localStorage.setItem('LastRun', '{}');
  });
  await page.goto('/settings');
  page.once('dialog', (d) => void d.accept());
  await page.locator('.settings__item').filter({ hasText: '直前に実行したブロック' }).getByRole('button', { name: 'リセット' }).click();
  await expect(page.locator('.notice')).toContainText('件のデータを消しました');
  expect(await page.evaluate(() => localStorage.getItem('LastRun'))).toBeNull();
});

test('ステージクリアの音が鳴る', async ({ page }) => {
  await page.addInitScript(SPY);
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
  expect((await audioLog(page)).map((a) => a.url)).toContain('/sound/tutorial_result.mp3');
});

test('音を切ると、ステージクリアでも鳴らない', async ({ page }) => {
  await page.addInitScript(SPY);
  await page.addInitScript(() => localStorage.setItem('blockly-chaser.settings.v1', JSON.stringify({ sound: false })));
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
  expect(await audioLog(page)).toEqual([]);
});
