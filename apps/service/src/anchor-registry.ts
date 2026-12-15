// 組み込みの AI (基準 Bot) の台帳。リポジトリに同梱の AI と、管理アプリから登録した AI を、まとめて扱う。
//
//   同梱の AI     packages/anchors。差し替えも削除もできない
//   登録した AI   管理アプリから登録する。ソースは、サーバーのデータ (anchors/<key>.json) にだけ置き、
//                 試合の実行プログラムにだけ渡す。管理 API の一覧にも、ソースは出さない
//
// どちらも、リーグの参加者の ID は `anchor.<key>`。登録した AI を消しても、成績 (Entry) は退役として残り、
// 同じ key で登録し直すと、続きから使う (同じ ID の AI の成績があれば、引き継ぐ)。

import { anchorEntryId, anchorSource, type AnchorBot } from '@league/anchors';
import type { AnchorInput, AnchorUpdate } from '@league/invite';
import { BOT_LANGUAGES, checkBotSource, type BotLanguage } from '@league/driver';
import { UserError } from './errors.js';
import type { FileStore, StoredAnchor } from './store.js';

/** 1 体の定義 (ソースは program で引く) */
export interface AnchorDef extends AnchorBot {
  language: BotLanguage;
  /** リポジトリに同梱の AI か */
  builtIn: boolean;
}

/** 試合の実行プログラムに渡す、1 体のプログラム */
export interface AnchorProgram {
  language: BotLanguage;
  source: string;
  name: string;
}

const KEY = /^[a-z0-9_]{1,32}$/;
const LIMITS = { name: 20, style: 20, summary: 200 } as const;
export const ANCHOR_RATING_MIN = 100;
export const ANCHOR_RATING_MAX = 3000;

export class AnchorRegistry {
  /** 同梱の AI (参加者の ID → 定義) */
  private readonly builtIns = new Map<string, AnchorBot>();
  /** 登録した AI (参加者の ID → 定義とソース)。保存したファイルの写し */
  private registered = new Map<string, StoredAnchor>();

  constructor(
    private readonly store: FileStore,
    builtIns: readonly AnchorBot[],
  ) {
    for (const a of builtIns) this.builtIns.set(anchorEntryId(a.id), a);
    for (const a of store.loadAnchors()) {
      const id = anchorEntryId(a.id);
      // 同梱の AI と同じ key のファイルは使わない (同梱のほうを優先する)
      if (this.builtIns.has(id)) console.warn(`[league] 登録した組み込みの AI ${a.id} は、同梱の AI と同じ ID なので、使いません`);
      else this.registered.set(id, a);
    }
  }

  has(entryId: string): boolean {
    return this.builtIns.has(entryId) || this.registered.has(entryId);
  }

  get(entryId: string): AnchorDef | undefined {
    const b = this.builtIns.get(entryId);
    if (b) return { ...b, language: 'python', builtIn: true };
    const r = this.registered.get(entryId);
    return r ? toDef(r) : undefined;
  }

  /** 全部 (参加者の ID と定義)。最初のレーティングの低い順 */
  list(): [string, AnchorDef][] {
    const all: [string, AnchorDef][] = [...this.builtIns.keys(), ...this.registered.keys()].map((id) => [id, this.get(id)!]);
    return all.sort(([, a], [, b]) => a.rating - b.rating || (a.id < b.id ? -1 : 1));
  }

  /** 試合に使うプログラム。組み込みの AI でなければ null */
  program(entryId: string): AnchorProgram | null {
    const b = this.builtIns.get(entryId);
    if (b) return { language: 'python', source: anchorSource(b.id), name: b.name };
    const r = this.registered.get(entryId);
    return r ? { language: r.language, source: r.source, name: r.name } : null;
  }

  /**
   * 定義ファイル (*.anchor.json) の中身: 登録のときに送るものと同じ形 (最初のレーティングとソースを含む)。
   * 管理アプリが、登録した AI を手元に保存するため (同梱の AI も、ひな形として書き出せる)。なければ 404
   */
  definition(key: string): AnchorInput {
    const id = anchorEntryId(key);
    const b = this.builtIns.get(id);
    if (b) return { key: b.id, name: b.name, style: b.style, summary: b.summary, rating: b.rating, language: 'python', source: anchorSource(b.id) };
    const r = this.registered.get(id);
    if (!r) throw new UserError(`ID「${key}」の AI は、ありません`, 404);
    return { key: r.id, name: r.name, style: r.style, summary: r.summary, rating: r.rating, language: r.language, source: r.source };
  }

