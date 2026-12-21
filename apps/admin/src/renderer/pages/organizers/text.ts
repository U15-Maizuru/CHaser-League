// 主催者の画面の言葉と、入力の読み取り
import type { OrganizerAuditEntry } from '../../../shared/ipc';

/** 主催者の操作の記録の見出し (ニックネームや理由は、記録に残らない) */
const AUDIT_TEXT: Record<string, string> = {
  register: '主催者コードでパスキーを登録',
  login: 'ログイン',
  logout: 'ログアウト',
  'device-code': '一時コードを出した',
  'device-add': '一時コードで、端末にパスキーを作った',
  'device-login': '一時コードで、パスキーを作らずに入った',
  'passkey-delete': 'パスキーを消した',
  'group-create': 'グループを作った',
  'group-request': 'グループを作った (承認待ち)',
  'group-update': 'グループの設定を変えた',
  'group-delete': 'グループを消した',
  'group-logout': 'グループの全員をログアウト',
  issue: 'コードを発行',
  'code-show': 'コードを再表示',
  cards: 'カードを印刷',
  extend: '期限を延ばした',
  stop: 'コードを停止',
  unstop: 'コードの停止を解除',
  'logout-people': 'ログインを解除した',
  'login-keep': 'ログインを残す長さを変えた',
  candidates: '候補の数を変えた',
  move: 'ほかのグループへ移した',
  'name-approve': '名前の申請を承認',
  'name-reject': '名前の申請を却下',
  rename: 'ニックネームを直した',
  'push-on': '通知をオン',
  'push-off': '通知をオフ',
};

export function auditText(a: OrganizerAuditEntry): string {
  const head = AUDIT_TEXT[a.action] ?? a.action;
  const target = a.target ? ` (${a.target})` : '';
  const n = a.detail && /^\d+$/.test(a.detail) ? ` ${a.detail} 件` : '';
  return `${head}${target}${n}`;
}

/** 日数の入力 (空なら undefined)。1〜3650 の整数でなければ null */
export function daysOf(v: string): number | undefined | null {
  if (v.trim() === '') return undefined;
  const n = Number(v);
  return Number.isInteger(n) && n >= 1 && n <= 3650 ? n : null;
}

/** 資格の期限と発行の上限の入力を読む。おかしければ、言葉つきで投げる */
export function readLimits(term: string, cap: string): { termDays: number | undefined; issueCap: number } {
  const termDays = daysOf(term);
  const issueCap = Number(cap);
  if (termDays === null) throw new Error('資格の期限は、1〜3650 日で入れてください');
  if (!Number.isInteger(issueCap) || issueCap < 0) throw new Error('発行の上限は、0 以上の整数で入れてください');
  return { termDays, issueCap };
}
