export type EntryId = string;
export type EntryStatus = 'active' | 'suspended' | 'retired';
export type Winner = 'cool' | 'hot' | 'draw';

/** 提出 (参加者の1つのバージョン)。レーティングは、このバージョンごとに持つ */
export interface Entry {
  id: EntryId;
  userId: string;
  name: string;
  rating: number;
  rd: number;
  /** レーティングを最後に更新した時刻 (RD の増加を計算する基準) */
  ratedAt: number;
  /** 組み込みの Bot (AI) か。レーティングは、参加者と同じように試合で動く。違いは、名前の付け直し・停止・対戦から外れることがない点だけ */
  fixed: boolean;
  /**
   * 控えか。控えは、組み込みの AI とだけ対戦して、順位表にのらない (改良した版を、代表のレーティングに触れずに試す)。
   * 控えの試合では、相手の組み込みの AI のレーティング・成績は動かさない。ないときは代表 (前の版の保存には、ない)
   */
  candidate?: true;
  /** 前の版で順位がついていた人が、プログラムを入れ替えたもの。配置試合 (placementGames) を待たずに、順位表に残す */
  keepsRank?: true;
  /** 組み込みの AI だけ: いまのプログラムの印 (中身から作る値)。変わったら、測り直す。前の版の保存には、ない */
  program?: string;
  status: EntryStatus;
  suspendedReason?: string;
  createdAt: number;
  lastActiveAt: number;
  games: number;
  wins: number;
  draws: number;
  losses: number;
  /** 時間切れ・異常終了・反則で、連続して負けた試合数 */
  consecutiveFailures: number;
  /** 1試合の所要時間 (秒) の移動平均。負荷の見積もりに使う */
  avgGameSeconds: number | null;
}

/** 1試合の結果。cool が先手 */
export interface GameOutcome {
  cool: EntryId;
  hot: EntryId;
  winner: Winner;
  /** referee の reason (score / block / attack / trapped / violation / timeout / crash) */
  reason: string;
  durationMs: number;
}

export interface Rated {
  rating: number;
  rd: number;
}

/** 完了した1ペア (同じマップで先手後手を入れ替えた2試合) */
export interface PairRecord {
  id: string;
  at: number;
  a: EntryId;
  b: EntryId;
  seed: number;
  games: [GameOutcome, GameOutcome];
  /** a のスコアの合計 (0〜2) */
  scoreA: number;
  before: { a: Rated; b: Rated };
  after: { a: Rated; b: Rated };
}

/** 次に実行するペアの指示。games[0] は a が先手、games[1] は b が先手 */
export interface PairPlan {
  pairId: string;
  a: EntryId;
  b: EntryId;
  /** マップのシード。2試合とも同じマップを使う */
  seed: number;
  /** 見積もりの所要時間 (秒、2試合分) */
  estimatedSeconds: number;
}

/**
 * 順位の状態。placement: はじめてで、まだ順位がつかない / fresh: 入れ替えたばかり / moving: まだ動く / settled: 落ち着いた。
 * gamesLeft: 配置試合まで、あと何試合か (placement と fresh のときだけ、1 以上)
 */
export interface EntryProgress {
  state: 'placement' | 'fresh' | 'moving' | 'settled';
  gamesLeft: number;
}

export type IdleReason = 'no-entries' | 'satisfied' | 'budget' | 'daily-cap' | 'backoff';

export type PlanResult =
  | { kind: 'pair'; plan: PairPlan }
  /** いまは実行しない。retryAfterMs 後にもう一度聞く (satisfied / no-entries は、状況が変わるまで待ってよい) */
  | { kind: 'idle'; reason: IdleReason; retryAfterMs: number };

export interface RankingRow {
  rank: number;
  id: EntryId;
  userId: string;
  name: string;
  rating: number;
  rd: number;
  /** 順位を決める値: rating − 2 × rd。試合が少なく不確かな人が、運だけで上位に来にくくする */
  score: number;
  /** 通算の試合数と内訳 */
  games: number;
  wins: number;
  draws: number;
  losses: number;
  /** 入れ替えたばかりのプログラム (まだ配置試合に足りない)。順位は、前の版のレーティングを引き継いだもの */
  fresh?: true;
}

export interface RankingResult {
  /** 条件を満たした人の順位表 */
  ranked: RankingRow[];
  /** 試合数が足りない人 (暫定)。順位はつけない */
  provisional: RankingRow[];
  /** 組み込みの Bot (AI)。レーティングは試合で動く。順位はつけず、別枠で並べて見せる */
  anchors: RankingRow[];
}

/**
 * 残りの試合の状態。ranking: 順位表の試合がある / candidates: 残りは控えの試合だけ / capped: 残りはあるが、今日の上限に届いた / done: 必要な試合は終わった
 */
export interface WorkStatus {
  state: 'ranking' | 'candidates' | 'capped' | 'done';
  /** まだ順位が落ち着いていない人の数 (今日の上限に届いた人も含む) */
  waiting: number;
  /** まだ試合が要る控えの数 */
  candidates: number;
  /** 落ち着いていない人のうち、最後の試合 (なければエントリー) から、いちばん長くたった時間 (ms)。いなければ null */
  longestWaitMs: number | null;
}

export interface LoadStatus {
  gamesToday: number;
  /** 今日、試合に使った時間 (秒) */
  busySecondsToday: number;
  /** 今日の経過時間に対する、試合に使った時間の割合 */
  dutyToday: number;
  /** 使える持ち時間 (秒)。負なら、使いすぎで待っている */
  tokensSeconds: number;
  activeEntries: number;
  avgGameSeconds: number;
}
