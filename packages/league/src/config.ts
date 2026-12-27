// 対戦スケジュールの設定。既定値は「数十〜百数十人、実行環境は1台 (Google Cloud e2-micro 程度)」を想定した控えめな値。

export interface LeagueConfig {
  // ---- 負荷 ----
  /**
   * 実行環境が試合で忙しい時間の割合の上限 (0〜1)。例: 0.2 = 時間の20%まで。既定は 1 (上限なし):
   * 試合は新しいプログラムのためだけにするので、終われば自然に止まる。PC を動かせる時間に、まとめて進められるほうがよい
   */
  dutyCycle: number;
  /** 使わなかった時間を貯めておける上限 (秒)。小さいほど、負荷が均一になる */
  burstSeconds: number;
  /** 1日の試合数の上限 (全体) */
  maxGamesPerDay: number;
  /** 1日に1人が出られる試合数の上限 */
  maxGamesPerPlayerPerDay: number;
  /** 1日に1人の試合で使える実行時間の上限 (秒)。遅いプログラムが実行環境を占有するのを防ぐ */
  maxSecondsPerPlayerPerDay: number;
  /** 組み込みの AI とだけ対戦する人 (管理者が確かめる前の人など。League.setAnchorsOnly) の試合の、1日の合計の上限 (全体) */
  maxAnchorsOnlyGamesPerDay: number;
  /** 組み込みの AI とだけ対戦する人が、1日に1人で出られる試合数の上限 (まだ信用していないプログラムを動かす回数を少なくする) */
  maxAnchorsOnlyGamesPerPlayerPerDay: number;
  /** 組み込みの AI とだけ対戦する人の試合の、選ばれやすさ (0〜1)。ほかの参加者の試合より後回しにする */
  anchorsOnlyPriority: number;
  /** 控え (Entry.candidate。組み込みの AI とだけ対戦して、順位表にはのらない) の試合の、1日の合計の上限 (全体) */
  maxCandidateGamesPerDay: number;
  /** 控え 1 つが、1日に出られる試合数の上限 */
  maxCandidateGamesPerEntryPerDay: number;
  /** 1人の控えを全部合わせて、1日に出られる試合数の上限 (控えを何本も出す人が、全体の上限を使い切らないように) */
  maxCandidateGamesPerUserPerDay: number;
  /** 同じ2人が1日に対戦できるペア数の上限 */
  maxPairsPerPairPerDay: number;
  /** 試合時間の見積もりの初期値 (秒)。実際の試合が増えると、実測の移動平均に置き換わる */
  initialGameSeconds: number;

  // ---- 対戦の選び方 ----
  /** この試合数に達するまでは「新人」として優先して対戦させる */
  placementGames: number;
  /**
   * この RD 以下になったら、レーティングは落ち着いたとみなす。落ち着いたプログラムのためには、もう試合をしない。
   * 新しいプログラムの相手はするが、その試合では、落ち着いた側のレーティングは動かさない
   */
  rdTarget: number;
  /** 順位表にのらないもの (控え・許可待ちの人) の、落ち着いたとみなす RD。だいたいの強さがわかればよいので、ゆるくする */
  trialRdTarget: number;
  /** 優先度の重み */
  weights: { placement: number; uncertainty: number };
  /** 管理者が優先にした人の、必要度にかける倍率 (League.setPriority)。10 で、最初の 10 試合はほぼ先に済み、ほかの人の試合もまったく止まりはしない (docs/league/scheduling.md) */
  priorityWeight: number;
  /** 相手の候補は、レーティングが近い順にこの人数まで見る (人数が多いときの計算量の上限) */
  neighborWindow: number;
  /** マップのシードを決める元の値 */
  seedBase: number;

  // ---- レーティング ----
  initialRating: number;
  initialRd: number;
  rdMin: number;
  /** 試合をしない1日あたりの、RD の増え方 (Glicko の c)。プログラムの強さは、入れ替えないかぎり変わらないので、既定は 0 (増やさない) */
  rdGrowthPerDay: number;
  /** 提出を更新したとき、前のレーティングを引き継いで、RD をこの値に戻す */
  newVersionRd: number;

  // ---- 異常 ----
  /** 時間切れ・異常終了・反則で、連続してこの試合数負けたら、対戦から外す */
  suspendAfterFailures: number;
  /** 実行環境のエラーが続いたときの待ち時間 (指数的に増える) */
  backoffBaseMs: number;
  backoffMaxMs: number;

  // ---- 集計 ----
  /** 日本時間 = 540 */
  tzOffsetMinutes: number;
  /** 対戦記録を残す日数 */
  retentionDays: number;
  /**
   * この日数、提出や接続がなければ、対戦の対象から外す (登録は残り、ログインや再提出で戻る)。
   * Web サービスでは、環境変数 LEAGUE_ACTIVE_DAYS で管理者が決める
   */
  activeWithinDays: number;
}

export const DEFAULT_CONFIG: LeagueConfig = {
  dutyCycle: 1,
  burstSeconds: 300,
  maxGamesPerDay: 1500,
  maxGamesPerPlayerPerDay: 40,
  maxSecondsPerPlayerPerDay: 900,
  maxPairsPerPairPerDay: 2,
  maxAnchorsOnlyGamesPerDay: 200,
  maxAnchorsOnlyGamesPerPlayerPerDay: 10,
  anchorsOnlyPriority: 0.3,
  maxCandidateGamesPerDay: 200,
  maxCandidateGamesPerEntryPerDay: 10,
  maxCandidateGamesPerUserPerDay: 20,
  initialGameSeconds: 10,

  placementGames: 10,
  rdTarget: 50,
  trialRdTarget: 80,
  weights: { placement: 1, uncertainty: 0.8 },
  priorityWeight: 10,
  neighborWindow: 24,
  seedBase: 20_260_101,

  initialRating: 1500,
  initialRd: 350,
  rdMin: 30,
  rdGrowthPerDay: 0,
  newVersionRd: 120,

  suspendAfterFailures: 6,
  backoffBaseMs: 60_000,
  backoffMaxMs: 1_800_000,

  tzOffsetMinutes: 540,
  retentionDays: 14,
  activeWithinDays: 30,
};

export function resolveConfig(partial: Partial<LeagueConfig> = {}): LeagueConfig {
  const merged: LeagueConfig = { ...DEFAULT_CONFIG, ...partial, weights: { ...DEFAULT_CONFIG.weights, ...partial.weights } };
  if (!(merged.dutyCycle > 0 && merged.dutyCycle <= 1)) throw new Error('dutyCycle は 0 より大きく 1 以下にしてください');
  if (!(merged.activeWithinDays >= 1)) throw new Error('activeWithinDays は 1 以上にしてください');
  if (merged.maxGamesPerPlayerPerDay < 2) throw new Error('maxGamesPerPlayerPerDay は 2 以上にしてください (1ペア = 2試合)');
  return merged;
}
