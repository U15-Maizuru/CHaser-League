// 保守プログラムの 1 回ぶんの確認。サーバーの状態を見て、必要なら、バックアップを取る・自動で戻す・知らせる。
// 管理アプリが見られるように、サーバーに報告する。管理アプリからの「このバックアップで戻して」の依頼も、ここで受けて、戻す。
// 通信と時計は、外から渡す (テストできる)。画面にも Electron にも依存しない。

import fs from 'node:fs';
import path from 'node:path';
import type { AdminClient, AdminStatus, AgentBackup, AgentNote, AgentRestoreResult, WatchSettings } from '@league/invite/client';
import {
  autoRestoreIfEmpty,
  BACKUP_HOURS_DEFAULT,
  BACKUP_KEEP_DEFAULT,
  BackupManager,
  clampBackupHours,
  clampBackupKeep,
  countBackup,
  ExpiryAlert,
  fetchBackupUnlessEmpty,
  type RevocationBackup,
  RunnerAlert,
} from '@league/ops';

import type { WatchState } from './state.js';

/** サーバーへの報告の形の版 (サーバーの AGENT_PROTOCOL と合わせる) */
export const AGENT_PROTOCOL = 1;

/** 管理アプリで、まだ決めていないときの設定 */
export const DEFAULT_WATCH: WatchSettings = { backupHours: BACKUP_HOURS_DEFAULT, backupKeep: BACKUP_KEEP_DEFAULT, autoRestore: true };

function readJson(file: string): unknown {
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch {
    return null;
  }
}

function writeJson(file: string, value: unknown): void {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, JSON.stringify(value), 'utf8');
}

/**
 * 最後に読めた設定を、この PC に覚えておく。
 * サーバーのデータが消えると、設定も消えて「まだ決めていない」に戻る。そのとき、管理者が「自動で戻さない」と決めていたのに、
 * 既定の「戻す」に変わってしまわないようにするため。
 */
export class SettingsCache {
  constructor(private readonly file: string) {}

  load(): WatchSettings | null {
    const v = readJson(this.file) as Partial<WatchSettings> | null;
    if (!v || typeof v.autoRestore !== 'boolean') return null;
    return { backupHours: clampBackupHours(v.backupHours), backupKeep: clampBackupKeep(v.backupKeep), autoRestore: v.autoRestore };
  }

  save(settings: WatchSettings): void {
    writeJson(this.file, settings);
  }
}

/** 記録に残したこと (新しいものから、最大 max 件)。サーバーに報告して、管理アプリで見られるようにする */
export class NoteBuffer {
  private readonly items: AgentNote[] = [];

  constructor(
    private readonly now: () => number = Date.now,
    private readonly max = 20,
  ) {}

  add(message: string): void {
    this.items.unshift({ at: this.now(), message });
    if (this.items.length > this.max) this.items.length = this.max;
  }

  list(): AgentNote[] {
    return [...this.items];
  }
}

/** 最後に済ませた、復元の依頼の結果。再起動しても、報告できるように、ファイルに残す */
export class RestoreStore {
  constructor(private readonly file: string) {}

  load(): AgentRestoreResult | null {
    const v = readJson(this.file) as Partial<AgentRestoreResult> | null;
    if (!v || typeof v.name !== 'string' || typeof v.ok !== 'boolean' || typeof v.message !== 'string' || typeof v.at !== 'number') return null;
    return { name: v.name, ok: v.ok, message: v.message, at: v.at, requestedAt: typeof v.requestedAt === 'number' ? v.requestedAt : null };
  }

  save(result: AgentRestoreResult): void {
    writeJson(this.file, result);
  }
}

/** バックアップの一覧に付ける、中身の件数。ファイルごとに 1 回だけ数える (大きいので、毎回は読まない) */
export class BackupLister {
  private readonly cache = new Map<string, AgentBackup['summary']>();

  constructor(private readonly manager: BackupManager) {}

  list(): AgentBackup[] {
    const files = this.manager.list();
    const names = new Set(files.map((f) => f.name));
    for (const key of this.cache.keys()) if (!names.has(key)) this.cache.delete(key);
    return files.map((f) => {
      const key = `${f.name}:${f.bytes}`;
      let summary = this.cache.get(key);
      if (summary === undefined) {
        try {
          summary = countBackup(this.manager.read(f.name));
        } catch {
          summary = null; // 壊れている
        }
        this.cache.set(key, summary);
      }
      return { name: f.name, bytes: f.bytes, at: f.at, summary };
    });
  }
}

export type WatchClient = Pick<AdminClient, 'status' | 'watchSettings' | 'backup' | 'restore' | 'reportAgent'>;

export interface CycleDeps {
  client: WatchClient;
  manager: BackupManager;
  cache: SettingsCache;
  runnerAlert: RunnerAlert;
  expiryAlert: ExpiryAlert;
  notes: NoteBuffer;
  restoreStore: RestoreStore;
  lister: BackupLister;
  /** スマホの解除や主催者の停止のあとの、すぐに取るバックアップ */
  revocation: RevocationBackup;
  agentId: string;
  now?: () => number;
  /** 状態が変わったかもしれないとき (常設の PC のアプリに渡す)。null: 確かめられなかった (前の状態は、もう当てにならない) */
  onState?: (state: WatchState | null) => void;
  /** 記録に出す (標準出力と、サーバーへの報告に使う記録の両方に、同じ内容を入れる。呼ぶ側で決める) */
  log: (message: string) => void;
}

