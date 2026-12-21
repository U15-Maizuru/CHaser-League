// 発行の台帳。サーバーの永続ディスクに置く (apps/service)。
// 台帳にはコードも秘密鍵も入らない。コードは、秘密鍵と台帳の内容から、いつでも作り直せる。

import { randomInt } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { MAX_SERIAL, PUBLIC_APPLY_GROUP, PUBLIC_APPLY_GROUP_NAME } from './code.ts';
import { checkGroupVisibility, type GroupVisibility } from './visibility.ts';
import type { LabelWarning } from './label.ts';
import { isLoginKeep, type LoginKeep } from './login-keep.ts';
import { isCandidateCount } from './candidates.ts';
import { REVIEW_CAUSES, type ReviewCause } from './review.ts';

/** 本人が出した、ニックネームの申請 (管理者が承認するまで、仮・いまの名前のまま)。1 人 1 件 */
export interface NameRequest {
  /** 申請されたニックネーム (検査済み) */
  nickname: string;
  /** 検査の警告 (本名らしい、など)。警告のあるものは、一括承認の対象にならない */
  warnings: LabelWarning[];
  /** 申請した時刻 (ms) */
  at: number;
  /** pending: 承認待ち / rejected: 却下された (本人に理由を見せる。本人が出し直すと、置き換わる) */
  state: 'pending' | 'rejected';
  /** 却下の理由 (本人に見える) */
  reason?: string;
}

export interface LedgerEntry {
  serial: number;
  /** ニックネーム (ランキングに出る名前)。発行のときに決まり、参加者は変えられない。本名は入れないこと */
  label: string;
  group: number;
  expiryDay: number | null;
  issuedAt: number;
  revokedAt?: number;
  /**
   * 仮のニックネーム (仮ID。講習会で、先にコードを作って配るときの名前)。true の間は、どの画面にも出さず、呼び名 (codename) で出す。
   * 名前が決まったとき (管理者が付け直す・本人の申請が承認される) に外れる
   */
  provisional?: true;
  /**
   * 仮IDの期限の日 (expiryDay と同じ数え方)。仮IDのあいだだけ効き、コードの期限とは別。名前が決まると外れる。
   * ない (または仮でない) ときは、仮IDの期限なし。ログインに効くのは、コードの期限と、これの早いほう
   */
  provisionalExpiryDay?: number;
  /** 本人が出したニックネームの申請 (承認待ち、または却下されたもの)。承認されると消える */
  nameRequest?: NameRequest;
  /** 本人の申請が、承認された回数 (最初のニックネームも数える)。何度も変える人に、管理者が気づくための目安 */
  renameCount?: number;
  /** この人だけのログインを残す長さ (グループの設定より優先)。なければ、グループの設定に従う */
  loginKeep?: LoginKeep;
  /** この人だけの、代表の候補の数 (グループの設定より優先。0〜CANDIDATES_MAX)。なければ、グループの設定に従う */
  candidates?: number;
  /** この時刻 (ms) より前に作ったログインは、使えない (管理者が「ログアウトさせる」を押した時刻) */
  sessionsSince?: number;
  /** 本人が「参加する」で入った (一般参加)。1 日に入れる人数を数えるのと、管理アプリの表示に使う */
  selfJoined?: true;
  /** これがあるあいだは、組み込みの AI とだけ対戦する (管理者が許可すると消える)。順位表にも、のせない */
  review?: { since: number; cause: ReviewCause };
  /** 管理者が、この人の期限を固定した (主催者は変えられない。ただし「このコードを止める」はできる) */
  expiryLocked?: true;
  /**
   * 主催者が「このコードを止める」で止めた (漏れたカードなど)。止める前の期限を持っていて、「戻す」で元に戻す。
   * 止めているあいだは、期限が昨日になっている (ログインできない)
   */
  stopped?: { at: number; expiryDay: number | null; provisionalExpiryDay?: number };
  /** 最後にログインした日 (expiryDay と同じ数え方)。主催者の画面で「入れているか」を見るため。1 日 1 回だけ書く */
  lastLoginDay?: number;
}

/**
 * グループ (講習会・大会などの単位)。台帳の項目は、グループの ID (数値) だけを持ち、名前と属性は、ここにある。
 * 名前を付け直しても、項目は書き換えない。ID は画面には出さない。グループは、必ず名前がある記録として作る
 */
