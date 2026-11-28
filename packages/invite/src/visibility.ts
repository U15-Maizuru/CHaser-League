// 順位表と名前を見せる範囲。参加者が自分で選び、グループ (先生) が最初の値と上限を決める。
// Node に依存しない (管理アプリの画面と、リーグのサーバーから使う)。
//
// 見る人の範囲は入れ子: 自分のグループ ⊂ リーグの参加者みんな (ログインした人) ⊂ だれでも (ログインなしの公開)。
//   順位表にのせる範囲 (RankingScope): どの順位表に、のせるか。'none' はどこにものせない (試合はする)
//   ニックネームを見せる範囲 (NicknameScope): 範囲の外の人には、呼び名 (codename) を見せる

/** 順位表にのせる範囲。狭い順 */
export const RANKING_SCOPES = ['none', 'group', 'all', 'public'] as const;
export type RankingScope = (typeof RANKING_SCOPES)[number];

/** ニックネームを見せる範囲。狭い順 (自分のグループの人には、いつも見せる) */
export const NICKNAME_SCOPES = ['group', 'all', 'public'] as const;
export type NicknameScope = (typeof NICKNAME_SCOPES)[number];

/** だれも決めていないときの値 (グループの最初の値もないとき): みんなの順位表までのせて、ニックネームは自分のグループの人だけ */
export const DEFAULT_RANKING_SCOPE: RankingScope = 'all';
export const DEFAULT_NICKNAME_SCOPE: NicknameScope = 'group';

/** グループ (先生) の決まり。最初の値 (本人が選んでいないとき) と、上限 (本人が選べるいちばん広い範囲)。ないものは、決めていない */
export interface GroupVisibility {
  rankingDefault?: RankingScope;
  rankingMax?: RankingScope;
  nicknameDefault?: NicknameScope;
  nicknameMax?: NicknameScope;
}

/** 本人が選んだもの (ないものは、選んでいない) */
export interface OwnVisibility {
  ranking?: RankingScope;
  nickname?: NicknameScope;
}

export function isRankingScope(v: unknown): v is RankingScope {
  return (RANKING_SCOPES as readonly unknown[]).includes(v);
}

export function isNicknameScope(v: unknown): v is NicknameScope {
  return (NICKNAME_SCOPES as readonly unknown[]).includes(v);
}

const rankingLevel = (s: RankingScope): number => RANKING_SCOPES.indexOf(s);
const nicknameLevel = (s: NicknameScope): number => NICKNAME_SCOPES.indexOf(s);

/** a の範囲が、b 以上か (順位表) */
export function rankingCovers(a: RankingScope, b: RankingScope): boolean {
  return rankingLevel(a) >= rankingLevel(b);
}

/** a の範囲が、b 以上か (ニックネーム) */
export function nicknameCovers(a: NicknameScope, b: NicknameScope): boolean {
  return nicknameLevel(a) >= nicknameLevel(b);
}

/** 本人が選べる範囲 (上限まで) */
export function rankingChoices(policy: GroupVisibility | undefined): RankingScope[] {
  const max = policy?.rankingMax ?? 'public';
  return RANKING_SCOPES.filter((s) => rankingCovers(max, s));
}

export function nicknameChoices(policy: GroupVisibility | undefined): NicknameScope[] {
  const max = policy?.nicknameMax ?? 'public';
  return NICKNAME_SCOPES.filter((s) => nicknameCovers(max, s));
}

/**
 * いま効いている範囲: 本人が選んだもの → グループの最初の値 → 既定、の順に決めて、グループの上限で狭める。
 * 上限を下げても、本人が選んだものは消さない (上限を戻すと、また効く)
 */
export function effectiveVisibility(own: OwnVisibility, policy: GroupVisibility | undefined): { ranking: RankingScope; nickname: NicknameScope } {
  const ranking = own.ranking ?? policy?.rankingDefault ?? DEFAULT_RANKING_SCOPE;
  const nickname = own.nickname ?? policy?.nicknameDefault ?? DEFAULT_NICKNAME_SCOPE;
  const rankingMax = policy?.rankingMax ?? 'public';
  const nicknameMax = policy?.nicknameMax ?? 'public';
  return {
    ranking: rankingCovers(rankingMax, ranking) ? ranking : rankingMax,
    nickname: nicknameCovers(nicknameMax, nickname) ? nickname : nicknameMax,
  };
}

/** グループの決まりを確かめる。正しければ null、そうでなければ、理由 (画面に出す文) */
export function checkGroupVisibility(v: unknown): string | null {
  if (v === null || typeof v !== 'object' || Array.isArray(v)) return '順位表と名前の決まりの形式が正しくありません';
  const g = v as Record<string, unknown>;
  const known = new Set(['rankingDefault', 'rankingMax', 'nicknameDefault', 'nicknameMax']);
  if (Object.keys(g).some((k) => !known.has(k))) return '順位表と名前の決まりに、知らない項目があります';
  for (const k of ['rankingDefault', 'rankingMax'] as const) if (g[k] !== undefined && !isRankingScope(g[k])) return '順位表にのせる範囲の指定が正しくありません';
  for (const k of ['nicknameDefault', 'nicknameMax'] as const) if (g[k] !== undefined && !isNicknameScope(g[k])) return 'ニックネームを見せる範囲の指定が正しくありません';
  const p = g as GroupVisibility;
  if (p.rankingDefault && p.rankingMax && !rankingCovers(p.rankingMax, p.rankingDefault)) return '順位表にのせる範囲の「はじめは」を、「選べるのは」より広くはできません';
  if (p.nicknameDefault && p.nicknameMax && !nicknameCovers(p.nicknameMax, p.nicknameDefault)) return 'ニックネームを見せる人の「はじめは」を、「選べるのは」より広くはできません';
  return null;
}

/** 管理アプリなどで見せる言葉 (運営の人向け) */
export const RANKING_SCOPE_TEXT: Record<RankingScope, string> = {
  none: 'のせない',
  group: 'グループの順位表だけ',
  all: '参加者みんなの順位表まで',
  public: '公開の順位表まで',
};

export const NICKNAME_SCOPE_TEXT: Record<NicknameScope, string> = {
  group: 'グループの人だけ',
  all: '参加者みんな',
  public: 'だれでも (公開の順位表でも)',
};
