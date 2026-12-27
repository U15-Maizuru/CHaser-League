import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { AgentReport, AgentReportReply, WatchSettings } from '@league/invite/client';
import { BackupManager, ExpiryAlert, RevocationBackup, RunnerAlert } from '@league/ops';
import { AGENT_PROTOCOL, BackupLister, DEFAULT_WATCH, NoteBuffer, resolveSettings, RestoreStore, runCycle, SettingsCache, type WatchClient } from './cycle.js';
import type { WatchState } from './state.js';

const FULL = { format: 'league-backup', version: 1, createdAt: 1, includesPairs: false, files: { 'league.json': {}, 'submissions/u1.1.json': { source: 'x' } } };
const NOW = 1_000_000_000;

let dir: string;
beforeEach(() => void (dir = fs.mkdtempSync(path.join(os.tmpdir(), 'watcher-'))));
afterEach(() => fs.rmSync(dir, { recursive: true, force: true }));

function setup(opts: { empty?: boolean; watch?: WatchSettings | null; runnerSeen?: number | null; request?: { name: string; requestedAt: number } | null; restoreFails?: boolean; revokedAt?: number; matches?: { state: string; lastPairAt: number | null }; matchPc?: string; busy?: boolean; backupFails?: boolean } = {}) {
  const calls: string[] = [];
  const logs: string[] = [];
  const reports: AgentReport[] = [];
  let request = opts.request ?? null;
  const client: WatchClient = {
    status: async () => ({ now: NOW, empty: opts.empty ?? false, runner: { lastSeenAt: opts.runnerSeen ?? null, busy: opts.busy ?? false }, paused: false, matches: opts.matches && { waiting: 0, candidates: 0, longestWaitMs: null, ...opts.matches }, matchPc: opts.matchPc, expires: { publicRanking: null, apply: null }, accessRevokedAt: opts.revokedAt ?? null }) as never,
    watchSettings: async () => opts.watch ?? null,
    backup: async () => {
      calls.push('backup');
      if (opts.backupFails) throw new Error('取れません');
      return FULL as never;
    },
    restore: async (_b, confirm, o) => {
      calls.push(`restore:${String(confirm)}${o?.latest ? ':latest' : ''}`);
      if (opts.restoreFails) throw new Error('サーバーが断りました');
      return { restored: true, summary: {} as never };
    },
    reportAgent: async (r): Promise<AgentReportReply> => (reports.push(r), { restoreRequest: request }),
  };
  const states: (WatchState | null)[] = [];
  const manager = new BackupManager({ dir: path.join(dir, 'backups'), now: () => NOW });
  const notes = new NoteBuffer(() => NOW);
  const deps = {
    client,
    manager,
    cache: new SettingsCache(path.join(dir, 'cache.json')),
    runnerAlert: new RunnerAlert({ onStale: (m) => logs.push(`止まった ${m}`), onRecovered: () => logs.push('戻った') }),
    expiryAlert: new ExpiryAlert({ onSoon: () => undefined }),
    notes,
    restoreStore: new RestoreStore(path.join(dir, 'last-restore.json')),
    lister: new BackupLister(manager),
    revocation: new RevocationBackup(),
    agentId: 'station-1',
    onState: (x: WatchState | null) => void states.push(x),
    now: () => NOW,
    log: (m: string) => (logs.push(m), notes.add(m)),
  };
  return { deps, states, calls, logs, reports, manager, setRequest: (r: typeof request) => void (request = r) };
}

const ON: WatchSettings = { backupHours: 6, backupKeep: 5, autoRestore: true };

