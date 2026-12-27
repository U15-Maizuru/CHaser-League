// 参加者の一覧 (コードの一覧 + エントリーした人の一覧) の、突き合わせと絞り込み。画面から切り出して、テストする。
import { NO_ENTRY_TEXT, PARTICIPANT_STATUS_TEXT, userIdOfSerial } from '@league/invite/client';
import type { IssuedStatus, IssuedView, ParticipantView } from '../../shared/ipc';

/** 一覧の 1 行 = 1 人。コードだけの人 (まだエントリーしていない) も、エントリーだけの人 (台帳にコードの記録がない) も、1 行になる */
export interface PersonRow {
  /** ユーザー ID (コードの通し番号から決まる) */
  userId: string;
  /** ニックネーム (台帳のもの。台帳にない人は、エントリーのもの) */
  nickname: string;
  /** 発行したコード。ない人は null */
  code: IssuedView | null;
  /** エントリーした人の情報 (対戦の状態・成績)。まだエントリーしていない人は null */
  participant: ParticipantView | null;
}

/**
 * コードの一覧と、エントリーした人の一覧を、ユーザー ID で突き合わせて、1 人 1 行にする。
 * 並びは、コードの一覧の順 (新しい順)。コードの記録がないエントリーの人 (台帳を戻したときなど) は、最後に足す
 */
export function joinPeople(issued: readonly IssuedView[], participants: readonly ParticipantView[]): PersonRow[] {
  const byUser = new Map(participants.map((p) => [p.userId, p]));
  const seen = new Set<string>();
  const rows: PersonRow[] = issued.map((code) => {
    const userId = userIdOfSerial(code.serial);
    seen.add(userId);
    return { userId, nickname: code.nickname, code, participant: byUser.get(userId) ?? null };
  });
  for (const p of participants) {
    if (!seen.has(p.userId)) rows.push({ userId: p.userId, nickname: p.nickname, code: null, participant: p });
  }
  return rows;
}

/** コードの状態での絞り込み ('none' はコードの記録がない人) */
export type CodeFilter = 'all' | IssuedStatus | 'none';

/** プログラムでの絞り込み ('waiting': 試合を待っている人 / 'priority': 試合を優先にしている人) */
export type ProgramFilter = 'all' | 'yes' | 'no' | 'waiting' | 'priority';

export interface PeopleFilter {
  /** ニックネーム・グループの名前・通し番号に含まれる文字 */
  query: string;
  /** グループの ID ('' はすべて) */
  group: string;
  code: CodeFilter;
  /** プログラムが、サーバーに残っているか */
  program: ProgramFilter;
}

/** プログラムが残っているか。分からないとき (コードの記録がない人) は undefined */
export const hasProgramOf = (r: PersonRow): boolean | undefined => r.code?.hasProgram;

export function filterPeople(rows: readonly PersonRow[], f: PeopleFilter): PersonRow[] {
  const q = f.query.trim().toLowerCase();
  return rows.filter((r) => {
    if (f.group !== '' && r.code?.group !== Number(f.group)) return false;
    if (f.code === 'none') {
      if (r.code !== null) return false;
    } else if (f.code !== 'all' && r.code?.status !== f.code) return false;
    if (f.program === 'waiting' || f.program === 'priority') {
      if (!r.participant?.[f.program]) return false;
    } else if (f.program !== 'all') {
      const has = hasProgramOf(r);
      if (f.program === 'yes' ? has !== true : has !== false) return false;
    }
    if (q === '') return true;
    return [r.nickname, r.code?.groupName ?? '', r.code ? String(r.code.serial) : ''].some((t) => t.toLowerCase().includes(q));
  });
}

/** 対戦の状態の文 (エントリーしていない人は、「未エントリー」) */
export function battleText(p: ParticipantView | null): string {
  if (p === null) return NO_ENTRY_TEXT;
  if (p.excluded) return '対戦から外しています';
  if (p.status === 'active') return p.underReview ? '組み込みの AI とだけ対戦中 (許可待ち)' : PARTICIPANT_STATUS_TEXT.active;
  if (p.status === 'suspended') return `${PARTICIPANT_STATUS_TEXT.suspended} (連続して失敗)`;
  return `${PARTICIPANT_STATUS_TEXT.retired} (新しいエントリーに交代・失効)`;
}
