// 手引き (docs/handbook) の画面の画像を、見本のデータで撮り直す。
//   node scripts/handbook-shots.mjs              全部 (参加者の画面・主催者の画面・管理アプリ)
//   node scripts/handbook-shots.mjs participant  参加者の画面と依頼のページ (01〜11。08 の参加カードは admin で撮る)
//   node scripts/handbook-shots.mjs organizer    主催者の画面だけ (organizer-*.png)
//   node scripts/handbook-shots.mjs admin        管理アプリだけ (admin-*.png と、08-card.png)
//   --out <フォルダ>                              出力先 (既定は docs/handbook/images)
// 必要なもの: 先に `pnpm build` (参加者の画面・主催者の画面を配るため。管理アプリは、ここでビルドする)。
//   Playwright (e2e の依存。`pnpm --dir e2e exec playwright install chromium` で Chromium が入る)。
//
// 撮るたびに、手元にサーバーを立てる: 空のデータ (一時フォルダ)・その場で作った秘密鍵とトークン・空いているポート。
// 管理アプリも、一時フォルダの設定で動かすので、ふだんの設定 (本番のサーバーの URL やトークン) には触らない。
// 手引きの決まり: 画面の参加コード・一時コードは、撮る前に、使えない見本のコード (U を含む) に置き換える。
// 名前は見本 (実在の人のデータは使わない)。

import { spawn } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

// Windows では、ドライブ名を大文字にそろえる (小文字の場所から動かすと、管理アプリが自分の画面だと認めず、呼び出しを断るため)
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..').replace(/^[a-z]:/, (d) => d.toUpperCase());
const args = process.argv.slice(2);
const outIndex = args.indexOf('--out');
const outDir = path.resolve(outIndex >= 0 ? args[outIndex + 1] : path.join(root, 'docs', 'handbook', 'images'));
const targets = args.filter((a, i) => !a.startsWith('--') && !(outIndex >= 0 && i === outIndex + 1));
const want = (t) => targets.length === 0 || targets.includes(t);

// Playwright は e2e の依存から読む (ルートには入っていない)
const { chromium, _electron: electron } = createRequire(path.join(root, 'e2e', 'package.json'))('@playwright/test');

if (want('organizer') && !fs.existsSync(path.join(root, 'apps', 'organize-web', 'dist', 'index.html'))) {
  console.error('主催者の画面がビルドされていません。先に `pnpm build` を実行してください');
  process.exit(1);
}
fs.mkdirSync(outDir, { recursive: true });

// ---- 手元のサーバー ----

/** 空いているポート */
function freePort() {
  return new Promise((resolve, reject) => {
    const s = net.createServer();
    s.once('error', reject);
    s.listen(0, '127.0.0.1', () => {
      const { port } = s.address();
      s.close(() => resolve(port));
    });
  });
}

