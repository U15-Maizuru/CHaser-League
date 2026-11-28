// リーグの中心の処理。HTTP には依存しない (routes-*.ts が HTTP とつなぐ)。
//
// LeagueService は、リーグの状態 (League) と、保存先 (FileStore) を持ち、次の部品をつなぐ窓口:
//   RunnerQueue     試合の実行プログラムとのやりとり (試合を渡す・結果を確かめて反映する)        runner-queue.ts
// ここには、提出の受け付け・順位表・対戦の記録と状況を置く。

import { anchorEntryId, type AnchorBot } from '@league/anchors';
import {
  SELF_JOIN,
  effectiveVisibility,
  isNicknameScope,
  isRankingScope,
  nicknameChoices,
  nicknameCovers,
  rankingChoices,
  rankingCovers,
  type AnchorsState,
  type FlagView,
  type GroupVisibility,
  type NicknameScope,
  type RankingScope,
} from '@league/invite';
import { checkBotSource, type BotLanguage } from '@league/driver';
import { DAY_MS, League, type Entry, type RankingResult } from '@league/league';
import type { ClaimResponse } from '@league/runner-protocol';
import type { ServiceConfig } from './config.js';
import { UserError } from './errors.js';
import { FlagBook, scanGame, scanSource, type Finding } from './flags.js';
import { Profiles } from './profiles.js';
import { participantReason } from './suspension.js';
import { RunnerQueue } from './runner-queue.js';
import { Operations, TimedSwitch } from './runtime-settings.js';
import type { FileStore, StoredPair, Submission } from './store.js';

/** 対戦から外すまでの日数の上限 */
export const ACTIVE_DAYS_MAX = 3650;
/** 入口の画面に、にぎわい (参加者の数・今日の試合の数) を見せる、いちばん少ない参加者の数 */
export const ACTIVITY_MIN_PLAYERS = 5;

/**
 * 完全に消した参加者の、試合の記録での名前。通常は、試合の記録が期限で消えてから、人を消すので、出ない (保険)。
 * Entry が引けない = 消した人 (基準 Bot は、退役しても Entry が残る)
 */
const DELETED_NAME = '削除された参加者';

/** マイページの履歴に残す、古い版の数 (1 人あたり。現役の版のほかに)。これより古い版は、試合の記録に出なくなったら消す */
export const OLD_VERSIONS_KEPT = 5;

/** 提出の間隔と、1日の回数の上限 (1人あたり) */
const SUBMIT_INTERVAL_MS = 30_000;
const SUBMIT_PER_DAY = 30;

export type PublicEntry = Pick<Entry, 'id' | 'name' | 'rating' | 'rd' | 'status' | 'games' | 'wins' | 'draws' | 'losses' | 'createdAt'> & {
  language: BotLanguage | null;
  suspendedReason?: string;
  /** 管理者が、代わりに提出したもの */
  proxy?: true;
};

/**
 * 画面に出す順位表。userId は出さない。グループで絞った表では、rank がグループの中の順位で、overallRank が全体の順位 (暫定の人と、全体の順位表にのせていない人は 0)。
 * visibility は、管理者が見るときだけ (この人が選んでいる、順位表にのせる範囲)
 */
type PublicRow = Omit<RankingResult['ranked'][number], 'userId'> & { overallRank?: number; visibility?: RankingScope };
export interface ServiceRanking {
  ranked: PublicRow[];
  provisional: PublicRow[];
  /** 組み込みの AI (順位はつけない。段階・戦い方・説明つき) */
  anchors: (PublicRow & Pick<AnchorBot, 'level' | 'style' | 'summary'>)[];
}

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
  /** 確かめ待ちか (運営の人が OK するまで、順位表にのらない。止めている人も含む) */
  isUnderReview(userId: string): boolean;
  /** 強い警告で、試合を全部止めているか (確かめ待ちのうち、運営の人の確認を待つ人) */
  isStopped(userId: string): boolean;
  /** 一般参加のグループの人か (お休みまでの日数が短い・お休みのあいだは順位表にのらない) */
  isSelfJoinGroup(userId: string): boolean;
  /** 強い警告が出たので、試合を全部止める。止めたら true (もう止めていれば false) */
  stopForWarning(userId: string): boolean;
}

