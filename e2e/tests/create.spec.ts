import { expect, test } from '@playwright/test';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { dragToWorkspace, inFlyout, onWorkspace } from './blockly';

// 作業面に置いたブロックの文字 (ブロックの一覧の中のブロックは数えない。Scratch風では一覧がいつも開いている)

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
  await page.getByRole('link', { name: /作る/ }).first().click();
  await expect(page).toHaveURL(/\/create$/);

  // Blockly が表示される
  await expect(page.locator('.blocklySvg')).toBeVisible();

  // プログラム(.json)を読み込む
  const file = path.join(os.tmpdir(), `blockly-chaser-e2e-${testInfo.project.name}.json`);
  fs.writeFileSync(file, JSON.stringify(PROGRAM));
  await page.locator('input[type=file]').setInputFiles(file);
  await expect(onWorkspace(page, '自分のターンを待つ').first()).toBeVisible();

  await page.screenshot({ path: testInfo.outputPath('before-run.png') });

  // 実行すると、盤面が出てターンが減っていく
  await page.getByRole('button', { name: /実行/ }).click();
  await expect(page.getByRole('button', { name: /止める/ })).toBeVisible();
  const turns = page.locator('.turns b');
  await expect(turns).toBeVisible({ timeout: 15_000 });
  const first = Number(await turns.textContent());
  await expect.poll(async () => Number(await turns.textContent()), { timeout: 20_000 }).toBeLessThan(first);

  await page.screenshot({ path: testInfo.outputPath('running.png') });

  // 止めると実行ボタンに戻る
  await page.getByRole('button', { name: /止める/ }).click();
  await expect(page.getByRole('button', { name: /実行/ })).toBeVisible();
  await expect(page.locator('.console')).toContainText('Stop Program');
});

test('保存した .blch を読み込み直せる', async ({ page }, testInfo) => {
  await page.goto('/create');
  const file = path.join(os.tmpdir(), `blockly-chaser-e2e-save-${testInfo.project.name}.json`);
  fs.writeFileSync(file, JSON.stringify(PROGRAM));
  await page.locator('input[type=file]').setInputFiles(file);
  await expect(onWorkspace(page, '自分のターンを待つ').first()).toBeVisible();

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
  await expect(onWorkspace(page, '自分のターンを待つ')).toHaveCount(0);
  await page.locator('input[type=file]').setInputFiles(saved);
  await expect(onWorkspace(page, '自分のターンを待つ').first()).toBeVisible();
});

function programFile(testInfo: import('@playwright/test').TestInfo): string {
  const file = path.join(os.tmpdir(), `blockly-chaser-e2e-py-${testInfo.project.name}.json`);
  fs.writeFileSync(file, JSON.stringify(PROGRAM));
  return file;
}

test('ブロック → Python: Python で見る → コピー用のコードが出て、Python で編集に渡せる', async ({ page }, testInfo) => {
  await page.goto('/create');
  await expect(page.locator('.blocklySvg')).toBeVisible();

  // ブロックがないときは、案内が出る
  await page.getByRole('button', { name: /Python で見る/ }).click();
  await expect(page.getByRole('alert')).toContainText('ブロックがありません');

  await page.locator('input[type=file]').setInputFiles(programFile(testInfo));
  await expect(onWorkspace(page, '自分のターンを待つ').first()).toBeVisible();
  await page.getByRole('button', { name: /Python で見る/ }).click();
  const dialog = page.getByRole('dialog', { name: 'Python のコード' });
  await expect(dialog).toBeVisible();
  // 長い説明文の下にコード本体が続く (エディタは見えている行だけを描くので、先頭の行で確かめる)
  await expect(dialog.locator('.cm-content')).toContainText('from lib.pyCHaser import *');
  await page.screenshot({ path: testInfo.outputPath('python-preview.png') });

  // Esc で閉じる
  await page.keyboard.press('Escape');
  await expect(dialog).toHaveCount(0);

  // Python で編集 → つくる (Python) にコードが入っている
  await page.getByRole('button', { name: /Python で見る/ }).click();
  page.once('dialog', (d) => void d.accept());
  await page.getByRole('button', { name: 'Python で編集' }).click();
  await expect(page).toHaveURL(/\/create\/python$/);
  await expect(page.locator('.cm-content')).toContainText('from lib.pyCHaser import *');
  const saved = await page.evaluate(() => localStorage.getItem('blockly-chaser.python.code') ?? '');
  expect(saved).toContain('map_info = player.get_ready()');
  expect(saved).toContain('player.walk(random.choice(__noblock))');

  // 変換したコードは、そのまま実行できる (ひとりで練習 → 盤面が進む)
  const run = page.getByRole('button', { name: /実行/ });
  await expect(run).toBeVisible({ timeout: 60_000 });
  await run.click();
  const turns = page.locator('.turns b');
  await expect(turns).toBeVisible({ timeout: 30_000 });
  const first = Number(await turns.textContent());
  await expect.poll(async () => Number(await turns.textContent()), { timeout: 30_000 }).toBeLessThan(first);
});

