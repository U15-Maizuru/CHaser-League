// リーグの中心の処理。HTTP には依存しない (routes-*.ts が HTTP とつなぐ)。
//
// LeagueService は、リーグの状態 (League) と、保存先 (FileStore) を持ち、次の部品をつなぐ窓口:
//   RunnerQueue     試合の実行プログラムとのやりとり (試合を渡す・結果を確かめて反映する)        runner-queue.ts
// ここには、提出の受け付け・順位表・対戦の記録と状況を置く。

import { anchorEntryId, type AnchorBot } from '@league/anchors';
import type { AnchorsState } from '@league/invite';
import { checkBotSource, type BotLanguage } from '@league/driver';
import { DAY_MS, League, type Entry, type RankingResult } from '@league/league';
import type { ClaimResponse } from '@league/runner-protocol';
import type { ServiceConfig } from './config.js';
import { UserError } from './errors.js';
import { Profiles } from './profiles.js';
import { RunnerQueue } from './runner-queue.js';
import { Operations, TimedSwitch } from './runtime-settings.js';
import type { FileStore, Submission } from './store.js';

/** 対戦から外すまでの日数の上限 */
export const ACTIVE_DAYS_MAX = 3650;

/** 提出の間隔と、1日の回数の上限 (1人あたり) */
const SUBMIT_INTERVAL_MS = 30_000;
const SUBMIT_PER_DAY = 30;

export type PublicEntry = Pick<Entry, 'id' | 'name' | 'rating' | 'rd' | 'status' | 'games' | 'wins' | 'draws' | 'losses' | 'createdAt'> & {
  language: BotLanguage | null;
  suspendedReason?: string;
  /** 管理者が、代わりに提出したもの */
  proxy?: true;
};

/** 画面に出す順位表。userId は出さない。グループで絞った表では、rank がグループの中の順位で、overallRank が全体の順位 (暫定の人は 0) */
type PublicRow = Omit<RankingResult['ranked'][number], 'userId'> & { overallRank?: number };
export interface ServiceRanking {
  ranked: PublicRow[];
  provisional: PublicRow[];
  /** 組み込みの AI (順位はつけない。段階・戦い方・説明つき) */
  anchors: (PublicRow & Pick<AnchorBot, 'level' | 'style' | 'summary'>)[];
}

export class LeagueService {
  readonly league: League;
  /** 基準 Bot (参加者の ID → 定義) */
  private readonly anchors = new Map<string, AnchorBot>();
  /** 組み込みの AI を使うか (管理アプリで決めた値。なければ、環境変数の既定) */
  private anchorsOn: boolean;
  /** 参加者ごとの設定 (公開用の呼び名・公開でニックネームを出すか・対戦から外すか) */
  readonly profiles: Profiles;
  /** ランキングを、ログインなしで見せる (管理アプリで決めた期限まで) */
  readonly publicRanking: TimedSwitch;
  /** 試合の一時停止と、リーグの画面の上に出すお知らせ (管理アプリ) */
  readonly operations: Operations;
  /** 対戦から外すまでの日数の、環境変数 (か既定) の値。管理アプリで決める前の値 */
  readonly defaultActiveWithinDays: number;
  private readonly runner: RunnerQueue;
  private submits = new Map<string, number[]>();
  /** 仮のニックネーム (仮ID) のままの人か (台帳が決める。台帳のないテストなどでは、だれも仮ではない) */
  private isProvisional: (userId: string) => boolean = () => false;
  /** この人のグループの ID (台帳が決める。台帳のないテストなどでは、だれもグループに入っていない) */
  private groupOfUser: (userId: string) => number | undefined = () => undefined;
  private usage = 0;
  private usageAt = -Infinity;