describe('runCycle: バックアップと自動復元', () => {
  it('サーバーに中身があり、間隔が来ていれば、バックアップを取る。続けては取らない', async () => {
    const t = setup({ watch: ON });
    await runCycle(t.deps);
    expect(t.calls).toEqual(['backup']);
    expect(t.manager.list()).toHaveLength(1);
    expect(t.logs[0]).toContain('バックアップを取りました');
    await runCycle(t.deps);
    expect(t.calls).toEqual(['backup']); // 間隔が来ていない
  });

  it('間隔が 0 なら、自動では取らない', async () => {
    const t = setup({ watch: { ...ON, backupHours: 0 } });
    await runCycle(t.deps);
    expect(t.calls).toEqual([]);
  });

  it('資格を取り上げたら (スマホの解除・主催者の停止)、間隔が来ていなくても (自動で取らない設定でも)、1 回だけ取る', async () => {
    const t = setup({ watch: { ...ON, backupHours: 0 }, revokedAt: 555 });
    await runCycle(t.deps);
    await runCycle(t.deps);
    expect(t.calls).toEqual(['backup']);
  });

  it('依頼の復元: いちばん新しいバックアップなら、そう伝える。古いものなら伝えない (スマホを止める)', async () => {
    const t = setup({ watch: ON });
    const older = new BackupManager({ dir: t.manager.dir, now: () => NOW - 3_600_000 });
    const old = (await older.run(5, async () => FULL))!.file.name;
    const latest = (await t.manager.run(5, async () => ({ ...FULL, files: { ...FULL.files, 'submissions/u2.1.json': {} } })))!.file.name;
    t.setRequest({ name: old, requestedAt: 1 });
    await runCycle(t.deps);
    t.setRequest({ name: latest, requestedAt: 2 });
    await runCycle(t.deps);
    expect(t.calls).toEqual(['restore:true', 'restore:true:latest']);
  });

  it('必要な試合が終わったら、間隔が来ていなくても、1 回バックアップを取る。取れたことが状態に出る', async () => {
    const t = setup({ watch: { ...ON, backupHours: 0 }, matches: { state: 'done', lastPairAt: NOW - 60_000 } });
    await runCycle(t.deps);
    expect(t.calls).toEqual(['backup']);
    expect(t.states.map((x) => x?.backedUp)).toEqual([false, true]);
    await runCycle(t.deps);
    expect(t.calls).toEqual(['backup']);
  });

  it('試合が残っているとき・試合の途中は、終わりのバックアップを取らない。取れなければ、理由が状態に出る', async () => {
    const off = { ...ON, backupHours: 0 };
    const playing = setup({ watch: off, matches: { state: 'ranking', lastPairAt: NOW } });
    await runCycle(playing.deps);
    const busy = setup({ watch: off, matches: { state: 'done', lastPairAt: NOW }, busy: true });
    await runCycle(busy.deps);
    expect([...playing.calls, ...busy.calls]).toEqual([]);
    const failed = setup({ watch: off, matches: { state: 'done', lastPairAt: NOW }, backupFails: true });
    await expect(runCycle(failed.deps)).rejects.toThrow('取れません');
    expect(failed.states.at(-1)).toMatchObject({ backedUp: false, error: '取れません' });
  });

  it('PC を動かせるときだけ動かす設定なら、実行プログラムが止まったことは知らせない', async () => {
    const t = setup({ runnerSeen: NOW - 12 * 60_000, watch: { ...ON, backupHours: 0 }, matchPc: 'whenever' });
    await runCycle(t.deps);
    expect(t.logs).toEqual([]);
  });

  it('サーバーが空で、バックアップがあれば、自動で戻す', async () => {
    const t = setup({ empty: true, watch: ON });
    await t.manager.run(5, async () => FULL);
    await runCycle(t.deps);
    expect(t.calls).toEqual(['restore:true:latest']);
    expect(t.states).toEqual([null]); // 戻している途中は、前の状態を当てにしない
    expect(t.logs.join('\n')).toContain('自動で戻しました');
  });

  it('自動で戻す設定がオフなら、空でも戻さない', async () => {
    const t = setup({ empty: true, watch: { ...ON, autoRestore: false } });
    await t.manager.run(5, async () => FULL);
    await runCycle(t.deps);
    expect(t.calls).toEqual([]);
  });

  it('戻した直後にまた空なら、例外にして、続けて戻さない', async () => {
    const t = setup({ empty: true, watch: ON });
    await t.manager.run(5, async () => FULL);
    await runCycle(t.deps);
    await expect(runCycle(t.deps)).rejects.toThrow('また空');
    expect(t.calls).toEqual(['restore:true:latest']);
  });

  it('試合の実行プログラムとの通信が 10 分以上なければ、知らせる', async () => {
    const t = setup({ runnerSeen: NOW - 12 * 60_000, watch: { ...ON, backupHours: 0 } });
    await runCycle(t.deps);
    expect(t.logs).toContain('止まった 12');
  });
});