test('ブロック → Python: 設定の変換で、保存したファイルを .py にできる', async ({ page }, testInfo) => {
  await page.goto('/settings');
  const download = page.waitForEvent('download');
  await page.locator('input[type=file][accept*="blch"]').setInputFiles(programFile(testInfo));
  const d = await download;
  expect(d.suggestedFilename()).toMatch(/\.py$/);
  const text = fs.readFileSync(await d.path(), 'utf8');
  expect(text).toContain('def main(port, name, host):');
  expect(text).toContain("default='E2E'");
  await expect(page.locator('.notice')).toContainText('Python に変換しました');
});

test('ブロック → Python: 日本語の変数名は、辞書 (kuromoji) でローマ字になる (ブラウザ)', async ({ page }, testInfo) => {
  test.setTimeout(120_000);
  const withVariable = {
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
                  infinite_loop_content: { block: { type: 'variables_set', fields: { VAR: { id: 'v1' } }, inputs: { VALUE: { block: { type: 'math_number', fields: { NUM: 3 } } } } } },
                },
              },
            },
          },
        },
      ],
    },
    variables: [{ name: 'てきのかず', id: 'v1' }],
  };
  const file = path.join(os.tmpdir(), `blockly-chaser-e2e-var-${testInfo.project.name}.json`);
  fs.writeFileSync(file, JSON.stringify(withVariable));

  await page.goto('/create');
  await expect(page.locator('.blocklySvg')).toBeVisible();
  await page.locator('input[type=file]').setInputFiles(file);
  await page.getByRole('button', { name: /Python で見る/ }).click();
  await expect(page.getByRole('dialog', { name: 'Python のコード' })).toBeVisible({ timeout: 60_000 });

  page.once('dialog', (d) => void d.accept());
  await page.getByRole('button', { name: 'Python で編集' }).click();
  await expect(page).toHaveURL(/\/create\/python$/);
  const saved = await page.evaluate(() => localStorage.getItem('blockly-chaser.python.code') ?? '');
  expect(saved).toMatch(/^ +teki_noka_zu = 3$/m);
  expect(saved).not.toMatch(/_E3_81/); // 16 進の名前にならない
});

test('Scratch風: 関数を置いてブロックの一覧が作り直されても、一覧は崩れない', async ({ page }) => {
  await page.goto('/create');
  await page.locator('.blocklySvg').first().waitFor();
  await expect(inFlyout(page, '何かする')).toHaveCount(2);

  // 関数の分類を開いて、関数の定義を作業面にドラッグする
  await page.locator('.blocklyToolboxCategory', { hasText: '関数' }).click();
  await page.waitForTimeout(800);
  await dragToWorkspace(page, inFlyout(page, '関数').first(), 150, 120);
  // 作業場が狭いと、ブロックを置いたところで一覧が閉じるので、もう一度開く (閉じている間は作り直さず、開くときに作り直す)
  await page.locator('.blocklyToolboxCategory', { hasText: '関数' }).click();

  // 一覧が作り直され、呼び出しのブロックが増える。ほかのブロックは、それぞれ 1 つずつのまま
  // (前は、テンプレートの先頭のコメントブロックが、下のプログラムごと「コメント文」の場所で使い回され、一覧が重なって崩れた)
  await expect(inFlyout(page, '何かする')).toHaveCount(3);
  await expect(inFlyout(page, 'コメント文')).toHaveCount(1);
  await expect(inFlyout(page, 'アイテム発見')).toHaveCount(1);
});

test('Scratch風: 作業場が狭いと、ブロックの一覧は開け閉めになる (分類で開き、置くと閉じる)', async ({ page }) => {
  const flyout = page.locator('.blocklyFlyout').first();
  // 横向きの iPad の大きさ (作業場は 700px より狭い): 最初は閉じている
  await page.setViewportSize({ width: 1024, height: 768 });
  await page.goto('/create');
  await page.locator('.blocklySvg').first().waitFor();
  await expect(flyout).toBeHidden();
  await expect(page.locator('.blocklyToolboxSelected')).toHaveCount(0);

  // 分類を押すと、その分類が選ばれて開く
  await page.locator('.blocklyToolboxCategory', { hasText: '繰り返し' }).click();
  await expect(flyout).toBeVisible();
  await expect(page.locator('.blocklyToolboxSelected')).toHaveText('繰り返し');

  // ブロックを作業面に置くと、閉じる
  await dragToWorkspace(page, inFlyout(page, 'ずっと繰り返す').first(), 120, 150, { x: 5, y: 5 });
  await expect(onWorkspace(page, 'ずっと繰り返す')).toHaveCount(1);
  await expect(flyout).toBeHidden();

  // 広い画面にすると、いつも開いている
  await page.setViewportSize({ width: 1440, height: 900 });
  await expect(flyout).toBeVisible();
});
