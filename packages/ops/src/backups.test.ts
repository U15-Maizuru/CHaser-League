import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { AUTO_RESTORE_COOLDOWN_MS, autoRestoreIfEmpty, BackupManager, clampBackupHours, clampBackupKeep, countBackup, fetchBackupUnlessEmpty, hasContent, RevocationBackup, ServerEmptyAgainError } from './backups.js';

const FULL = { format: 'league-backup', version: 1, createdAt: 1, includesPairs: false, files: { 'league.json': {}, 'submissions/u1.1.json': { source: 'x' } } };

let dir: string;
beforeEach(() => void (dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ops-backup-'))));
afterEach(() => fs.rmSync(dir, { recursive: true, force: true }));

const at = (h: number, m = 0) => Date.UTC(2026, 10, 20, h, m, 0);

describe('BackupManager', () => {
  it('run: フォルダに残す。同じ中身 (作成時刻だけが違う) なら、増やさない', async () => {
    let now = at(3);
    const m = new BackupManager({ dir, now: () => now });
    const first = await m.run(5, async () => FULL);
    expect(first).toMatchObject({ skipped: false });
    now = at(9);
    expect(await m.run(5, async () => ({ ...FULL, createdAt: 2 }))).toMatchObject({ skipped: true });
    expect(m.list()).toHaveLength(1);
    expect(m.lastAt()).toBe(at(9)); // 変わっていなくても、「最後に取った時刻」は進む
  });

  it('run: 取る関数が null (空のサーバー) を返したら、何も残さない', async () => {
    const m = new BackupManager({ dir });
    expect(await m.run(5, async () => null)).toBeNull();
    expect(m.list()).toEqual([]);
  });

  it('新しい順に、keep 個まで残す', async () => {
    let now = at(0);
    const m = new BackupManager({ dir, now: () => now });
    for (let i = 0; i < 4; i++) {
      now = at(i);
      await m.run(2, async () => ({ ...FULL, files: { ...FULL.files, [`submissions/u${i}.1.json`]: { source: String(i) } } }));
    }
    expect(m.list()).toHaveLength(2);
    expect(m.list()[0]!.name).toBe('league-backup-20261120-120000.json');
  });

  it('due: 間隔が来たときだけ。0 は、自動で取らない', async () => {
    const m = new BackupManager({ dir, now: () => at(3) });
    expect(m.due(6)).toBe(true);
    await m.run(5, async () => FULL);
    expect(m.due(6)).toBe(false);
    expect(m.due(0)).toBe(false);
  });

  it('read: フォルダの外を指す名前は、断る', () => {
    expect(() => new BackupManager({ dir }).read('../settings.json')).toThrow();
  });

  it('clamp: 範囲に収める', () => {
    expect(clampBackupHours(1000)).toBe(168);
    expect(clampBackupHours(-1)).toBe(0);
    expect(clampBackupHours('x')).toBe(6);
    expect(clampBackupKeep(0)).toBe(1);
    expect(clampBackupKeep(9999)).toBe(200);
  });
});

describe('サーバーとのやりとり', () => {
  const fake = (empty: boolean, calls: string[] = []) =>
    ({
      status: async () => ({ empty }),
      backup: async () => (calls.push('backup'), FULL),
      restore: async (_b: unknown, confirm: boolean, o?: { latest?: boolean }) => void calls.push(`restore:${String(confirm)}${o?.latest ? ':latest' : ''}`),
    }) as never;

  it('fetchBackupUnlessEmpty: サーバーが空なら、取らない', async () => {
    const calls: string[] = [];
    expect(await fetchBackupUnlessEmpty(fake(true, calls))).toBeNull();
    expect(await fetchBackupUnlessEmpty(fake(false, calls))).toEqual(FULL);
    expect(calls).toEqual(['backup']);
  });

  it('hasContent: 参加者・申請・台帳のどれもないバックアップは、戻す価値がない', () => {
    expect(hasContent({ files: { 'league.json': {} } })).toBe(false);
    expect(hasContent({ files: { 'invite-ledger.json': { entries: [{}] } } })).toBe(true);
    expect(hasContent(FULL)).toBe(true);
  });

  it('autoRestoreIfEmpty: 空のサーバーに、最新の中身のあるバックアップを戻す。空でなければ何もしない', async () => {
    const m = new BackupManager({ dir, now: () => at(3) });
    await m.run(5, async () => FULL);
    const calls: string[] = [];
    expect(await autoRestoreIfEmpty(fake(false, calls), m)).toBeNull();
    expect(await autoRestoreIfEmpty(fake(true, calls), m)).toBe('league-backup-20261120-120000.json');
    expect(calls).toEqual(['restore:true:latest']); // いちばん新しいものだと伝える (スマホを止めない)
  });

  it('autoRestoreIfEmpty: 戻した直後にまた空なら、続けて戻さない (再起動の繰り返しを防ぐ)。待ち時間が過ぎれば、また戻す', async () => {
    let now = at(3);
    const m = new BackupManager({ dir, now: () => now });
    await m.run(5, async () => FULL);
    const calls: string[] = [];
    const empty = fake(true, calls);
    expect(await autoRestoreIfEmpty(empty, m)).not.toBeNull();
    // 知らせるための例外 (バックアップの失敗ではない)。事実だけを書く: 原因の推測 (永続ディスク・デプロイ) や、すすめは入れない
    const err = await autoRestoreIfEmpty(empty, m).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(ServerEmptyAgainError);
    expect((err as Error).message).toBe('サーバーのデータが、また空になっています。自動で戻してから 6 時間以内なので、自動では戻しません。');
    expect(calls).toEqual(['restore:true:latest']);
    now += AUTO_RESTORE_COOLDOWN_MS + 1;
    expect(await autoRestoreIfEmpty(empty, m)).not.toBeNull();
    expect(calls).toEqual(['restore:true:latest', 'restore:true:latest']);
  });

  it('autoRestoreIfEmpty: 戻す価値のあるバックアップがなければ、何もしない', async () => {
    const m = new BackupManager({ dir, now: () => at(3) });
    await m.run(5, async () => ({ ...FULL, files: { 'league.json': {} } }));
    expect(await autoRestoreIfEmpty(fake(true), m)).toBeNull();
  });
});

describe('RevocationBackup', () => {
  it('スマホを解除した時刻が変わったら、取り終えるまで、取るべきと答える。null と、前の版のサーバー (値なし) では取らない', () => {
    const r = new RevocationBackup();
    expect([r.due(null), r.due(undefined)]).toEqual([false, false]);
    expect([r.due(100), r.due(100)]).toEqual([true, true]); // 失敗したときは、次も取る
    r.done(100);
    expect(r.due(100)).toBe(false);
    expect(r.due(200)).toBe(true);
  });
});

describe('countBackup', () => {
  it('件数を数える。読めない形は null', () => {
    expect(countBackup(FULL)).toEqual({ submissions: 1, applications: 0, codes: 0, pairs: 0, includesPairs: false });
    expect(countBackup({ files: { 'invite-ledger.json': { entries: [{}, {}] } } })).toMatchObject({ codes: 2 });
    expect(countBackup(null)).toBeNull();
    expect(countBackup({ files: 3 })).toBeNull();
  });
});