export interface GroupRecord {
  id: number;
  /** 管理者が付ける名前 (重複は、表記ゆれを同じとみなして断る) */
  name: string;
  /** 作った時刻 (ms) */
  createdAt: number;
  /** このグループの既定の有効日数 (一括発行と、期限の延長の既定)。null は、期限なし。一般参加のグループは、サーバーの設定を使う (ここは null) */
  validityDays: number | null;
  /** このグループのログインを残す長さ (一人ずつの設定がなければ、これ)。なければ、サーバーの既定 */
  loginKeep?: LoginKeep;
  /** この時刻 (ms) より前に作った、このグループの全員のログインは、使えない */
  sessionsSince?: number;
  /** 参加者に、グループの中の順位を見せない (ないときは、見せる。一般参加のグループは、いつも見せない) */
  hideRanking?: true;
  /** 順位表と名前を見せる範囲の、最初の値と上限 (visibility.ts)。ないものは、決めていない。一般参加のグループには付けない */
  visibility?: GroupVisibility;
  /** このグループの人は、ニックネームを申し込めない (呼び名だけ)。一般参加のグループは、いつも申し込めないので、付けない */
  noNickname?: true;
  /** このグループの人が持てる、代表の候補の数 (0〜CANDIDATES_MAX)。なければ、既定 (CANDIDATES_DEFAULT)。一般参加のグループにも付けられる */
  candidates?: number;
  /** 管理者が、このグループの既定の有効日数を固定した (主催者は変えられない) */
  expiryLocked?: true;
}

export interface Ledger {
  version: 1;
  nextSerial: number;
  /** 次に作るグループの ID (連番) */
  nextGroupId: number;
  groups: GroupRecord[];
  entries: LedgerEntry[];
}

/**
 * 新しい台帳。通し番号は、ランダムな位置から始める。台帳をなくして作り直したとき、
 * 以前に発行した通し番号 (= 別のユーザー) と、かぶらないようにするため。
 * 一般参加のグループ (PUBLIC_APPLY_GROUP) は、最初から入っている。
 */
export function emptyLedger(): Ledger {
  return {
    version: 1,
    nextSerial: randomInt(1, MAX_SERIAL - 2 ** 20),
    nextGroupId: 1,
    groups: [{ id: PUBLIC_APPLY_GROUP, name: PUBLIC_APPLY_GROUP_NAME, createdAt: 0, validityDays: null }],
    entries: [],
  };
}

/** 台帳の形を確かめる。正しければ null、そうでなければ、理由 */
export function checkLedgerShape(value: unknown): string | null {
  const l = value as Partial<Ledger> | null;
  if (!l || typeof l !== 'object' || l.version !== 1 || !Array.isArray(l.entries) || !Number.isInteger(l.nextSerial)) return '台帳の形式が正しくありません';
  if (!Array.isArray(l.groups) || !Number.isInteger(l.nextGroupId)) return '台帳に、グループの記録がありません';
  const ids = new Set<number>();
  for (const g of l.groups) {
    const ok = g && Number.isInteger(g.id) && g.id >= 0 && typeof g.name === 'string' && g.name !== '' && typeof g.createdAt === 'number' && (g.validityDays === null || Number.isInteger(g.validityDays));
    if (!ok || ids.has(g.id)) return '台帳のグループの記録が正しくありません';
    if (g.loginKeep !== undefined && !isLoginKeep(g.loginKeep)) return '台帳のグループの、ログインを残す長さが正しくありません';
    if (g.hideRanking !== undefined && g.hideRanking !== true) return '台帳のグループの、順位を見せるかどうかの設定が正しくありません';
    if (g.candidates !== undefined && !isCandidateCount(g.candidates)) return '台帳のグループの、候補の数が正しくありません';
    if (g.visibility !== undefined && checkGroupVisibility(g.visibility) !== null) return '台帳のグループの、順位表と名前を見せる範囲が正しくありません';
    ids.add(g.id);
  }
  if ([...ids].some((id) => id >= (l.nextGroupId as number))) return '台帳のグループの番号が正しくありません';
  if (!ids.has(PUBLIC_APPLY_GROUP)) return '台帳に、一般参加のグループの記録がありません';
  if (l.entries.some((e) => !ids.has(e.group))) return '台帳に、グループの記録がない項目があります';
  if (l.entries.some((e) => e.provisionalExpiryDay !== undefined && !Number.isInteger(e.provisionalExpiryDay))) return '台帳の項目の、仮IDの期限が正しくありません';
  if (
    l.entries.some(
      (e) =>
        e.nameRequest !== undefined &&
        !(typeof e.nameRequest.nickname === 'string' && Array.isArray(e.nameRequest.warnings) && typeof e.nameRequest.at === 'number' && (e.nameRequest.state === 'pending' || e.nameRequest.state === 'rejected')),
    )
  )
    return '台帳の項目の、ニックネームの申請が正しくありません';
  if (l.entries.some((e) => e.renameCount !== undefined && !Number.isInteger(e.renameCount))) return '台帳の項目の、申請の回数が正しくありません';
  if (l.entries.some((e) => e.loginKeep !== undefined && !isLoginKeep(e.loginKeep))) return '台帳の項目の、ログインを残す長さが正しくありません';
  if (l.entries.some((e) => e.candidates !== undefined && !isCandidateCount(e.candidates))) return '台帳の項目の、候補の数が正しくありません';
  if (l.entries.some((e) => e.selfJoined !== undefined && e.selfJoined !== true)) return '台帳の項目の、一般参加の印が正しくありません';
  if (l.entries.some((e) => e.review !== undefined && !(typeof e.review.since === 'number' && REVIEW_CAUSES.includes(e.review.cause)))) return '台帳の項目の、許可待ちの記録が正しくありません';
  if (l.groups.some((g) => g.expiryLocked !== undefined && g.expiryLocked !== true) || l.entries.some((e) => e.expiryLocked !== undefined && e.expiryLocked !== true)) return '台帳の、期限の固定の印が正しくありません';
  if (l.entries.some((e) => e.stopped !== undefined && !(typeof e.stopped.at === 'number' && (e.stopped.expiryDay === null || Number.isInteger(e.stopped.expiryDay))))) return '台帳の項目の、止めた記録が正しくありません';
  if (l.entries.some((e) => e.lastLoginDay !== undefined && !Number.isInteger(e.lastLoginDay))) return '台帳の項目の、最後にログインした日が正しくありません';
  return null;
}

