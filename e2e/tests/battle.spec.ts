import { expect, test } from '@playwright/test';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

// 毎ターンランダムに動くだけのプログラム。参加の部屋は主催者側が決めるので、join の中身は使われない
const PROGRAM = {
  blocks: {
    languageVersion: 0,
    blocks: [
      {
        type: 'server_join',
        x: 20,
        y: 20,
        fields: { room_token: 'x', map_id: 'auto_001', mode: 'auto', name: 'テスト' },
        inputs: {
          main_loop_content: {
            block: {
              type: 'infinite_loop',
              inputs: { infinite_loop_content: { block: { type: 'get_ready', next: { block: { type: 'random_move' } } } } },
            },
          },
        },
      },
    ],
  },
};

function programFile(name: string): string {
  const file = path.join(os.tmpdir(), `blockly-chaser-e2e-battle-${name}.json`);
  fs.writeFileSync(file, JSON.stringify(PROGRAM));
  return file;
}

test('ロビーでマップをえらぶと、くわしい情報と対戦の設定が出る', async ({ page }) => {
  await page.goto('/battle');
  await expect(page.getByRole('heading', { name: '戦う' })).toBeVisible();
  const first = page.getByRole('option').first();
  await expect(first).toBeVisible();
  await first.click();
  await expect(page.getByRole('button', { name: /対戦$/ })).toBeVisible();
  await expect(page.getByRole('button', { name: /観る/ })).toBeVisible();
  // CPU 付きのマップなので、CPU対戦とふたりで対戦を切り替えられる
  await expect(page.getByRole('tab', { name: 'CPUと対戦' })).toHaveAttribute('aria-selected', 'true');
  await page.getByRole('tab', { name: 'ふたりで対戦' }).click();
  await expect(page.getByText(/COOL と HOT のプログラムを読み込んで/)).toBeVisible();
  await expect(page.getByText(/べつの端末どうしで対戦するときは/)).toBeVisible();
});

test('CPU対戦: プログラムを座らせて始めると、盤面が進む', async ({ page }, testInfo) => {
  await page.goto('/battle');
  await page.getByRole('option').first().click();
  await page.getByRole('button', { name: /対戦$/ }).click();
  await expect(page).toHaveURL(/\/battle\/host\?/);

  // 自分は COOL (CPU が HOT)。HOT 側には CPU が座っている
  await expect(page.getByText(/🤖 CPU/)).toBeVisible();
  const start = page.getByRole('button', { name: /ゲームスタート|待っています/ });
  await expect(start).toBeDisabled();

  await page.locator('input[type=file]').setInputFiles(programFile(`cpu-${testInfo.project.name}`));
  await expect(page.getByRole('button', { name: /ゲームスタート/ })).toBeEnabled({ timeout: 15_000 });
  await page.screenshot({ path: testInfo.outputPath('ready.png') });

  await page.getByRole('button', { name: /ゲームスタート/ }).click();
  const turns = page.locator('.turns b');
  await expect(turns).toBeVisible({ timeout: 15_000 });
  const first = Number(await turns.textContent());
  await expect.poll(async () => Number(await turns.textContent()), { timeout: 20_000 }).toBeLessThan(first);
  await page.screenshot({ path: testInfo.outputPath('playing.png') });
});

test('ふたりで対戦: 2つのプログラムが対戦し、観戦画面にも同じ盤面が出る', async ({ page, context }, testInfo) => {
  const token = `e2e${testInfo.project.name.replace(/\W/g, '')}${Date.now() % 100000}`;
  const watcher = await context.newPage();
  await watcher.goto(`/battle/watch?room=vs_001&token=${token}`);

  await page.goto(`/battle/host?room=vs_001&token=${token}`);
  await expect(page.getByRole('heading', { name: 'COOL' })).toBeVisible();
  const inputs = page.locator('input[type=file]');
  await expect(inputs).toHaveCount(2);

  await inputs.nth(0).setInputFiles(programFile(`vs-a-${testInfo.project.name}`));
  // 1つ目が座るまで待ってから、2つ目を座らせる (座る順番は cool → hot)
  await expect(page.locator('.slot--cool.slot--seated')).toBeVisible({ timeout: 15_000 });
  await page.locator('.slot--hot input[type=file]').setInputFiles(programFile(`vs-b-${testInfo.project.name}`));
  await expect(page.getByRole('button', { name: /ゲームスタート/ })).toBeEnabled({ timeout: 15_000 });
  await page.getByRole('button', { name: /ゲームスタート/ }).click();

  await expect(page.locator('.board .cell').first()).toBeVisible({ timeout: 15_000 });
  await expect(watcher.locator('.board .cell').first()).toBeVisible({ timeout: 15_000 });
  const turns = watcher.locator('.turns b');
  const first = Number(await turns.textContent());
  await expect.poll(async () => Number(await turns.textContent()), { timeout: 30_000 }).toBeLessThan(first);
});
