// 見る人に見せる名前 (ニックネームか、呼び名か) と、順位表と名前を見せる範囲 (マイページの設定)。HTTP には依存しない。
// 本人の設定 (Profiles) と、グループの決まり (台帳。PeopleDirectory) から決める

import {
  effectiveVisibility,
  isNicknameScope,
  isRankingScope,
  nicknameChoices,
  nicknameCovers,
  rankingChoices,
  CANDIDATES_DEFAULT,
  type GroupVisibility,
  type NicknameScope,
  type RankingScope,
} from '@league/invite';
import { UserError } from './errors.js';
import type { Profiles } from './profiles.js';

/**
 * 順位表と名前を見る人。見る人によって、順位表にのる人と、ニックネームか呼び名かが変わる (visibility.ts):
 *   admin        管理者 (全員・ニックネーム)
 *   public       ログインしていない人 (公開の順位表)
 *   participant  ログインした参加者。circle は、ニックネームを見せ合うグループ (一般参加のグループの人は、なし)。
 *                userId のないものは、管理アプリの掲示用 (その範囲の、だれでもない参加者が見るのと同じ)
 */
export type Viewer = { kind: 'admin' } | { kind: 'public' } | { kind: 'participant'; userId?: string; circle?: number };

/** 人について、台帳 (ServerLedger) に聞くこと。台帳のないテストなどでは、だれも仮IDでなく、グループにも入っていない */
export interface PeopleDirectory {
  /** 仮のニックネーム (仮ID) のままの人か */
  isProvisional(userId: string): boolean;
  /** グループの ID (グループの中の順位に使う。一般参加のグループも含む) */
  groupOf(userId: string): number | undefined;
  /** ニックネームを見せ合うグループの ID (一般参加のグループの人は undefined) */
  circleOf(userId: string): number | undefined;
  /** その人のグループの、順位表と名前を見せる範囲の決まり */
  visibilityOf(userId: string): GroupVisibility | undefined;
  /** 許可待ちか (運営の人が許可するまで、順位表にのらない。止めている人も含む) */
  isUnderReview(userId: string): boolean;
  /** 強い警告で、試合を全部止めているか (許可待ちのうち、運営の人の許可を待つ人) */
  isStopped(userId: string): boolean;
  /** 一般参加のグループの人か (お休みまでの日数が短い・お休みのあいだは順位表にのらない) */
  isSelfJoinGroup(userId: string): boolean;
  /** 強い警告が出たので、試合を全部止める。止めたら true (もう止めていれば false) */
  stopForWarning(userId: string): boolean;
  /** この人が持てる、代表の候補の数 (一人ずつの設定 → グループの設定 → 既定) */
  candidateLimitOf(userId: string): number;
}

export const NO_LEDGER: PeopleDirectory = {
  isProvisional: () => false,
  groupOf: () => undefined,
  circleOf: () => undefined,
  visibilityOf: () => undefined,
  isUnderReview: () => false,
  isStopped: () => false,
  isSelfJoinGroup: () => false,
  stopForWarning: () => false,
  candidateLimitOf: () => CANDIDATES_DEFAULT,
};

/** マイページに見せる、自分の設定 (呼び名と、順位表と名前を見せる範囲。範囲は、いま効いているものと、選べるもの) */
export interface ProfileView {
  codename: string;
  /** 管理者が、公開の順位表でニックネームを見せないようにしている */
  hidden: boolean;
  ranking: RankingScope;
  nickname: NicknameScope;
  rankingChoices: RankingScope[];
  nicknameChoices: NicknameScope[];
  /** ニックネームを見せ合うグループに入っている (一般参加のグループの人は false) */
  inGroup: boolean;
}

export class Names {
  constructor(
    private readonly profiles: Profiles,
    /** 人について、台帳に聞く窓口 (台帳は、あとからつなぐので、そのつど聞く) */
    private readonly people: () => PeopleDirectory,
  ) {}

  /** ログインした参加者としての、見る人 */
  viewerOf(userId: string): Viewer {
    const circle = this.people().circleOf(userId);
    return { kind: 'participant', userId, ...(circle !== undefined ? { circle } : {}) };
  }

