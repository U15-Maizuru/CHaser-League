// Web サービスのリーグの API (apps/service/src/routes-league.ts)。

import type { MatchRecord, MatchResult } from '@league/referee';

export type Language = 'javascript' | 'python';

export interface MyEntry {
  id: string;
  name: string;
  rating: number;
  rd: number;
  status: 'active' | 'suspended' | 'retired';
  suspendedReason?: string;
  /** 管理者が、代わりに提出したもの */
  proxy?: boolean;
  games: number;
  wins: number;
  draws: number;
  losses: number;
  createdAt: number;
  language: Language | null;
  /** 全体の順位 (順位のついたときだけ) */
  rank?: number;
  /** 自分のグループの中の順位 (順位がつき、グループの中の順位を見られるときだけ) */
  groupRank?: number;
  /** 代表の候補 (組み込みの AI とだけ戦い、順位表にのらない) */
  candidate?: boolean;
  /** 候補の数が、運営の人の決めた数より多いので、試合をお休みしている候補 */
  benched?: boolean;
}

/** 組み込みの AI 1 体との成績 (代表と候補を、同じ相手でくらべる) */
export interface AnchorRecord {
  id: string;
  name: string;
  wins: number;
  draws: number;
  losses: number;
}

export interface Me {
  userId: string;
  /** 管理者が招待コードの発行のときに決めたニックネーム。ランキングに出る名前になる (提出のとき名前は入力しない) */
  nickname: string;
  /** 仮のニックネーム (仮ID) のまま。名前が決まるまで、nickname には呼び名が入る */
  provisional: boolean;
  /** 出したニックネームの申請 (承認待ち・却下)。なければ null */
  nameRequest: NameRequest | null;
  languages: Language[];
  entries: MyEntry[];
  /** 自分のグループの中の順位を見られるか (一般参加で入った人と、運営の人が見せないにしたグループの人は、見られない) */
  groupRanking: boolean;
  /** 許可待ち: 運営の人が確かめるまで、組み込みの AI とだけ対戦し、順位表にのらない (理由は来ない) */
  underReview: boolean;
  /** 試合を止めている (運営の人が確かめるまで。理由は来ない) */
  stopped: boolean;
  /** ニックネームを申し込めるか (一般参加の人などは、呼び名だけ) */
  nicknameAllowed: boolean;
  /** 呼び名と、順位表と名前を見せる範囲 */
  profile: Profile;
  /** 持てる代表の候補の数 (0 なら、候補は出せない。運営の人が決める) */
  candidateLimit: number;
  /** 代表と候補 (やめていないもの) の、組み込みの AI ごとの成績 (entryId → 成績) */
  anchorRecords: Record<string, AnchorRecord[]>;
}

export type NameRequest = { nickname: string; state: 'pending' } | { nickname: string; state: 'rejected'; reason: string | null };

/** 順位表にのせる範囲 (狭い順): のせない・自分のグループの順位表だけ・みんなの順位表まで・公開の順位表まで */
export type RankingScope = 'none' | 'group' | 'all' | 'public';
/** ニックネームを見せる範囲 (狭い順): 自分のグループの人だけ・参加者みんな・だれでも。範囲の外の人には、呼び名が見える */
export type NicknameScope = 'group' | 'all' | 'public';

export interface Profile {
  /** 呼び名 (色 + 動物)。ニックネームを見せない人に、代わりに見える */
  codename: string;
  /** 管理者が、公開の順位表ではニックネームを見せないようにしているか (本人の選択より優先) */
  hidden: boolean;
  /** いま効いている範囲 (本人の選択か、運営の人の決めた最初の値。運営の人の上限で狭まる) */
  ranking: RankingScope;
  nickname: NicknameScope;
  /** 選べる範囲 (運営の人の上限まで) */
  rankingChoices: RankingScope[];
  nicknameChoices: NicknameScope[];
  /** ニックネームを見せ合うグループに入っている (一般参加で入った人は false) */
  inGroup: boolean;
}

export interface RankingRow {
  rank: number;
  id: string;
  name: string;
  rating: number;
  rd: number;
  score: number;
  games: number;
  wins: number;
  draws: number;
  losses: number;
  /** グループの中の順位表のときだけ: 全体での順位 (暫定の人と、みんなの順位表にのせていない人は 0)。rank は、グループの中の順位 */
  overallRank?: number;
}

/** 組み込みの AI (レーティングは試合で動く。順位はつかない) */
export interface AnchorRow extends RankingRow {
  /** 段階 (1 が入門) */
  level: number;
  /** 戦い方の一言 */
  style: string;
  summary: string;
}

