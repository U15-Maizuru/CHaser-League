// 発行の依頼ファイル。講習会の主催者 (管理者でない人) が、一括発行と同じ入力をして保存し、管理者に送る。
// 管理者は、管理アプリで読み込んで発行する (主催者は、依頼のページからは発行できない)。[docs/league/invite.md] の「主催者からの依頼」
//
// Node に依存しない (リーグの画面 /league/request と、管理アプリの画面から使う)。
// コードは入らない。NG ワードと、すでにいる人との重複は、ここでは見ない (発行のときに、サーバーが見る)。

import { checkLabel, normalizeForMatch, WARNING_TEXT } from './label.ts';
import { isLoginKeep, type LoginKeep } from './login-keep.ts';
import { CANDIDATES_MAX, isCandidateCount } from './candidates.ts';

// 依頼の画面 (リーグの画面の /request) が、候補の数の選択肢を作るのに使う
export { CANDIDATES_MAX } from './candidates.ts';
import { checkGroupVisibility, type GroupVisibility } from './visibility.ts';

/** ファイルの種類の印 */
export const REQUEST_KIND = 'chaser-league/issue-request';
/** いまの版。項目を足して、古い管理アプリが読めなくなるときに上げる */
export const REQUEST_VERSION = 1;
/** ファイル名の終わり */
export const REQUEST_FILE_SUFFIX = '.chaser-request.json';

/** 一度に頼める人数 (サーバーの一括発行の上限と同じ。apps/service/src/codes.ts の MAX_BATCH) */
export const REQUEST_MAX_PEOPLE = 500;
/** グループの名前の長さの上限 (apps/service/src/codes.ts の GROUP_NAME_MAX と同じ) */
export const REQUEST_GROUP_NAME_MAX = 20;
/** 期限の日数の上限 (apps/service/src/codes.ts の CODE_DAYS_MAX と同じ) */
export const REQUEST_DAYS_MAX = 3000;
/** 主催者の名前・連絡先・講習会の名前の長さの上限 */
export const REQUEST_TEXT_MAX = 100;
/** メモの長さの上限 */
export const REQUEST_NOTE_MAX = 1000;
/** 仮IDの頭文字の長さの上限 (管理アプリの入力欄と同じ) */
export const REQUEST_PREFIX_MAX = 8;
/** 読み込むファイルの大きさの上限 (バイト) */
export const REQUEST_FILE_MAX_BYTES = 1024 * 1024;

/** グループの設定 (管理アプリの「グループ」と同じもの)。ないものは、決めていない (サーバーの既定) */
export interface RequestGroup {
  /** グループの名前 (講習会・大会などの単位) */
  name: string;
  /** ログインを残す長さ ('browser': ブラウザを閉じるまで。共用のパソコン向け) */
  loginKeep?: LoginKeep;
  /** 参加者に、グループの中の順位を見せない */
  hideRanking?: true;
  /** このグループの人は、ニックネームを申し込めない (呼び名だけ) */
  noNickname?: true;
  /** 順位表と名前を見せる範囲の「はじめは」と「選べるのは」 */
  visibility?: GroupVisibility;
  /** 1 人が持てる、代表の候補の数 (0〜CANDIDATES_MAX。候補は、組み込みの AI とだけ戦って、順位表にのらない) */
  candidates?: number;
}

/** 発行の中身: 名前の一覧、または仮ID (頭文字 + 番号) */
export type RequestPeople =
  | { mode: 'names'; labels: string[] }
  | {
      mode: 'temp';
      prefix: string;
      count: number;
      start: number;
      /** 仮IDの期限 (日数)。null: 期限なし */
      provisionalDays: number | null;
    };

export interface IssueRequest {
  kind: typeof REQUEST_KIND;
  version: number;
  /** 作った時刻 (ISO 8601) */
  createdAt: string;
  /** 主催者 (返すとき用)。項目の名前は、保存したファイルと合わせるため、前のまま (requester) */
  requester: { name: string; contact: string };
  /** 講習会 */
  event: { title: string; date?: string; note?: string };
  group: RequestGroup;
  people: RequestPeople;
  /** コードの期限 (日数)。null: 期限なし */
  codeDays: number | null;
}

/** 依頼の入力 (画面の入力欄から作る。kind・version・createdAt は、作るときに付ける) */
export type IssueRequestInput = Omit<IssueRequest, 'kind' | 'version' | 'createdAt'>;