  /** この人の、いま効いている範囲 (本人の選択 → グループの最初の値 → 既定。グループの上限で狭める) */
  visibilityOf(userId: string): { ranking: RankingScope; nickname: NicknameScope } {
    return effectiveVisibility(this.profiles.ownVisibility(userId), this.people().visibilityOf(userId));
  }

  /**
   * 本人に見せる名前。仮のニックネーム (仮ID) のままの人は、仮IDを出さず、呼び名 (codename) にする (名前が決まるまで)。
   * 保存してある名前 (entry.name・提出・棋譜) は、台帳のニックネームのまま。ほかの人に見せるときは nameFor を通す
   */
  displayName(userId: string, name: string): string {
    return this.people().isProvisional(userId) ? this.profiles.profileOf(userId).codename : name;
  }

  /**
   * 見る人に見せる、この人の名前: ニックネームか、呼び名か。
   * 本人・管理者・同じグループの人にはニックネーム。ほかの参加者には、本人が「参加者みんな」以上にしていればニックネーム。
   * ログインしていない人には、「だれでも」にしていて、管理者が止めていなければニックネーム。仮ID のままの人は、いつも呼び名。
   * 一般参加の人 (Web から入った、知らない人) が見るときは、ログインしていない人と同じにする
   * (「参加者みんな」は、コードを配った人たちのつもりで選んでいるので、知らない人には広げない)
   */
  nameFor(userId: string, nickname: string, viewer: Viewer): string {
    const codename = (): string => this.profiles.profileOf(userId).codename;
    if (this.people().isProvisional(userId)) return codename();
    if (viewer.kind === 'admin') return nickname;
    const scope = this.visibilityOf(userId).nickname;
    const publicName = (): string => (scope === 'public' && !this.profiles.profileOf(userId).hidden ? nickname : codename());
    if (viewer.kind === 'public') return publicName();
    if (viewer.userId === userId) return nickname;
    if (viewer.userId !== undefined && this.people().isSelfJoinGroup(viewer.userId)) return publicName();
    const circle = this.people().circleOf(userId);
    if (circle !== undefined && circle === viewer.circle) return nickname;
    return nicknameCovers(scope, 'all') ? nickname : codename();
  }

  /** ログインなしの公開の順位表で見える名前 (管理アプリの参加者の一覧) */
  publicNameOf(userId: string, nickname: string): string {
    return this.nameFor(userId, nickname, { kind: 'public' });
  }

  /** マイページに見せる、自分の設定 */
  profileView(userId: string): ProfileView {
    const p = this.profiles.profileOf(userId);
    const policy = this.people().visibilityOf(userId);
    const v = this.visibilityOf(userId);
    return {
      codename: p.codename,
      hidden: p.hidden,
      ranking: v.ranking,
      nickname: v.nickname,
      rankingChoices: rankingChoices(policy),
      nicknameChoices: nicknameChoices(policy),
      inGroup: this.people().circleOf(userId) !== undefined,
    };
  }

  /** 本人が、呼び名と、順位表と名前を見せる範囲を変える (渡したものだけ)。範囲は、グループの上限までしか選べない */
  setProfile(userId: string, input: { codename?: unknown; ranking?: unknown; nickname?: unknown }): ProfileView {
    const { codename, ranking, nickname } = input;
    if (codename === undefined && ranking === undefined && nickname === undefined) throw new UserError('変える設定がありません');
    const policy = this.people().visibilityOf(userId);
    if (ranking !== undefined && !(isRankingScope(ranking) && rankingChoices(policy).includes(ranking))) throw new UserError('順位表にのせる範囲は、その中からは選べません');
    if (nickname !== undefined && !(isNicknameScope(nickname) && nicknameChoices(policy).includes(nickname))) throw new UserError('ニックネームを見せる範囲は、その中からは選べません');
    this.profiles.setProfile(userId, { codename, ...(ranking !== undefined ? { ranking } : {}), ...(nickname !== undefined ? { nickname } : {}) });
    return this.profileView(userId);
  }

  /** 呼び名 (管理アプリの一覧に出す) */
  codenameOf(userId: string): string {
    return this.profiles.profileOf(userId).codename;
  }
}