/** 空のデータで、サーバーを立てる。止めるときは stop() */
async function startServer() {
  const port = await freePort();
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'handbook-shots-data-'));
  const adminToken = crypto.randomBytes(24).toString('hex');
  const env = { ...process.env };
  // ふだんの環境変数 (本番向けの設定など) を持ち込まない
  for (const k of Object.keys(env)) if (k.startsWith('LEAGUE_') || k === 'PORT' || k === 'NODE_ENV') delete env[k];
  Object.assign(env, {
    PORT: String(port),
    LEAGUE_DATA_DIR: dataDir,
    LEAGUE_INVITE_SECRET: crypto.randomBytes(32).toString('base64'),
    LEAGUE_ADMIN_TOKEN: adminToken,
  });
  const child = spawn(process.execPath, ['--import', 'tsx', 'src/index.ts'], { cwd: path.join(root, 'apps', 'service'), env, stdio: ['ignore', 'pipe', 'pipe'] });
  let log = '';
  await new Promise((resolve, reject) => {
    const onData = (b) => {
      log += b.toString();
      if (log.includes('listening on')) resolve();
    };
    child.stdout.on('data', onData);
    child.stderr.on('data', (b) => (log += b.toString()));
    child.once('exit', (code) => reject(new Error(`サーバーが止まりました (${code})\n${log}`)));
    setTimeout(() => reject(new Error(`サーバーが立ち上がりません\n${log}`)), 60_000);
  });
  const base = `http://localhost:${port}`;
  return {
    base,
    adminToken,
    async admin(method, p, body) {
      const r = await fetch(`${base}/api/admin${p}`, { method, headers: { Authorization: `Bearer ${adminToken}`, 'Content-Type': 'application/json' }, body: body ? JSON.stringify(body) : undefined });
      const j = await r.json();
      if (!r.ok) throw new Error(`${p}: ${r.status} ${JSON.stringify(j)}`);
      return j;
    },
    /** 参加者としてログインして、ニックネームの申請・エントリーをする */
    async child(code, { nickname, source } = {}) {
      const login = await fetch(`${base}/api/league/login`, { method: 'POST', headers: { 'Content-Type': 'application/json', Origin: base }, body: JSON.stringify({ code }) });
      if (!login.ok) throw new Error(`login ${login.status} ${await login.text()}`);
      const cookie = login.headers.get('set-cookie')?.split(';')[0];
      const post = async (p, b) => {
        const r = await fetch(`${base}/api/league${p}`, { method: 'POST', headers: { 'Content-Type': 'application/json', Cookie: cookie, Origin: base }, body: JSON.stringify(b) });
        if (!r.ok) throw new Error(`${p} ${r.status} ${await r.text()}`);
      };
      if (nickname) await post('/me/nickname', { nickname });
      if (source) await post('/submissions', { language: 'javascript', source });
    },
    async stop() {
      child.kill();
      await new Promise((r) => (child.exitCode !== null ? r() : child.once('exit', r)));
      fs.rmSync(dataDir, { recursive: true, force: true });
    },
  };
}

/**
 * 画面の参加コード (5-5) ・主催者コード (5-5-5) ・一時コード (4-4) を、使えない見本のコードに置き換える (手引きの決まり)。
 * 文字は、参加コードが 0〜9 と I L O U を除く英字、主催者コードと一時コードが I O を除く英字と 2〜9。両方を拾えるよう、0-9A-Z で探す。
 * 置き換えたあとの見本 (SAMPU-… / SAMU-…) は、もう一度は置き換えない。
 */
async function maskCodes(page) {
  await page.evaluate(() => {
    const re = /[0-9A-Z]{5}-[0-9A-Z]{5}(-[0-9A-Z]{5})?/g;
    const dev = /\b[0-9A-Z]{4}-[0-9A-Z]{4}\b/g;
    const isSample = (m) => m.startsWith('SAMPU-') || m.startsWith('SAMU-');
    let n = 0;
    const texts = () => {
      const list = [];
      const w = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
      for (let t = w.nextNode(); t; t = w.nextNode()) list.push(t);
      return list;
    };
    for (const t of texts()) {
      t.nodeValue = t.nodeValue.replace(re, (m) => (isSample(m) ? m : m.length > 11 ? 'SAMPU-LEXXX-XXXXX' : `SAMPU-LE${String(++n).padStart(3, '0')}`));
    }
    for (const t of texts()) t.nodeValue = t.nodeValue.replace(dev, (m) => (isSample(m) ? m : 'SAMU-LEXX'));
    for (const i of document.querySelectorAll('input, textarea')) {
      if (isSample(i.value)) continue;
      if (/[0-9A-Z]{5}-[0-9A-Z]{5}/.test(i.value)) i.value = 'SAMPU-LEXXX-XXXXX';
      else if (/^[0-9A-Z]{4}-[0-9A-Z]{4}$/.test(i.value)) i.value = 'SAMU-LEXX';
    }
    // 置き換え漏れがあれば、撮らずに止める
    const all = document.body.innerText + '\n' + [...document.querySelectorAll('input, textarea')].map((i) => i.value).join('\n');
    const left = [...all.matchAll(re), ...all.matchAll(dev)].map((m) => m[0]).filter((m) => !isSample(m));
    if (left.length > 0) throw new Error(`見本に置き換えていないコードがあります: ${left.join(', ')}`);
  });
}

/**
 * 画面に描かれているもの (文字・入力欄・ボタン・枠のある要素) を囲む範囲 (ページの座標)。
 * 見えている範囲の中だけを見て、まわりに margin の余白を残す。
 */