/** 1行1人のニックネームを、空行を除いて並べる */
export function parseLabels(text: string): string[] {
  return text
    .split(/\r?\n/)
    .map((s) => s.trim())
    .filter(Boolean);
}

/** 仮IDの並び: 頭文字 + 番号 (0 でそろえる。2 桁以上)。例: 頭文字「A-」・1 から 30 → A-01 … A-30 */
export function tempLabels(prefix: string, count: number, start: number): string[] {
  if (!Number.isInteger(count) || count < 1 || !Number.isInteger(start) || start < 0) return [];
  const width = Math.max(2, String(start + count - 1).length);
  return Array.from({ length: count }, (_, i) => `${prefix}${String(start + i).padStart(width, '0')}`);
}

/** 依頼の人の並び (発行するニックネーム・仮ID) */
export function requestLabels(people: RequestPeople): string[] {
  return people.mode === 'temp' ? tempLabels(people.prefix, Math.min(people.count, REQUEST_MAX_PEOPLE + 1), people.start) : people.labels;
}

/** 1 行ずつの問題 (index は 1 から) */
export interface RequestLineProblem {
  index: number;
  label: string;
  message: string;
}

export interface RequestCheck {
  /** 保存・発行を止める問題 (項目ごと) */
  errors: string[];
  /** 保存・発行を止める問題 (名前の行ごと) */
  lineErrors: RequestLineProblem[];
  /** 止めないが、確かめてほしいもの (本名らしい、など) */
  warnings: RequestLineProblem[];
}

/** 文字の数 (サロゲートペアの絵文字なども 1 文字と数える) */
const charLength = (s: string): number => [...s].length;
const cleanText = (s: string): string => s.normalize('NFC').replace(/[\x00-\x1F\x7F]/g, '').replace(/\s+/g, ' ').trim();
const validDays = (v: number | null): boolean => v === null || (Number.isInteger(v) && v >= 1 && v <= REQUEST_DAYS_MAX);
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

/**
 * 依頼の中身の検査 (形式だけ)。NG ワードと、すでにいる人との重複は見ない (発行のときに、サーバーが見る)。
 * 依頼のページ (保存の前) と、管理アプリ (読み込んだあと) の両方で使う
 */
export function checkRequest(input: IssueRequestInput): RequestCheck {
  const errors: string[] = [];
  const lineErrors: RequestLineProblem[] = [];
  const warnings: RequestLineProblem[] = [];

  if (cleanText(input.requester.name) === '') errors.push('主催者の名前を入れてください');
  if (cleanText(input.requester.contact) === '') errors.push('連絡先 (コードを返す先) を入れてください');
  if (charLength(input.requester.name) > REQUEST_TEXT_MAX || charLength(input.requester.contact) > REQUEST_TEXT_MAX) errors.push(`主催者の名前と連絡先は ${REQUEST_TEXT_MAX} 文字までにしてください`);
  if (charLength(input.event.title) > REQUEST_TEXT_MAX) errors.push(`講習会の名前は ${REQUEST_TEXT_MAX} 文字までにしてください`);
  if (input.event.date !== undefined && !DATE_RE.test(input.event.date)) errors.push('実施日の形式が正しくありません');
  if (input.event.note !== undefined && charLength(input.event.note) > REQUEST_NOTE_MAX) errors.push(`メモは ${REQUEST_NOTE_MAX} 文字までにしてください`);

  const groupName = cleanText(input.group.name);
  if (groupName === '') errors.push('グループの名前を入れてください');
  else if (charLength(groupName) > REQUEST_GROUP_NAME_MAX) errors.push(`グループの名前は ${REQUEST_GROUP_NAME_MAX} 文字までにしてください`);
  if (input.group.loginKeep !== undefined && !isLoginKeep(input.group.loginKeep)) errors.push('ログインを残す長さの指定が正しくありません');
  if (input.group.candidates !== undefined && !isCandidateCount(input.group.candidates)) errors.push(`候補の数は 0〜${CANDIDATES_MAX} にしてください`);
  if (input.group.visibility !== undefined) {
    const problem = checkGroupVisibility(input.group.visibility);
    if (problem) errors.push(problem);
  }

  if (!validDays(input.codeDays)) errors.push(`コードの期限は 1〜${REQUEST_DAYS_MAX} 日にしてください`);

  const people = input.people;
  if (people.mode === 'temp') {
    if (charLength(people.prefix) > REQUEST_PREFIX_MAX) errors.push(`仮IDの頭文字は ${REQUEST_PREFIX_MAX} 文字までにしてください`);
    if (!Number.isInteger(people.count) || people.count < 1) errors.push('人数を入れてください');
    if (!Number.isInteger(people.start) || people.start < 0) errors.push('最初の番号は 0 以上にしてください');
    if (!validDays(people.provisionalDays)) errors.push(`仮IDの期限は 1〜${REQUEST_DAYS_MAX} 日にしてください`);
  }
  const labels = requestLabels(people);
  if (labels.length === 0 && (people.mode === 'names' || errors.length === 0)) errors.push(people.mode === 'names' ? 'ニックネームを 1 行に 1 人ずつ入れてください' : '人数と番号を入れてください');
  if (labels.length > REQUEST_MAX_PEOPLE) errors.push(`一度に頼めるのは ${REQUEST_MAX_PEOPLE} 人までです`);

  // 1 行ずつ: 形式 (NG ワードなし) と、依頼の中での重複 (表記ゆれを同じとみなす)
  const seen = new Map<string, number>();
  labels.slice(0, REQUEST_MAX_PEOPLE).forEach((raw, i) => {
    const index = i + 1;
    const r = checkLabel(raw);
    if (!r.ok) {
      lineErrors.push({ index, label: raw, message: r.message });
      return;
    }
    const key = normalizeForMatch(r.label);
    const first = seen.get(key);
    if (first !== undefined) lineErrors.push({ index, label: raw, message: `${first} 行目と同じです` });
    else seen.set(key, index);
    // 仮IDは、本名ではないので、警告しない
    if (people.mode === 'names') for (const w of r.warnings) warnings.push({ index, label: raw, message: WARNING_TEXT[w] });
  });

  return { errors, lineErrors, warnings };
}

