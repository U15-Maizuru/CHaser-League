// 対戦スケジュールとランキング。保存先にも実行環境にも依存しない、純粋なロジック。
//
// 使い方 (実行環境側のループ):
//   const r = league.plan(now);
//   if (r.kind === 'idle') { sleep(r.retryAfterMs); continue; }
//   const games = await runPair(r.plan);        // 同じマップで、先手と後手を入れ替えた2試合
//   league.applyPairResult(r.plan, games, now); // 失敗 (docker の不具合など) は league.recordInfraError(now)
//
// 設計の要点は docs/scheduling.md。

import { DEFAULT_CONFIG, resolveConfig, type LeagueConfig } from './config.js';
import { updateRating, RD_MAX, type GameResult } from './glicko.js';
import { bestPair, need, pairKey, rdNow, targetOf, type DailyCounters, type PairingInput } from './pairing.js';
import { DAY_MS, dayIndex, dayStartMs } from './time.js';
import type { Entry, EntryId, EntryProgress, GameOutcome, IdleReason, LoadStatus, PairPlan, PairRecord, PlanResult, RankingResult, RankingRow, WorkStatus } from './types.js';

/** 組み込みの AI の、最初の不確かさ (参加者の初期値 350 より小さい。AI どうしの対戦で測った値から始めるため) */
const ANCHOR_INITIAL_RD = 100;

/** プログラム自身が原因で負けた理由 (実行環境のせいではない) */
const FAULT_REASONS = new Set(['timeout', 'crash', 'violation']);

export interface LeagueSnapshot {
  entries: Entry[];
  pairs: PairRecord[];
  nextPairNo: number;
  bucket: { tokens: number; at: number | null };
  daily: DailyCounters;
  lastOpponent: Record<EntryId, EntryId>;
  infra: { failures: number; until: number };
  avgGameSeconds: number;
  /** 管理者が優先にした人 (userId)。前の版の保存には、ない */
  priority?: string[];
}

export interface SubmitInput {
  id: EntryId;
  userId: string;
  name: string;
  now: number;
  /** 控えとして登録する (代表は入れ替えない)。ないときは、代表の新しい版 */
  candidate?: boolean;
}


/** キーごとに分ける (キーが null のものは入れない。順は、元の並びのまま) */
function groupBy<T>(items: Iterable<T>, keyOf: (item: T) => string | null): Map<string, T[]> {
  const out = new Map<string, T[]>();
  for (const item of items) {
    const key = keyOf(item);
    if (key === null) continue;
    const list = out.get(key);
    if (list) list.push(item);
    else out.set(key, [item]);
  }
  return out;
}

/** 新しい順 (同じ時刻なら、あとで登録したものが新しい。entries の Map は登録順なので、list の順で決める) */
function newestFirst<T extends Readonly<Entry>>(list: readonly T[]): T[] {
  return list
    .map((e, i) => ({ e, i }))
    .sort((x, y) => y.e.createdAt - x.e.createdAt || y.i - x.i)
    .map(({ e }) => e);
}

export class League {
  readonly config: LeagueConfig;
  private readonly rng: () => number;
  private entries = new Map<EntryId, Entry>();
  private pairs: PairRecord[] = [];
  private nextPairNo = 1;
  private bucket: { tokens: number; at: number | null } = { tokens: 0, at: null };
  private daily: DailyCounters = { day: Number.NaN, total: 0, busyMs: 0, perEntry: {}, perPair: {} };
  private lastOpponent = new Map<EntryId, EntryId>();
  private infra = { failures: 0, until: 0 };
  private avgGameSeconds: number;
  /** 管理者が、試合の順番を優先にした人 (userId)。順位が落ち着いたら、自動で外れる */
  private priority = new Set<string>();
  /** 組み込みの AI とだけ対戦する人か (userId で聞く)。保存はしない (呼び出し側が、台帳などから決める) */
  private anchorsOnly: (userId: string) => boolean = () => false;
  /** 試合を全部止める人か (userId で聞く)。保存はしない */
  private stopped: (userId: string) => boolean = () => false;
  /** 人ごとの、対戦から外すまでの日数 (全体の設定より短くするときだけ)。保存はしない */
  private activeDaysOf: (userId: string) => number | undefined = () => undefined;
  /** 人ごとの、試合をする控えの数 (これより多い控えは、新しいものから順に試合をする。残りはお休み)。保存はしない */
  private candidateLimit: (userId: string) => number = () => Number.POSITIVE_INFINITY;

  constructor(config: Partial<LeagueConfig> = {}, rng: () => number = Math.random) {
    this.config = resolveConfig(config);
    this.rng = rng;
    this.avgGameSeconds = this.config.initialGameSeconds;
  }

  // ---------------------------------------------------------------- 参加者

