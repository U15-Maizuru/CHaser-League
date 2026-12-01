// Web サービスの設定。すべて環境変数から読む (Render の Environment に設定する)。

import path from 'node:path';
import { ANCHORS, type AnchorBot } from '@league/anchors';
import { BOT_LANGUAGES, DEFAULT_THINK_BUDGET_MS, DEFAULT_TURN_MS, type BotLanguage } from '@league/driver';
import { DEFAULT_CONFIG, type LeagueConfig } from '@league/league';

export interface ServiceConfig {
  port: number;
  /** リーグのデータ (提出・レーティング・棋譜・台帳) の保存先。Render では永続ディスクの場所にする */
  dataDir: string;
  /** 招待コードの秘密鍵 (base64)。`pnpm --filter @league/invite invite secret` で作ったもの */
  inviteSecret: string;
  /** 実行プログラムの合言葉。なければ、実行プログラムの API を開かない */
  runnerToken: string | null;
  /** 管理 API (/api/admin) の合言葉。招待コードの一括発行・失効・一覧に使う。なければ管理 API を開かない */
  adminToken: string | null;
  /** 新しいグループと公開申請のグループに発行するコードの、既定の有効日数 */
  codeDays: number;
  /**
   * 公開申請 (見知らぬ人が、ニックネーム案を出して招待コードを申し込む) を受け付けるか。
   * off: 受け付けない (既定) / manual: 受け付けて、管理者が承認する
   */
  applyMode: 'off' | 'manual';
  /** 確認待ちの申請の上限。超えたら、承認が進むまで新しい申請を断る */
  applyMaxPending: number;
  /** 承認してから、受付キーでコードを見られる日数 */
  applyRevealDays: number;
  /**
   * 基準 Bot (組み込みの AI)。参加者の目盛りと、対戦相手になる。
   * 動かすのは Python なので、試合を動かすマシンに Python の Bot のイメージが要る (提出を受け付ける言語とは別)
   */
  anchors: readonly AnchorBot[];
  /** 基準 Bot を使うか (環境変数 LEAGUE_ANCHORS=off で、使わない) */
  anchorsEnabled: boolean;
  /** 提出を受け付ける言語 */
  languages: BotLanguage[];
  /** https のときだけ送るクッキーにする (本番) */
  secureCookies: boolean;
  /** ログインしたままでいられる日数 */
  sessionDays: number;
  /** 実行プログラムが試合を持っていられる時間。過ぎたら、実行プログラムが止まったとみなす */
  leaseMs: number;
  /** 1手の制限時間と、1試合の持ち時間 (driver の既定と同じ) */
  turnTimeoutMs: number;
  thinkBudgetMs: number;
  /** リーグの画面 (apps/league-web) のビルドの場所。Blockly CHaser の画面の場所は Blockly CHaser の設定 (WEB_DIST) */
  leagueWebDist: string;
  /** スマホの管理画面 (apps/manage-web) のビルドの場所 (/manage で配る) */
  manageWebDist: string;
  /** 通知 (Web Push) の配信元に渡す連絡先 (URL か mailto:)。個人を特定しない汎用の値が既定 */
  pushSubject: string;
  /** Blockly CHaser の Socket.io の CORS (通常は不要) */
  corsOrigin: string | undefined;
  league: Partial<LeagueConfig>;
}

export class ConfigError extends Error {}

function parseLanguages(text: string | undefined): BotLanguage[] {
  const list = (text ?? 'javascript').split(',').map((s) => s.trim()).filter(Boolean);
  for (const l of list) {
    if (!(BOT_LANGUAGES as readonly string[]).includes(l)) throw new ConfigError(`LEAGUE_LANGUAGES に知らない言語があります: ${l}`);
  }
  if (list.length === 0) throw new ConfigError('LEAGUE_LANGUAGES が空です');
  return [...new Set(list)] as BotLanguage[];
}

export function loadConfig(env: NodeJS.ProcessEnv = process.env): ServiceConfig {
  const inviteSecret = env.LEAGUE_INVITE_SECRET;
  if (!inviteSecret) throw new ConfigError('LEAGUE_INVITE_SECRET (招待コードの秘密鍵) を設定してください');
  if (Buffer.from(inviteSecret, 'base64').length < 32) throw new ConfigError('LEAGUE_INVITE_SECRET が短すぎます (32バイト以上の base64)');
  const runnerToken = env.LEAGUE_RUNNER_TOKEN || null;
  if (runnerToken !== null && runnerToken.length < 32) throw new ConfigError('LEAGUE_RUNNER_TOKEN は 32 文字以上にしてください');
  const adminToken = env.LEAGUE_ADMIN_TOKEN || null;
  if (adminToken !== null && adminToken.length < 32) throw new ConfigError('LEAGUE_ADMIN_TOKEN は 32 文字以上にしてください');
  const applyMode = env.LEAGUE_APPLY_MODE ?? 'off';
  if (applyMode !== 'off' && applyMode !== 'manual') throw new ConfigError('LEAGUE_APPLY_MODE は off か manual にしてください');
  if (applyMode !== 'off' && adminToken === null) {
    throw new ConfigError('公開申請を受け付けるには、承認に使う LEAGUE_ADMIN_TOKEN (32 文字以上) が必要です');
  }
  const positive = (name: string, fallback: number, max: number): number => {
    const v = env[name] === undefined ? fallback : Number(env[name]);
    if (!Number.isInteger(v) || v < 1 || v > max) throw new ConfigError(`${name} は 1〜${max} の整数にしてください`);
    return v;
  };
  return {
    port: Number(env.PORT ?? 3000),
    dataDir: path.resolve(env.LEAGUE_DATA_DIR ?? 'league-data'),
    inviteSecret,
    runnerToken,
    adminToken,
    codeDays: positive('LEAGUE_CODE_DAYS', 30, 3000),
    applyMode,
    applyMaxPending: positive('LEAGUE_APPLY_MAX_PENDING', 200, 10_000),
    applyRevealDays: positive('LEAGUE_APPLY_REVEAL_DAYS', 7, 365),
    anchors: ANCHORS,
    anchorsEnabled: env.LEAGUE_ANCHORS !== 'off',
    languages: parseLanguages(env.LEAGUE_LANGUAGES),
    secureCookies: env.NODE_ENV === 'production',
    sessionDays: 7,
    leaseMs: 20 * 60_000,
    turnTimeoutMs: DEFAULT_TURN_MS,
    thinkBudgetMs: DEFAULT_THINK_BUDGET_MS,
    leagueWebDist: env.LEAGUE_WEB_DIST ? path.resolve(env.LEAGUE_WEB_DIST) : path.resolve(import.meta.dirname, '../../league-web/dist'),
    manageWebDist: env.MANAGE_WEB_DIST ? path.resolve(env.MANAGE_WEB_DIST) : path.resolve(import.meta.dirname, '../../manage-web/dist'),
    pushSubject: env.LEAGUE_PUSH_SUBJECT || 'https://example.com',
    corsOrigin: env.CORS_ORIGIN,
    // 登録は残したまま、この日数 (ログインも提出もない) 過ぎたら対戦から外す。ログインか再提出で戻る
    league: { activeWithinDays: positive('LEAGUE_ACTIVE_DAYS', DEFAULT_CONFIG.activeWithinDays, 3650) },
  };
}