/** 検査に通ったか (警告はあってもよい) */
export function requestIsValid(check: RequestCheck): boolean {
  return check.errors.length === 0 && check.lineErrors.length === 0;
}

/** 依頼を作る (入力欄の値を整えて、印と時刻を付ける)。検査は別 (checkRequest) */
export function buildRequest(input: IssueRequestInput, now: Date = new Date()): IssueRequest {
  const event: IssueRequest['event'] = { title: cleanText(input.event.title) };
  if (input.event.date) event.date = input.event.date;
  const note = input.event.note?.trim();
  if (note) event.note = note;
  const group: RequestGroup = { name: cleanText(input.group.name) };
  if (input.group.loginKeep !== undefined) group.loginKeep = input.group.loginKeep;
  if (input.group.hideRanking) group.hideRanking = true;
  if (input.group.noNickname) group.noNickname = true;
  if (input.group.visibility && Object.keys(input.group.visibility).length > 0) group.visibility = { ...input.group.visibility };
  if (input.group.candidates !== undefined) group.candidates = input.group.candidates;
  const people: RequestPeople =
    input.people.mode === 'names'
      ? { mode: 'names', labels: input.people.labels.map((s) => s.trim()).filter(Boolean) }
      : { mode: 'temp', prefix: input.people.prefix.trim(), count: input.people.count, start: input.people.start, provisionalDays: input.people.provisionalDays };
  return {
    kind: REQUEST_KIND,
    version: REQUEST_VERSION,
    createdAt: now.toISOString(),
    requester: { name: cleanText(input.requester.name), contact: cleanText(input.requester.contact) },
    event,
    group,
    people,
    codeDays: input.codeDays,
  };
}

/** ファイルに書く文字列 (人が読んでもわかるように、字下げする) */
export function serializeRequest(request: IssueRequest): string {
  return `${JSON.stringify(request, null, 2)}\n`;
}

