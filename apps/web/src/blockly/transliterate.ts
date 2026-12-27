// 変数名・関数名のローマ字化 (旧版 generators/name_transliterator.js の移植)。
//
// Blockly の名前の安全化は、日本語などの 2 バイト文字を UTF-8 の 16 進にしてしまう (例: "２倍" → "_EF_BC_92_E5_80_8D")。
// そこで、名前を NFKC で正規化 (全角→半角) し、日本語が残るときは kuroshiro でヘボン式のローマ字にしてから渡す
// (例: "てきのかず" → "teki_no_kazu")。
//
// 辞書 (約 18MB) は、日本語の名前が実際に出てきたときだけ読み込む。読み込めなかったときは、正規化だけで動く。

import * as Blockly from 'blockly/core';
import { keepOffline } from '../offline';

/** 日本語の文字列をローマ字 (空白区切り) にする。テストでは差し替えられる */
export type Romanizer = (text: string) => Promise<string>;

const cache = new Map<string, string>();
let romanizer: Romanizer | null = null;
let loading: Promise<Romanizer | null> | null = null;

const isAscii = (s: string): boolean => /^[\x00-\x7F]*$/.test(s);

/** テスト用: ローマ字化の方法を差し替える (null で元に戻す) */
export function setRomanizer(r: Romanizer | null): void {
  romanizer = r;
  loading = r ? Promise.resolve(r) : null;
  cache.clear();
}

function loadScript(src: string): Promise<void> {
  return new Promise((resolve, reject) => {
    const s = document.createElement('script');
    s.src = src;
    s.onload = () => resolve();
    s.onerror = () => reject(new Error(`読み込めませんでした: ${src}`));
    document.head.appendChild(s);
  });
}

type Ctor = new (...args: unknown[]) => unknown;
/** UMD ビルドは、グローバルが { default: コンストラクタ } になる場合があるので、両方に対応する */
function ctorOf(g: unknown): Ctor {
  return (typeof g === 'function' ? g : (g as { default: Ctor }).default) as Ctor;
}

async function loadBrowserRomanizer(): Promise<Romanizer | null> {
  try {
    const w = window as unknown as Record<string, unknown>;
    if (!w.Kuroshiro) await loadScript('/kuromoji/kuroshiro.min.js');
    if (!w.KuromojiAnalyzer) await loadScript('/kuromoji/kuroshiro-analyzer-kuromoji.min.js');
    const kuroshiro = new (ctorOf(w.Kuroshiro))() as { init(a: unknown): Promise<void>; convert(t: string, o: object): Promise<string> };
    await kuroshiro.init(new (ctorOf(w.KuromojiAnalyzer))({ dictPath: '/kuromoji/dict/' }));
    keepOffline('/kuromoji/');
    return (text) => kuroshiro.convert(text, { to: 'romaji', mode: 'spaced', romajiSystem: 'hepburn' });
  } catch (e) {
    console.warn('[transliterate] 辞書を読み込めなかったので、正規化だけで動きます。', e);
    return null;
  }
}

async function getRomanizer(): Promise<Romanizer | null> {
  if (romanizer) return romanizer;
  if (typeof document === 'undefined') return null; // ブラウザ以外 (テスト) では、setRomanizer で渡されたものだけを使う
  loading ??= loadBrowserRomanizer();
  romanizer = await loading;
  return romanizer;
}

/** ヘボン式の長音 (ō など) は結合文字つきなので、ASCII の母音に落とす */
const stripMarks = (s: string): string => s.normalize('NFKD').replace(/[̀-ͯ]/g, '');

async function romanize(raw: string): Promise<string> {
  const nfkc = raw.normalize('NFKC');
  if (isAscii(nfkc)) return nfkc;
  const r = await getRomanizer();
  if (!r) return nfkc;
  try {
    return stripMarks(await r(nfkc)) || nfkc;
  } catch (e) {
    console.warn(`[transliterate] "${raw}" を変換できませんでした。`, e);
    return nfkc;
  }
}

/** ワークスペースの変数名・関数名を集める */
function namesIn(workspace: Blockly.Workspace): string[] {
  const names: string[] = [];
  for (const v of Blockly.Variables.allUsedVarModels(workspace) ?? []) names.push(v.getName());
  for (const n of Blockly.Variables.allDeveloperVariables(workspace)) names.push(n);
  const [noReturn, withReturn] = Blockly.Procedures.allProcedures(workspace);
  for (const p of [...noReturn, ...withReturn]) names.push(p[0]);
  return names;
}

/** コード生成の前に呼ぶ。名前の安全化は同期なので、先にローマ字を用意しておく */
export async function warmNames(workspace: Blockly.Workspace): Promise<void> {
  const pending = namesIn(workspace)
    .filter((n) => n && !cache.has(n))
    .map(async (n) => {
      cache.set(n, await romanize(n));
    });
  await Promise.all(pending);
}

/** Blockly の名前の安全化 (safeName) に渡す前の、名前の整え方 (同期) */
export function preprocessName(raw: string): string {
  if (!raw) return raw;
  return cache.get(raw) ?? raw.normalize('NFKC');
}
