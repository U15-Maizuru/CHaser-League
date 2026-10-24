import { expect, test } from '@playwright/test';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

// ステージ 1-1: 上へ2回歩けばアイテムに届く
const SOLUTION = {
  blocks: {
    languageVersion: 0,
    blocks: [
      {
        type: 'move_player',
        x: 20,
        y: 20,
        fields: { move: '"top"' },
        next: { block: { type: 'move_player', fields: { move: '"top"' } } },
      },
    ],
  },
};

// 1回しか歩かないので届かない (ターンも使い切らず、プログラムが終わる)
const SHORT = { blocks: { languageVersion: 0, blocks: [{ type: 'move_player', x: 20, y: 20, fields: { move: '"top"' } }] } };

function jsonFile(name: string, data: unknown): string {
  const file = path.join(os.tmpdir(), `blockly-chaser-e2e-learn-${name}.json`);
  fs.writeFileSync(file, JSON.stringify(data));
  return file;
}

test('ステージ選択: ステージを選ぶと条件が出て、はじめるでステージ画面に進む', async ({ page }) => {
  await page.goto('/learn');
  await expect(page.getByRole('heading', { name: 'まなぶ' })).toBeVisible();
  await expect(page.getByRole('region', { name: 'ステージ 1', exact: true })).toBeVisible();
  await page.getByRole('button', { name: /ステージ 1-1/ }).click();
  await expect(page.getByText('アイテムを 1 個ゲットしてクリア')).toBeVisible();
  await page.locator('.detail').getByRole('link', { name: /はじめる/ }).click();
  await expect(page).toHaveURL(/\/learn\/tutorial_1$/);
  await expect(page.locator('.blocklySvg')).toBeVisible();
});

test('ステージ 1-1: 解答を読み込んで実行するとクリアでき、一覧にクリアずみが付く', async ({ page }, testInfo) => {
  await page.goto('/learn/tutorial_1');
  await expect(page.locator('.blocklySvg')).toBeVisible();
  await page.locator('input[type=file]').setInputFiles(jsonFile(`ok-${testInfo.project.name}`, SOLUTION));
  await expect(page.locator('.stageinfo__blocks b')).toHaveText('2');

  await page.getByRole('button', { name: /じっこう/ }).click();
  await expect(page.getByRole('dialog')).toContainText('ステージクリア！', { timeout: 15_000 });
  await page.screenshot({ path: testInfo.outputPath('clear.png') });

  await page.getByRole('dialog').getByRole('link', { name: 'ステージ一覧' }).click();
  await expect(page).toHaveURL(/\/learn$/);
  await expect(page.getByRole('button', { name: /ステージ 1-1/ }).locator('.stage__mark--done')).toBeVisible();
  await expect(page.locator('.learn__progress')).toContainText('1 /');
});

test('届かないプログラムは、クリアにならず、さいしょからやり直せる', async ({ page }, testInfo) => {
  await page.goto('/learn/tutorial_1');
  await page.locator('input[type=file]').setInputFiles(jsonFile(`short-${testInfo.project.name}`, SHORT));
  await page.getByRole('button', { name: /じっこう/ }).click();
  await expect(page.locator('.console')).toContainText('Program complete', { timeout: 15_000 });
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await page.getByRole('button', { name: /さいしょから/ }).click();
  await expect(page.getByRole('button', { name: /じっこう/ })).toBeEnabled();
});