/** 使う設定: サーバーで決めたもの > この PC が覚えているもの > 既定 */
export async function resolveSettings(client: Pick<AdminClient, 'watchSettings'>, cache: SettingsCache): Promise<WatchSettings> {
  const fromServer = await client.watchSettings();
  if (fromServer !== null) {
    cache.save(fromServer);
    return fromServer;
  }
  return cache.load() ?? DEFAULT_WATCH;
}

/** 管理アプリからの依頼で、この PC のバックアップをサーバーに戻す。結果を記録する (失敗も例外にしない) */
async function restoreByRequest(deps: CycleDeps, name: string, requestedAt: number): Promise<void> {
  const now = deps.now ?? Date.now;
  let result: AgentRestoreResult;
  try {
    const backup = deps.manager.read(name);
    await deps.client.restore(backup, true, { latest: deps.manager.latestRestorable()?.name === name });
    result = { name, ok: true, message: 'サーバーに戻しました', at: now(), requestedAt };
    deps.log(`管理アプリの依頼で、バックアップ (${name}) からサーバーに戻しました`);
  } catch (e) {
    const message = e instanceof Error ? e.message : String(e);
    result = { name, ok: false, message, at: now(), requestedAt };
    deps.log(`管理アプリの依頼で、バックアップ (${name}) から戻そうとしましたが、できませんでした: ${message}`);
  }
  deps.restoreStore.save(result);
}

/** 最後の試合のあとに、この PC にバックアップを残してあるか。サーバーとこの PC の時計は比べず、「どれだけ前か」で比べる */
function isBackedUp(status: AdminStatus, manager: BackupManager, now: number): boolean {
  const pairAt = status.matches?.lastPairAt ?? null;
  const backupAt = manager.lastAt();
  if (pairAt === null) return true; // 試合がなければ、残すものも増えていない
  return backupAt !== null && now - backupAt <= status.now - pairAt;
}

/** 1 回の確認。通信に失敗したり、自動復元を断ったりしたときは、例外を投げる (呼ぶ側が、記録して、待つ) */
export async function runCycle(deps: CycleDeps): Promise<void> {
  let told = false;
  try {
    await cycle({ ...deps, onState: (s) => ((told = true), deps.onState?.(s)) });
  } finally {
    if (!told) deps.onState?.(null); // つながらない・空・戻している途中
  }
}

async function cycle(deps: CycleDeps): Promise<void> {
  const { client, manager, log } = deps;
  const status = await client.status();
  const settings = await resolveSettings(client, deps.cache);

  // PC を動かせるときだけ動かす設定なら、実行プログラムが止まっているのは、ふつうのこと
  if (status.matchPc === 'whenever') deps.runnerAlert.reset();
  else deps.runnerAlert.update(status.runner, status.now);
  deps.expiryAlert.update(status.expires, status.now);

  // 管理アプリが見られるように、報告する。返事に、「このバックアップで戻して」の依頼があれば、受け取る
  const reply = await client.reportAgent({
    agentId: deps.agentId,
    protocol: AGENT_PROTOCOL,
    backups: deps.lister.list(),
    notes: deps.notes.list(),
    lastRestore: deps.restoreStore.load(),
  });
  const request = reply.restoreRequest;
  if (request !== null) {
    // 同じ依頼を、2 回は戻さない (結果が、サーバーに届く前に、もう 1 度、報告したとき)。依頼の識別子で照らす
    if (deps.restoreStore.load()?.requestedAt !== request.requestedAt) {
      await restoreByRequest(deps, request.name, request.requestedAt);
      return;
    }
  }

  if (status.empty) {
    if (!settings.autoRestore) return;
    const name = await autoRestoreIfEmpty(client, manager);
    if (name) log(`サーバーのデータが空だったので、バックアップ (${name}) から自動で戻しました`);
    return;
  }
  const now = deps.now ?? Date.now;
  const tell = (error: string | null = null): void =>
    deps.onState?.({
      matches: status.matches ?? null,
      busy: status.runner.busy,
      paused: status.paused,
      backupAt: manager.lastAt(),
      backedUp: isBackedUp(status, manager, now()),
      error,
    });
  tell();
  // 必要な試合が終わったら (今日の分が終わったときも)、間隔に関係なくバックアップを取る。そのあとで、PC を切ってもよいように
  const over = status.matches?.state === 'done' || status.matches?.state === 'capped';
  const finished = over && !status.runner.busy && !isBackedUp(status, manager, now());
  if (!finished && !manager.due(settings.backupHours) && !deps.revocation.due(status.accessRevokedAt)) return;
  try {
    await takeBackup(deps, settings, status);
  } catch (e) {
    tell(e instanceof Error ? e.message : String(e));
    throw e;
  }
  tell();
}

/** バックアップを取って、記録する */
async function takeBackup(deps: CycleDeps, settings: WatchSettings, status: AdminStatus): Promise<void> {
  const { client, manager, log } = deps;
  const done = await manager.run(settings.backupKeep, () => fetchBackupUnlessEmpty(client));
  if (done === null) return;
  deps.revocation.done(status.accessRevokedAt);
  log(done.skipped ? 'バックアップ: 前から変わっていないので、増やしませんでした' : `バックアップを取りました (${done.file.name}、${Math.ceil(done.file.bytes / 1024)} KB)`);
}
