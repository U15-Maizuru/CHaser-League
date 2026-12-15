// 「作る」の画面 (ブロックと Python) から、リーグ (CHaser League) にプログラムを出すための通信と判定。
// リーグの Web サービスに組み込んだときだけ使う (VITE_LEAGUE_URL があるビルド。lib/league.ts)。
//
// 認証は、リーグのログインで発行される署名つきクッキー (path=/、SameSite=Lax) をそのまま使う。
// この画面とリーグは同じサービス (同じオリジン) から配信されるので、fetch に自動で付く。トークンの受け渡しは要らない。
// 使う API (apps/service/src/routes-league.ts):
//   GET  /api/league/info         ログイン不要。一般参加を受け付けているか (joinOpen)・受け付ける言語 (languages)
//   POST /api/league/join         一般参加: その場で参加して、クッキーが付く。参加コードが返る
//   GET  /api/league/me           ログイン必要 (未ログインは 401)
//   POST /api/league/login        { code } → クッキーが付く
//   POST /api/league/submissions  { language, source, candidate? }

import { t } from '../i18n';

const API = '/api/league';

/** リーグが返す失敗。status: HTTP の状態 (サーバーにつながらなかったときは 0) */
export class LeagueError extends Error {
  readonly status: number;
  constructor(message: string, status: number) {
    super(message);
    this.status = status;
  }
}

export interface LeagueInfo {
  /** 一般参加 (押すだけで、その場で参加できる) を受け付けているか */
  joinOpen: boolean;
  /** 受け付ける言語 (古いサーバーは返さない。そのときは、わからない) */
  languages?: string[];
}

/** 送るプログラムの言語。ブロックは JavaScript にして送る */
export type LeagueLanguage = 'javascript' | 'python';

/** その言語を受け付けているか。languages がわからないときは、受け付けているとみなす (送ったときに、サーバーが断る) */
export function acceptsLanguage(languages: readonly string[] | undefined, language: LeagueLanguage): boolean {
  return languages === undefined || languages.includes(language);
}

/** 受け付けていないときの文 (そのまま見せてよい) */
export function notAcceptedText(language: LeagueLanguage): string {
  return language === 'python' ? t('いまのリーグは、Python のプログラムを受け付けていません。') : t('いまのリーグは、ブロックのプログラムを受け付けていません。');
}

export interface LeagueEntry {
  id: string;
  name: string;
  rating: number;
  games: number;
  createdAt: number;
  /** 状態 (古いサーバーのテストなどでは、ないことがある) */
  status?: 'active' | 'suspended' | 'retired';
  /** 代表の候補 (組み込みの AI とだけ戦い、順位表にのらない) */
  candidate?: boolean;
}

export interface LeagueMe {
  userId: string;
  /** 参加コードの発行のときに、管理者が決めたニックネーム。ランキングに出る名前 */
  nickname: string;
  /** リーグが受け付けている言語 */
  languages: string[];
  entries: LeagueEntry[];
  /** 持てる代表の候補の数 (古いサーバーは返さない。そのときは 0 とみなす) */
  candidateLimit?: number;
}

async function call<T>(method: 'GET' | 'POST', path: string, body?: unknown): Promise<T> {
  let res: Response;
  try {
    res = await fetch(`${API}${path}`, {
      method,
      credentials: 'same-origin',
      ...(body !== undefined ? { headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) } : {}),
    });
  } catch {
    throw new LeagueError(t('サーバーにつながりませんでした'), 0);
  }
  type Body = { ok?: boolean; error?: string } & Record<string, unknown>;
  let json: Body | null = null;
  try {
    json = (await res.json()) as Body;
  } catch {
    /* 本文が JSON でないとき */
  }
  if (!res.ok) throw new LeagueError(json?.error ?? t('リーグにエントリーできませんでした'), res.status);
  return json as T;
}

export const league = {
  info: (): Promise<LeagueInfo> => call<LeagueInfo>('GET', '/info'),

  /** ログインしていなければ null */
  async me(): Promise<LeagueMe | null> {
    try {
      return await call<LeagueMe>('GET', '/me');
    } catch (e) {
      if (e instanceof LeagueError && e.status === 401) return null;
      throw e;
    }
  },

  /** 参加コードでログインする。失敗は LeagueError (メッセージは、そのまま見せてよい文) */
  async login(code: string): Promise<void> {
    await call('POST', '/login', { code });
  },

  /** ログアウトする (共用の PC で、別の人としてはじめるとき) */
  async logout(): Promise<void> {
    await call('POST', '/logout', {});
  },

  /** 一般参加: その場で参加して、ログインする。参加コード (別の端末で続けるときに使う) を返す */
  async join(): Promise<{ code: string }> {
    return await call<{ code: string }>('POST', '/join', {});
  },

  /**
   * プログラムを出す (ブロックは、JavaScript にしたもの)。新しく出すと、前の代表と入れ替わる (レーティングは引き継がれる)。
   * candidate: 代表の候補として出す (代表はそのまま。組み込みの AI とだけ戦う)
   */
  async submit(source: string, language: LeagueLanguage = 'javascript', candidate = false): Promise<{ entry: LeagueEntry }> {
    return await call<{ entry: LeagueEntry }>('POST', '/submissions', { language, source, ...(candidate ? { candidate: true } : {}) });
  },
};

export type Readiness = { ok: true } | { ok: false; reason: string };

/** 出せる状態か。出せないときは、その理由 (そのまま見せてよい文) */
export function checkReady(me: LeagueMe, code: string, language: LeagueLanguage = 'javascript'): Readiness {
  if (code.trim() === '') return { ok: false, reason: emptyText(language) };
  if (!acceptsLanguage(me.languages, language)) return { ok: false, reason: notAcceptedText(language) };
  return { ok: true };
}

/** プログラムがないときの文 */
export function emptyText(language: LeagueLanguage): string {
  return language === 'python' ? t('プログラムがありません。ひな形から作ってみよう。') : t('ブロックがありません。「CHaser に参加する」ブロックから作ってみよう。');
}

/** いちばん新しい代表 (まだなければ null)。代表の候補は、見ない */
export function latestEntry(me: LeagueMe): LeagueEntry | null {
  return me.entries.filter((e) => !e.candidate).reduce<LeagueEntry | null>((best, e) => (best === null || e.createdAt > best.createdAt ? e : best), null);
}

/** 代表の候補を、いま足せるか (持てる数があり、まだいっぱいでなく、先に代表がいる) */
export function candidateRoom(me: LeagueMe): boolean {
  const limit = me.candidateLimit ?? 0;
  const latest = latestEntry(me);
  if (limit <= 0 || !latest || latest.status === 'retired') return false;
  return me.entries.filter((e) => e.candidate && e.status !== 'retired').length < limit;
}
