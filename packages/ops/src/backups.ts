// 管理者の PC に、サーバーの完全バックアップを定期的に取っておく。Electron に依存しない (テストできる)。
//
//   - 取ったバックアップは、フォルダに 1 つずつファイルで残す (league-backup-YYYYMMDD-HHMMSS.json。時刻は日本時間)。新しい順に、keep 個まで残す
//   - 前のバックアップと中身が同じ (作成時刻だけが違う) なら、新しく残さない
//   - 「最後に取った時刻」は、フォルダの中の最新のバックアップの時刻。アプリを閉じていた間も、再起動後に正しく数えられる
//   - バックアップにはニックネーム・プログラム・申請の keyHash が入る。フォルダは、共有しない

import fs from 'node:fs';
import path from 'node:path';
import type { AdminClient } from '@league/invite/client';
import type { BackupFileInfo } from './types.js';

export const BACKUP_HOURS_DEFAULT = 6;
export const BACKUP_HOURS_MAX = 168;
export const BACKUP_KEEP_DEFAULT = 30;
export const BACKUP_KEEP_MAX = 200;

const NAME = /^league-backup-\d{8}(-\d{6})?\.json$/;

const AUTO_RESTORE_FILE = 'auto-restore.json';
/**
 * 自動で戻したあと、この間は、もう自動で戻さない。
 * サーバーのデータが再起動のたびに消える構成 (永続ディスクがない) だと、「空 → 戻す → 再起動・スピンダウン → また空」を
 * 繰り返して、戻し続けるため
 */
export const AUTO_RESTORE_COOLDOWN_MS = 6 * 3_600_000;

/**
 * 自動で戻してから、まだ待ち時間の中なのに、サーバーのデータがまた空になっていた。自動では戻さないので、知らせるための例外。
 * バックアップの失敗ではない (呼び出し側は、「失敗」とは見せない)。原因の推測は、文に入れない
 */
export class ServerEmptyAgainError extends Error {
  constructor() {
    super(`サーバーのデータが、また空になっています。自動で戻してから ${AUTO_RESTORE_COOLDOWN_MS / 3_600_000} 時間以内なので、自動では戻しません。`);
    this.name = 'ServerEmptyAgainError';
  }
}

export function clampBackupHours(v: unknown): number {
  const n = typeof v === 'number' ? Math.round(v) : Number.NaN;
  if (!Number.isFinite(n)) return BACKUP_HOURS_DEFAULT;
  return Math.min(Math.max(n, 0), BACKUP_HOURS_MAX); // 0 は、自動で取らない
}

export function clampBackupKeep(v: unknown): number {
  const n = typeof v === 'number' ? Math.round(v) : Number.NaN;
  if (!Number.isFinite(n)) return BACKUP_KEEP_DEFAULT;
  return Math.min(Math.max(n, 1), BACKUP_KEEP_MAX);
}

function jstStamp(ms: number): string {
  const iso = new Date(ms + 9 * 3_600_000).toISOString(); // 2026-11-22T03:04:05.000Z (日本時間に ずらしたもの)
  return `${iso.slice(0, 10).replace(/-/g, '')}-${iso.slice(11, 19).replace(/:/g, '')}`;
}

/** バックアップの中身が同じか (作成時刻は比べない) */
function sameContent(a: unknown, b: unknown): boolean {
  const strip = (v: unknown): string => {
    if (!v || typeof v !== 'object') return JSON.stringify(v);
    const { createdAt: _c, ...rest } = v as Record<string, unknown>;
    return JSON.stringify(rest);
  };
  return strip(a) === strip(b);
}

export interface BackupManagerDeps {
  dir: string;
  now?: () => number;
}

export class BackupManager {
  private readonly now: () => number;
  private running = false;

  constructor(private readonly deps: BackupManagerDeps) {
    this.now = deps.now ?? Date.now;
  }

  get dir(): string {
    return this.deps.dir;
  }

