// Blockly の画面を見るための補助 (ブロックの文字の探し方とドラッグ)。
// 作業面とブロックの一覧は別の svg なので、どちらのブロックかを選び方で分ける。

import type { Locator, Page } from '@playwright/test';

/** 作業面に置いたブロックの文字 (ブロックの一覧の中のブロックは数えない) */
export const onWorkspace = (page: Page, text: string): Locator => page.locator('svg.blocklySvg .blocklyBlockCanvas .blocklyText', { hasText: text });

/** ブロックの一覧の中のブロックの文字 */
export const inFlyout = (page: Page, text: string): Locator => page.locator('.blocklyFlyout .blocklyBlockCanvas .blocklyText', { hasText: text });

/** ブロックを、作業面の右上からの位置 (dx, dy) までドラッグする。grab はブロックのどこをつかむか (左上から) */
export async function dragToWorkspace(page: Page, block: Locator, dx: number, dy: number, grab: { x: number; y?: number } = { x: 5 }): Promise<void> {
  const src = await block.boundingBox();
  const ws = await page.locator('svg.blocklySvg').first().boundingBox();
  if (!src || !ws) throw new Error('ブロックか作業面が見つからない');
  await page.mouse.move(src.x + grab.x, src.y + (grab.y ?? src.height / 2));
  await page.mouse.down();
  await page.mouse.move(ws.x + ws.width - dx, ws.y + dy, { steps: 12 });
  await page.mouse.up();
}
