// 作りかけのマップと、保存したマップ (マイマップ) を、この端末のブラウザに残す。
// 保存できない環境 (プライベートモード等) でも動くよう、読み書きは握りつぶす。
// 形は、サーバーやファイルと同じ「行文字列グリッド」(MapFile) をそのまま使う。

import type { MapFile } from '@blockly-chaser/engine';

const KEY = 'blockly-chaser.maps.v1';
const MAX_SAVED = 50;

export interface SavedMap {
  id: string;
  name: string;
  updatedAt: string;
  file: MapFile;
}

interface Store {
  /** 作りかけ (いつも自動で残す) */
  draft: { name: string; file: MapFile } | null;
  saved: SavedMap[];
}

function read(): Store {
  try {
    const raw = localStorage.getItem(KEY);
    if (raw) {
      const p = JSON.parse(raw) as Partial<Store>;
      return { draft: p.draft ?? null, saved: Array.isArray(p.saved) ? p.saved : [] };
    }
  } catch {
    /* 読めなければ空から始める */
  }
  return { draft: null, saved: [] };
}

function write(s: Store): void {
  try {
    localStorage.setItem(KEY, JSON.stringify(s));
  } catch {
    /* 保存できなくても動作は続ける */
  }
}

export function loadDraft(): Store['draft'] {
  return read().draft;
}

export function saveDraft(name: string, file: MapFile): void {
  const s = read();
  s.draft = { name, file };
  write(s);
}

export function listSaved(): SavedMap[] {
  return read().saved.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
}

/** マイマップに保存する。id を渡すとその1件を上書きし、なければ新しく作る。保存した id を返す */
export function saveMap(name: string, file: MapFile, id?: string): string {
  const s = read();
  const now = new Date().toISOString();
  const existing = id ? s.saved.find((m) => m.id === id) : undefined;
  if (existing) {
    existing.name = name;
    existing.file = file;
    existing.updatedAt = now;
  } else {
    id = `m${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
    s.saved.push({ id, name, file, updatedAt: now });
    // 多すぎるときは、いちばん古いものから消す
    s.saved.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
    s.saved.length = Math.min(s.saved.length, MAX_SAVED);
  }
  write(s);
  return id!;
}

export function deleteSaved(id: string): void {
  const s = read();
  s.saved = s.saved.filter((m) => m.id !== id);
  write(s);
}