  /** 残っているバックアップ (新しい順) */
  list(): BackupFileInfo[] {
    let names: string[];
    try {
      names = fs.readdirSync(this.deps.dir);
    } catch {
      return [];
    }
    const out: BackupFileInfo[] = [];
    for (const name of names) {
      if (!NAME.test(name)) continue;
      try {
        const st = fs.statSync(path.join(this.deps.dir, name));
        out.push({ name, bytes: st.size, at: st.mtimeMs });
      } catch {
        /* 消えた */
      }
    }
    return out.sort((a, b) => (a.name < b.name ? 1 : a.name > b.name ? -1 : 0));
  }

  /** バックアップを読む。名前は、このフォルダのバックアップの名前だけ許す (パスを指定させない) */
  read(name: string): unknown {
    if (!NAME.test(name)) throw new Error('バックアップの名前が正しくありません');
    return JSON.parse(fs.readFileSync(path.join(this.deps.dir, name), 'utf8'));
  }

  /** いちばん新しい、戻す中身のあるバックアップの名前 (壊れているもの・中身のないものは飛ばす)。なければ null */
  latestRestorable(): { name: string; backup: unknown } | null {
    for (const f of this.list()) {
      try {
        const backup = this.read(f.name);
        if (hasContent(backup)) return { name: f.name, backup };
      } catch {
        /* 壊れているバックアップは飛ばす */
      }
    }
    return null;
  }

  /** 最後に取った時刻 (なければ null) */
  lastAt(): number | null {
    return this.list()[0]?.at ?? null;
  }

  /** 最後に自動で戻した時刻 (なければ null)。バックアップの一覧には入らない別のファイルに残す */
  lastAutoRestoreAt(): number | null {
    try {
      const v = JSON.parse(fs.readFileSync(path.join(this.deps.dir, AUTO_RESTORE_FILE), 'utf8')) as { at?: unknown };
      return typeof v.at === 'number' ? v.at : null;
    } catch {
      return null;
    }
  }

  /** いま、自動で戻したことを残す */
  markAutoRestore(): void {
    fs.mkdirSync(this.deps.dir, { recursive: true });
    fs.writeFileSync(path.join(this.deps.dir, AUTO_RESTORE_FILE), JSON.stringify({ at: this.now() }), 'utf8');
  }

  /** 自動で戻してから、まだ待ち時間 (AUTO_RESTORE_COOLDOWN_MS) の中か */
  inAutoRestoreCooldown(): boolean {
    const last = this.lastAutoRestoreAt();
    return last !== null && this.now() - last < AUTO_RESTORE_COOLDOWN_MS;
  }

  /** 取る時期か (自動で取る間隔 hours が 0 なら、いつも false) */
  due(hours: number): boolean {
    if (hours <= 0) return false;
    const last = this.lastAt();
    return last === null || this.now() - last >= hours * 3_600_000;
  }

  /** fetchBackup で取って、残す (残すべきでないとき・サーバーのデータが空のときは、null を返す関数を渡す)。前と同じ中身なら残さずに skipped を返す。取っている最中なら、何もしない (null) */
  async run(keep: number, fetchBackup: () => Promise<Record<string, unknown> | null>): Promise<{ file: BackupFileInfo; skipped: boolean } | null> {
    if (this.running) return null;
    this.running = true;
    try {
      const data = await fetchBackup();
      if (data === null) return null;
      const latest = this.list()[0];
      if (latest) {
        let prev: unknown = null;
        try {
          prev = this.read(latest.name);
        } catch {
          /* 壊れているバックアップとは比べない */
        }
        if (prev !== null && sameContent(prev, data)) {
          // 変わっていなくても、「最後に取った時刻」は進める (次の自動の確認まで、また待つため)
          const at = new Date(this.now());
          fs.utimesSync(path.join(this.deps.dir, latest.name), at, at);
          return { file: { ...latest, at: at.getTime() }, skipped: true };
        }
      }
      fs.mkdirSync(this.deps.dir, { recursive: true });
      const name = `league-backup-${jstStamp(this.now())}.json`;
      const file = path.join(this.deps.dir, name);
      const tmp = `${file}.tmp-${process.pid}`;
      fs.writeFileSync(tmp, JSON.stringify(data), 'utf8');
      fs.renameSync(tmp, file);
      this.prune(keep);
      const st = fs.statSync(file);
      return { file: { name, bytes: st.size, at: st.mtimeMs }, skipped: false };
    } finally {
      this.running = false;
    }
  }