  /**
   * 提出 (新しいバージョン)。代表なら、同じユーザーの古い代表を退役させ、レーティングは引き継ぐ (RD は大きめに戻す)。
   * 提出のたびに最初からやり直すと、新人の試合ばかり増えて負荷が上がるため。
   * 控え (candidate) なら、代表も、ほかの控えも、そのまま。レーティングは、いまの代表のものから始める (代表がなければ初期値)。
   * 控えの数の上限は、呼び出し側が確かめる (ここでは数えない)
   */
  submit(input: SubmitInput): Entry {
    if (this.entries.has(input.id)) throw new Error(`entry ${input.id} は、すでにあります`);
    const c = this.config;
    let rating = c.initialRating;
    let rd = c.initialRd;
    // 引き継ぐのは、いちばん新しい代表から (控えは、代表のレーティングに入れない)
    const previous = this.latestRepresentative(input.userId);
    if (previous) {
      rating = previous.rating;
      rd = Math.max(this.rdNow(previous, input.now), c.newVersionRd);
    }
    if (!input.candidate) {
      for (const e of this.entries.values()) {
        if (e.userId === input.userId && !e.fixed && !e.candidate && e.status !== 'retired') e.status = 'retired';
      }
    }
    const entry = this.blankEntry(input.id, input.userId, input.name, input.now, rating, Math.min(rd, RD_MAX), false);
    if (input.candidate) entry.candidate = true;
    else if (previous && this.hasRank(previous)) entry.keepsRank = true;
    this.entries.set(entry.id, entry);
    return entry;
  }

  /** この人の、いちばん新しい代表 (退役したものも含む。控えは見ない) */
  latestRepresentative(userId: string): Readonly<Entry> | undefined {
    let latest: Readonly<Entry> | undefined;
    for (const e of this.entries.values()) {
      if (e.userId !== userId || e.fixed || e.candidate) continue;
      if (!latest || e.createdAt >= latest.createdAt) latest = e;
    }
    return latest;
  }

  /**
   * 控えを代表にする: 控えと同じプログラムを、代表の新しい版 (newId) として登録し、控えを退役させる。
   * レーティングは、ふつうの代表の入れ替えと同じく、いまの代表から引き継ぐ (控えは AI とだけ戦った値なので、使わない)
   */
  promoteCandidate(candidateId: EntryId, input: { id: EntryId; name: string; now: number }): Entry {
    const cand = this.entries.get(candidateId);
    if (!cand || !cand.candidate || cand.status === 'retired') throw new Error(`entry ${candidateId} は、いまの控えではありません`);
    const entry = this.submit({ id: input.id, userId: cand.userId, name: input.name, now: input.now });
    cand.status = 'retired';
    return entry;
  }

  /**
   * 組み込みの Bot (AI)。参加者と同じように、試合でレーティングが動く (固定の物差しではない。AI どうしの相性もあるため)。
   * rating・rd は、最初の値。参加者との違いは、登録の仕方 (定義から作る)・名前の付け直し・停止・対戦から外れることがない点だけ
   */
  addAnchor(input: { id: EntryId; name: string; rating: number; rd?: number; now: number }): Entry {
    if (this.entries.has(input.id)) throw new Error(`entry ${input.id} は、すでにあります`);
    const entry = this.blankEntry(input.id, `anchor:${input.id}`, input.name, input.now, input.rating, input.rd ?? ANCHOR_INITIAL_RD, true);
    this.entries.set(entry.id, entry);
    return entry;
  }

  /**
   * 基準 Bot を、いまの定義に合わせて登録する (起動のたびに呼んでよい)。なければ、定義の値で作る。
   * あれば、名前だけを定義に合わせて、有効に戻す (レーティング・不確かさは、試合で動いた値を残す。定義の値に戻さない)。
   * program (プログラムの中身から作る印) が前と違えば、別の強さになったとみなして測り直す (remeasure)。前の印がなければ、覚えるだけ。
   * 定義から消えた基準 Bot は、retireMissingAnchors で外す
   */
  ensureAnchor(input: { id: EntryId; name: string; rating: number; rd?: number; program?: string; now: number }): Entry {
    const existing = this.entries.get(input.id);
    if (!existing) {
      const added = this.addAnchor(input);
      if (input.program !== undefined) added.program = input.program;
      return added;
    }
    if (!existing.fixed) throw new Error(`entry ${input.id} は、基準 Bot ではありません`);
    existing.name = input.name;
    existing.status = 'active';
    if (input.program !== undefined) {
      if (existing.program !== undefined && existing.program !== input.program) this.remeasure(existing, input.now);
      existing.program = input.program;
    }
    return existing;
  }

