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
  await expect(page.getByRole('heading', { name: '学ぶ' })).toBeVisible();
  await expect(page.getByRole('region', { name: 'ステージ 1', exact: true })).toBeVisible();
  await page.getByRole('button', { name: /ステージ 1-1/ }).click();
  await expect(page.getByText('アイテムを 1 個ゲットしてクリア')).toBeVisible();
  await page.locator('.detail').getByRole('link', { name: /始める/ }).click();
  await expect(page).toHaveURL(/\/learn\/tutorial_1$/);
  await expect(page.locator('.blocklySvg')).toBeVisible();
});

test('ステージ 1-1: 解答を読み込んで実行するとクリアでき、一覧にクリアずみが付く', async ({ page }, testInfo) => {
  await page.goto('/learn/tutorial_1');
  await expect(page.locator('.blocklySvg')).toBeVisible();
  await page.locator('input[type=file]').setInputFiles(jsonFile(`ok-${testInfo.project.name}`, SOLUTION));
  await expect(page.locator('.stageinfo__blocks b')).toHaveText('2');

  await page.getByRole('button', { name: /実行/ }).click();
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
  await page.getByRole('button', { name: /実行/ }).click();
  await expect(page.locator('.console')).toContainText('Program complete', { timeout: 15_000 });
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await page.getByRole('button', { name: /最初から/ }).click();
  await expect(page.getByRole('button', { name: /実行/ })).toBeEnabled();
});

test('ランダム配置のステージ: 一覧で「出るかもしれない場所」が ? で見える', async ({ page }) => {
  await page.goto('/learn');
  await page.getByRole('button', { name: /ステージ 4-1/ }).click();
  const detail = page.locator('.detail');
  await expect(detail).toContainText('ランダム');
  await expect(detail.locator('.mappreview__ghost')).toHaveCount(4); // ステージ 4-1 のアイテムの候補は4か所
  // 固定のステージには出ない (狭い画面では詳細が上に重なるので、開き直してから選ぶ)
  await page.goto('/learn');
  await page.getByRole('button', { name: /ステージ 1-1/ }).click();
  await expect(page.locator('.detail .mappreview__ghost')).toHaveCount(0);
});

test('ランダム配置のステージ: ステージ画面に札が出て、決まったマスが弾む', async ({ page }) => {
  await page.goto('/learn/tutorial_14');
  await expect(page.locator('.chip--random')).toBeVisible();
  await expect(page.locator('.cell--pop')).toHaveCount(1); // アイテムが1つ決まった
  // 固定のステージには出ない
  await page.goto('/learn/tutorial_1');
  await expect(page.locator('.chip--random')).toHaveCount(0);
  await expect(page.locator('.cell--pop')).toHaveCount(0);
});
