// 画面から頼まれる操作の中身。Electron に依存しない (ファイルの保存・タイマーは、受け取った部品を使う) ので、テストできる。
// 本サーバーとの通信は、@league/invite の AdminClient (CLI の `invite remote` と同じもの) を使う。

import { AdminClient, AdminError, checkGroupVisibility, entriesToCsv, isCandidateCount, isLoginKeep, rankingToCsv, type AdminStatus } from '@league/invite/client';
import { fetchBackupUnlessEmpty, hasContent, type BackupManager } from '@league/ops';
import type { BackupStatus, Handlers, Result, SavedFile } from '../shared/ipc.js';
import { SettingsStore, normalizeServerUrl } from './settings.js';

export interface HandlerDeps {
  store: SettingsStore;
  /** ファイルを保存する。保存の画面で取り消したら null */
  saveFile: (options: { defaultName: string; content: string; filter: { name: string; extension: string } }) => Promise<SavedFile>;
  /** 設定が変わったとき (確認の間隔・通知・つなぎ先が変わる) */
  onSettingsChanged: () => void;
  /** 今すぐ確認する */
  checkNow: () => Promise<void>;
  /** いま分かっている確認待ちの件数 */
  getPending: () => number | null;
  /** 完全バックアップを残すところ (いまのサーバーのもの。サーバーの URL が変わると別のフォルダになる) */
  backups: () => BackupManager;
  /** 直近の自動バックアップの失敗 (うまくいったら null) */
  getBackupError: () => string | null;
  /** フォルダを開く (エクスプローラー)。テストでは省略 */
  openDir?: (dir: string) => void;
  /** テスト用: AdminClient の差し替え (fetch を渡す) */
  fetch?: typeof fetch;
  /** テスト用: 今の時刻 */
  now?: () => number;
}

function failure(e: unknown): { ok: false; error: string; status?: number } {
  if (e instanceof AdminError) return { ok: false, error: e.message, ...(e.status ? { status: e.status } : {}) };
  return { ok: false, error: e instanceof Error ? e.message : String(e) };
}

/** 画面から来た値は、型を信用せずに確かめる */
export function str(v: unknown, name: string): string {
  if (typeof v !== 'string') throw new Error(`${name} が正しくありません`);
  return v;
}

export function optStr(v: unknown, name: string): string | undefined {
  return v === undefined || v === null ? undefined : str(v, name);
}

/** 組み込みの AI の定義 (中身の検査はサーバーが行う。ここでは型だけ)。withSource: ソースが要るか */
function anchorFields(v: unknown, withSource: boolean): { name: string; style: string; summary: string; rating: number; language: string; source?: string } {
  const o = (v ?? {}) as Record<string, unknown>;
  if (typeof o.rating !== 'number' || !Number.isInteger(o.rating)) throw new Error('最初のレーティングは、整数で入れてください');
  const source = withSource ? str(o.source, 'プログラム') : optStr(o.source, 'プログラム');
  return {
    name: str(o.name, '名前'),
    style: str(o.style, '戦い方'),
    summary: str(o.summary, '説明'),
    rating: o.rating,
    language: str(o.language, '言語'),
    ...(source !== undefined ? { source } : {}),
  };
}

/** 通し番号の一覧 (1〜max 件の整数) を確かめる */
function serialList(v: unknown, max: number): number[] {
  if (!Array.isArray(v) || v.length === 0 || v.length > max || v.some((s) => typeof s !== 'number' || !Number.isInteger(s))) {
    throw new Error(`通し番号の一覧が正しくありません (一度に ${max} 件まで)`);
  }
  return v as number[];
}

/** 通し番号 (正の整数) を確かめる */
function serialOf(v: unknown): number {
  if (typeof v !== 'number' || !Number.isSafeInteger(v) || v < 1) throw new Error('通し番号が正しくありません');
  return v;
}

/** 主催者の ID (16 進) を確かめる */
function organizerIdOf(v: unknown): string {
  if (typeof v !== 'string' || !/^[0-9a-f]{1,32}$/.test(v)) throw new Error('主催者が正しくありません');
  return v;
}