  /**
   * プログラムの変わった基準 Bot を、測り直す。参加者の入れ替えと同じく、レーティングは引き継いで RD を戻す。
   * ID は変わらない (参加者のように新しい Entry を作らない) ので、試合数と勝敗も、ここで 0 に戻す
   */
  private remeasure(e: Entry, now: number): void {
    e.rd = Math.min(Math.max(this.rdNow(e, now), this.config.newVersionRd), RD_MAX);
    e.ratedAt = now;
    e.games = e.wins = e.draws = e.losses = 0;
    e.consecutiveFailures = 0;
    e.avgGameSeconds = null;
  }

  /** 定義 (keep) にない基準 Bot を退役させる。成績は残る */
  retireMissingAnchors(keep: ReadonlySet<EntryId>): void {
    for (const e of this.entries.values()) if (e.fixed && !keep.has(e.id)) e.status = 'retired';
  }

  private blankEntry(id: EntryId, userId: string, name: string, now: number, rating: number, rd: number, fixed: boolean): Entry {
    return {
      id,
      userId,
      name,
      rating,
      rd,
      ratedAt: now,
      fixed,
      status: 'active',
      createdAt: now,
      lastActiveAt: now,
      games: 0,
      wins: 0,
      draws: 0,
      losses: 0,
      consecutiveFailures: 0,
      avgGameSeconds: null,
    };
  }

  /** 接続や提出があったことを記録する。一定期間なければ、対戦の対象から外れる */
  touch(id: EntryId, now: number): void {
    const e = this.entries.get(id);
    if (e) e.lastActiveAt = now;
  }

  suspend(id: EntryId, reason: string): void {
    const e = this.entries.get(id);
    if (e && !e.fixed) {
      e.status = 'suspended';
      e.suspendedReason = reason;
    }
  }

  /** 表示名を変える (管理者の操作)。基準 Bot には使わない (定義の名前で決まる) */
  renameEntry(id: EntryId, name: string): void {
    const e = this.entries.get(id);
    if (e && !e.fixed) e.name = name;
  }

  /** 停止 (suspended) を解いて、対戦に戻す (管理者の操作)。連続の失敗の数も、ゼロに戻す */
  resume(id: EntryId): void {
    const e = this.entries.get(id);
    if (e && !e.fixed && e.status === 'suspended') {
      e.status = 'active';
      delete e.suspendedReason;
      e.consecutiveFailures = 0;
    }
  }

  retire(id: EntryId): void {
    const e = this.entries.get(id);
    if (e) e.status = 'retired';
  }

  /**
   * この参加者の Entry (全部の版) を、完全に消す (失効した人を、試合の記録が期限で消えたあとに片づけるとき)。
   * 消せるのは、全部の版が退役していて、どの試合の記録にも出てこないときだけ (記録の相手の名前が宙に浮かないように)。
   * 基準 Bot (fixed) は消さない。消したら true、消せなかったら false。Entry が 1 つもなければ true (消すものがない)
   */
  removeUser(userId: string): boolean {
    const mine = [...this.entries.values()].filter((e) => e.userId === userId);
    if (mine.some((e) => e.fixed || e.status !== 'retired')) return false;
    const inPairs = this.idsInPairs();
    if (mine.some((e) => inPairs.has(e.id))) return false;
    this.deleteEntries(mine.map((e) => e.id));
    return true;
  }

  /**
   * 参加者ごとに、古い版の Entry を整理する: 新しい順に、現役の版 + 古い版 keepOld 件を残し、それより古い版を消す (代表と控えは、別々に数える)。
   * 消すのは、退役していて、どの試合の記録にも出てこない版だけ (記録の相手の名前が宙に浮かないように。記録が消えたあとの掃除で、消える)。
   * 現役の版 (退役していない版) は、消さない。基準 Bot (fixed) は対象外。消した Entry の ID を返す
   */
  pruneOldVersions(keepOld: number): EntryId[] {
    const inPairs = this.idsInPairs();
    // 代表と控えは、分けて数える (控えを何度も入れ替えても、代表の履歴が押し出されないように)
    const byUser = groupBy(this.entries.values(), (e) => (e.fixed ? null : `${e.candidate ? 'c' : 'r'}:${e.userId}`));
    const removed: EntryId[] = [];
    for (const list of byUser.values()) {
      for (const e of newestFirst(list).slice(keepOld + 1)) {
        if (e.status === 'retired' && !inPairs.has(e.id)) removed.push(e.id);
      }
    }
    this.deleteEntries(removed);
    return removed;
  }

  /** どれかの試合の記録に出てくる Entry の ID */
  private idsInPairs(): Set<EntryId> {
    const ids = new Set<EntryId>();
    for (const p of this.pairs) {
      ids.add(p.a);
      ids.add(p.b);
    }
    return ids;
  }