export function loadLedger(file: string): Ledger {
  if (!fs.existsSync(file)) return emptyLedger();
  const parsed = JSON.parse(fs.readFileSync(file, 'utf8')) as unknown;
  const problem = checkLedgerShape(parsed);
  if (problem) throw new Error(`${problem}: ${file}`);
  return parsed as Ledger;
}

/** 書き込み途中で止まっても台帳が壊れないよう、一時ファイルに書いてから置き換える */
export function saveLedger(file: string, ledger: Ledger): void {
  fs.mkdirSync(path.dirname(path.resolve(file)), { recursive: true });
  const tmp = `${file}.tmp-${process.pid}`;
  fs.writeFileSync(tmp, JSON.stringify(ledger, null, 2) + '\n', 'utf8');
  fs.renameSync(tmp, file);
}

export interface IssueOptions {
  group: number;
  expiryDay: number | null;
  now: number;
  /** 仮のニックネーム (仮ID) として発行する */
  provisional?: boolean;
  /** 仮IDの期限の日 (provisional のときだけ。null・省略は、仮IDの期限なし) */
  provisionalExpiryDay?: number | null;
  /** 一般参加 (本人が「参加する」で入った)。組み込みの AI とだけ対戦する状態 (review) で始まる */
  selfJoined?: boolean;
}

/** ラベルごとに、通し番号を1つずつ割り当てる (台帳を書き換える)。保存は呼び出し側 */
export function issue(ledger: Ledger, labels: string[], options: IssueOptions): LedgerEntry[] {
  if (labels.length === 0) throw new Error('発行する人数が 0 です');
  if (ledger.nextSerial + labels.length - 1 > MAX_SERIAL) throw new Error('通し番号が足りません');
  const created: LedgerEntry[] = labels.map((label, i) => ({
    serial: ledger.nextSerial + i,
    label,
    group: options.group,
    expiryDay: options.expiryDay,
    issuedAt: options.now,
    ...(options.provisional ? { provisional: true as const } : {}),
    ...(options.provisional && options.provisionalExpiryDay != null ? { provisionalExpiryDay: options.provisionalExpiryDay } : {}),
    ...(options.selfJoined ? { selfJoined: true as const, review: { since: options.now, cause: 'join' as const } } : {}),
  }));
  ledger.nextSerial += labels.length;
  ledger.entries.push(...created);
  return created;
}

export function findBySerial(ledger: Ledger, serial: number): LedgerEntry | undefined {
  return ledger.entries.find((e) => e.serial === serial);
}

/** 失効させる。すでに失効済み・見つからないときは false */
export function revoke(ledger: Ledger, serial: number, now: number): boolean {
  const e = findBySerial(ledger, serial);
  if (!e || e.revokedAt !== undefined) return false;
  e.revokedAt = now;
  return true;
}