/** グループの ID (正の整数) を確かめる */
function groupIdOf(v: unknown): number {
  if (typeof v !== 'number' || !Number.isSafeInteger(v) || v < 1) throw new Error('グループが正しくありません');
  return v;
}

/** 主催者の設定 (書いたものだけ。中身の範囲はサーバーが確かめる) */
function organizerSettingsOf(v: unknown): { freeGroups?: boolean; issueCap?: number } | undefined {
  if (v === undefined) return undefined;
  if (typeof v !== 'object' || v === null) throw new Error('主催者の設定が正しくありません');
  const o = v as Record<string, unknown>;
  const out: { freeGroups?: boolean; issueCap?: number } = {};
  if (o.freeGroups !== undefined) {
    if (typeof o.freeGroups !== 'boolean') throw new Error('グループを自由に作れるかの指定が正しくありません');
    out.freeGroups = o.freeGroups;
  }
  if (o.issueCap !== undefined) {
    if (typeof o.issueCap !== 'number' || !Number.isInteger(o.issueCap)) throw new Error('発行の上限は、整数で入れてください');
    out.issueCap = o.issueCap;
  }
  return out;
}

/** 資格の期限 (今日から何日。整数) */
function termDaysOf(v: unknown): number | undefined {
  if (v === undefined) return undefined;
  if (typeof v !== 'number' || !Number.isInteger(v)) throw new Error('資格の期限は、日数 (整数) で入れてください');
  return v;
}

/** 時間を決めて有効にする時間 (0〜720 の整数) を確かめる */
function hoursOf(v: unknown): number {
  if (typeof v !== 'number' || !Number.isInteger(v) || v < 0 || v > 720) throw new Error('時間は、0〜720 の整数で入れてください');
  return v;
}

/** 順位表の引数 (グループの ID と、掲示用か) を確かめる */
function checkRankingArgs(group: unknown, posting: unknown): void {
  if (group !== undefined && (typeof group !== 'number' || !Number.isInteger(group) || group < 0)) throw new Error('グループが正しくありません');
  if (posting !== undefined && typeof posting !== 'boolean') throw new Error('掲示用かどうかが正しくありません');
}

/** ファイル名に付ける日付 (日本時間の YYYYMMDD) */
function stamp(now: number): string {
  return new Date(now + 9 * 3_600_000).toISOString().slice(0, 10).replace(/-/g, '');
}

