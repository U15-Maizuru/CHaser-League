// 主催者の API (apps/service/src/routes-organizer.ts)。
//
// ログインの証しは、このモジュールの変数 (メモリ) の中だけに持つ。クッキー・localStorage・sessionStorage には置かない
// (計画 6.2: 同じサイトのほかのページのスクリプトに読まれない・共用の PC に残らない)。ページを読み込み直すと消えるので、
// もう一度パスキーでログインする。

import { startAuthentication, startRegistration } from '@simplewebauthn/browser';
import type { IssueResult, OrganizerGroupView, OrganizerMeView, OrganizerPersonView, RankingView } from '@league/invite/client';
import type { MatchRecord, MatchResult } from '@league/referee';

export type { IssueResult, OrganizerGroupView, OrganizerMeView, OrganizerPersonView, RankingView };

export class ApiError extends Error {
  constructor(
    message: string,
    readonly status: number,
  ) {
    super(message);
  }
}

let token: string | null = null;
/** 一時コードで、パスキーを作らずに入ったか (確かめ直しも一時コードで行う) */
let viaCode = false;

/** ログインが切れたとき (401) に、画面をログインに戻すための合図 */
export const Session = {
  onExpired: null as (() => void) | null,
  signedIn: (): boolean => token !== null,
  viaCode: (): boolean => viaCode,
  /** 確かめ直しの一時コードを、画面で聞く (取り消したら null)。App が入れる */
  askCode: null as (() => Promise<string | null>) | null,
  clear(): void {
    token = null;
    viaCode = false;
  },
};

function signIn(r: { token: string; viaCode?: boolean }): void {
  token = r.token;
  viaCode = r.viaCode === true;
}

async function call<T>(method: 'GET' | 'POST', path: string, body?: unknown): Promise<T> {
  let res: Response;
  try {
    res = await fetch(`/api/organizer${path}`, {
      method,
      credentials: 'omit', // クッキーは送らない (使わない)
      cache: 'no-store',
      headers: {
        ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}),
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
      },
      ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
    });
  } catch {
    throw new ApiError('サーバーにつながりません。ネットワークを確かめてください', 0);
  }
  const json = await res.json().then(
    (v: unknown) => v as { ok?: boolean; error?: string } | null,
    () => null,
  );
  // 入口・確かめ直し・一時コードの 401 は「違う」という意味 (ログインが切れたのではない)
  if (res.status === 401 && token !== null && !['/login', '/register', '/device', '/step-up'].some((p) => path.startsWith(p))) {
    Session.clear();
    Session.onExpired?.();
  }
  if (!res.ok || json?.ok === false) throw new ApiError(json?.error ?? `処理できませんでした (${res.status})`, res.status);
  return json as T;
}

/** パスキーの操作の失敗を、わかる言葉にする (取り消したとき・時間切れ) */
function passkeyError(e: unknown): Error {
  const name = (e as { name?: string } | null)?.name;
  if (name === 'NotAllowedError' || name === 'AbortError') return new Error('パスキーの操作が取り消されたか、時間切れになりました。もう一度試してください');
  if (name === 'InvalidStateError') return new Error('この端末には、もうこの主催者のパスキーがあります。「パスキーでログイン」で入ってください');
  if (e instanceof ApiError) return e;
  return new Error('パスキーを使えませんでした。この端末やブラウザが、パスキーに対応していないかもしれません');
}

async function withAuthentication<T>(optionsPath: string, verifyPath: string, extra: Record<string, unknown> = {}): Promise<T> {
  const o = await call<{ options: Parameters<typeof startAuthentication>[0]['optionsJSON'] }>('POST', optionsPath, {});
  let response;
  try {
    response = await startAuthentication({ optionsJSON: o.options });
  } catch (e) {
    throw passkeyError(e);
  }
  return call<T>('POST', verifyPath, { response, ...extra });
}