export interface Ranking {
  ranked: RankingRow[];
  provisional: RankingRow[];
  anchors: AnchorRow[];
}

export interface PairSummary {
  id: string;
  at: number;
  a: { id: string; name: string };
  b: { id: string; name: string };
  scoreA: number;
  games: { cool: string; hot: string; winner: 'cool' | 'hot' | 'draw'; reason: string }[];
}

export interface PairDetail {
  id: string;
  at: number;
  a: string;
  b: string;
  names: Record<string, string>;
  seed: number;
  games: { cool: string; hot: string; result: MatchResult; record: MatchRecord; durationMs: number }[];
  logs: Record<string, [string, string]>;
}

/** 入口の画面に見せる、にぎわい (いま対戦している参加者の数と、今日の試合の数)。参加者が少ないうちは、サーバーが null を返す */
export interface Activity {
  players: number;
  gamesToday: number;
}

/** 「保護者・先生の方へ」に出す、運営者の名前と連絡先 (管理アプリで決める。空の項目はない) */
export interface Contact {
  operator?: string;
  email?: string;
  formUrl?: string;
}

export class ApiError extends Error {
  constructor(
    message: string,
    readonly status: number,
  ) {
    super(message);
  }
}

async function call<T>(method: 'GET' | 'POST', path: string, body?: unknown): Promise<T> {
  const res = await fetch(path, {
    method,
    credentials: 'same-origin',
    headers: body !== undefined ? { 'Content-Type': 'application/json' } : {},
    ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
  });
  let json: { ok?: boolean; error?: string } & Record<string, unknown> = {};
  try {
    json = (await res.json()) as typeof json;
  } catch {
    /* 本文が JSON でないとき */
  }
  if (!res.ok) throw new ApiError(json.error ?? `エラー (${res.status})`, res.status);
  return json as T;
}

export const api = {
  /** ログイン不要。ランキングの公開・一般参加の受付・お知らせ・にぎわい */
  info: () => call<{ publicRanking: boolean; joinOpen: boolean; notice: string | null; activity: Activity | null; contact?: Contact | null }>('GET', '/api/league/info'),
  login: (code: string) => call<{ userId: string }>('POST', '/api/league/login', { code }),
  codenames: () => call<{ candidates: string[] }>('GET', '/api/league/me/codenames'),
  /** 自分の参加コード (別の端末で続けるときに使う。ログインしている本人だけ) */
  myCode: () => call<{ code: string }>('GET', '/api/league/me/code'),
  setProfile: (input: { codename?: string; ranking?: RankingScope; nickname?: NicknameScope }) => call<{ profile: Profile }>('POST', '/api/league/me/profile', input),
  /** ニックネームを申し込む (運営の人が確かめるまで、いまの名前のまま)。承認待ちの前の申請は、置き換わる */
  requestNickname: (nickname: string) => call<{ nameRequest: NameRequest }>('POST', '/api/league/me/nickname', { nickname }),
  cancelNicknameRequest: () => call('POST', '/api/league/me/nickname/cancel', {}),
  logout: () => call('POST', '/api/league/logout', {}),
  me: () => call<Me>('GET', '/api/league/me'),
  source: (entryId: string) => call<{ source: string; language: Language; name: string }>('GET', `/api/league/me/entries/${encodeURIComponent(entryId)}/source`),
  /** 表示名は、サーバーが、ニックネームから決める。名前は送らない */
  submit: (input: { language: Language; source: string; candidate?: boolean }) => call<{ entry: MyEntry }>('POST', '/api/league/submissions', input),
  /** 候補を代表にする (候補のプログラムが、代表の新しい版になる) */
  promoteCandidate: (entryId: string) => call<{ entry: MyEntry }>('POST', `/api/league/me/candidates/${encodeURIComponent(entryId)}/promote`, {}),
  /** 候補をやめる (プログラムは消える。成績と試合の記録は残る) */
  withdrawCandidate: (entryId: string) => call('POST', `/api/league/me/candidates/${encodeURIComponent(entryId)}/withdraw`, {}),
  /** scope 'group': 自分のグループの中の順位 (ログインしていて、me.groupRanking のときだけ) */
  ranking: (scope: 'all' | 'group' = 'all') => call<Ranking>('GET', scope === 'group' ? '/api/league/ranking?scope=group' : '/api/league/ranking'),
  myPairs: () => call<{ pairs: PairSummary[] }>('GET', '/api/league/pairs?mine=1&limit=30'),
  pair: (id: string) => call<{ pair: PairDetail }>('GET', `/api/league/pairs/${encodeURIComponent(id)}`),
};