  /** Entry を消す。直前の対戦相手の覚え (相手を避けるための記録) からも外す */
  private deleteEntries(ids: readonly EntryId[]): void {
    if (ids.length === 0) return;
    const gone = new Set(ids);
    for (const id of gone) this.entries.delete(id);
    for (const [k, v] of [...this.lastOpponent]) {
      if (gone.has(k) || gone.has(v)) this.lastOpponent.delete(k);
    }
  }

  entry(id: EntryId): Readonly<Entry> | undefined {
    return this.entries.get(id);
  }

  allEntries(): readonly Readonly<Entry>[] {
    return [...this.entries.values()];
  }

  allPairs(): readonly Readonly<PairRecord>[] {
    return this.pairs;
  }

  // ---------------------------------------------------------------- 内部の計算

  /**
   * 組み込みの AI とだけ対戦させる人を決める (管理者が確かめる前の人など)。
   * その人の試合は、1日の合計に上限 (maxAnchorsOnlyGamesPerDay) があり、ほかの参加者の試合より後回しになる
   */
  setAnchorsOnly(predicate: (userId: string) => boolean): void {
    this.anchorsOnly = predicate;
  }

  /** この参加者は、組み込みの AI とだけ対戦するか (組み込みの AI 自身は、いつも false)。控えは、いつも true */
  isAnchorsOnly(e: Readonly<Entry>): boolean {
    return !e.fixed && (e.candidate === true || this.anchorsOnly(e.userId));
  }

  /** 許可待ちなどで、組み込みの AI とだけ対戦する代表か (控えは含めない。試合数を、控えとは別に数える) */
  private isReviewOnly(e: Readonly<Entry>): boolean {
    return !e.fixed && !e.candidate && this.anchorsOnly(e.userId);
  }

  /**
   * 人ごとの、試合をする控えの数を決める (グループや個人の設定)。控えがこれより多いときは、新しいものから順にこの数だけ試合をし、
   * 残りはお休み (消さない。本人が控えを減らすか、数が増えると、また試合をする)
   */
  setCandidateLimit(f: (userId: string) => number): void {
    this.candidateLimit = f;
  }

  /** 数の上限を超えていて、お休みしている控え (退役していないもののうち、新しいものから上限の数を除いた残り) */
  benchedCandidates(): Set<EntryId> {
    const byUser = groupBy(this.entries.values(), (e) => (e.candidate && e.status !== 'retired' ? e.userId : null));
    const benched = new Set<EntryId>();
    for (const [userId, list] of byUser) {
      for (const e of newestFirst(list).slice(Math.max(0, this.candidateLimit(userId)))) benched.add(e.id);
    }
    return benched;
  }

  /** この人の、やめていない控え (新しい順) */
  activeCandidatesOf(userId: string): Readonly<Entry>[] {
    return newestFirst([...this.entries.values()].filter((e) => e.userId === userId && e.candidate && e.status !== 'retired'));
  }

  /**
   * 試合を全部止める人を決める (強い警告が出て、管理者の許可を待っている人など)。
   * 止めている人は、組み込みの AI とも対戦しない (プログラムを動かさない)。順位表には残る (のせるかは、呼び出し側)
   */
  setStopped(predicate: (userId: string) => boolean): void {
    this.stopped = predicate;
  }

  /**
   * 人ごとに、対戦から外すまでの日数を、全体の設定 (activeWithinDays) より短くする (一般参加の人など)。
   * undefined なら、全体の設定のまま。全体の設定より長くはしない
   */
  setActiveDaysOf(f: (userId: string) => number | undefined): void {
    this.activeDaysOf = f;
  }

  /** 対戦から外すまでの日数を変える (管理者の設定。保存は呼び出し側) */
  setActiveWithinDays(days: number): void {
    if (!Number.isInteger(days) || days < 1) throw new Error('activeWithinDays は 1 以上の整数にしてください');
    this.config.activeWithinDays = days;
  }

  /** しばらくログインもエントリーもないので、お休み (対戦の対象から外れている) か。組み込みの AI は、いつも false */
  isResting(id: EntryId, now: number): boolean {
    const e = this.entries.get(id);
    return e !== undefined && !e.fixed && now - e.lastActiveAt > this.activeWindowDays(e) * DAY_MS;
  }

  private activeWindowDays(e: Entry): number {
    const own = this.activeDaysOf(e.userId);
    return own === undefined ? this.config.activeWithinDays : Math.min(own, this.config.activeWithinDays);
  }

  private isPoolMember(e: Entry, now: number, benched: ReadonlySet<EntryId>): boolean {
    if (e.status !== 'active') return false;
    if (e.fixed) return true;
    if (this.stopped(e.userId)) return false;
    if (benched.has(e.id)) return false;
    return now - e.lastActiveAt <= this.activeWindowDays(e) * DAY_MS;
  }

  private rollDay(now: number): void {
    const idx = dayIndex(now, this.config.tzOffsetMinutes);
    if (this.daily.day !== idx) this.daily = { day: idx, total: 0, busyMs: 0, perEntry: {}, perPair: {} };
  }

