// 参加者 (ユーザー) ごとの設定: 公開用の呼び名・ニックネームを公開で出してよいか (本人)・公開で出さない (管理者)・対戦から外す (管理者)。
// profiles.json に保存する。HTTP にも、リーグ (League) にも依存しない (リーグの表示や状態を変える操作は participants.ts)。

import { isCodename, pickCodenames } from './codename.js';
import { UserError } from './errors.js';
import type { FileStore, Profile } from './store.js';

/** 参加者の設定 (呼び名は、最初に使うときに割り当てるので、必ずある) */
export type FullProfile = Required<Pick<Profile, 'codename' | 'showNickname' | 'hidden'>> & Pick<Profile, 'excluded'>;

export class Profiles {
  private readonly map: Record<string, Profile>;

  constructor(private readonly store: FileStore) {
    this.map = store.loadProfiles();
  }

  save(): void {
    this.store.saveProfiles(this.map);
  }

  private takenCodenames(): Set<string> {
    return new Set(Object.values(this.map).flatMap((p) => (p.codename ? [p.codename] : [])));
  }

  /** この参加者の設定 (呼び名がなければ、割り当てて保存する。既定は、ニックネームを公開で出さない) */
  profileOf(userId: string): FullProfile {
    const p = (this.map[userId] ??= {});
    if (p.codename === undefined) {
      p.codename = pickCodenames(this.takenCodenames(), 1)[0]!;
      this.save();
    }
    return { codename: p.codename, showNickname: p.showNickname === true, hidden: p.hidden === true, ...(p.excluded ? { excluded: true } : {}) };
  }

  /** 管理者が、対戦とランキングから外しているか (外している間は、提出し直せない) */
  isExcluded(userId: string): boolean {
    return this.map[userId]?.excluded === true;
  }

  setExcluded(userId: string, excluded: boolean): void {
    const p = (this.map[userId] ??= {});
    if (excluded) p.excluded = true;
    else delete p.excluded;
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

  /** 本人の設定を変える (渡したものだけ)。呼び名は、表の組み合わせで、ほかの人が使っていないものに限る */
  setProfile(userId: string, input: { codename?: unknown; showNickname?: unknown }): FullProfile {
    this.profileOf(userId);
    const p = this.map[userId]!;
    const { codename, showNickname } = input;
    if (codename === undefined && showNickname === undefined) throw new UserError('変える設定がありません');
    if (showNickname !== undefined && typeof showNickname !== 'boolean') throw new UserError('ニックネームを出すかどうかの指定が正しくありません');
    if (codename !== undefined) {
      if (!isCodename(codename)) throw new UserError('その呼び名は選べません');
      const usedByOther = Object.entries(this.map).some(([id, other]) => id !== userId && other.codename === codename);
      if (usedByOther) throw new UserError('その呼び名は、もう使われています。別の呼び名を選んでください', 409);
      p.codename = codename;
    }
    if (showNickname !== undefined) p.showNickname = showNickname;
    this.save();
    return this.profileOf(userId);
  }

  /** ログインなしの公開で、この人に出す名前 (本人が許可していて、非表示にされていなければニックネーム。ほかは呼び名) */
  publicNameOf(userId: string, nickname: string): string {
    const p = this.profileOf(userId);
    return p.showNickname && !p.hidden ? nickname : p.codename;
  }
}
