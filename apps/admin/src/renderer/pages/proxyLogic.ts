// 代理エントリーの画面の計算部分 (画面から切り離して、テストできるようにしてある)。
//
// 候補 = 発行済みのコード (まだエントリーしていない人も、ここで見つかる) + エントリーのある参加者 (CLI で発行したコードの人など、
// サーバーの発行済み一覧にない人も、ここで見つかる)。同じ人は、通し番号から決まる識別子 (userIdOfSerial) で 1 つにまとめる。

import { userIdOfSerial } from '@league/invite/client';
import type { IssuedView, ParticipantView } from '../../shared/ipc';

export interface Candidate {
  userId: string;
  nickname: string;
  /** 参加コードの通し番号。発行済み一覧にない人 (エントリーだけが分かっている人) は null */
  serial: number | null;
  /** グループ (発行済みのコードから分かる)。発行済み一覧にない人は null */
  group: { id: number; name: string } | null;
  /** エントリーのある参加者としての情報。まだエントリーしていなければ null */
  participant: ParticipantView | null;
  /** 代理エントリーできない理由 (できるなら null) */
  blocked: string | null;
  /** 補足 (できるが、知っておいてほしいこと) */
  note: string | null;
}

export function buildCandidates(issued: readonly IssuedView[], participants: readonly ParticipantView[]): Candidate[] {
  const byUser = new Map<string, ParticipantView>(participants.map((p) => [p.userId, p]));
  const seen = new Set<string>();
  const out: Candidate[] = [];

  const blockedReason = (revoked: boolean, p: ParticipantView | null): string | null => {
    if (revoked) return '参加コードが失効しています';
    if (p?.excluded) return '対戦から外しています (戻すと、エントリーできます)';
    return null;
  };

  for (const i of issued) {
    const userId = userIdOfSerial(i.serial);
    if (seen.has(userId)) continue;
    seen.add(userId);
    const p = byUser.get(userId) ?? null;
    out.push({
      userId,
      // 管理者が付け直したニックネームがあれば、それ (エントリーのある人)。なければ、発行のときのもの
      nickname: p?.nickname ?? i.nickname,
      serial: i.serial,
      group: { id: i.group, name: i.groupName },
      participant: p,
      blocked: blockedReason(i.status === 'revoked', p),
      note: i.status === 'expired' ? 'コードの期限は切れています (代理エントリーはできます)' : null,
    });
  }
  for (const p of participants) {
    if (seen.has(p.userId)) continue;
    seen.add(p.userId);
    out.push({ userId: p.userId, nickname: p.nickname, serial: null, group: null, participant: p, blocked: blockedReason(false, p), note: null });
  }
  // エントリーできる人を先に。同じなかでは、ニックネーム順
  return out.sort((a, b) => Number(a.blocked !== null) - Number(b.blocked !== null) || a.nickname.localeCompare(b.nickname, 'ja'));
}

/** 候補にいるグループ (絞り込みの選択肢)。名前の順 */
export function candidateGroups(list: readonly Candidate[]): { id: number; name: string; count: number }[] {
  const byId = new Map<number, { id: number; name: string; count: number }>();
  for (const c of list) {
    if (!c.group) continue;
    const g = byId.get(c.group.id) ?? { ...c.group, count: 0 };
    g.count += 1;
    byId.set(g.id, g);
  }
  return [...byId.values()].sort((a, b) => a.name.localeCompare(b.name, 'ja'));
}

/** グループ (null はすべて) と、名前・グループ名の一部、または通し番号 (12・#12・No.12) で絞る */
export function filterCandidates(list: readonly Candidate[], query: string, group: number | null = null): Candidate[] {
  const inGroup = group === null ? list : list.filter((c) => c.group?.id === group);
  const q = query.trim().toLowerCase();
  if (q === '') return [...inGroup];
  const digits = /^(?:#|no\.?)?\s*(\d+)$/i.exec(q)?.[1];
  return inGroup.filter(
    (c) => c.nickname.toLowerCase().includes(q) || (c.group?.name.toLowerCase().includes(q) ?? false) || (digits !== undefined && c.serial !== null && String(c.serial).includes(digits)),
  );
}

/** 通し番号の入力 (12・#12) を、整数にする。正しくなければ null */
export function parseSerial(input: string): number | null {
  const m = /^(?:#|no\.?)?\s*(\d{1,9})$/i.exec(input.trim());
  return m ? Number(m[1]) : null;
}

/**
 * ファイル名の拡張子と、中身の特徴から、言語の見当をつける。確かでなければ undefined (人に選んでもらう)。
 * available: いま受け付けている言語
 */
export function guessLanguage(fileName: string, source: string, available: readonly string[]): string | undefined {
  const lower = fileName.toLowerCase();
  const pick = (lang: string): string | undefined => (available.includes(lang) ? lang : undefined);
  if (lower.endsWith('.py')) return pick('python');
  if (lower.endsWith('.js') || lower.endsWith('.mjs') || lower.endsWith('.blch') || lower.endsWith('.json') || lower.endsWith('.xml')) return pick('javascript'); // ブロックのファイルは、JavaScript に変換して出す
  const py = /^\s*(def |import |from \w+ import |print\()/m.test(source) && !/[;{]\s*$/m.test(source);
  const js = /\b(function\s|const\s|let\s|var\s|=>)/.test(source) && /[;{]\s*$/m.test(source);
  if (py && !js) return pick('python');
  if (js && !py) return pick('javascript');
  return undefined;
}

/** プログラムの大きさ (行数・文字数) */
export function sourceStats(source: string): { lines: number; chars: number } {
  const text = source.replace(/\s+$/, '');
  return { lines: text === '' ? 0 : text.split(/\r\n|\r|\n/).length, chars: source.length };
}

/** 確認のために、先頭の数行だけ見せる */
export function previewOf(source: string, maxLines = 8): string {
  const lines = source.replace(/\s+$/, '').split(/\r\n|\r|\n/);
  const head = lines.slice(0, maxLines).join('\n');
  return lines.length > maxLines ? `${head}\n… (あと ${lines.length - maxLines} 行)` : head;
}
