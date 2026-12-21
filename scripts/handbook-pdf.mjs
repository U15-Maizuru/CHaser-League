// docs/handbook の手引き (Markdown) を、配るための PDF にする。出力は docs/handbook/pdf/ (git の管理外。リポジトリには入れない)。
//   node scripts/handbook-pdf.mjs            すべての手引き
//   node scripts/handbook-pdf.mjs organizer  ファイル名に「organizer」を含むものだけ
// 必要なもの: pandoc (PATH にあること)、Playwright の Chromium (e2e の依存。`pnpm --dir e2e exec playwright install chromium` で入る)

import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath, pathToFileURL } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const srcDir = path.join(root, 'docs', 'handbook');
const outDir = path.join(srcDir, 'pdf');
const filter = process.argv[2];
// 1 ページに収めたい手引き。縮める割合は、1 ページに収まるいちばん大きいものを、刷るたびに測って決める
// (決め打ちにすると、文が短いときも小さく刷られて読みにくい)
const ONE_PAGE = new Set(['guardian-notice', 'workshop-sheet']);
// A4 から余白を引いた、刷れる範囲 (CSS の px。1mm = 96/25.4px)
const MM = 96 / 25.4;
const MARGIN = { top: 16, bottom: 16, left: 15, right: 15 }; // mm
const PRINT_W = (210 - MARGIN.left - MARGIN.right) * MM;
const PRINT_H = (297 - MARGIN.top - MARGIN.bottom) * MM;
// 画面の写しの大きさ
const IMG = {
  /** 幅の上限 (刷れる幅に対する割合) */
  maxWidth: 0.85,
  /** 高さの上限 (mm)。縦に長い写しが 1 ページを占めて、前のページの下が空かないように抑える */
  maxHeight: 100,
  /** 縦に長い写しに許す高さの上限 (mm。ほぼ 1 ページ) */
  tallMaxHeight: 230,
  /** これより小さく (元の大きさに対する割合) 刷ると、写しの字が読めない */
  readable: 0.6,
  /** ページの残りに収めるために縮めるときの、下限 (元の大きさに対する割合) */
  minShrink: 0.45,
};
/** 見出しと 1 列目で、折り返さない短い項目名の文字数 */
const NOWRAP_CHARS = 12;

/** 1 ページに収まる、いちばん大きい縮める割合 (1 から 0.02 ずつ下げて、幅を合わせて高さを測る) */
async function fitOnePage(page) {
  await page.emulateMedia({ media: 'print' });
  for (let scale = 1; scale > 0.5; scale -= 0.02) {
    await page.setViewportSize({ width: Math.floor(PRINT_W / scale), height: 800 });
    const height = await page.evaluate(() => document.documentElement.scrollHeight);
    // 少しゆとりを見る (改行の位置が、測ったときと刷るときで少しずれることがある)
    if (height * scale <= PRINT_H * 0.97) return Number(scale.toFixed(2));
  }
  return 0.5;
}

/**
 * 縦に長い写し (依頼のページの設定など) は、高さの上限で元の大きさの readable より小さくなると字が読めないので、
 * 幅の上限で決まる大きさ (ただし元の 7 割まで) になるところまで、高くしてよい (tallMaxHeight まで)。
 * 幅で縮んでいる写しは、高くしても大きくならないので、そのまま。
 * 読み込みを待つので、画像の大きさを使うほかの処理より先に呼ぶ。
 */
async function enlargeTallImages(page) {
  await page.evaluate(
    async ({ IMG, mm, printW }) => {
      for (const img of document.images) {
        await img.decode().catch(() => {});
        const byHeight = (IMG.maxHeight * mm) / img.naturalHeight;
        const byWidth = (printW * IMG.maxWidth) / img.naturalWidth;
        if (byHeight < IMG.readable && byWidth > byHeight) {
          img.style.maxHeight = `${Math.min(IMG.tallMaxHeight * mm, img.naturalHeight * Math.min(0.7, byWidth))}px`;
        }
      }
    },
    { IMG, mm: MM, printW: PRINT_W },
  );
}

/** 見出しと 1 列目の短い項目名に、折り返さない印 (CSS の .nowrap) を付ける */
async function markShortCells(page) {
  await page.evaluate((max) => {
    for (const c of document.querySelectorAll('th, td:first-child')) {
      if (c.textContent.trim().length <= max) c.classList.add('nowrap');
    }
  }, NOWRAP_CHARS);
}

/**
 * 画像がページの残りに入らず次のページに送られると、前のページの下が大きく空く。
 * 残りが画像の 6 割以上 (かつ 50mm 以上。縮めた画像が元の minShrink 以上) あれば、画像を残りの高さまで縮めて、そのページに収める。
 * ページの切れ目は、刷るときと同じ幅で並べたときの位置から見積もる。画像を次のページに送るときは、
 * それで後ろがずれる分 (送った分の空き) を足していく。表の行などの小さなずれは見ないので、少しゆとりを取る。
 */