export const api = {
  /** 主催者コードで、最初のパスキーを登録する (そのままログインする) */
  async register(code: string, passkeyName: string): Promise<void> {
    const o = await call<{ options: Parameters<typeof startRegistration>[0]['optionsJSON']; name: string }>('POST', '/register/options', { code });
    let response;
    try {
      response = await startRegistration({ optionsJSON: o.options });
    } catch (e) {
      throw passkeyError(e);
    }
    signIn(await call<{ token: string }>('POST', '/register/verify', { response, name: passkeyName }));
  },

  /** この端末のパスキーでログインする */
  async login(): Promise<void> {
    signIn(await withAuthentication<{ token: string }>('/login/options', '/login/verify'));
  },

  /** 一時コードで、この端末にパスキーを作る (そのままログインする) */
  async addDevice(code: string, passkeyName: string): Promise<void> {
    const o = await call<{ options: Parameters<typeof startRegistration>[0]['optionsJSON'] }>('POST', '/device/options', { code });
    let response;
    try {
      response = await startRegistration({ optionsJSON: o.options });
    } catch (e) {
      throw passkeyError(e);
    }
    signIn(await call<{ token: string }>('POST', '/device/verify', { response, name: passkeyName }));
  },

  /** 一時コードで、パスキーを作らずに、この場だけ入る (共用の端末) */
  async deviceLogin(code: string): Promise<void> {
    signIn(await call<{ token: string; viaCode: boolean }>('POST', '/device/login', { code }));
  },

  /** 一時コードを出す (ほかの端末で入る・確かめ直すため。10 分・1 回きり) */
  deviceCode: () => call<{ code: string; expiresAt: number }>('POST', '/device-code', {}),

  async logout(): Promise<void> {
    try {
      await call('POST', '/logout', {});
    } finally {
      Session.clear();
    }
  },

  /** その場の確かめ直し (コードを出す・発行するなどの前。5 分続けて効く) */
  stepUp: () => withAuthentication<unknown>('/step-up/options', '/step-up/verify'),
  /** 一時コードでの確かめ直し (この場だけ入った端末) */
  stepUpCode: (code: string) => call<unknown>('POST', '/step-up/code', { code }),

  me: () => call<{ me: OrganizerMeView; nameRequests: number; viaCode: boolean }>('GET', '/me'),

  deletePasskey: async (id: string) => (await call<{ me: OrganizerMeView }>('POST', `/passkeys/${encodeURIComponent(id)}/delete`, {})).me,

  createGroup: (input: GroupInput) => call<{ group: OrganizerGroupView; pending: boolean }>('POST', '/groups', input),
  updateGroup: (id: number, input: Partial<GroupInput>) => call<{ groups: OrganizerGroupView[] }>('POST', `/groups/${id}`, input),
  deleteGroup: (id: number) => call<unknown>('POST', `/groups/${id}/delete`, {}),
  logoutGroup: (id: number) => call<unknown>('POST', `/groups/${id}/logout`, {}),

  people: async (group: number) => (await call<{ people: OrganizerPersonView[] }>('GET', `/people?group=${group}`)).people,
  issue: (input: { group: number; labels: string[]; provisional?: boolean; days?: number; noExpiry?: boolean }) => call<IssueResult>('POST', '/issue', input),
  code: async (serial: number) => (await call<{ code: { serial: number; nickname: string; code: string; expiresAt: number | null; status: string } }>('GET', `/codes/${serial}`)).code,
  cards: async (serials: number[]) => (await call<{ cards: { serial: number; nickname: string; code: string; expiresAt: number | null }[] }>('POST', '/cards', { serials })).cards,
  people_: (op: PeopleOp, body: Record<string, unknown>) => call<{ changed: number }>('POST', `/people/${op}`, body),
  approveName: (serial: number, nickname?: string) => call<unknown>('POST', `/names/${serial}/approve`, nickname === undefined ? {} : { nickname }),
  rejectName: (serial: number, reason: string) => call<unknown>('POST', `/names/${serial}/reject`, { reason }),
  rename: (serial: number, nickname: string) => call<unknown>('POST', `/people/${serial}/rename`, { nickname }),
  ranking: (group: number) => call<RankingView>('GET', `/ranking?group=${group}`),
  pairs: async (group: number) => (await call<{ pairs: PairSummary[] }>('GET', `/pairs?group=${group}`)).pairs,
  pair: async (id: string) => (await call<{ pair: PairDetail }>('GET', `/pairs/${encodeURIComponent(id)}`)).pair,

  pushSubscribe: (subscription: unknown) => call<unknown>('POST', '/push/subscribe', { subscription }),
  pushUnsubscribe: (endpoint?: string) => call<unknown>('POST', '/push/unsubscribe', endpoint ? { endpoint } : {}),
};

/** 最近の対戦 1 つ (名前は、講座の参加者に見せるもの)。scoreA: 2 試合での a の勝ち点 (0〜2) */
export interface PairSummary {
  id: string;
  at: number;
  a: { id: string; name: string };
  b: { id: string; name: string };
  scoreA: number;
  games: { cool: string; hot: string; winner: 'cool' | 'hot' | 'draw'; reason: string }[];
}

/** 対戦の記録 (盤面だけ。Bot のログは、サーバーが外して返す) */
export interface PairDetail {
  id: string;
  at: number;
  a: string;
  b: string;
  names: Record<string, string>;
  games: { cool: string; hot: string; result: MatchResult; record: MatchRecord }[];
}

export type PeopleOp = 'extend' | 'stop' | 'unstop' | 'logout' | 'login-keep' | 'candidates' | 'move';

export interface GroupInput {
  name: string;
  validityDays: number | null;
  loginKeep: 'browser' | number | null;
  showRanking: boolean;
  allowNickname: boolean;
  candidates: number | null;
  visibility: { rankingDefault?: string; rankingMax?: string; nicknameDefault?: string; nicknameMax?: string };
}

/**
 * その場の確かめ直しが要る操作 (サーバーが 428 を返す) を、確かめ直してから、もう一度だけ行う。
 * 確かめ直しは 5 分続けて効くので、続けて操作するときは、パスキーは 1 回で済む
 */
export async function withStepUp<T>(fn: () => Promise<T>): Promise<T> {
  try {
    return await fn();
  } catch (e) {
    if (!(e instanceof ApiError) || e.status !== 428) throw e;
    if (viaCode) {
      // パスキーのない端末: ログインしている自分の端末で出した一時コードを入れてもらう
      const code = Session.askCode ? await Session.askCode() : null;
      if (code === null) throw new Error('確かめ直しを取り消しました');
      await api.stepUpCode(code);
    } else {
      await api.stepUp();
    }
    return fn();
  }
}