  /** 実行環境の稼働時間の予算 (トークン) を、経過時間ぶん増やす */
  private refill(now: number): void {
    const b = this.bucket;
    if (b.at === null) {
      b.tokens = this.config.burstSeconds;
      b.at = now;
      return;
    }
    if (now > b.at) {
      b.tokens = Math.min(this.config.burstSeconds, b.tokens + ((now - b.at) / 1000) * this.config.dutyCycle);
      b.at = now;
    }
  }

  /** レーティングが落ち着いたか (この人のための試合は、もう要らない) */
  isSettled(e: Readonly<Entry>, now: number): boolean {
    return e.games >= this.config.placementGames && this.rdNow(e, now) <= targetOf(this.pairing(), e);
  }

  /** 代表が、まだ試合を待っている人か (止めている人・お休みの人・対戦から外した人は、試合をしないので false) */
  isWaiting(userId: string, now: number): boolean {
    const e = this.latestRepresentative(userId);
    return e !== undefined && this.isPoolMember(e as Entry, now, new Set()) && this.need(e, now) > 0;
  }

  /**
   * 試合の順番を優先にする / やめる (管理者の操作)。優先にできるのは、代表が試合を待っている人だけ。変わった人数を返す。
   * 変わるのは順番だけで、1日の上限・相手の選び方・レーティングの計算は変えない。控えの試合には効かない
   */
  setPriority(userIds: Iterable<string>, on: boolean, now: number): number {
    const before = this.priority.size;
    for (const id of userIds) {
      if (!on) this.priority.delete(id);
      else if (this.isWaiting(id, now)) this.priority.add(id);
    }
    return Math.abs(this.priority.size - before);
  }

  /** いま優先にしている人か */
  isPriority(userId: string): boolean {
    return this.priority.has(userId);
  }

  /** いま優先にしている人の数 */
  priorityCount(): number {
    return this.priority.size;
  }

  /** 順位が落ち着いた人・代表がなくなった人の優先を外す (止めている・お休みの人は、戻ったときのために残す) */
  private dropFinishedPriority(now: number): void {
    for (const id of this.priority) {
      const e = this.latestRepresentative(id);
      if (!e || e.status !== 'active' || this.need(e, now) <= 0) this.priority.delete(id);
    }
  }

  /** 順位がつくか (配置試合に達したか、前の版の順位を引き継いだか) */
  private hasRank(e: Readonly<Entry>): boolean {
    return e.games >= this.config.placementGames || e.keepsRank === true;
  }

  /** 順位の状態 (マイページに見せる) */
  progressOf(id: EntryId, now: number): EntryProgress | undefined {
    const e = this.entries.get(id);
    if (!e) return undefined;
    const gamesLeft = Math.max(0, this.config.placementGames - e.games);
    if (gamesLeft > 0) return { state: e.keepsRank ? 'fresh' : 'placement', gamesLeft };
    return { state: this.isSettled(e, now) ? 'settled' : 'moving', gamesLeft: 0 };
  }

  private idle(reason: IdleReason, retryAfterMs: number): PlanResult {
    return { kind: 'idle', reason, retryAfterMs: Math.max(1000, Math.ceil(retryAfterMs)) };
  }

  /** 組み合わせを選ぶときに見る状態 (pairing.ts に渡す) */
  private pairing(): PairingInput {
    return { config: this.config, daily: this.daily, lastOpponent: this.lastOpponent, priority: this.priority, isAnchorsOnly: (e) => this.isAnchorsOnly(e), rng: this.rng };
  }

  private rdNow(e: Readonly<Entry>, now: number): number {
    return rdNow(this.pairing(), e, now);
  }

  private need(e: Readonly<Entry>, now: number): number {
    return need(this.pairing(), e, now);
  }

  // ---------------------------------------------------------------- 次の対戦を決める