  /** 登録する。key が同梱の AI や、登録済みの AI と重なるときは断る (差し替えは update) */
  add(input: unknown, now: number): AnchorDef {
    const v = (input ?? {}) as Partial<Record<keyof AnchorInput, unknown>>;
    const key = typeof v.key === 'string' ? v.key.trim() : '';
    if (!KEY.test(key)) throw new UserError('ID は、英小文字・数字・_ で、1〜32 文字にしてください');
    const id = anchorEntryId(key);
    if (this.builtIns.has(id)) throw new UserError(`ID「${key}」は、同梱の AI が使っています`);
    if (this.registered.has(id)) throw new UserError(`ID「${key}」の AI は、もう登録してあります (変えるときは、差し替えを使ってください)`);
    const fields = this.checkFields(v, id);
    const program = checkProgram(v.language, v.source);
    const a: StoredAnchor = { id: key, ...fields, ...program, createdAt: now, updatedAt: now };
    this.store.saveAnchor(a);
    this.registered.set(id, a);
    return toDef(a);
  }

  /** 登録した AI の定義を差し替える。ソースを省くと、いまのソースのまま (言語も、ソースと一緒にだけ変える) */
  update(key: string, input: unknown, now: number): AnchorDef {
    const id = anchorEntryId(key);
    if (this.builtIns.has(id)) throw new UserError('同梱の AI は、差し替えられません');
    const cur = this.registered.get(id);
    if (!cur) throw new UserError(`ID「${key}」の AI は、登録されていません`, 404);
    const v = (input ?? {}) as Partial<Record<keyof AnchorUpdate, unknown>>;
    const fields = this.checkFields(v, id);
    const program = v.source === undefined ? { language: cur.language, source: cur.source } : checkProgram(v.language, v.source);
    const a: StoredAnchor = { ...cur, ...fields, ...program, updatedAt: now };
    this.store.saveAnchor(a);
    this.registered.set(id, a);
    return toDef(a);
  }

  /** 登録した AI を消す (ファイルを消す。成績は、呼ぶ側で退役させて残す) */
  remove(key: string): void {
    const id = anchorEntryId(key);
    if (this.builtIns.has(id)) throw new UserError('同梱の AI は、消せません (使わないときは、組み込みの AI をまとめて使わないようにしてください)');
    if (!this.registered.has(id)) throw new UserError(`ID「${key}」の AI は、登録されていません`, 404);
    this.store.deleteAnchor(key);
    this.registered.delete(id);
  }

  /** 名前・戦い方・説明・最初のレーティング。名前は、ほかの組み込みの AI と重ならないこと (ランキングで見分けるため) */
  private checkFields(v: Partial<Record<keyof AnchorInput, unknown>>, self: string): Pick<StoredAnchor, 'name' | 'style' | 'summary' | 'rating'> {
    const name = text(v.name, '名前', LIMITS.name);
    const style = text(v.style, '戦い方', LIMITS.style);
    const summary = text(v.summary, '説明', LIMITS.summary);
    const rating = v.rating;
    if (typeof rating !== 'number' || !Number.isInteger(rating) || rating < ANCHOR_RATING_MIN || rating > ANCHOR_RATING_MAX) {
      throw new UserError(`最初のレーティングは、${ANCHOR_RATING_MIN}〜${ANCHOR_RATING_MAX} の整数にしてください`);
    }
    for (const [id, a] of this.list()) if (id !== self && a.name === name) throw new UserError(`名前「${name}」は、ほかの組み込みの AI が使っています`);
    return { name, style, summary, rating };
  }
}

/**
 * 画面に出す段階 (Lv.)。渡した AI を、並べる値 (score。ランキングと同じ、レーティング − 2×RD) の低い順に 1, 2, 3… と付ける。
 * 定義には持たない: 登録した AI が、同梱の AI より強いとも弱いとも限らず、試合でレーティングの順も入れ替わるので、いつも強さの順と合うように
 */
export function anchorLevels(rows: readonly { id: string; score: number }[]): Map<string, number> {
  const sorted = [...rows].sort((a, b) => a.score - b.score || (a.id < b.id ? -1 : 1));
  return new Map(sorted.map((r, i) => [r.id, i + 1]));
}

function toDef(a: StoredAnchor): AnchorDef {
  return { id: a.id, name: a.name, style: a.style, summary: a.summary, rating: a.rating, language: a.language, builtIn: false };
}

function text(v: unknown, label: string, max: number): string {
  const s = typeof v === 'string' ? v.trim() : '';
  if (s === '') throw new UserError(`${label}を入れてください`);
  if ([...s].length > max) throw new UserError(`${label}は、${max} 文字までにしてください`);
  if (/[\u0000-\u001f\u007f]/.test(s)) throw new UserError(`${label}に、使えない文字が入っています`);
  return s;
}

function checkProgram(language: unknown, source: unknown): { language: BotLanguage; source: string } {
  if (typeof language !== 'string' || !(BOT_LANGUAGES as readonly string[]).includes(language)) throw new UserError(`言語は、${BOT_LANGUAGES.join('・')} のどれかにしてください`);
  if (typeof source !== 'string') throw new UserError('プログラムがありません');
  const problem = checkBotSource({ language: language as BotLanguage, source });
  if (problem) throw new UserError(`プログラムを受け付けられません: ${problem}`);
  return { language: language as BotLanguage, source };
}