  /** 新しい順に keep 個だけ残す */
  private prune(keep: number): void {
    for (const f of this.list().slice(keep)) fs.rmSync(path.join(this.deps.dir, f.name), { force: true });
  }
}

/**
 * サーバーからバックアップを取る。サーバーのデータが空のときは、取らない (null)。
 * ディスクが消えて空になったサーバーのバックアップで、まともなバックアップが古い順に消えていくのを防ぐため
 */
export async function fetchBackupUnlessEmpty(client: Pick<AdminClient, 'status' | 'backup'>): Promise<Record<string, unknown> | null> {
  if ((await client.status()).empty) return null;
  return await client.backup();
}

/** バックアップに、戻す価値のある中身 (参加者・申請・発行したコード) があるか */
export function hasContent(backup: unknown): boolean {
  const files = (backup as { files?: Record<string, unknown> } | null)?.files;
  if (!files || typeof files !== 'object') return false;
  if (Object.keys(files).some((k) => k.startsWith('submissions/') || k.startsWith('applications/'))) return true;
  const entries = (files['invite-ledger.json'] as { entries?: unknown[] } | undefined)?.entries;
  return Array.isArray(entries) && entries.length > 0;
}

/**
 * サーバーのデータが空になっていたら (ディスクが消えて、新しく始まったなど)、PC にある最新のバックアップで自動で戻す。
 * 戻したら、そのバックアップの名前を返す。空でない・戻せるバックアップがないときは null。
 * バックアップは、サーバーごとのフォルダに分けてあるので、別のサーバーのバックアップを戻すことはない
 */
export async function autoRestoreIfEmpty(client: Pick<AdminClient, 'status' | 'restore'>, manager: BackupManager): Promise<string | null> {
  if (!(await client.status()).empty) return null;
  if (manager.inAutoRestoreCooldown()) {
    // 戻したばかりなのに、また空になっている。続けて戻しても、また消えるだけなので、戻さずに知らせる
    throw new ServerEmptyAgainError();
  }
  const found = manager.latestRestorable();
  if (found === null) return null;
  manager.markAutoRestore(); // 先に残す (戻したあとにサーバーが終了して、返事が途切れても、数えるため)
  await client.restore(found.backup, true, { latest: true });
  return found.name;
}

/**
 * スマホの解除・主催者の停止などで、資格を取り上げたあとの、すぐに取るバックアップ。いちばん新しいバックアップに、
 * 取り上げた資格を残さないため (いちばん新しいものから戻したスマホと主催者は、止めずに使わせる)。自動で取る間隔・取らない設定には関係なく取る。
 * サーバーの時計とこの PC の時計は比べず、サーバーが返した時刻が、済ませたものと同じかだけを見る
 */
export class RevocationBackup {
  private handled: number | null = null;

  /** 取るべきか。revokedAt: サーバーの状況の accessRevokedAt */
  due(revokedAt: number | null | undefined): boolean {
    return typeof revokedAt === 'number' && revokedAt !== this.handled;
  }

  /** 取り終えた (失敗したときは呼ばない。次の確認で、また取る) */
  done(revokedAt: number | null | undefined): void {
    if (typeof revokedAt === 'number') this.handled = revokedAt;
  }
}

/** バックアップの中身の件数 (戻す前の確認に出す)。読めない形のときは null */
export function countBackup(backup: unknown): { submissions: number; applications: number; codes: number; pairs: number; includesPairs: boolean } | null {
  const b = backup as { files?: Record<string, unknown>; includesPairs?: unknown } | null;
  if (!b || typeof b.files !== 'object' || b.files === null) return null;
  const keys = Object.keys(b.files);
  const count = (d: string): number => keys.filter((k) => k.startsWith(`${d}/`)).length;
  const entries = (b.files['invite-ledger.json'] as { entries?: unknown[] } | undefined)?.entries;
  const codes = Array.isArray(entries) ? entries.length : 0;
  return { submissions: count('submissions'), applications: count('applications'), codes, pairs: count('pairs'), includesPairs: b.includesPairs === true };
}