  /**
   * 次に実行するペアを決める。いまは実行すべきでないときは idle を返す (理由と、次に聞く目安の時間つき)。
   * 状態は変えない (予算の時間経過ぶんの補充を除く)。
   */
  plan(now: number): PlanResult {
    this.rollDay(now);
    if (now < this.infra.until) return this.idle('backoff', this.infra.until - now);

    const benched = this.benchedCandidates();
    const pool = [...this.entries.values()].filter((e) => this.isPoolMember(e, now, benched));
    if (pool.length < 2) return this.idle('no-entries', 60_000);

    const untilTomorrow = dayStartMs(this.daily.day + 1, this.config.tzOffsetMinutes) - now;
    if (this.daily.total + 2 > this.config.maxGamesPerDay) return this.idle('daily-cap', untilTomorrow);

    // 順位表の試合を先に。控えの試合は、順位表の試合がないときだけ
    const best = bestPair(this.pairing(), pool, now, 'ranking') ?? bestPair(this.pairing(), pool, now, 'candidates');
    // 1日の上限で組めないだけなら、「今日の分は終わり」。だれにも試合が要らなければ、「終わり」
    if (!best) return this.wantsMore(pool, now) ? this.idle('daily-cap', untilTomorrow) : this.idle('satisfied', 60_000);

    const estimated = (best.a.avgGameSeconds ?? this.avgGameSeconds) + (best.b.avgGameSeconds ?? this.avgGameSeconds);
    this.refill(now);
    const required = Math.min(estimated, this.config.burstSeconds);
    if (this.bucket.tokens < required) {
      return this.idle('budget', ((required - this.bucket.tokens) / this.config.dutyCycle) * 1000);
    }

    const pairNo = this.nextPairNo;
    const plan: PairPlan = {
      pairId: `p${pairNo}`,
      a: best.a.id,
      b: best.b.id,
      seed: Math.imul(pairNo ^ this.config.seedBase, 2654435761) >>> 0,
      estimatedSeconds: estimated,
    };
    return { kind: 'pair', plan };
  }

  /** 1日の上限がなければ、まだ試合をしたい組み合わせがあるか */
  private wantsMore(pool: readonly Entry[], now: number): boolean {
    return bestPair(this.pairing(), pool, now, 'ranking', true) !== null || bestPair(this.pairing(), pool, now, 'candidates', true) !== null;
  }

  /**
   * 残りの試合の状態 (常設の PC のアプリ・管理アプリ・通知に見せる)。状態は変えない。
   * 不具合のあとの待ち時間 (backoff) と一時停止は、ここでは見ない
   */
  workStatus(now: number): WorkStatus {
    this.rollDay(now);
    const benched = this.benchedCandidates();
    const pool = [...this.entries.values()].filter((e) => this.isPoolMember(e, now, benched));
    const hasAnchor = pool.some((e) => e.fixed);
    // いつか試合ができる相手がいる人だけを数える (相手がいない人を数えると、いつまでも「待っている」ままになる)
    const hasOpponent = (e: Entry): boolean => (this.isAnchorsOnly(e) ? hasAnchor : pool.some((o) => o.userId !== e.userId && !this.isAnchorsOnly(o)));
    const waiting = pool.filter((e) => !e.fixed && this.need(e, now) > 0 && hasOpponent(e));
    const ranked = waiting.filter((e) => !e.candidate);
    const dayFull = this.daily.total + 2 > this.config.maxGamesPerDay;
    const state: WorkStatus['state'] =
      !dayFull && bestPair(this.pairing(), pool, now, 'ranking') ? 'ranking' : !dayFull && bestPair(this.pairing(), pool, now, 'candidates') ? 'candidates' : this.wantsMore(pool, now) ? 'capped' : 'done';
    return {
      state,
      waiting: ranked.length,
      candidates: waiting.length - ranked.length,
      longestWaitMs: ranked.length === 0 ? null : Math.max(0, now - Math.min(...ranked.map((e) => e.ratedAt))),
    };
  }

  // ---------------------------------------------------------------- 結果を反映する