const NO_LEDGER: PeopleDirectory = {
  isProvisional: () => false,
  groupOf: () => undefined,
  circleOf: () => undefined,
  visibilityOf: () => undefined,
  isUnderReview: () => false,
  isStopped: () => false,
  isSelfJoinGroup: () => false,
  stopForWarning: () => false,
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

export class LeagueService {
  readonly league: League;
  /** 基準 Bot (参加者の ID → 定義) */
  private readonly anchors = new Map<string, AnchorBot>();
  /** 組み込みの AI を使うか (管理アプリで決めた値。なければ、環境変数の既定) */
  private anchorsOn: boolean;
  /** 参加者ごとの設定 (呼び名・順位表と名前を見せる範囲・対戦から外すか) */
  readonly profiles: Profiles;
  /** ランキングを、ログインなしで見せる (管理アプリで決めた期限まで) */
  readonly publicRanking: TimedSwitch;
  /** 試合の一時停止と、リーグの画面の上に出すお知らせ (管理アプリ) */
  readonly operations: Operations;
  /** 対戦から外すまでの日数の、環境変数 (か既定) の値。管理アプリで決める前の値 */
  readonly defaultActiveWithinDays: number;
  private readonly runner: RunnerQueue;
  private submits = new Map<string, number[]>();
  /** プログラムに付いた印 (エラー・警告。管理アプリで見る) */
  readonly flags: FlagBook;
  /** 人について、台帳に聞く (台帳ができたあとで、usePeople でつなぐ) */
  private people: PeopleDirectory = NO_LEDGER;
  /** 強い警告で、試合を止めたとき (一般参加の受付を、しばらく止めるため。app.ts がつなぐ) */
  onHold: ((userId: string) => void) | undefined;
  private usage = 0;
  private usageAt = -Infinity;

  constructor(
    private readonly store: FileStore,
    private readonly config: ServiceConfig,
    private readonly now: () => number = Date.now,
  ) {
    const snapshot = store.loadLeague();
    // 確かめ待ちの人の 1 日の試合の上限は、一般参加の決まり (SELF_JOIN) に合わせる
    const leagueConfig = { maxAnchorsOnlyGamesPerPlayerPerDay: SELF_JOIN.aiGamesPerDay, ...config.league };
    this.league = snapshot ? League.fromJSON(snapshot, leagueConfig) : new League(leagueConfig);
    this.profiles = new Profiles(store);
    this.publicRanking = new TimedSwitch(store, 'publicRankingUntil', now, false, 'ランキングの公開');
    this.operations = new Operations(store, now);
    this.defaultActiveWithinDays = this.league.config.activeWithinDays;
    // 管理アプリで決めた日数は、環境変数より優先する
    const savedDays = store.loadSettings().activeWithinDays;
    if (savedDays !== undefined) this.league.setActiveWithinDays(savedDays);
    for (const a of config.anchors) this.anchors.set(anchorEntryId(a.id), a);
    this.anchorsOn = store.loadSettings().anchorsEnabled ?? config.anchorsEnabled;
    this.syncAnchors();
    this.save();
    this.runner = new RunnerQueue({
      league: this.league,
      store,
      config,
      now,
      save: () => this.save(),
      isPaused: () => this.operations.isPaused(),
      anchors: this.anchors,
      onPair: (pair, details) => this.checkPair(pair, details),
    });
    this.flags = new FlagBook(store);
  }

  /**
   * 基準 Bot の登録を、いまの設定 (使うか) と定義に合わせる (起動のたびに呼ぶ)。なければ定義のレーティングで作り、あれば名前だけ合わせる。
   * 使わないとき・定義から消えたものは、退役させる (成績は残る)
   */
  private syncAnchors(): void {
    if (this.anchorsOn) {
      for (const [id, a] of this.anchors) this.league.ensureAnchor({ id, name: a.name, rating: a.rating, now: this.now() });
      this.league.retireMissingAnchors(new Set(this.anchors.keys()));
    } else {
      this.league.retireMissingAnchors(new Set());
    }
  }

  /** 組み込みの AI の、使うか・定義・成績 (管理アプリ) */
  anchorsState(): AnchorsState {
    return {
      enabled: this.anchorsOn,
      defaultEnabled: this.config.anchorsEnabled,
      list: [...this.anchors].map(([id, a]) => {
        const e = this.league.entry(id);
        return {
          id,
          name: a.name,
          level: a.level,
          style: a.style,
          summary: a.summary,
          rating: Math.round(e?.rating ?? a.rating),
          initialRating: a.rating,
          games: e?.games ?? 0,
          wins: e?.wins ?? 0,
          draws: e?.draws ?? 0,
          losses: e?.losses ?? 0,
        };
      }),
    };
  }

  /** 組み込みの AI を使う・使わない (管理アプリ。環境変数より優先し、再起動しても残る)。使わないときは退役させる (成績は残る) */
  setAnchorsEnabled(enabled: unknown): void {
    if (typeof enabled !== 'boolean') throw new UserError('組み込みの AI を使うかどうかの指定が正しくありません');
    this.anchorsOn = enabled;
    this.store.saveSettings({ ...this.store.loadSettings(), anchorsEnabled: enabled });
    this.syncAnchors();
    this.save();
    console.log(`[league] 管理アプリで、組み込みの AI を${enabled ? '使う' : '使わない'}ようにしました`);
  }

  /** リーグの状態を保存する (管理者の操作で、名前や状態を変えたあとにも呼ぶ) */
  save(): void {
    this.store.saveLeague(this.league.toJSON());
  }

  // ---------------------------------------------------------------- 参加者・提出

  /** ログインや画面を開いたとき。しばらくログインしない人を対戦から外す仕組み (activeWithinDays) のため */
  touchUser(userId: string): void {
    const now = this.now();
    let changed = false;
    for (const e of this.league.allEntries()) {
      if (e.userId === userId && e.status === 'active') {
        this.league.touch(e.id, now);
        changed = true;
      }
    }
    if (changed) this.save();
  }

  /** 人について台帳に聞く窓口を、つなぐ (台帳ができたあとで) */
  usePeople(people: PeopleDirectory): void {
    this.people = people;
    // 確かめ待ちの人は、組み込みの AI とだけ (少なめに) 対戦する。強い警告で止めている人は、試合をしない (対戦の組み方は、そのつど台帳に聞く)
    this.league.setAnchorsOnly((userId) => people.isUnderReview(userId) && !people.isStopped(userId));
    this.league.setStopped((userId) => people.isStopped(userId));
    this.league.setActiveDaysOf((userId) => (people.isSelfJoinGroup(userId) ? SELF_JOIN.activeDays : undefined));
  }

  /** 確かめ待ちか (組み込みの AI とだけ対戦し、順位表にのらない) */
  isUnderReview(userId: string): boolean {
    return this.people.isUnderReview(userId);
  }

  /** ログインした参加者としての、見る人 */
  viewerOf(userId: string): Viewer {
    const circle = this.people.circleOf(userId);
    return { kind: 'participant', userId, ...(circle !== undefined ? { circle } : {}) };
  }

  /** この人の、いま効いている範囲 (本人の選択 → グループの最初の値 → 既定。グループの上限で狭める) */
  visibilityOf(userId: string): { ranking: RankingScope; nickname: NicknameScope } {
    return effectiveVisibility(this.profiles.ownVisibility(userId), this.people.visibilityOf(userId));
  }

  /**
   * 本人に見せる名前。仮のニックネーム (仮ID) のままの人は、仮IDを出さず、呼び名 (codename) にする (名前が決まるまで)。
   * 保存してある名前 (entry.name・提出・棋譜) は、台帳のニックネームのまま。ほかの人に見せるときは nameFor を通す
   */
  displayName(userId: string, name: string): string {
    return this.people.isProvisional(userId) ? this.profiles.profileOf(userId).codename : name;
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
    if (this.people.isProvisional(userId)) return codename();
    if (viewer.kind === 'admin') return nickname;
    const scope = this.visibilityOf(userId).nickname;
    const publicName = (): string => (scope === 'public' && !this.profiles.profileOf(userId).hidden ? nickname : codename());
    if (viewer.kind === 'public') return publicName();
    if (viewer.userId === userId) return nickname;
    if (viewer.userId !== undefined && this.people.isSelfJoinGroup(viewer.userId)) return publicName();
    const circle = this.people.circleOf(userId);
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
    const policy = this.people.visibilityOf(userId);
    const v = this.visibilityOf(userId);
    return {
      codename: p.codename,
      hidden: p.hidden,
      ranking: v.ranking,
      nickname: v.nickname,
      rankingChoices: rankingChoices(policy),
      nicknameChoices: nicknameChoices(policy),
      inGroup: this.people.circleOf(userId) !== undefined,
    };
  }

  /** 本人が、呼び名と、順位表と名前を見せる範囲を変える (渡したものだけ)。範囲は、グループの上限までしか選べない */
  setProfile(userId: string, input: { codename?: unknown; ranking?: unknown; nickname?: unknown }): ProfileView {
    const { codename, ranking, nickname } = input;
    if (codename === undefined && ranking === undefined && nickname === undefined) throw new UserError('変える設定がありません');
    const policy = this.people.visibilityOf(userId);
    if (ranking !== undefined && !(isRankingScope(ranking) && rankingChoices(policy).includes(ranking))) throw new UserError('順位表にのせる範囲は、その中からは選べません');
    if (nickname !== undefined && !(isNicknameScope(nickname) && nicknameChoices(policy).includes(nickname))) throw new UserError('ニックネームを見せる範囲は、その中からは選べません');
    this.profiles.setProfile(userId, { codename, ...(ranking !== undefined ? { ranking } : {}), ...(nickname !== undefined ? { nickname } : {}) });
    return this.profileView(userId);
  }

  entriesOf(userId: string): PublicEntry[] {
    return this.league
      .allEntries()
      .filter((e) => e.userId === userId)
      .map((e) => this.publicEntry(e))
      .sort((x, y) => y.createdAt - x.createdAt);
  }

  private publicEntry(e: Readonly<Entry>): PublicEntry {
    const sub = this.store.submission(e.id);
    return {
      id: e.id,
      name: this.displayName(e.userId, e.name),
      rating: e.rating,
      rd: e.rd,
      status: e.status,
      games: e.games,
      wins: e.wins,
      draws: e.draws,
      losses: e.losses,
      createdAt: e.createdAt,
      language: sub?.language ?? null,
      // 参加者に見せる文にする (管理アプリは、リーグに残した理由を見る)
      ...(e.suspendedReason ? { suspendedReason: participantReason(e.suspendedReason, this.profiles.excludedMessageOf(e.userId)) } : {}),
      ...(sub?.proxy ? { proxy: true as const } : {}),
    };
  }

  /** 自分の提出だけ、プログラムを返す */
  sourceOf(userId: string, entryId: string): Submission | null {
    const s = this.store.submission(entryId);
    return s && s.userId === userId ? s : null;
  }

  /**
   * 提出する。nickname: 招待コードの発行のときに決まったニックネーム。これが表示名になる。
   * 参加者は名前を付けないので、input に name が入っていても使わない。
   * proxy: 管理者が、本人の許可を得て、代わりに提出する (検査・頻度の制限は、本人の提出と同じ。本人のマイページに印が出る)
   */
  submit(userId: string, input: { language?: unknown; source?: unknown }, nickname: string, proxy = false): PublicEntry {
    const now = this.now();
    if (typeof input.language !== 'string' || !this.config.languages.includes(input.language as BotLanguage)) {
      throw new UserError(`この言語は、いまは受け付けていません (受け付けている言語: ${this.config.languages.join(', ')})`);
    }
    const language = input.language as BotLanguage;
    if (this.profiles.isExcluded(userId)) throw new UserError('運営の人が、対戦とランキングから外しています。くわしくは、運営の人に聞いてください', 403);
    if (typeof input.source !== 'string') throw new UserError('プログラムがありません');
    const problem = checkBotSource({ language, source: input.source });
    if (problem) throw new UserError(problem);
    const recent = this.recentSubmits(userId, now);

    const entryId = this.nextEntryId(userId);
    // 先にプログラムを保存する (League に登録してから保存に失敗すると、プログラムのない参加者が残るため)
    this.store.saveSubmission({ entryId, userId, name: nickname, language, source: input.source, createdAt: now, ...(proxy ? { proxy: true as const } : {}) });
    const entry = this.league.submit({ id: entryId, userId, name: nickname, now });
    this.save();
    // 入れ替わったあとの古いプログラムは、戻す操作がないので、ソースを消す (成績・一覧・試合の記録は残る)。
    // 登録を保存してから消す (途中で止まっても、プログラムのない参加者が残らない)。
    // 渡しかけの試合は、ソースを試合に含めて渡しているので、影響しない
    for (const e of this.league.allEntries()) {
      if (e.userId === userId && !e.fixed && e.id !== entryId) this.store.deleteSubmission(e.id);
    }
    recent.push(now);
    this.submits.set(userId, recent);
    // ソースを確かめて、印を付ける (強い警告なら、試合を止める)。エントリーそのものは受け付ける
    this.flag(userId, entryId, undefined, scanSource(language, input.source));
    return this.publicEntry(entry);
  }

  /** 次の提出の Entry の ID (`userId.版`)。版の番号は、いちばん大きい番号 + 1 (古い版を消しても、番号がぶつからない) */
  private nextEntryId(userId: string): string {
    const prefix = `${userId}.`;
    const last = this.league
      .allEntries()
      .filter((e) => e.userId === userId && e.id.startsWith(prefix))
      .reduce((max, e) => Math.max(max, Number(e.id.slice(prefix.length)) || 0), 0);
    return `${prefix}${last + 1}`;
  }

  /** 印を帳面に付ける。強い警告があれば、試合を止めて、運営の人の確認を待つ (止めた印に、そのことを書く) */
  private flag(userId: string, entryId: string, pairId: string | undefined, findings: Finding[]): void {
    if (findings.length === 0) return;
    const held = findings.some((f) => f.hold) && this.people.stopForWarning(userId);
    if (held) this.onHold?.(userId);
    const at = this.now();
    const views: FlagView[] = findings.map((f) => ({
      at,
      level: f.level,
      kind: f.kind,
      entryId,
      ...(pairId ? { pairId } : {}),
      detail: f.detail,
      ...(held && f.hold ? { held: true as const } : {}),
    }));
    this.flags.add(userId, views);
    if (held) console.log(`[league] ${userId} のプログラム ${entryId} に強い警告が出たので、試合を止めて、運営の人の確認を待ちます`);
  }

  /**
   * 試合が終わったら、両方のプログラムの跡を確かめる (組み込みの AI は除く)。
   * details: 実行プログラムが送ってきた、各試合の負けの詳しい内容 (「process exited (code 137)」など)
   */
  private checkPair(pair: StoredPair, details: readonly [string | undefined, string | undefined]): void {
    pair.games.forEach((g, i) => {
      for (const side of ['cool', 'hot'] as const) {
        const entryId = side === 'cool' ? g.cool : g.hot;
        if (this.anchors.has(entryId)) continue;
        const e = this.league.entry(entryId);
        if (!e) continue;
        const lost = g.result.winner !== side && g.result.winner !== 'draw';
        const lostBy = lost && ['timeout', 'crash', 'violation'].includes(g.result.reason) ? g.result.reason : null;
        const flooded = g.record.entries.some((r) => r.side === side && 'cmd' in r && r.cmd === '<flood>');
        const log = pair.logs[entryId]?.[i] ?? '';
        this.flag(e.userId, entryId, pair.id, scanGame({ lostBy, detail: lostBy ? details[i] : undefined, log, flooded }));
      }
    });
  }

  /** 呼び名 (管理アプリの一覧に出す) */
  codenameOf(userId: string): string {
    return this.profiles.profileOf(userId).codename;
  }

  /** 直近 1 日の提出の時刻。続けて提出しすぎ・1 日の回数の上限なら、断る */
  private recentSubmits(userId: string, now: number): number[] {
    const recent = (this.submits.get(userId) ?? []).filter((t) => now - t < DAY_MS);
    const last = recent[recent.length - 1];
    if (last !== undefined && now - last < SUBMIT_INTERVAL_MS) {
      throw new UserError(`続けてエントリーするときは、${Math.ceil((SUBMIT_INTERVAL_MS - (now - last)) / 1000)} 秒待ってください`, 429);
    }
    if (recent.length >= SUBMIT_PER_DAY) throw new UserError(`エントリーは1日 ${SUBMIT_PER_DAY} 回までです`, 429);
    return recent;
  }

  /**
   * この人のプログラムを消して、対戦とランキングから外す (招待コードを失効させるとき)。元に戻せない。
   * 残すもの: リーグの記録 (レーティング・勝敗の数)・名前・試合の記録 (動き・結果。相手の記録でもあるため)。
   * 消すもの: 提出したプログラム・試合の記録の中の、この人の Bot のログ。
   * 何度呼んでもよい (消すものがなければ何もしない。提出のない人も、エラーにしない)。
   * 先に退役させて保存してから、プログラムを消す (途中で止まっても、もう一度呼べば、続きを消せる)。消したプログラムの数を返す
   */
  erasePrograms(userId: string): number {
    const entryIds = this.league
      .allEntries()
      .filter((e) => e.userId === userId)
      .map((e) => e.id);
    if (entryIds.length === 0) return 0;
    for (const id of entryIds) this.league.retire(id);
    this.save();
    let programs = 0;
    for (const id of entryIds) {
      if (this.store.hasSubmission(id)) {
        this.store.deleteSubmission(id);
        programs += 1;
      }
    }
    this.store.removePairLogs(new Set(entryIds));
    if (programs > 0) console.log(`[league] ${userId} のプログラム ${programs} 件を消して、対戦とランキングから外しました`);
    return programs;
  }

  /**
   * 失効した人を、完全に消す: リーグの Entry (全部の版)・提出のプログラム・設定 (呼び名)・印・提出の時刻の覚え。元に戻せない。
   * 消せるのは、その人が、どの試合の記録にも出てこないとき (試合の記録は、期限で消える)。消せなかったら false (あとで、もう一度)。
   * 先にリーグを保存してから、ほかを消す (途中で止まっても、もう一度呼べば、続きを消せる。何度呼んでもよい)
   */
  purgeUser(userId: string): boolean {
    if (!this.league.removeUser(userId)) return false;
    this.save();
    for (const name of this.store.submissionIdsOf(userId)) this.store.deleteSubmission(name);
    this.profiles.forget(userId);
    this.flags.forget(userId);
    this.submits.delete(userId);
    console.log(`[league] ${userId} を、完全に消しました`);
    return true;
  }

  /**
   * 古い版の Entry を整理する (マイページの履歴に残すのは、現役の版 + 古い版 OLD_VERSIONS_KEPT 件)。
   * 試合の記録に出てくる版は、記録が期限で消えてから、消える。先にリーグを保存してから、提出のプログラムの残りを消す。消した数を返す
   */
  pruneOldVersions(): number {
    const removed = this.league.pruneOldVersions(OLD_VERSIONS_KEPT);
    if (removed.length === 0) return 0;
    this.save();
    for (const id of removed) this.store.deleteSubmission(id);
    console.log(`[league] 古い版の Entry を ${removed.length} 件、整理しました`);
    return removed.length;
  }

  /** プログラムが、まだサーバーに残っている人の ID */
  usersWithPrograms(): Set<string> {
    const users = new Set<string>();
    for (const e of this.league.allEntries()) if (this.store.hasSubmission(e.id)) users.add(e.userId);
    return users;
  }

  // ---------------------------------------------------------------- 実行プログラム (RunnerQueue に任せる)

  expireLease(): void {
    this.runner.expireLease();
  }

  claim(protocol: unknown, runnerId: string): ClaimResponse {
    return this.runner.claim(protocol, runnerId);
  }

  /** 実行プログラムからの結果。受け付けられないときは UserError */
  report(jobId: string, body: unknown): void {
    this.runner.report(jobId, body);
  }

  // ---------------------------------------------------------------- 見る

  /**
   * 順位表に、この人をのせるか。group: そのグループの中の順位表 (グループの人で、「グループ」以上にしている人)。
   * ないときは全体の順位表 (参加者には「参加者みんな」以上、ログインしていない人には「だれでも」の人)。管理者には全員
   */
  private onTable(userId: string, entryId: string, viewer: Viewer, group: number | undefined): boolean {
    if (group !== undefined && !this.inGroup(userId, group)) return false;
    if (viewer.kind === 'admin') return true;
    // 確かめ待ちの人は、運営の人が OK するまで、どの順位表にものせない (本人にも、順位はつけない)
    if (this.people.isUnderReview(userId)) return false;
    // 一般参加の人がお休み (しばらくログインがない) のあいだは、のせない。ログインし直して作ったアカウントと、同じ子が並ばないように
    if (this.people.isSelfJoinGroup(userId) && this.league.isResting(entryId, this.now())) return false;
    const scope = this.visibilityOf(userId).ranking;
    if (group !== undefined) return rankingCovers(scope, 'group');
    return rankingCovers(scope, viewer.kind === 'public' ? 'public' : 'all');
  }

  /**
   * 順位表。userId は返さない。見る人 (viewer。省略は管理者) によって、のる人と名前 (ニックネームか呼び名か) が変わる。
   * のる人だけで順位を付け直す (番号が飛ぶと、だれかが抜けていることがわかるので)。group: そのグループの中の順位表 (全体の順位も付ける)。
   * 対戦は全体の中で組むので、レーティングと並べる値 (score) は、どの表でも同じ。組み込みの AI は、別枠 (anchors) で、名前はそのまま
   */
  ranking(options: { viewer?: Viewer; group?: number } = {}): ServiceRanking {
    const viewer = options.viewer ?? { kind: 'admin' };
    const { group } = options;
    const r = this.league.ranking(this.now());
    const strip = (row: RankingResult['ranked'][number]): PublicRow => {
      const { userId, ...rest } = row;
      return { ...rest, name: this.nameFor(userId, row.name, viewer), ...(viewer.kind === 'admin' ? { visibility: this.visibilityOf(userId).ranking } : {}) };
    };
    const listed = (row: RankingResult['ranked'][number]): boolean => this.onTable(row.userId, row.id, viewer, group);
    // グループの表では、全体の順位 (同じ人が見る全体の順位表での順位。のっていなければ 0) も付ける
    const overall = group === undefined ? undefined : new Map(this.ranking({ viewer }).ranked.map((row) => [row.id, row.rank]));
    return {
      ranked: r.ranked.filter(listed).map((row, i) => ({ ...strip(row), rank: i + 1, ...(overall ? { overallRank: overall.get(row.id) ?? 0 } : {}) })),
      provisional: r.provisional.filter(listed).map((row) => ({ ...strip(row), ...(overall ? { overallRank: 0 } : {}) })),
      anchors: r.anchors.flatMap((row) => {
        const a = this.anchors.get(row.id);
        const { userId: _userId, ...rest } = row;
        return a ? [{ ...rest, level: a.level, style: a.style, summary: a.summary }] : [];
      }),
    };
  }

  /**
   * この人の参加者の順位 (参加者の ID → 順位)。順位のついたものだけ。マイページに見せる。
   * rank はみんなの順位表、groupRank は group (渡したとき) の順位表での順位。本人が順位表にのせていなくても、のせていたら何位かを返す
   */
  ranksOf(userId: string, group?: number): Map<string, { rank: number; groupRank?: number }> {
    const viewer = this.viewerOf(userId);
    const out = new Map<string, { rank: number; groupRank?: number }>();
    let rank = 0;
    let groupRank = 0;
    if (this.people.isUnderReview(userId)) return out; // 確かめ待ちのあいだは、順位をつけない (組み込みの AI との成績だけ)
    for (const row of this.league.ranking(this.now()).ranked) {
      const self = row.userId === userId;
      if (self || this.onTable(row.userId, row.id, viewer, undefined)) rank += 1;
      const member = group !== undefined && (self || this.onTable(row.userId, row.id, viewer, group));
      if (member) groupRank += 1;
      if (self) out.set(row.id, { rank, ...(member ? { groupRank } : {}) });
    }
    return out;
  }

  /** この人が、そのグループに入っているか (group がなければ、入っていない) */
  private inGroup(userId: string, group: number | undefined): boolean {
    return group !== undefined && this.people.groupOf(userId) === group;
  }

  // ---------------------------------------------------------------- 対戦の記録・状況

  /** 最近のペア (新しい順)。entryIds を渡すと、その参加者のものだけ。名前は、見る人 (viewer) に合わせる */
  recentPairs(viewer: Viewer, options: { entryIds?: ReadonlySet<string>; limit?: number } = {}) {
    const limit = Math.min(Math.max(options.limit ?? 50, 1), 200);
    const ids = options.entryIds;
    const name = (id: string) => {
      const e = this.league.entry(id);
      return e ? this.nameFor(e.userId, e.name, viewer) : DELETED_NAME;
    };
    return this.league
      .allPairs()
      .filter((p) => !ids || ids.has(p.a) || ids.has(p.b))
      .slice(-limit)
      .reverse()
      .map((p) => ({
        id: p.id,
        at: p.at,
        a: { id: p.a, name: name(p.a) },
        b: { id: p.b, name: name(p.b) },
        scoreA: p.scoreA,
        games: p.games.map((g) => ({ cool: g.cool, hot: g.hot, winner: g.winner, reason: g.reason })),
      }));
  }

  /** ペアの記録 (棋譜)。ログは、見ている人の参加者のぶんだけ入れる */
  pairDetail(id: string, viewerUserId: string) {
    const p = this.store.pair(id);
    if (!p) return null;
    const own = Object.fromEntries(Object.entries(p.logs).filter(([entryId]) => this.league.entry(entryId)?.userId === viewerUserId));
    // 名前は、見る人に合わせる (ニックネームか呼び名か。仮ID のままの人は、呼び名)
    const viewer = this.viewerOf(viewerUserId);
    const names = Object.fromEntries(
      Object.entries(p.names).map(([entryId, n]) => {
        const e = this.league.entry(entryId);
        return [entryId, e ? this.nameFor(e.userId, n, viewer) : DELETED_NAME];
      }),
    );
    return { ...p, names, logs: own };
  }

  /** 対戦から外すまでの日数を変える (1〜3650)。保存されて、再起動しても残る */
  setActiveWithinDays(days: unknown): void {
    if (typeof days !== 'number' || !Number.isInteger(days) || days < 1 || days > ACTIVE_DAYS_MAX) {
      throw new UserError(`対戦から外すまでの日数は、1〜${ACTIVE_DAYS_MAX} の整数にしてください`);
    }
    this.league.setActiveWithinDays(days);
    this.store.saveSettings({ ...this.store.loadSettings(), activeWithinDays: days });
    console.log(`[league] 管理アプリで、対戦から外すまでの日数を ${days} 日にしました`);
  }

  /**
   * 入口の画面に見せる、にぎわい (いま対戦している参加者の数と、今日の試合の数)。だれかはわからない数だけ。
   * 参加者が少ないうちは見せない (null): 少ない数は、さびしく見えるうえ、だれが参加しているか見当がつきやすい
   */
  activity(minPlayers = ACTIVITY_MIN_PLAYERS): { players: number; gamesToday: number } | null {
    const load = this.league.loadStatus(this.now());
    return load.activeEntries >= minPlayers ? { players: load.activeEntries, gamesToday: load.gamesToday } : null;
  }

  /** 状況: 対戦の負荷・実行プログラム・ディスクの使用量 */
  status() {
    const now = this.now();
    // ディスクの使用量 (目安)。全ファイルを数えるので、1分は前の値を使う
    if (now - this.usageAt >= 60_000) {
      this.usageAt = now;
      this.usage = this.store.usageBytes();
    }
    return {
      now,
      diskBytes: this.usage,
      load: this.league.loadStatus(now),
      ...this.runner.state(),
      paused: this.operations.isPaused(),
      languages: this.config.languages,
    };
  }
}
