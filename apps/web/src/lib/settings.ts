// 設定の保存 (localStorage)。保存できない環境 (プライベートモード等) でも動くよう、読み書きは握りつぶす。
// 旧版は言語を cookie "lng"、その他を個別の localStorage キーに持っていたので、初回だけ旧い値を引き継ぐ。

import type { BlockLook, Lang } from '../blockly/setup';

const KEY = 'blockly-chaser.settings.v1';

/** 画面の明るさ。system は端末の設定 (ダークモード) に合わせる */
export type Theme = 'system' | 'light' | 'dark';

export interface Settings {
  lang: Lang;
  theme: Theme;
  /** ブロックの見た目 (Scratch風 / クラシック)。保存がない人 (これまで使っていた人も) は Scratch風 */
  blockLook: BlockLook;
  /** 自動保存 (実行時に直前のプログラムを覚えておく) */
  autoSave: boolean;
  /** 低速モード (1ステップずつ実行して、動くブロックを目で追う) */
  slowMode: boolean;
  /** 音 (BGM と効果音) を出すか */
  sound: boolean;
  /** 音量 1〜100 */
  volume: number;
  /** バトル中の BGM ('' は既定) */
  gameBgm: string;
  /** 結果の音 ('' は既定) */
  resultBgm: string;
}

export const DEFAULT_SETTINGS: Settings = { lang: 'ja', theme: 'system', blockLook: 'scratch', autoSave: true, slowMode: false, sound: true, volume: 50, gameBgm: '', resultBgm: '' };

function legacyLang(): Lang | null {
  try {
    const m = document.cookie.match(/(?:^|;\s*)lng=([^;]+)/);
    return m?.[1] === 'ja-k' ? 'ja-k' : m?.[1] === 'ja' ? 'ja' : null;
  } catch {
    return null;
  }
}

function legacyItem(key: string): string | null {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
}

/** 旧版の個別キー (SOUND_STATUS など) から、設定を組み立てる。ひとつもなければ null */
export function legacySettings(read: (key: string) => string | null = legacyItem, lang: Lang | null = legacyLang()): Partial<Settings> | null {
  const out: Partial<Settings> = {};
  if (lang) out.lang = lang;
  const sound = read('SOUND_STATUS');
  if (sound) out.sound = sound !== 'off';
  const volume = Number(read('SOUND_VOLUME'));
  if (volume >= 1 && volume <= 100) out.volume = Math.round(volume);
  const game = read('GAME_BGM');
  if (game) out.gameBgm = game;
  const result = read('RESULT_BGM');
  if (result) out.resultBgm = result;
  const low = read('LOWSPEED_MODE');
  if (low) out.slowMode = low === 'on';
  const auto = read('AUTO_SAVE');
  if (auto) out.autoSave = auto !== 'off';
  return Object.keys(out).length ? out : null;
}

/** 保存された値を、型の合う値だけ取り出す (壊れた保存でも既定値で動く) */
export function sanitizeSettings(raw: unknown): Partial<Settings> {
  if (!raw || typeof raw !== 'object') return {};
  const r = raw as Record<string, unknown>;
  const out: Partial<Settings> = {};
  if (r.lang === 'ja' || r.lang === 'ja-k') out.lang = r.lang;
  if (r.theme === 'system' || r.theme === 'light' || r.theme === 'dark') out.theme = r.theme;
  if (r.blockLook === 'scratch' || r.blockLook === 'classic') out.blockLook = r.blockLook;
  for (const k of ['autoSave', 'slowMode', 'sound'] as const) if (typeof r[k] === 'boolean') out[k] = r[k];
  if (typeof r.volume === 'number' && r.volume >= 1 && r.volume <= 100) out.volume = Math.round(r.volume);
  for (const k of ['gameBgm', 'resultBgm'] as const) if (typeof r[k] === 'string') out[k] = r[k];
  return out;
}

export function loadSettings(): Settings {
  try {
    const raw = localStorage.getItem(KEY);
    if (raw) return { ...DEFAULT_SETTINGS, ...sanitizeSettings(JSON.parse(raw)) };
  } catch {
    /* 読めなければ旧版の値、なければ既定値 */
  }
  return { ...DEFAULT_SETTINGS, ...(legacySettings() ?? {}) };
}

export function saveSettings(s: Settings): void {
  try {
    localStorage.setItem(KEY, JSON.stringify(s));
  } catch {
    /* 保存できなくても動作は続ける */
  }
}

/** 直前に実行したプログラム (旧版のキー "LastRun" と同じ名前で、旧版の保存もそのまま読める) */
export const LAST_RUN_KEY = 'LastRun';

export function readLastRun(): string | null {
  try {
    return localStorage.getItem(LAST_RUN_KEY);
  } catch {
    return null;
  }
}

export function writeLastRun(text: string): void {
  try {
    localStorage.setItem(LAST_RUN_KEY, text);
  } catch {
    /* 保存できなくても動作は続ける */
  }
}