describe('runCycle: 報告と、管理アプリからの復元の依頼', () => {
  it('毎回、報告する。バックアップの一覧 (中身の件数つき)・知らせ・名前・版が入る', async () => {
    const t = setup({ watch: ON });
    await runCycle(t.deps); // バックアップを取る
    await runCycle(t.deps);
    const last = t.reports.at(-1)!;
    expect(last).toMatchObject({ agentId: 'station-1', protocol: AGENT_PROTOCOL, lastRestore: null });
    expect(last.backups).toHaveLength(1);
    expect(last.backups[0]!.summary).toEqual({ submissions: 1, applications: 0, codes: 0, pairs: 0, includesPairs: false });
    expect(last.notes.map((n) => n.message).join('\n')).toContain('バックアップを取りました');
  });

  it('依頼があれば、その名前のバックアップで戻し、結果を残す。その回は、自動の処理をしない', async () => {
    const t = setup({ watch: ON });
    const name = (await t.manager.run(5, async () => FULL))!.file.name;
    t.setRequest({ name, requestedAt: 777 });
    await runCycle(t.deps);
    expect(t.calls).toEqual(['restore:true:latest']);
    expect(t.deps.restoreStore.load()).toMatchObject({ name, ok: true, requestedAt: 777 });
    // 次の報告に、結果が入る
    await runCycle(t.deps);
    expect(t.reports.at(-1)!.lastRestore).toMatchObject({ name, ok: true, requestedAt: 777 });
  });

  it('同じ依頼が、もう 1 度返ってきても (結果がサーバーに届く前)、2 回は戻さない', async () => {
    const t = setup({ watch: ON });
    const name = (await t.manager.run(5, async () => FULL))!.file.name;
    t.setRequest({ name, requestedAt: 777 });
    await runCycle(t.deps);
    await runCycle(t.deps);
    expect(t.calls.filter((c) => c === 'restore:true:latest')).toHaveLength(1);
    // 同じバックアップでも、新しい依頼 (別の識別子) なら、戻す
    t.setRequest({ name, requestedAt: 888 });
    await runCycle(t.deps);
    expect(t.calls.filter((c) => c === 'restore:true:latest')).toHaveLength(2);
  });

  it('戻せなかったら、理由を結果に残す (例外にしない)。置き場にない名前でも同じ', async () => {
    const t = setup({ watch: ON, restoreFails: true });
    const name = (await t.manager.run(5, async () => FULL))!.file.name;
    t.setRequest({ name, requestedAt: 1 });
    await runCycle(t.deps);
    expect(t.deps.restoreStore.load()).toMatchObject({ ok: false, message: 'サーバーが断りました' });

    const t2 = setup({ watch: ON });
    t2.setRequest({ name: 'league-backup-20200101-000000.json', requestedAt: 2 });
    await runCycle(t2.deps);
    expect(t2.calls).toEqual([]);
    expect(t2.deps.restoreStore.load()).toMatchObject({ ok: false });
  });
});

describe('NoteBuffer', () => {
  it('新しいものから、最大 max 件', () => {
    const n = new NoteBuffer(() => 1, 3);
    for (const m of ['a', 'b', 'c', 'd']) n.add(m);
    expect(n.list().map((x) => x.message)).toEqual(['d', 'c', 'b']);
  });
});

describe('resolveSettings', () => {
  it('サーバーで決めたものを使い、この PC に覚える。サーバーが「まだ決めていない」に戻っても、覚えているものを使う', async () => {
    const cache = new SettingsCache(path.join(dir, 'c.json'));
    const w = { backupHours: 12, backupKeep: 7, autoRestore: false };
    expect(await resolveSettings({ watchSettings: async () => w }, cache)).toEqual(w);
    // サーバーのデータが消えて、設定が未設定に戻った (「自動で戻さない」が、既定の「戻す」に変わってはいけない)
    expect(await resolveSettings({ watchSettings: async () => null }, cache)).toEqual(w);
  });

  it('どちらもなければ、既定', async () => {
    expect(await resolveSettings({ watchSettings: async () => null }, new SettingsCache(path.join(dir, 'none.json')))).toEqual(DEFAULT_WATCH);
  });

  it('覚えたファイルが壊れていても、既定にする', async () => {
    const file = path.join(dir, 'bad.json');
    fs.writeFileSync(file, '{not json');
    expect(await resolveSettings({ watchSettings: async () => null }, new SettingsCache(file))).toEqual(DEFAULT_WATCH);
  });
});
