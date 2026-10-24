import { expect, test } from '@playwright/test';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

// 「CPU対戦に参加して、毎ターンランダムに動く」プログラム (Blockly の JSON 保存形式)
const PROGRAM = {
  blocks: {
    languageVersion: 0,
    blocks: [
      {
        type: 'server_join',
        x: 20,
        y: 20,
        fields: { room_token: 'e2etest', map_id: 'auto_001', mode: 'auto', name: 'E2E' },
        inputs: {
          main_loop_content: {
            block: {
              type: 'infinite_loop',
              inputs: {
                infinite_loop_content: {
                  block: { type: 'get_ready', next: { block: { type: 'random_move' } } },
                },
              },
            },
          },
        },
      },
    ],
  },
};

test('ホーム → つくる: ブロックを読み込んで実行し、盤面が動く', async ({ page }, testInfo) => {
  await page.goto('/');
  await expect(page.getByRole('heading', { name: 'Blockly CHaser' })).toBeVisible();
  await page.getByRole('link', { name: /つくる/ }).first().click();
  await expect(page).toHaveURL(/\/create$/);

  // Blockly が表示される
  await expect(page.locator('.blocklySvg')).toBeVisible();

  // プログラム(.json)を読み込む
  const file = path.join(os.tmpdir(), `blockly-chaser-e2e-${testInfo.project.name}.json`);
  fs.writeFileSync(file, JSON.stringify(PROGRAM));
  await page.locator('input[type=file]').setInputFiles(file);
  await expect(page.locator('.blocklyDraggable .blocklyText', { hasText: '自分のターンを待つ' }).first()).toBeVisible();

  await page.screenshot({ path: testInfo.outputPath('before-run.png') });

  // 実行すると、盤面が出てターンが減っていく
  await page.getByRole('button', { name: /じっこう/ }).click();
  await expect(page.getByRole('button', { name: /とめる/ })).toBeVisible();
  const turns = page.locator('.turns b');
  await expect(turns).toBeVisible({ timeout: 15_000 });
  const first = Number(await turns.textContent());
  await expect.poll(async () => Number(await turns.textContent()), { timeout: 20_000 }).toBeLessThan(first);

  await page.screenshot({ path: testInfo.outputPath('running.png') });

  // 止めると実行ボタンに戻る
  await page.getByRole('button', { name: /とめる/ }).click();
  await expect(page.getByRole('button', { name: /じっこう/ })).toBeVisible();
  await expect(page.locator('.console')).toContainText('Stop Program');
});

test('保存した .blch を読み込み直せる', async ({ page }, testInfo) => {
  await page.goto('/create');
  const file = path.join(os.tmpdir(), `blockly-chaser-e2e-save-${testInfo.project.name}.json`);
  fs.writeFileSync(file, JSON.stringify(PROGRAM));
  await page.locator('input[type=file]').setInputFiles(file);
  await expect(page.locator('.blocklyText', { hasText: '自分のターンを待つ' }).first()).toBeVisible();

  const [download] = await Promise.all([
    page.waitForEvent('download'),
    (async () => {
      page.once('dialog', (d) => void d.accept('prog'));
      await page.getByRole('button', { name: '保存' }).click();
    })(),
  ]);
  expect(download.suggestedFilename()).toBe('prog.blch');
  const saved = path.join(os.tmpdir(), `blockly-chaser-e2e-${testInfo.project.name}.blch`);
  await download.saveAs(saved);

  // いったん全部消してから、保存したファイルを読み込む
  page.once('dialog', (d) => void d.accept());
  await page.getByRole('button', { name: '全部消す' }).click();
  await expect(page.locator('.blocklyText', { hasText: '自分のターンを待つ' })).toHaveCount(0);
  await page.locator('input[type=file]').setInputFiles(saved);
  await expect(page.locator('.blocklyText', { hasText: '自分のターンを待つ' }).first()).toBeVisible();
});