  constructor(
    private readonly store: FileStore,
    private readonly config: ServiceConfig,
    private readonly now: () => number = Date.now,
  ) {
    const snapshot = store.loadLeague();
    this.league = snapshot ? League.fromJSON(snapshot, config.league) : new League(config.league);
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
    });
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

  /** 仮のニックネームかどうかを調べる関数を、つなぐ (台帳ができたあとで) */
  useProvisional(check: (userId: string) => boolean): void {
    this.isProvisional = check;
  }

  /** 人のグループを調べる関数を、つなぐ (台帳ができたあとで) */
  useGroupOf(groupOf: (userId: string) => number | undefined): void {
    this.groupOfUser = groupOf;
  }

  /**
   * 画面に出す名前。仮のニックネーム (仮ID) のままの人は、仮IDを出さず、呼び名 (codename) にする (名前が決まるまで)。
   * 保存してある名前 (entry.name・提出・棋譜) は、台帳のニックネームのまま。出すときに、ここを通す
   */
  displayName(userId: string, name: string): string {
    return this.isProvisional(userId) ? this.profiles.profileOf(userId).codename : name;
  }

  /** ログインなしの公開で出す名前 (仮ID のままの人は、呼び名) */
  publicNameOf(userId: string, nickname: string): string {
    return this.isProvisional(userId) ? this.profiles.profileOf(userId).codename : this.profiles.publicNameOf(userId, nickname);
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
      ...(e.suspendedReason ? { suspendedReason: e.suspendedReason } : {}),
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
    if (this.profiles.isExcluded(userId)) throw new UserError('管理者が、対戦とランキングから外しています。くわしくは、管理者に聞いてください', 403);
    if (typeof input.source !== 'string') throw new UserError('プログラムがありません');
    const problem = checkBotSource({ language, source: input.source });
    if (problem) throw new UserError(problem);
    const recent = this.recentSubmits(userId, now);

    const version = this.league.allEntries().filter((e) => e.userId === userId).length + 1;
    const entryId = `${userId}.${version}`;
    // 先にプログラムを保存する (League に登録してから保存に失敗すると、プログラムのない参加者が残るため)
    this.store.saveSubmission({ entryId, userId, name: nickname, language, source: input.source, createdAt: now, ...(proxy ? { proxy: true as const } : {}) });
    const entry = this.league.submit({ id: entryId, userId, name: nickname, now });
    this.save();
    recent.push(now);
    this.submits.set(userId, recent);
    return this.publicEntry(entry);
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
   * 順位表。userId は返さない。publicView: ログインしていない人が見る (公開) とき、ニックネームを出してよいと言っていない人
   * (と、管理者が非表示にした人) は、公開用の呼び名にする。組み込みの AI は、別枠 (anchors) で、名前はそのまま
   */
  ranking(options: { publicView?: boolean; group?: number } = {}): ServiceRanking {
    const r = this.league.ranking(this.now());
    const strip = (row: RankingResult['ranked'][number]): PublicRow => {
      const { userId, ...rest } = row;
      return options.publicView ? { ...rest, name: this.publicNameOf(userId, row.name) } : { ...rest, name: this.displayName(userId, row.name) };
    };
    // group: そのグループの人だけにして、順位を付け直す。対戦は全体の中で組むので、レーティングと並べる値 (score) は、全体の表と同じ
    const { group } = options;
    const member = (row: RankingResult['ranked'][number]): boolean => this.inGroup(row.userId, group);
    return {
      ranked: group === undefined ? r.ranked.map(strip) : r.ranked.filter(member).map((row, i) => ({ ...strip(row), rank: i + 1, overallRank: row.rank })),
      provisional: group === undefined ? r.provisional.map(strip) : r.provisional.filter(member).map((row) => ({ ...strip(row), overallRank: 0 })),
      anchors: r.anchors.flatMap((row) => {
        const a = this.anchors.get(row.id);
        const { userId: _userId, ...rest } = row;
        return a ? [{ ...rest, level: a.level, style: a.style, summary: a.summary }] : [];
      }),
    };
  }

  /**
   * この人の参加者の順位 (参加者の ID → 順位)。順位のついたものだけ。group を渡すと、そのグループの中の順位 (groupRank) も付ける。
   * マイページに出す
   */
  ranksOf(userId: string, group?: number): Map<string, { rank: number; groupRank?: number }> {
    const ranked = this.league.ranking(this.now()).ranked;
    const out = new Map<string, { rank: number; groupRank?: number }>();
    let groupRank = 0;
    for (const row of ranked) {
      const member = this.inGroup(row.userId, group);
      if (member) groupRank += 1;
      if (row.userId === userId) out.set(row.id, { rank: row.rank, ...(member ? { groupRank } : {}) });
    }
    return out;
  }

  /** この人が、そのグループに入っているか (group がなければ、入っていない) */
  private inGroup(userId: string, group: number | undefined): boolean {
    return group !== undefined && this.groupOfUser(userId) === group;
  }

  // ---------------------------------------------------------------- 対戦の記録・状況

  /** 最近のペア (新しい順)。entryIds を渡すと、その参加者のものだけ */
  recentPairs(options: { entryIds?: ReadonlySet<string>; limit?: number } = {}) {
    const limit = Math.min(Math.max(options.limit ?? 50, 1), 200);
    const ids = options.entryIds;
    const name = (id: string) => {
      const e = this.league.entry(id);
      return e ? this.displayName(e.userId, e.name) : id;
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
    // 名前は、出すときに通す (仮ID のままの人は、呼び名)
    const names = Object.fromEntries(
      Object.entries(p.names).map(([entryId, n]) => {
        const e = this.league.entry(entryId);
        return [entryId, e ? this.displayName(e.userId, n) : n];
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