async function fitImagesToPages(page) {
  await page.emulateMedia({ media: 'print' });
  await page.setViewportSize({ width: Math.floor(PRINT_W), height: 800 });
  await page.evaluate(
    ({ pageH, mm, minShrink }) => {
      let shift = 0;
      for (const img of document.images) {
        const r = img.getBoundingClientRect();
        const cs = getComputedStyle(img);
        const top = r.top + scrollY - parseFloat(cs.marginTop) + shift;
        const h = r.height + parseFloat(cs.marginTop) + parseFloat(cs.marginBottom);
        const pageEnd = (Math.floor(top / pageH) + 1) * pageH;
        if (top + h <= pageEnd) continue;
        const room = pageEnd - top - 6 * mm;
        const imgRoom = room - (h - r.height);
        if (room >= 50 * mm && room >= h * 0.6 && imgRoom >= img.naturalHeight * minShrink) {
          img.style.maxHeight = `${imgRoom}px`;
        } else {
          shift += pageEnd - top;
        }
      }
    },
    { pageH: PRINT_H, mm: MM, minShrink: IMG.minShrink },
  );
}

const CSS = `
body{font-family:"Yu Gothic UI","Meiryo","Noto Sans JP",sans-serif;font-size:10.5pt;line-height:1.7;color:#222;max-width:none;margin:0}
h1{font-size:20pt;border-bottom:3px solid #1c1f3d;padding-bottom:4px}
h2{font-size:15pt;border-bottom:1px solid #999;margin-top:1.6em;page-break-after:avoid}
h3{font-size:12pt;margin-top:1.2em;page-break-after:avoid}
table{border-collapse:collapse;width:100%;margin:8px 0;font-size:9.5pt;table-layout:auto}
/* pandoc が付ける列の幅 (Markdown の区切りの長さから決まる) は使わず、中身に合わせる */
col{width:auto!important}
tr{page-break-inside:avoid}
th,td{border:1px solid #bbb;padding:4px 7px;vertical-align:top}
th{background:#eef0f7}
/* 見出しと 1 列目の短い項目名は、途中で折り返さない (「なくし / た」「30〜50 / 分」のような切れ方を防ぐ)。
   どれが短いかは、刷る前に文字の数で決めて、この印を付ける。長いものは、ふつうに折り返す */
.nowrap{white-space:nowrap}
blockquote{border-left:4px solid #f0b400;background:#fff8e0;margin:8px 0;padding:4px 12px}
/* 日本語は等幅の代わりのフォントにすると字の間が空くので、本文と同じフォントで出す */
code{font-family:Consolas,"Yu Gothic UI","Meiryo",monospace;background:#f1f1f5;padding:0 3px;border-radius:3px;font-size:9.5pt}
pre{background:#f1f1f5;padding:8px;white-space:pre-wrap;font-size:9pt;page-break-inside:avoid}
/* 大きさの上限は IMG。縦に長い写しと、ページの残りに収める写しは、刷る前に個別に変える */
img{max-width:${IMG.maxWidth * 100}%;max-height:${IMG.maxHeight}mm;width:auto;height:auto;border:1px solid #ccc;display:block;margin:8px auto;page-break-inside:avoid}
hr{border:0;border-top:1px solid #ccc}
`;

const files = fs
  .readdirSync(srcDir)
  .filter((f) => f.endsWith('.md') && f !== 'README.md' && (!filter || f.includes(filter)));
if (files.length === 0) {
  console.error('対象の手引きがありません');
  process.exit(1);
}

// Playwright は e2e の依存から読む (ルートには入っていない)
const { chromium } = createRequire(path.join(root, 'e2e', 'package.json'))('@playwright/test');

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'handbook-'));
const cssFile = path.join(tmp, 'doc.css');
fs.writeFileSync(cssFile, CSS);
fs.mkdirSync(outDir, { recursive: true });

const browser = await chromium.launch();
try {
  for (const f of files) {
    const base = f.replace(/\.md$/, '');
    const title = (fs.readFileSync(path.join(srcDir, f), 'utf8').match(/^# (.+)$/m) ?? [, base])[1];
    const html = path.join(tmp, `${base}.html`);
    // 画像は、手引きと同じフォルダから相対で読むので、手引きのあるフォルダで pandoc を動かす
    // 別の手引き (相対の .md) へのリンクは、PDF では機能せず、作った PC の一時フォルダを指してしまうので、文字だけにする
    const md = fs
      .readFileSync(path.join(srcDir, f), 'utf8')
      .replace(/\[([^\]]+)\]\((?!https?:|mailto:|#)[^)]*\.md(?:#[^)]*)?\)/g, '$1');
    execFileSync(
      'pandoc',
      ['-f', 'gfm', '-t', 'html5', '-s', '--metadata', `pagetitle=${title}`, '--metadata', 'lang=ja', '-c', cssFile, '--embed-resources', '-o', html],
      { cwd: srcDir, input: md, stdio: ['pipe', 'inherit', 'inherit'] },
    );
    const page = await browser.newPage();
    await page.goto(pathToFileURL(html).href);
    await enlargeTallImages(page);
    await markShortCells(page);
    // 1 ページの手引きは全体を縮めて収める。ほかは、画像をページの残りに収める
    let scale = 1;
    if (ONE_PAGE.has(base)) scale = await fitOnePage(page);
    else await fitImagesToPages(page);
    await page.pdf({
      path: path.join(outDir, `${base}.pdf`),
      format: 'A4',
      scale,
      margin: Object.fromEntries(Object.entries(MARGIN).map(([k, v]) => [k, `${v}mm`])),
      printBackground: true,
      displayHeaderFooter: true,
      headerTemplate: '<span></span>',
      footerTemplate: '<div style="font-size:8px;width:100%;text-align:center"><span class="pageNumber"></span> / <span class="totalPages"></span></div>',
    });
    await page.close();
    console.log(`作りました: docs/handbook/pdf/${base}.pdf`);
  }
} finally {
  await browser.close();
  fs.rmSync(tmp, { recursive: true, force: true });
}
