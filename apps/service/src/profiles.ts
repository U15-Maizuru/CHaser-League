// 参加者 (ユーザー) ごとの設定: 呼び名・順位表と名前を見せる範囲 (本人)・公開でニックネームを見せない (管理者)・対戦から外す (管理者)。
// profiles.json に保存する。HTTP にも、リーグ (League) にも依存しない (リーグの表示や状態を変える操作は participants.ts)。

import type { NicknameScope, OwnVisibility, RankingScope } from '@league/invite';
import { isCodename, pickCodenames } from './codename.js';
import { UserError } from './errors.js';
import type { FileStore, Profile } from './store.js';

/** 参加者の設定 (呼び名は、最初に使うときに割り当てるので、必ずある) */
export type FullProfile = Required<Pick<Profile, 'codename' | 'hidden'>> & Pick<Profile, 'excluded' | 'excludedNote' | 'excludedMessage'>;

/** 外したときのメモ・本人に見せる文の、長さの上限 */
export const EXCLUDE_TEXT_MAX = 200;

export class Profiles {
  private readonly map: Record<string, Profile>;

  constructor(private readonly store: FileStore) {
    this.map = store.loadProfiles();
  }

  save(): void {
    this.store.saveProfiles(this.map);
  }

  /** この参加者の設定を消す (失効した人を片づけるとき。呼び名も空く)。あれば保存する */
  forget(userId: string): void {
    if (!(userId in this.map)) return;
    delete this.map[userId];
    this.save();
  }

  private takenCodenames(): Set<string> {
    return new Set(Object.values(this.map).flatMap((p) => (p.codename ? [p.codename] : [])));
  }

  /** この参加者の設定 (呼び名がなければ、割り当てて保存する) */
  profileOf(userId: string): FullProfile {
    const p = (this.map[userId] ??= {});
    if (p.codename === undefined) {
      p.codename = pickCodenames(this.takenCodenames(), 1)[0]!;
      this.save();
    }
    return {
      codename: p.codename,
      hidden: p.hidden === true,
      ...(p.excluded ? { excluded: true } : {}),
      ...(p.excluded && p.excludedNote ? { excludedNote: p.excludedNote } : {}),
      ...(p.excluded && p.excludedMessage ? { excludedMessage: p.excludedMessage } : {}),
    };
  }

  /** 本人が選んだ範囲 (選んでいないものは、ない)。前の形の「公開ランキングに出してよい」は、順位表もニックネームも「だれでも」と読む */
  ownVisibility(userId: string): OwnVisibility {
    const p = this.map[userId];
    if (!p) return {};
    const legacy = p.showNickname === true ? ('public' as const) : undefined;
    const ranking = p.rankingScope ?? legacy;
    const nickname = p.nicknameScope ?? legacy;
    return { ...(ranking ? { ranking } : {}), ...(nickname ? { nickname } : {}) };
  }

  /** 管理者が、対戦とランキングから外しているか (外している間は、提出し直せない) */
  isExcluded(userId: string): boolean {
    return this.map[userId]?.excluded === true;
  }

  /** 本人に見せる文 (外していないとき・決めていないときは null) */
  excludedMessageOf(userId: string): string | null {
    const p = this.map[userId];
    return p?.excluded && p.excludedMessage ? p.excludedMessage : null;
  }

  /** 外す (メモと本人に見せる文を添えて) / 戻す (メモと文も消す) */
  setExcluded(userId: string, excluded: boolean, texts: { note?: string; message?: string } = {}): void {
    const p = (this.map[userId] ??= {});
    delete p.excludedNote;
    delete p.excludedMessage;
    if (excluded) {
      p.excluded = true;
      if (texts.note) p.excludedNote = texts.note;
      if (texts.message) p.excludedMessage = texts.message;
    } else delete p.excluded;
    this.save();
  }

  /** 管理者が、公開でニックネームを出さないようにする (本人が許可していても、呼び名になる) */
  setHidden(userId: string, hidden: boolean): void {
    this.profileOf(userId);
    this.map[userId]!.hidden = hidden;
    this.save();
  }

  /** 公開用の呼び名の候補 (ほかの人が使っていないもの。選び直すときに見せる) */
  codenameCandidates(userId: string, count = 4): string[] {
    const mine = this.profileOf(userId).codename;
    return pickCodenames(new Set([...this.takenCodenames(), mine]), count);
  }

  /**
   * 本人の設定を変える (渡したものだけ)。呼び名は、表の組み合わせで、ほかの人が使っていないものに限る。
   * 範囲の検査 (グループの上限) は、呼び出し側 (LeagueService.setProfile)
   */
  setProfile(userId: string, input: { codename?: unknown; ranking?: RankingScope; nickname?: NicknameScope }): FullProfile {
    this.profileOf(userId);
    const p = this.map[userId]!;
    const { codename, ranking, nickname } = input;
    if (codename !== undefined) {
      if (!isCodename(codename)) throw new UserError('その呼び名は選べません');
      const usedByOther = Object.entries(this.map).some(([id, other]) => id !== userId && other.codename === codename);
      if (usedByOther) throw new UserError('その呼び名は、もう使われています。別の呼び名を選んでください', 409);
      p.codename = codename;
    }
    if (ranking !== undefined || nickname !== undefined) {
      // 前の形 (showNickname) は、いまの範囲に書き直してから消す (片方だけ変えても、もう片方が変わらないように)
      const own = this.ownVisibility(userId);
      delete p.showNickname;
      const r = ranking ?? own.ranking;
      const n = nickname ?? own.nickname;
      if (r) p.rankingScope = r;
      if (n) p.nicknameScope = n;
    }
    this.save();
    return this.profileOf(userId);
  }
}