async function contentClip(page, margin = 16) {
  return page.evaluate((m) => {
    const vw = innerWidth;
    const vh = innerHeight;
    let l = Infinity, t = Infinity, r = -Infinity, b = -Infinity;
    for (const el of document.body.querySelectorAll('*')) {
      // 閉じた <details> の中身は、見えなくても大きさを持つので、checkVisibility で見る
      if (!el.checkVisibility({ contentVisibilityAuto: true, opacityProperty: true, visibilityProperty: true })) continue;
      const cs = getComputedStyle(el);
      const rc = el.getBoundingClientRect();
      if (rc.width === 0 || rc.height === 0) continue;
      if (rc.bottom <= 0 || rc.top >= vh || rc.right <= 0 || rc.left >= vw) continue;
      const hasText = [...el.childNodes].some((n) => n.nodeType === Node.TEXT_NODE && n.textContent.trim());
      const drawn =
        hasText ||
        /^(INPUT|BUTTON|SELECT|TEXTAREA|IMG|SVG|HR|CANVAS)$/.test(el.tagName.toUpperCase()) ||
        parseFloat(cs.borderTopWidth) > 0 ||
        parseFloat(cs.borderBottomWidth) > 0;
      // 背景の色だけの入れ物 (ページの下まで伸びるものがある) は、数えない
      if (!drawn) continue;
      l = Math.min(l, rc.left);
      t = Math.min(t, rc.top);
      r = Math.max(r, Math.min(rc.right, vw));
      b = Math.max(b, Math.min(rc.bottom, vh));
    }
    if (!Number.isFinite(l)) return undefined;
    const x = Math.max(0, Math.floor(l - m));
    const y = Math.max(0, Math.floor(t - m));
    return {
      x: x + scrollX,
      y: y + scrollY,
      width: Math.min(vw, Math.ceil(r + m)) - x,
      height: Math.min(vh, Math.ceil(b + m)) - y,
    };
  }, margin);
}

/**
 * 画面のまとまり from〜to (同じなら 1 つ) を囲む範囲 (ページの座標)。
 * まとまりは、見出し (h2) の文で指す。'h1' はページの見出し、'details' は開いた設定。
 * 上は、ひとつ前のまとまりの影が写らないよう、狭くする。
 */
async function sectionClip(page, from, to = from) {
  return page.evaluate(
    ([a, b]) => {
      const find = (s) => {
        if (s === 'h1' || s === 'details') return document.querySelector(s);
        const h = [...document.querySelectorAll('h2')].find((e) => e.textContent.trim() === s);
        if (!h) throw new Error(`見出しがありません: ${s}`);
        return h.closest('section');
      };
      const r1 = find(a).getBoundingClientRect();
      const r2 = find(b).getBoundingClientRect();
      const m = 12;
      const x = Math.max(0, Math.min(r1.left, r2.left) - m);
      const y = Math.max(0, r1.top + scrollY - 6);
      return { x, y, width: Math.max(r1.right, r2.right) + m - x, height: r2.bottom + scrollY + m - y };
    },
    [from, to],
  );
}

/** 画面を出さない版 (headless shell) は英語の文字しか持たないので、ふつうの Chromium で動かし、ファイルを選ぶボタンなども日本語にする */
function launchJapaneseChromium() {
  return chromium.launch({ channel: 'chromium', args: ['--lang=ja'] });
}

// ---- 参加者の画面と依頼のページ (01〜11。organizer-guide.md・participant-handbook.md ほか) ----

