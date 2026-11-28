// 保守プログラム (常設の PC で、バックアップなどをするもの) からの報告を、メモリに持つ。
//
// 保守プログラムは、外からの接続を受けない。サーバーに、定期的に報告を送り、その返事で、「このバックアップで戻して」の依頼を受け取る。
// 管理アプリは、報告された内容 (バックアップの一覧・知らせ) を見て、戻す依頼を置く。
// 再起動すると消える (保守プログラムが、次の報告で、また知らせる。復元の依頼は、復元で再起動するので、済んだものとして消えてよい)。

import type { AgentBackup, AgentNote, AgentReport, AgentReportReply, AgentRestoreResult, AgentView } from '@league/invite/client';
import { UserError } from './errors.js';

/** 報告の形の版。合わないときは、断る (保守プログラムを更新する) */
export const AGENT_PROTOCOL = 1;

const BACKUP_NAME = /^league-backup-\d{8}(-\d{6})?\.json$/;
const MAX_BACKUPS = 200;
const MAX_NOTES = 20;
const MESSAGE_MAX = 300;
const AGENT_ID_MAX = 64;

const isNum = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);
const isCount = (v: unknown): v is number => isNum(v) && Number.isInteger(v) && v >= 0;
/** 画面には文字として出す。制御文字は除いて、長さを切る */
const clean = (s: string): string => s.replace(/[\x00-\x08\x0B-\x1F\x7F]/g, '').slice(0, MESSAGE_MAX);

function parseBackup(v: unknown): AgentBackup {
  const b = (v ?? {}) as Partial<AgentBackup>;
  if (typeof b.name !== 'string' || !BACKUP_NAME.test(b.name) || !isCount(b.bytes) || !isNum(b.at)) {
    throw new UserError('保守プログラムの報告の、バックアップの一覧が正しくありません');
  }
  let summary: AgentBackup['summary'] = null;
  if (b.summary !== null && b.summary !== undefined) {
    const s = b.summary as Partial<NonNullable<AgentBackup['summary']>>;
    if (!isCount(s.submissions) || !isCount(s.applications) || !isCount(s.codes) || !isCount(s.pairs) || typeof s.includesPairs !== 'boolean') {
      throw new UserError('保守プログラムの報告の、バックアップの中身が正しくありません');
    }
    summary = { submissions: s.submissions, applications: s.applications, codes: s.codes, pairs: s.pairs, includesPairs: s.includesPairs };
  }
  return { name: b.name, bytes: b.bytes, at: b.at, summary };
}

function parseNote(v: unknown): AgentNote {
  const n = (v ?? {}) as Partial<AgentNote>;
  if (!isNum(n.at) || typeof n.message !== 'string') throw new UserError('保守プログラムの報告の、知らせが正しくありません');
  return { at: n.at, message: clean(n.message) };
}

function parseResult(v: unknown): AgentRestoreResult | null {
  if (v === null || v === undefined) return null;
  const r = v as Partial<AgentRestoreResult>;
  if (typeof r.name !== 'string' || !BACKUP_NAME.test(r.name) || typeof r.ok !== 'boolean' || typeof r.message !== 'string' || !isNum(r.at) || !(r.requestedAt === null || isNum(r.requestedAt))) {
    throw new UserError('保守プログラムの報告の、復元の結果が正しくありません');
  }
  return { name: r.name, ok: r.ok, message: clean(r.message), at: r.at, requestedAt: r.requestedAt };
}

export class AgentState {
  private view: Omit<AgentView, 'restoreRequest'> | null = null;
  private request: { name: string; requestedAt: number } | null = null;

  constructor(private readonly now: () => number) {}

  /** 報告を受ける。値が正しくなければ UserError (何も変えない)。返事に、戻してほしい依頼を入れる */
  report(input: unknown): AgentReportReply {
    const r = (input ?? {}) as Partial<AgentReport>;
    if (r.protocol !== AGENT_PROTOCOL) {
      throw new UserError(`保守プログラムの報告の形 (版 ${String(r.protocol)}) に対応していません (保守プログラムを更新してください)`, 409);
    }
    if (typeof r.agentId !== 'string' || r.agentId === '') throw new UserError('保守プログラムの名前が正しくありません');
    if (!Array.isArray(r.backups) || r.backups.length > MAX_BACKUPS) throw new UserError('保守プログラムの報告の、バックアップの一覧が正しくありません');
    if (!Array.isArray(r.notes) || r.notes.length > MAX_NOTES) throw new UserError('保守プログラムの報告の、知らせが正しくありません');
    const backups = r.backups.map(parseBackup);
    const notes = r.notes.map(parseNote);
    const lastRestore = parseResult(r.lastRestore);

    this.view = { agentId: r.agentId.slice(0, AGENT_ID_MAX), lastSeenAt: this.now(), backups, notes, lastRestore };
    // 依頼の結果が報告に入っていたら、依頼は済み。置き場にないバックアップの依頼は、取り下げる
    if (this.request !== null) {
      // 識別子で照らす (保守プログラムの PC とサーバーの時計は、ずれていてよい)
      const done = lastRestore !== null && lastRestore.requestedAt === this.request.requestedAt;
      if (done || !backups.some((b) => b.name === this.request!.name)) this.request = null;
    }
    return { restoreRequest: this.request };
  }

  /** 管理アプリが見る状態。まだ報告がなければ null */
  current(): AgentView | null {
    return this.view === null ? null : { ...this.view, restoreRequest: this.request };
  }

  lastSeenAt(): number | null {
    return this.view?.lastSeenAt ?? null;
  }

  agentId(): string | null {
    return this.view?.agentId ?? null;
  }

  /** 「このバックアップで戻して」の依頼を置く。報告にあるバックアップだけ。1 つだけ (あとの依頼で置き換える) */
  requestRestore(name: unknown): { name: string; requestedAt: number } {
    if (this.view === null) throw new UserError('保守プログラムから、まだ報告がありません');
    if (typeof name !== 'string' || !BACKUP_NAME.test(name) || !this.view.backups.some((b) => b.name === name)) {
      throw new UserError('保守プログラムの置き場に、そのバックアップはありません');
    }
    this.request = { name, requestedAt: this.now() };
    console.log(`[league] 管理アプリから、保守プログラムのバックアップ (${name}) で戻す依頼がありました`);
    return this.request;
  }
}