/** 保存するファイルの名前: 「発行の依頼_グループ名_実施日.chaser-request.json」 (ファイル名に使えない文字は _ にする) */
export function requestFileName(request: IssueRequest): string {
  const safe = (s: string) => s.replace(/[\\/:*?"<>|\x00-\x1F\s]+/g, '_').replace(/^_+|_+$/g, '');
  const parts = ['発行の依頼', safe(request.group.name), request.event.date ?? request.createdAt.slice(0, 10)].filter(Boolean);
  return `${parts.join('_')}${REQUEST_FILE_SUFFIX}`;
}

/** dropped: 正しくなかったので、読み飛ばしたグループの設定 (管理者に見せる) */
export type ParsedRequest = { ok: true; request: IssueRequest; dropped: string[] } | { ok: false; message: string };

const isObject = (v: unknown): v is Record<string, unknown> => v !== null && typeof v === 'object' && !Array.isArray(v);
const str = (v: unknown): string | undefined => (typeof v === 'string' ? v : undefined);
const daysOf = (v: unknown): number | null | undefined => (v === null ? null : typeof v === 'number' ? v : undefined);

/**
 * 依頼ファイルを読む (管理アプリ)。形が正しくなければ、理由を返す。知らない項目は無視する。
 * 中身の検査 (checkRequest) は別にする (管理者が直してから発行できるように、問題があっても読み込む)
 */
export function parseRequest(text: string): ParsedRequest {
  let raw: unknown;
  try {
    raw = JSON.parse(text.replace(/^﻿/, ''));
  } catch {
    return { ok: false, message: '依頼ファイルとして読めません (JSON の形式ではありません)' };
  }
  if (!isObject(raw) || raw.kind !== REQUEST_KIND) return { ok: false, message: '依頼ファイルではありません' };
  if (typeof raw.version !== 'number' || !Number.isInteger(raw.version) || raw.version < 1) return { ok: false, message: '依頼ファイルの版が正しくありません' };
  if (raw.version > REQUEST_VERSION) return { ok: false, message: 'この管理アプリより新しい版の依頼ファイルです。管理アプリを新しくしてください' };

  const broken = (what: string): ParsedRequest => ({ ok: false, message: `依頼ファイルの「${what}」が正しくありません` });
  const requester = raw.requester;
  if (!isObject(requester) || str(requester.name) === undefined || str(requester.contact) === undefined) return broken('主催者');
  const event = raw.event;
  if (!isObject(event) || str(event.title) === undefined) return broken('講習会');
  if (event.date !== undefined && str(event.date) === undefined) return broken('実施日');
  if (event.note !== undefined && str(event.note) === undefined) return broken('メモ');
  const group = raw.group;
  if (!isObject(group) || str(group.name) === undefined) return broken('グループ');
  const codeDays = daysOf(raw.codeDays);
  if (codeDays === undefined) return broken('コードの期限');

  const p = raw.people;
  let people: RequestPeople;
  if (isObject(p) && p.mode === 'names' && Array.isArray(p.labels) && p.labels.every((s) => typeof s === 'string')) {
    people = { mode: 'names', labels: p.labels as string[] };
  } else if (isObject(p) && p.mode === 'temp' && typeof p.count === 'number' && typeof p.start === 'number' && str(p.prefix) !== undefined) {
    const provisionalDays = daysOf(p.provisionalDays);
    if (provisionalDays === undefined) return broken('仮IDの期限');
    people = { mode: 'temp', prefix: p.prefix as string, count: p.count, start: p.start, provisionalDays };
  } else {
    return broken('発行する人');
  }

  const request: IssueRequest = {
    kind: REQUEST_KIND,
    version: raw.version,
    createdAt: str(raw.createdAt) ?? '',
    requester: { name: requester.name as string, contact: requester.contact as string },
    event: { title: event.title as string },
    group: { name: group.name as string },
    people,
    codeDays,
  };
  if (event.date !== undefined) request.event.date = event.date as string;
  if (event.note !== undefined) request.event.note = event.note as string;
  // グループの設定は、正しくなければ、その項目だけ読み飛ばして、管理者に知らせる (グループの画面で、あとから決められる)
  const dropped: string[] = [];
  if (group.loginKeep !== undefined) {
    if (isLoginKeep(group.loginKeep)) request.group.loginKeep = group.loginKeep;
    else dropped.push('ログインを残す長さ');
  }
  if (group.hideRanking === true) request.group.hideRanking = true;
  if (group.noNickname === true) request.group.noNickname = true;
  if (group.visibility !== undefined) {
    if (checkGroupVisibility(group.visibility) === null) request.group.visibility = group.visibility as GroupVisibility;
    else dropped.push('順位表と名前を見せる範囲');
  }
  if (group.candidates !== undefined) {
    if (isCandidateCount(group.candidates)) request.group.candidates = group.candidates;
    else dropped.push('候補の数');
  }
  return { ok: true, request, dropped };
}