/** 「作る」で読み込む見本のプログラム (Blockly の保存形式。毎ターン、ランダムに動く) */
const SAMPLE_PROGRAM = {
  blocks: {
    languageVersion: 0,
    blocks: [
      {
        type: 'server_join',
        x: 20,
        y: 20,
        fields: { room_token: 'mihon', map_id: 'auto_001', mode: 'auto', name: 'mihon' },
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

async function shootParticipant() {
  const srv = await startServer();
  const browser = await launchJapaneseChromium();
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'handbook-shots-program-'));
  try {
    // 見本のデータ: 仮IDの講習会。1 人目でログインして、マイページなどを撮る
    const issued = await srv.admin('POST', '/issue', {
      labels: Array.from({ length: 6 }, (_, i) => `A-${String(i + 1).padStart(2, '0')}`),
      groupName: '〇〇小 12/20',
      provisional: true,
    });
    const context = await browser.newContext({ viewport: { width: 1100, height: 900 }, deviceScaleFactor: 1, locale: 'ja-JP' });
    const page = await context.newPage();
    page.on('pageerror', (e) => console.log('pageerror', e.message));
    // height: 画面の高さ / trim: 描かれているもののまわりだけ / clip: 切り出す範囲
    const shot = async (name, { height, trim = false, clip } = {}) => {
      if (height) await page.setViewportSize({ width: 1100, height });
      await page.waitForTimeout(600);
      // 入力欄のフォーカスの枠を写さない
      await page.evaluate(() => document.activeElement instanceof HTMLElement && document.activeElement.blur());
      await maskCodes(page);
      const c = clip ?? (trim ? await contentClip(page) : undefined);
      await page.screenshot({ path: path.join(outDir, `${name}.png`), ...(c ? { clip: c, fullPage: true } : {}) });
      console.log('shot', name);
    };

    // 依頼のページ (入力例)
    await page.goto(`${srv.base}/league/request`);
    await page.getByLabel('お名前').first().fill('山田 花子 (見本)');
    await page.getByLabel('連絡先').first().fill('sample@example.com');
    await page.getByLabel('講習会の名前').fill('〇〇小 プログラミング講習会');
    await page.getByLabel('実施日').fill('2026-12-20');
    await page.getByLabel('グループの名前').fill('〇〇小 12/20');
    // 依頼のページは縦に長いので、PDF で字が読めるよう、狭い幅で、まとまりごとに分けて撮る
    await page.setViewportSize({ width: 720, height: 2600 });
    await page.evaluate(() => scrollTo(0, 0));
    await shot('01-request-top', { clip: await sectionClip(page, 'h1', '講習会') });
    await shot('01-request-people', { clip: await sectionClip(page, '参加する人') });
    await page.locator('summary').first().click();
    await shot('02-request-settings', { clip: await sectionClip(page, 'details') });

    // ログイン
    await page.goto(`${srv.base}/league/`);
    await page.getByRole('button', { name: 'はじめる' }).waitFor();
    await shot('03-login', { height: 640, trim: true });
    await page.locator('input').first().fill(issued.entries[0].code);
    await page.getByRole('button', { name: 'はじめる' }).click();
    await page.getByText('ニックネームを決めよう').waitFor();

    // マイページ: ヘッダーと、いちばん上の「ニックネームを決めよう」まで
    await page.setViewportSize({ width: 1100, height: 1300 });
    const bottom = await page.evaluate(() => {
      const h = [...document.querySelectorAll('h2,h3')].find((e) => e.textContent?.includes('ニックネームを決めよう'));
      return h?.closest('section,article,div[class]')?.getBoundingClientRect().bottom;
    });
    await shot('04-mypage-nickname', { clip: { x: 0, y: 0, width: 1100, height: Math.ceil((bottom ?? 340) + 10) } });

    await page.goto(`${srv.base}/league/ranking`);
    await page.waitForLoadState('networkidle');
    await shot('05-ranking', { height: 900 });

    await page.goto(`${srv.base}/league/guide`);
    await page.waitForLoadState('networkidle');
    await shot('06-guide', { height: 1100 });

    // マイページ: 名前と順位表の設定 (開いたところ)
    await page.goto(`${srv.base}/league/`);
    await page.getByText('名前と順位表の設定').first().click();
    await page.evaluate(() => [...document.querySelectorAll('summary')].find((s) => s.textContent?.includes('名前と順位表の設定'))?.scrollIntoView({ block: 'start' }));
    await shot('09-mypage-settings', { height: 900 });

    // 作る: 見本のプログラムを読み込んで、リーグにエントリー (名前の確認)
    const file = path.join(tmp, 'sample.json');
    fs.writeFileSync(file, JSON.stringify(SAMPLE_PROGRAM));
    await page.goto(`${srv.base}/create`);
    await page.locator('.blocklySvg').first().waitFor();
    await page.locator('input[type=file]').first().setInputFiles(file);
    await page.waitForTimeout(1500);
    await shot('07-create', { height: 800 });
    await page.getByRole('button', { name: 'リーグにエントリー' }).click();
    await page.getByText(/さんとしてエントリーします/).waitFor();
    await shot('11-entry-dialog', { height: 800 });

    // ログアウトの確認 (参加コードを見せて「メモした？」と聞く)
    await page.goto(`${srv.base}/league/`);
    await page.getByRole('button', { name: 'ログアウト' }).first().click();
    await page.getByText(/メモした/).waitFor();
    await shot('10-logout-confirm', { height: 700 });
  } finally {
    await browser.close();
    await srv.stop();
    fs.rmSync(tmp, { recursive: true, force: true });
  }
}

// ---- 主催者の画面 (organizer-guide.md) ----

async function shootOrganizer() {
  const srv = await startServer();
  const browser = await launchJapaneseChromium();
  try {
    const org = await srv.admin('POST', '/organizers', { name: '見本 プログラミング教室', settings: { freeGroups: true, issueCap: 50 } });
    const context = await browser.newContext({ viewport: { width: 1100, height: 820 }, deviceScaleFactor: 1, locale: 'ja-JP' });
    const page = await context.newPage();
    page.on('pageerror', (e) => console.log('pageerror', e.message));
    // 仮想のパスキー
    const cdp = await context.newCDPSession(page);
    await cdp.send('WebAuthn.enable');
    await cdp.send('WebAuthn.addVirtualAuthenticator', { options: { protocol: 'ctap2', transport: 'internal', hasResidentKey: true, hasUserVerification: true, isUserVerified: true, automaticPresenceSimulation: true } });
    // trim: 画面に描かれているもののまわりだけを切り出す (余白の大きい画面のため)
    const shot = async (name, { trim = false, ...opts } = {}, pg = page) => {
      await maskCodes(pg);
      const clip = trim ? await contentClip(pg) : undefined;
      await pg.screenshot({ path: path.join(outDir, `${name}.png`), ...opts, ...(clip ? { clip, fullPage: true } : {}) });
      console.log('shot', name);
    };

    await page.goto(`${srv.base}/organize/`);
    await page.getByText('パスキーでログイン').waitFor();
    await shot('organizer-1-login', { trim: true });

    await page.getByRole('button', { name: '主催者コードで登録する' }).click();
    await page.getByLabel('主催者コード').fill(org.code.code);
    await page.getByLabel('この端末の名前').fill('自分のノートパソコン');
    await shot('organizer-2-register', { trim: true });
    await page.getByText('パスキーを作って、はじめる').click();
    await page.getByText('担当の講座').waitFor();

    // 講座を作る
    await page.getByRole('button', { name: '新しい講座' }).click();
    await page.getByLabel(/講座の名前/).fill('見本 12/20 講習会');
    await page.getByLabel(/ログインを残す長さ/).selectOption('browser');
    await shot('organizer-3-new-group', { fullPage: true });
    await page.getByRole('button', { name: '作る' }).click();
    await page.getByText('「見本 12/20 講習会」を作りました').waitFor();
    await shot('organizer-4-groups', { trim: true });

    // 発行
    await page.getByRole('button', { name: /見本 12\/20 講習会/ }).click();
    await page.getByRole('heading', { name: '参加コードを発行する' }).waitFor();
    await page.locator('textarea').fill(['A01', 'A02', 'A03', 'A04', 'A05', 'A06'].join('\n'));
    await page.getByLabel(/仮IDとして発行する/).check();
    const issued = page.waitForResponse((r) => r.url().endsWith('/api/organizer/issue'));
    await page.getByRole('button', { name: '6 人を発行する' }).click();
    const codes = [...new Set((await (await issued).json()).entries.map((e) => e.code))];
    await page.getByText('6 人に発行しました').scrollIntoViewIfNeeded();
    await shot('organizer-5-issued', { trim: true });

    // 参加者が、ニックネームを申し込む (見本の名前。1 件は本名らしい名前の警告を見せる)
    await srv.child(codes[0], { nickname: 'そらとぶペンギン' });
    await srv.child(codes[1], { nickname: '田中太郎' });
    await srv.child(codes[2]);
    await page.getByRole('button', { name: '閉じる' }).first().click();
    await page.reload();
    await page.getByText('パスキーでログイン').click();
    await page.getByText('担当の講座').waitFor();
    await page.getByRole('button', { name: /見本 12\/20 講習会/ }).click();
    await page.getByText(/名前の申請 \(2 件\)/).waitFor();
    // 1 人のログインを解除しておく (最後のログインの列に、違いが出る)
    await page.locator('input[type=checkbox]').nth(1).check();
    await page.getByRole('button', { name: 'ログインを解除', exact: true }).click();
    await page.getByText('1 人のログインを解除しました').waitFor();
    await page.locator('input[type=checkbox]').nth(1).uncheck();
    await shot('organizer-6-group', { fullPage: true });

    // 設定を狭めると、何が起きるかが出る
    await page.getByRole('tab', { name: '講座の設定' }).click();
    await page.getByRole('button', { name: '名前と設定を変える' }).click();
    await page.locator('fieldset').filter({ hasText: '順位表にのせる範囲' }).getByLabel('いちばん広い範囲').selectOption('none');
    await page.getByText(/順位表から、/).scrollIntoViewIfNeeded();
    await shot('organizer-7-settings-impact');
    await page.getByRole('button', { name: 'やめる' }).click();

    // 対戦の記録の部品 (後から読み込む) が、画面の守り (CSP) で止まらないか
    await page.getByRole('tab', { name: '順位表・対戦の記録' }).click();
    await page.locator('section').filter({ hasText: '対戦の記録' }).getByRole('button', { name: '見る' }).click();
    await page.getByText('対戦の記録はありません').waitFor();

    // 端末と通知 (一時コードを出す)
    await page.getByRole('button', { name: '端末と通知' }).click();
    await page.getByText(/パスキー \(1 \/ 5\)/).waitFor();
    await page.getByRole('button', { name: '一時コードを出す' }).click();
    await page.locator('.device-code .big').waitFor();
    const deviceCode = (await page.locator('.device-code .big').textContent()).trim();
    await shot('organizer-8-account');

    // 2 台目の端末で、一時コードを入れる
    const ctx2 = await browser.newContext({ viewport: { width: 1100, height: 820 }, deviceScaleFactor: 1, locale: 'ja-JP' });
    const p2 = await ctx2.newPage();
    await p2.goto(`${srv.base}/organize/`);
    await p2.getByRole('button', { name: '一時コードで入る' }).click();
    await p2.getByLabel('一時コード').fill(deviceCode);
    await p2.getByLabel(/この端末の名前/).fill('家のパソコン');
    await shot('organizer-9-device', { trim: true }, p2);
    await ctx2.close();
  } finally {
    await browser.close();
    await srv.stop();
  }
}

// ---- 管理アプリ (operator-handbook.md) ----

async function shootAdmin() {
  const appDir = path.join(root, 'apps', 'admin');
  // 管理アプリをビルドする (build.mjs は、読み込むとビルドする)
  await import(pathToFileURL(path.join(appDir, 'build.mjs')).href);
  const srv = await startServer();
  const userData = fs.mkdtempSync(path.join(os.tmpdir(), 'handbook-shots-admin-'));
  let app;
  try {
    // 見本のデータ: 仮IDの講習会 (名前の申請 4 件・エントリー 4 人) と、名前で発行したグループ
    const source = fs.readFileSync(path.join(root, 'packages', 'driver', 'fixtures', 'blockly_template.js'), 'utf8');
    const a = await srv.admin('POST', '/issue', { labels: Array.from({ length: 12 }, (_, i) => `A-${String(i + 1).padStart(2, '0')}`), groupName: '○○小 12/20', provisional: true });
    const b = await srv.admin('POST', '/issue', { labels: ['つばさ', 'さくら', 'ひかり', 'はやぶさ'], groupName: '△△教室 12/21' });
    const codeOf = (r, label) => r.entries.find((e) => e.nickname === label).code;
    for (const [label, nickname] of Object.entries({ 'A-01': 'ゆうき', 'A-02': 'みおん', 'A-03': 'そうた', 'A-04': 'ことは' })) await srv.child(codeOf(a, label), { nickname });
    for (const label of ['A-05', 'A-06', 'A-07', 'A-08']) await srv.child(codeOf(a, label), { source });
    for (const label of ['さくら', 'ひかり', 'はやぶさ']) await srv.child(codeOf(b, label), { source });

    const env = { ...process.env };
    delete env.ELECTRON_RUN_AS_NODE;
    const executablePath = createRequire(path.join(appDir, 'package.json'))('electron');
    // 画像の大きさを、撮る PC の表示倍率によらずそろえる (1.25 倍)
    app = await electron.launch({ executablePath, args: [appDir, `--user-data-dir=${userData}`, '--force-device-scale-factor=1.25'], env });
    const page = await app.firstWindow();
    page.on('pageerror', (e) => console.log('pageerror', e.message));
    const size = (w, h) => app.evaluate(({ BrowserWindow }, [w2, h2]) => BrowserWindow.getAllWindows()[0].setContentSize(w2, h2), [w, h]);
    await size(1100, 700);

    // 接続の設定 (手元のサーバー)
    await page.getByText('サーバーの URL', { exact: true }).waitFor();
    await page.locator('input').nth(0).fill(srv.base);
    await page.locator('input[type=password]').fill(srv.adminToken);
    await page.getByRole('button', { name: '保存', exact: true }).click();
    await page.waitForTimeout(1500);

    const nav = (label) => page.locator('.nav__item', { hasText: label }).first().click();
    const tab = (label) => page.locator('.tabs__item, .seg__item', { hasText: label }).first().click();
    const shot = async (name, h) => {
      await size(1100, h);
      await page.waitForTimeout(900);
      await maskCodes(page);
      await page.screenshot({ path: path.join(outDir, `${name}.png`) });
      console.log('shot', name);
    };

    await nav('ホーム');
    await page.locator('.todo .card__value').waitFor(); // サーバーの答えが届いて、カードが出るまで待つ
    await shot('admin-1-home', 560);

    await nav('確認待ち');
    await page.waitForTimeout(500);
    await tab('名前の申請');
    await page.getByText('ゆうき').waitFor();
    await shot('admin-2-confirm', 640);

    await nav('参加者');
    await page.getByText('つばさ').first().waitFor();
    await shot('admin-3-people', 760);

    await nav('グループ');
    await page.getByText('○○小 12/20').first().waitFor();
    await shot('admin-4-groups', 520);

    await tab('コードを発行');
    await page.waitForTimeout(500);
    const sel = page.locator('select').first();
    await sel.selectOption(await sel.locator('option', { hasText: '○○小 12/20' }).first().getAttribute('value'));
    await page.getByText('仮IDで作る', { exact: false }).first().click();
    await shot('admin-5-issue', 576);

    // 参加カード (08-card): 2 人ぶん発行して、印刷用のカードだけを撮る (カードが横に伸びないよう、幅を狭めて撮る)
    await page.getByLabel('頭文字').fill('A-');
    await page.getByLabel('人数').fill('2');
    await page.getByLabel('最初の番号').fill('13');
    await page.getByRole('button', { name: '2 人ぶん発行する' }).click();
    await page.getByRole('alertdialog').getByRole('button', { name: '発行する' }).click();
    await page.getByRole('button', { name: '印刷用カードを表示' }).click();
    await size(820, 700);
    await page.emulateMedia({ media: 'print' });
    await maskCodes(page);
    // 手元のサーバーの URL は、見本の URL にする
    await page.evaluate((base) => {
      for (const p of document.querySelectorAll('.cards p')) p.textContent = p.textContent.replace(base, 'https://example.com');
    }, srv.base);
    await page.locator('.cards').screenshot({ path: path.join(outDir, '08-card.png') });
    await page.emulateMedia({ media: 'screen' });
    console.log('shot 08-card');

    await nav('サーバー');
    await page.waitForTimeout(500);
    await tab('公開と受付');
    await page.getByText('一般参加の受付').waitFor();
    await shot('admin-6-server-public', 860);
  } finally {
    await app?.close();
    await srv.stop();
    fs.rmSync(userData, { recursive: true, force: true });
  }
}

if (want('participant')) await shootParticipant();
if (want('organizer')) await shootOrganizer();
if (want('admin')) await shootAdmin();
console.log(`出力先: ${outDir}`);