export function createHandlers(deps: HandlerDeps): Handlers {
  const { store } = deps;
  const now = deps.now ?? Date.now;

  const clientFor = (baseUrl: string, token: string): AdminClient => new AdminClient({ baseUrl, token, ...(deps.fetch ? { fetch: deps.fetch } : {}) });

  /** 保存済みの設定でつなぐ。設定がなければ、画面が設定へ誘導できるメッセージで止める */
  const client = (): AdminClient => {
    if (!store.configured) throw new Error('サーバーの URL と合言葉を、「サーバー」の「接続と端末」の設定に入れてください');
    return clientFor(store.url, store.secret!);
  };

  const backupStatus = (): BackupStatus => {
    const m = deps.backups();
    return { dir: m.dir, files: m.list(), ...store.backup, lastError: deps.getBackupError() };
  };

  /** 資格を取り上げたあと (スマホの解除・主催者の停止など)、見張りにすぐ確認させる (バックアップを取り直す)。失敗は、見張りが知らせる */
  const backupSoon = (): void => void deps.checkNow().catch(() => undefined);
  const andBackup = async <T>(p: Promise<T>): Promise<T> => {
    const r = await p;
    backupSoon();
    return r;
  };

  const wrap = async <T>(fn: () => Promise<T>): Promise<Result<T>> => {
    try {
      return { ok: true, value: await fn() };
    } catch (e) {
      return failure(e);
    }
  };

  return {
    async getSettings() {
      return store.view();
    },

    saveSettings: (input) =>
      wrap(async () => {
        if (!input || typeof input !== 'object') throw new Error('設定が正しくありません');
        store.update({
          serverUrl: str(input.serverUrl, 'サーバーの URL'),
          ...(input.token !== undefined ? { token: str(input.token, '合言葉') } : {}),
          pollMinutes: Number(input.pollMinutes),
          notify: input.notify === true,
        });
        deps.onSettingsChanged();
        return store.view();
      }),

    testConnection: (input) =>
      wrap<AdminStatus>(async () => {
        const url = normalizeServerUrl(input?.serverUrl);
        const token = optStr(input?.token, '合言葉')?.trim() || store.secret;
        if (!token) throw new Error('管理 API の合言葉を入れてください');
        return await clientFor(url, token).status();
      }),

    status: () => wrap(() => client().status()),

    reviews: () => wrap(() => client().reviews()),

    reviewSource: (serial, entryId) =>
      wrap(async () => {
        if (entryId !== undefined && (typeof entryId !== 'string' || entryId.length > 64)) throw new Error('プログラムの指定が正しくありません');
        return await client().reviewSource(serialOf(serial), entryId);
      }),

    approveReview: (serial) =>
      wrap(async () => {
        const c = client();
        await c.approveReview(serialOf(serial));
        return await c.reviews();
      }),

    holdReview: (serial) =>
      wrap(async () => {
        const c = client();
        await c.holdReview(serialOf(serial));
        return await c.reviews();
      }),

    issue: (labels, options) =>
      wrap(async () => {
        if (!Array.isArray(labels) || labels.some((l) => typeof l !== 'string')) throw new Error('ニックネームの一覧が正しくありません');
        const o = options ?? {};
        return await client().issue(labels, {
          ...(o.noExpiry ? { noExpiry: true } : {}),
          ...(o.provisional === true ? { provisional: true } : {}),
          ...(o.provisional === true && (typeof o.provisionalDays === 'number' || o.provisionalDays === null) ? { provisionalDays: o.provisionalDays } : {}),
          ...(typeof o.days === 'number' ? { days: o.days } : {}),
          ...(typeof o.group === 'number' ? { group: o.group } : {}),
          ...(typeof o.groupName === 'string' ? { groupName: o.groupName } : {}),
        });
      }),

    groups: () => wrap(() => client().groups()),

    createGroup: (name, validityDays, loginKeep) =>
      wrap(async () => {
        if (typeof name !== 'string') throw new Error('グループの名前が正しくありません');
        if (validityDays !== undefined && validityDays !== null && (typeof validityDays !== 'number' || !Number.isInteger(validityDays))) throw new Error('有効日数は、整数か、期限なしにしてください');
        if (loginKeep !== undefined && !isLoginKeep(loginKeep)) throw new Error('ログインを残す長さが正しくありません');
        return await client().createGroup(name, validityDays, loginKeep);
      }),

    updateGroup: (id, changes) =>
      wrap(async () => {
        if (typeof id !== 'number' || !Number.isInteger(id)) throw new Error('グループが正しくありません');
        const c = changes ?? {};
        if (c.name !== undefined && typeof c.name !== 'string') throw new Error('グループの名前が正しくありません');
        if (c.validityDays !== undefined && c.validityDays !== null && (typeof c.validityDays !== 'number' || !Number.isInteger(c.validityDays))) throw new Error('有効日数は、整数か、期限なしにしてください');
        if (c.loginKeep !== undefined && c.loginKeep !== null && !isLoginKeep(c.loginKeep)) throw new Error('ログインを残す長さが正しくありません');
        if (c.showRanking !== undefined && typeof c.showRanking !== 'boolean') throw new Error('グループの中の順位を見せるかが正しくありません');
        if (c.allowNickname !== undefined && typeof c.allowNickname !== 'boolean') throw new Error('ニックネームを使うかが正しくありません');
        if (c.candidates !== undefined && c.candidates !== null && !isCandidateCount(c.candidates)) throw new Error('控えの数が正しくありません');
        if (c.visibility !== undefined) {
          const problem = checkGroupVisibility(c.visibility);
          if (problem) throw new Error(problem);
        }
        return await client().updateGroup(id, {
          ...(c.name !== undefined ? { name: c.name } : {}),
          ...(c.validityDays !== undefined ? { validityDays: c.validityDays } : {}),
          ...(c.loginKeep !== undefined ? { loginKeep: c.loginKeep } : {}),
          ...(c.showRanking !== undefined ? { showRanking: c.showRanking } : {}),
          ...(c.visibility !== undefined ? { visibility: c.visibility } : {}),
          ...(c.allowNickname !== undefined ? { allowNickname: c.allowNickname } : {}),
          ...(c.candidates !== undefined ? { candidates: c.candidates } : {}),
        });
      }),

    cutGroupSessions: (id) =>
      wrap(async () => {
        if (typeof id !== 'number' || !Number.isInteger(id)) throw new Error('グループが正しくありません');
        await client().cutGroupSessions(id);
        return null;
      }),

    setGroupPriority: (id, priority) =>
      wrap(async () => {
        if (typeof id !== 'number' || !Number.isInteger(id)) throw new Error('グループが正しくありません');
        if (typeof priority !== 'boolean') throw new Error('優先にするかどうかの指定が正しくありません');
        return await client().setGroupPriority(id, priority);
      }),

    setPriority: (serials, priority) =>
      wrap(async () => {
        if (typeof priority !== 'boolean') throw new Error('優先にするかどうかの指定が正しくありません');
        return await client().setPriority(serialList(serials, 5000), priority);
      }),

    deleteGroup: (id) =>
      wrap(async () => {
        if (typeof id !== 'number' || !Number.isInteger(id)) throw new Error('グループが正しくありません');
        return await client().deleteGroup(id);
      }),

    moveCodes: (serials, group) =>
      wrap(async () => {
        if (typeof group !== 'number' || !Number.isInteger(group)) throw new Error('移す先のグループが正しくありません');
        return await client().moveCodes(serialList(serials, 5000), group);
      }),

    setLoginKeep: (serials, loginKeep) =>
      wrap(async () => {
        if (loginKeep !== null && !isLoginKeep(loginKeep)) throw new Error('ログインを残す長さが正しくありません');
        return await client().setLoginKeep(serialList(serials, 5000), loginKeep);
      }),

    setCandidates: (serials, candidates) =>
      wrap(async () => {
        if (candidates !== null && !isCandidateCount(candidates)) throw new Error('控えの数が正しくありません');
        return await client().setCandidates(serialList(serials, 5000), candidates);
      }),

    cutSessions: (serials) => wrap(async () => await client().cutSessions(serialList(serials, 5000))),

    nameRequests: () => wrap(() => client().nameRequests()),

    approveNameRequest: (serial, nickname) =>
      wrap(async () => {
        if (typeof serial !== 'number' || !Number.isInteger(serial)) throw new Error('通し番号が正しくありません');
        await client().approveNameRequest(serial, optStr(nickname, 'ニックネーム'));
        return null;
      }),

    rejectNameRequest: (serial, reason) =>
      wrap(async () => {
        if (typeof serial !== 'number' || !Number.isInteger(serial)) throw new Error('通し番号が正しくありません');
        await client().rejectNameRequest(serial, optStr(reason, '理由'));
        return null;
      }),

    approveAllNameRequests: (serials) =>
      wrap(async () => {
        if (serials === undefined) return await client().approveAllNameRequests();
        return await client().approveAllNameRequests(serialList(serials, 5000));
      }),

    issued: () => wrap(() => client().issued()),

    code: (serial) =>
      wrap(async () => {
        if (typeof serial !== 'number' || !Number.isInteger(serial)) throw new Error('通し番号が正しくありません');
        return await client().code(serial);
      }),

    codes: (serials) =>
      wrap(async () => {
        const list = serialList(serials, 500);
        const c = client();
        const out = [];
        for (const serial of list) out.push(await c.code(serial)); // 1 件ずつ (数十件を想定。順番は、選んだとおり)
        return out;
      }),

    revokeMany: (serials) => wrap(() => client().revokeMany(serialList(serials, 5000))),

    extendCodes: (options) =>
      wrap(async () => {
        const o = options ?? { serials: [] };
        if (o.days !== undefined && (typeof o.days !== 'number' || !Number.isInteger(o.days))) throw new Error('日数は、整数で入れてください');
        return await client().extendCodes({
          serials: serialList(o.serials, 5000),
          ...(o.noExpiry ? { noExpiry: true } : typeof o.days === 'number' ? { days: o.days } : {}),
        });
      }),

    participants: () => wrap(() => client().participants()),

    renameParticipant: (userId, nickname) => wrap(() => client().renameParticipant(str(userId, '参加者'), str(nickname, 'ニックネーム'))),

    setParticipantExcluded: (userId, excluded, texts) =>
      wrap(async () => {
        if (typeof excluded !== 'boolean') throw new Error('対戦から外すかどうかの指定が正しくありません');
        const note = optStr(texts?.note, 'メモ');
        const message = optStr(texts?.message, '本人に見せる文');
        return await client().setParticipantExcluded(str(userId, '参加者'), excluded, { ...(note ? { note } : {}), ...(message ? { message } : {}) });
      }),

    submitForParticipant: (userId, language, source) =>
      wrap(async () => {
        if (typeof source !== 'string' || source.trim() === '') throw new Error('プログラムが空です');
        if (typeof userId !== 'string' || userId === '') throw new Error('だれのエントリーかを選んでください');
        return await client().submitForParticipant(userId, { language: str(language, '言語'), source });
      }),

    setParticipantHidden: (userId, hidden) =>
      wrap(async () => {
        if (typeof hidden !== 'boolean') throw new Error('非表示にするかどうかの指定が正しくありません');
        return await client().setParticipantHidden(str(userId, '参加者'), hidden);
      }),

    leagueSettings: () => wrap(() => client().leagueSettings()),

    saveLeagueSettings: (activeWithinDays) =>
      wrap(async () => {
        if (typeof activeWithinDays !== 'number' || !Number.isInteger(activeWithinDays)) throw new Error('日数は、整数で入れてください');
        return await client().setLeagueSettings({ activeWithinDays });
      }),

    setPaused: (paused) =>
      wrap(async () => {
        if (typeof paused !== 'boolean') throw new Error('一時停止するかどうかの指定が正しくありません');
        return await client().setLeagueSettings({ paused });
      }),

    setMatchPc: (matchPc) =>
      wrap(async () => {
        if (matchPc !== 'always' && matchPc !== 'whenever') throw new Error('試合をする PC の動かし方の指定が正しくありません');
        return await client().setLeagueSettings({ matchPc });
      }),

    setNotice: (text, hours) =>
      wrap(async () => {
        if (hours !== undefined && (typeof hours !== 'number' || !Number.isInteger(hours))) throw new Error('時間は、整数で入れてください');
        return await client().setNotice(str(text, 'お知らせ'), hours);
      }),

    setContact: (contact) =>
      wrap(async () => {
        const c = (contact ?? {}) as Record<string, unknown>;
        return await client().setContact({
          operator: optStr(c.operator, '運営者の名前') ?? '',
          email: optStr(c.email, 'メールアドレス') ?? '',
          formUrl: optStr(c.formUrl, 'フォームの URL') ?? '',
        });
      }),

    setAnchorsEnabled: (enabled) =>
      wrap(async () => {
        if (typeof enabled !== 'boolean') throw new Error('組み込みの AI を使うかどうかの指定が正しくありません');
        return await client().setLeagueSettings({ anchorsEnabled: enabled });
      }),

    addAnchor: (input) =>
      wrap(async () => {
        const key = str((input as { key?: unknown } | null)?.key, 'ID');
        const f = anchorFields(input, true);
        return await client().addAnchor({ key, ...f, source: f.source! });
      }),

    updateAnchor: (key, input) => wrap(async () => client().updateAnchor(str(key, 'ID'), anchorFields(input, false))),

    saveAnchorDefinition: (key) =>
      wrap(async () => {
        const definition = await client().anchorDefinition(str(key, 'ID'));
        return await deps.saveFile({
          defaultName: `${definition.key}.anchor.json`,
          content: JSON.stringify(definition, null, 2) + '\n',
          filter: { name: '定義ファイル', extension: 'json' },
        });
      }),

    deleteAnchor: (key) => wrap(async () => client().deleteAnchor(str(key, 'ID'))),

    setPublicRanking: (hours) => wrap(async () => client().setLeagueSettings({ publicRankingHours: hoursOf(hours) })),

    setJoinOpen: (hours) => wrap(async () => client().setLeagueSettings({ joinHours: hoursOf(hours) })),
    resumeJoin: () => wrap(async () => client().setLeagueSettings({ resumeJoin: true })),

    pairCode: () => wrap(() => client().createPairCode()),

    devices: () => wrap(() => client().devices()),

    deleteDevice: (id) =>
      wrap(async () => {
        if (typeof id !== 'string' || !/^[0-9a-f]{1,32}$/.test(id)) throw new Error('スマホが正しくありません');
        const rest = await client().deleteDevice(id);
        backupSoon();
        return rest;
      }),

    resumeDevice: (id) =>
      wrap(async () => {
        if (typeof id !== 'string' || !/^[0-9a-f]{1,32}$/.test(id)) throw new Error('スマホが正しくありません');
        return await client().resumeDevice(id);
      }),

    organizers: () => wrap(() => client().organizers()),

    createOrganizer: (input) =>
      wrap(async () => {
        const o = (input ?? {}) as unknown as Record<string, unknown>;
        if (o.self !== undefined && typeof o.self !== 'boolean') throw new Error('管理者自身かどうかの指定が正しくありません');
        if (o.groups !== undefined && (!Array.isArray(o.groups) || o.groups.length > 100)) throw new Error('担当のグループの指定が正しくありません');
        const settings = organizerSettingsOf(o.settings);
        const termDays = termDaysOf(o.termDays);
        return await client().createOrganizer({
          name: str(o.name, '名前'),
          ...(settings ? { settings } : {}),
          ...(termDays !== undefined ? { termDays } : {}),
          ...(o.self === true ? { self: true } : {}),
          ...(o.groups ? { groups: (o.groups as unknown[]).map(groupIdOf) } : {}),
        });
      }),

    updateOrganizer: (id, changes) =>
      wrap(async () => {
        const c = (changes ?? {}) as unknown as Record<string, unknown>;
        if (c.keepInAdminQueue !== undefined && typeof c.keepInAdminQueue !== 'boolean') throw new Error('確認待ちに残すかの指定が正しくありません');
        const name = optStr(c.name, '名前');
        const settings = organizerSettingsOf(c.settings);
        const termDays = termDaysOf(c.termDays);
        return await andBackup(client().updateOrganizer(organizerIdOf(id), {
          ...(name !== undefined ? { name } : {}),
          ...(settings ? { settings } : {}),
          ...(termDays !== undefined ? { termDays } : {}),
          ...(typeof c.keepInAdminQueue === 'boolean' ? { keepInAdminQueue: c.keepInAdminQueue } : {}),
        }));
      }),

    reissueOrganizerCode: (id) => wrap(() => andBackup(client().reissueOrganizerCode(organizerIdOf(id)))),

    organizerAction: (id, action) =>
      wrap(async () => {
        if (action !== 'stop' && action !== 'resume' && action !== 'delete') throw new Error('操作が正しくありません');
        return await andBackup(client().organizerAction(organizerIdOf(id), action));
      }),

    assignOrganizerGroup: (id, group) => wrap(() => andBackup(client().assignOrganizerGroup(organizerIdOf(id), groupIdOf(group)))),
    unassignOrganizerGroup: (group) => wrap(() => andBackup(client().unassignOrganizerGroup(groupIdOf(group)))),
    approveOrganizerGroup: (group) => wrap(() => client().approveOrganizerGroup(groupIdOf(group))),
    organizerAudit: (id) => wrap(() => client().organizerAudit(organizerIdOf(id))),

    setGroupExpiryLock: (group, locked) =>
      wrap(async () => {
        if (typeof locked !== 'boolean') throw new Error('固定するかの指定が正しくありません');
        await client().setGroupExpiryLock(groupIdOf(group), locked);
        return null;
      }),

    setExpiryLock: (serials, locked) =>
      wrap(async () => {
        if (typeof locked !== 'boolean') throw new Error('固定するかの指定が正しくありません');
        return await client().setExpiryLock(serialList(serials, 5000), locked);
      }),

    ranking: (group, posting) =>
      wrap(async () => {
        checkRankingArgs(group, posting);
        return await client().ranking(group, posting === true);
      }),

    saveRankingCsv: (group, posting) =>
      wrap(async () => {
        checkRankingArgs(group, posting);
        // グループの順位表は、ファイル名にグループの名前を入れる (ファイル名に使えない文字は _ にする)。掲示用は、そうとわかる名前に
        const name = group === undefined ? undefined : (await client().groups()).find((g) => g.id === group)?.name;
        const part = name === undefined ? '' : `-${name.replace(/[\\/:*?"<>|\s]/g, '_')}`;
        return deps.saveFile({
          defaultName: `ranking${part}${posting ? '-掲示用' : ''}-${stamp(now())}.csv`,
          content: rankingToCsv(await client().ranking(group, posting === true)),
          filter: { name: 'CSV', extension: 'csv' },
        });
      }),

    saveCsv: (entries) =>
      wrap(async () => {
        if (!Array.isArray(entries) || entries.length === 0) throw new Error('保存するコードがありません');
        const rows = entries.map((e) => ({
          serial: Number(e.serial),
          nickname: str(e.nickname, 'ニックネーム'),
          code: str(e.code, 'コード'),
          expiresAt: e.expiresAt === null ? null : Number(e.expiresAt),
        }));
        return await deps.saveFile({
          defaultName: `codes-${stamp(now())}.csv`,
          content: entriesToCsv(rows),
          filter: { name: 'CSV', extension: 'csv' },
        });
      }),

    saveBackup: () =>
      wrap(async () => {
        const data = await client().backup();
        return await deps.saveFile({
          defaultName: `league-backup-${stamp(now())}.json`,
          content: JSON.stringify(data) + '\n',
          filter: { name: 'JSON', extension: 'json' },
        });
      }),

    async backupStatus() {
      return backupStatus();
    },

    setBackupSettings: (input) =>
      wrap(async () => {
        if (!input || typeof input !== 'object') throw new Error('設定が正しくありません');
        store.updateBackup({ hours: Number(input.hours), keep: Number(input.keep), autoRestore: input.autoRestore === true });
        deps.onSettingsChanged();
        return backupStatus();
      }),

    backupNow: () =>
      wrap(async () => {
        const c = client();
        const r = await deps.backups().run(store.backup.keep, () => fetchBackupUnlessEmpty(c));
        if (r === null) throw new Error('サーバーのデータが空のため、バックアップを取りませんでした (空のバックアップが増えて、古いバックアップが消えてしまうのを防ぐため)');
        return backupStatus();
      }),

    async openBackupDir() {
      deps.openDir?.(deps.backups().dir);
    },

    previewRestore: (name) =>
      wrap(async () => {
        const backup = deps.backups().read(str(name, 'バックアップ'));
        const r = await client().restore(backup, false);
        return { name, summary: r.summary };
      }),

    restoreBackup: (name) =>
      wrap(async () => {
        const c = client();
        const manager = deps.backups();
        const backup = manager.read(str(name, 'バックアップ'));
        if (!hasContent(backup)) throw new Error('このバックアップには、戻す中身 (参加者・申請・発行したコード) がありません');
        const latest = manager.latestRestorable()?.name === name; // いまの状態を取る前の一覧で決める
        // 戻す前に、いまの状態も PC にバックアップしておく (戻したあとで、やはり元に戻したいとき用)。サーバーが空なら、取らない
        await manager.run(store.backup.keep, () => fetchBackupUnlessEmpty(c));
        const r = await c.restore(backup, true, { latest });
        return { name, summary: r.summary };
      }),

    agentView: () => wrap(() => client().agent()),

    requestAgentRestore: (name) =>
      wrap(async () => {
        const c = client();
        await c.requestAgentRestore(str(name, 'バックアップ'));
        return await c.agent();
      }),

    watchSettings: () => wrap(() => client().watchSettings()),

    setWatchSettings: (input) =>
      wrap(async () => {
        if (!input || typeof input !== 'object') throw new Error('設定が正しくありません');
        return await client().setWatchSettings({ backupHours: Number(input.backupHours), backupKeep: Number(input.backupKeep), autoRestore: input.autoRestore === true });
      }),

    checkNow: () => deps.checkNow(),

    async getPending() {
      return deps.getPending();
    },
  };
}