  /**
   * plan の2試合の結果を反映する。games[0] は a が先手、games[1] は b が先手。
   * 実行環境の不具合などで試合ができなかったときは、これではなく recordInfraError を呼ぶ (レーティングは動かさない)。
   */
  applyPairResult(plan: PairPlan, games: [GameOutcome, GameOutcome], now: number): PairRecord {
    const a = this.entries.get(plan.a);
    const b = this.entries.get(plan.b);
    if (!a || !b) throw new Error('plan の参加者が見つかりません');
    const [g1, g2] = games;
    if (g1.cool !== a.id || g1.hot !== b.id || g2.cool !== b.id || g2.hot !== a.id) {
      throw new Error('games の先手・後手が plan と合いません (games[0] は a が先手、games[1] は b が先手)');
    }
    this.rollDay(now);

    const scoreOf = (g: GameOutcome, id: EntryId): number => {
      if (g.winner === 'draw') return 0.5;
      const winnerId = g.winner === 'cool' ? g.cool : g.hot;
      return winnerId === id ? 1 : 0;
    };
    const sA1 = scoreOf(g1, a.id);
    const sA2 = scoreOf(g2, a.id);

    const rdA = this.rdNow(a, now);
    const rdB = this.rdNow(b, now);
    const before = { a: { rating: a.rating, rd: rdA }, b: { rating: b.rating, rd: rdB } };

    // 組み込みの AI も、参加者と同じように更新する (どちらも、試合の前の値を相手の値として使う)。
    // ただし、控えの試合では、控えの側だけを更新する (控えの試合が、代表たちのレーティングの物差しの AI を動かさないように)
    const trial = a.candidate === true || b.candidate === true;
    // 落ち着いたプログラムは、新しいプログラムを測る物差しになる。その試合では動かさない (何もしていない人の順位を、動かし続けないため)。
    // 両方とも落ち着いていない (か、両方とも落ち着いている) ときは、両方を動かす
    const settledA = this.isSettled(a, now);
    const settledB = this.isSettled(b, now);
    if ((!trial || a.candidate) && !(settledA && !settledB)) {
      const results: GameResult[] = [
        { rj: before.b.rating, rdj: rdB, s: sA1 },
        { rj: before.b.rating, rdj: rdB, s: sA2 },
      ];
      const u = updateRating(a.rating, rdA, results, this.config.rdMin);
      a.rating = u.rating;
      a.rd = u.rd;
      a.ratedAt = now;
    }
    if ((!trial || b.candidate) && !(settledB && !settledA)) {
      const results: GameResult[] = [
        { rj: before.a.rating, rdj: rdA, s: 1 - sA1 },
        { rj: before.a.rating, rdj: rdA, s: 1 - sA2 },
      ];
      const u = updateRating(b.rating, rdB, results, this.config.rdMin);
      b.rating = u.rating;
      b.rd = u.rd;
      b.ratedAt = now;
    }

    const seconds = (g1.durationMs + g2.durationMs) / 1000;
    // 控えの試合の、相手の AI は、成績・1日の試合数も数えない (AI の1日の上限を、控えが使い切らないように)
    for (const e of [a, b]) {
      if (trial && !e.candidate) continue;
      this.tally(e, g1);
      this.tally(e, g2);
      e.avgGameSeconds = e.avgGameSeconds === null ? seconds / 2 : e.avgGameSeconds * 0.8 + (seconds / 2) * 0.2;
      const d = this.daily.perEntry[e.id] ?? { games: 0, seconds: 0 };
      d.games += 2;
      d.seconds += seconds;
      this.daily.perEntry[e.id] = d;
      this.trackFailures(e, [g1, g2]);
    }
    this.avgGameSeconds = this.avgGameSeconds * 0.9 + (seconds / 2) * 0.1;
    this.daily.total += 2;
    this.daily.busyMs += g1.durationMs + g2.durationMs;
    if (trial) {
      const cand = a.candidate ? a : b;
      this.daily.candidates = (this.daily.candidates ?? 0) + 2;
      const byUser = (this.daily.candidatesByUser ??= {});
      byUser[cand.userId] = (byUser[cand.userId] ?? 0) + 2;
    } else if (this.isReviewOnly(a) || this.isReviewOnly(b)) this.daily.anchorsOnly = (this.daily.anchorsOnly ?? 0) + 2;
    const key = pairKey(a.id, b.id);
    this.daily.perPair[key] = (this.daily.perPair[key] ?? 0) + 1;
    this.lastOpponent.set(a.id, b.id);
    this.lastOpponent.set(b.id, a.id);

    this.refill(now);
    this.bucket.tokens -= seconds; // 実測の時間を引く。使いすぎたら負になり、次の対戦が遅れる
    this.infra = { failures: 0, until: 0 };
    this.dropFinishedPriority(now);

    const record: PairRecord = {
      id: plan.pairId,
      at: now,
      a: a.id,
      b: b.id,
      seed: plan.seed,
      games,
      scoreA: sA1 + sA2,
      before,
      after: { a: { rating: a.rating, rd: a.rd }, b: { rating: b.rating, rd: b.rd } },
    };
    this.pairs.push(record);
    this.nextPairNo += 1;
    const cutoff = now - this.config.retentionDays * DAY_MS;
    if (this.pairs.length > 0 && this.pairs[0]!.at < cutoff) this.pairs = this.pairs.filter((p) => p.at >= cutoff);
    return record;
  }

  private tally(e: Entry, g: GameOutcome): void {
    if (g.cool !== e.id && g.hot !== e.id) return;
    e.games += 1;
    if (g.winner === 'draw') e.draws += 1;
    else if ((g.winner === 'cool' ? g.cool : g.hot) === e.id) e.wins += 1;
    else e.losses += 1;
  }

  /** 時間切れ・異常終了・反則で負け続けるプログラムは、対戦から外す (実行環境の無駄遣いを止める) */
  private trackFailures(e: Entry, games: GameOutcome[]): void {
    if (e.fixed) return;
    for (const g of games) {
      const loserId = g.winner === 'draw' ? null : g.winner === 'cool' ? g.hot : g.cool;
      if (loserId === e.id && FAULT_REASONS.has(g.reason)) e.consecutiveFailures += 1;
      else e.consecutiveFailures = 0;
    }
    if (e.consecutiveFailures >= this.config.suspendAfterFailures && e.status === 'active') {
      e.status = 'suspended';
      e.suspendedReason = `時間切れ・異常終了・反則で ${e.consecutiveFailures} 試合連続して負けたため`;
    }
  }

  /**
   * 実行環境の不具合 (docker が動かない等) で、ペアを実行できなかったとき。レーティングは動かさず、
   * 待ち時間を指数的に伸ばして、すぐに再試行して負荷をかけ続けないようにする。待つ時間 (ms) を返す。
   */
  recordInfraError(now: number): number {
    this.infra.failures += 1;
    const delay = Math.min(this.config.backoffMaxMs, this.config.backoffBaseMs * 2 ** (this.infra.failures - 1));
    this.infra.until = now + delay;
    return delay;
  }

  // ---------------------------------------------------------------- ランキング

  /**
   * 通算の順位表。配置試合 (placementGames) に達した人を、rating − 2 × RD で並べる。足りない人は provisional (暫定) に入れる。
   * プログラムを入れ替えた人は、前の版で順位がついていれば、配置試合を待たずに残す (fresh の印をつける)。
   * 勝率で並べないのは、実力の近い相手を当てる仕組みでは、誰の勝率も 50% に近づいて、順位の意味がなくなるため。
   */
  ranking(now: number): RankingResult {
    const rows: { row: Omit<RankingRow, 'rank'>; eligible: boolean }[] = [];
    for (const e of this.entries.values()) {
      // 控えは、順位表にのせない (代表のレーティングとは別の、AI とだけ戦った値なので)
      if (e.fixed || e.candidate || e.status !== 'active' || (e.games === 0 && !e.keepsRank)) continue;
      const rd = this.rdNow(e, now);
      rows.push({
        row: { id: e.id, userId: e.userId, name: e.name, rating: e.rating, rd, score: e.rating - 2 * rd, games: e.games, wins: e.wins, draws: e.draws, losses: e.losses, ...(e.keepsRank && e.games < this.config.placementGames ? { fresh: true as const } : {}) },
        eligible: this.hasRank(e),
      });
    }
    const byScore = (x: { row: { score: number } }, y: { row: { score: number } }): number => y.row.score - x.row.score;
    const ranked = rows
      .filter((r) => r.eligible)
      .sort(byScore)
      .map((r, i) => ({ rank: i + 1, ...r.row }));
    const provisional = rows
      .filter((r) => !r.eligible)
      .sort(byScore)
      .map((r) => ({ rank: 0, ...r.row }));
    const anchors = [...this.entries.values()]
      .filter((e) => e.fixed && e.status === 'active')
      .map((e): RankingRow => ({ rank: 0, id: e.id, userId: e.userId, name: e.name, rating: e.rating, rd: e.rd, score: e.rating - 2 * e.rd, games: e.games, wins: e.wins, draws: e.draws, losses: e.losses }))
      .sort((x, y) => y.score - x.score);
    return { ranked, provisional, anchors };
  }

  // ---------------------------------------------------------------- 状態

  loadStatus(now: number): LoadStatus {
    this.rollDay(now);
    this.refill(now);
    const elapsed = Math.max(1, (now - dayStartMs(this.daily.day, this.config.tzOffsetMinutes)) / 1000);
    const busy = this.daily.busyMs / 1000;
    return {
      gamesToday: this.daily.total,
      busySecondsToday: busy,
      dutyToday: busy / elapsed,
      tokensSeconds: this.bucket.tokens,
      activeEntries: [...this.entries.values()].filter((e) => !e.fixed && !e.candidate && this.isPoolMember(e, now, new Set())).length,
      avgGameSeconds: this.avgGameSeconds,
    };
  }

  toJSON(): LeagueSnapshot {
    return {
      entries: [...this.entries.values()],
      pairs: this.pairs,
      nextPairNo: this.nextPairNo,
      bucket: { ...this.bucket },
      daily: this.daily,
      lastOpponent: Object.fromEntries(this.lastOpponent),
      infra: { ...this.infra },
      avgGameSeconds: this.avgGameSeconds,
      ...(this.priority.size > 0 ? { priority: [...this.priority] } : {}),
    };
  }

  static fromJSON(snapshot: LeagueSnapshot, config: Partial<LeagueConfig> = {}, rng: () => number = Math.random): League {
    const league = new League(config, rng);
    for (const e of snapshot.entries) league.entries.set(e.id, { ...e });
    league.pairs = snapshot.pairs.slice();
    league.nextPairNo = snapshot.nextPairNo;
    league.bucket = { ...snapshot.bucket };
    league.daily = { ...snapshot.daily };
    league.lastOpponent = new Map(Object.entries(snapshot.lastOpponent));
    league.infra = { ...snapshot.infra };
    league.avgGameSeconds = snapshot.avgGameSeconds;
    league.priority = new Set(snapshot.priority ?? []);
    return league;
  }
}

export { DEFAULT_CONFIG };
