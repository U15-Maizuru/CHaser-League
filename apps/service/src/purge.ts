// 失効した人の、完全な削除。HTTP には依存しない (app.ts が、定期的に呼ぶ)。
//
// 失効した人は、その時点で退役して、新しい試合には出ない。その人が出た試合の記録 (相手の記録でもある) は、期限 (retentionDays) で消える。
// その期限が過ぎてから、その人の台帳の項目・Entry・プログラム・設定・印を、まとめて消す。
// 記録が残っている間は、消さない (記録の中の相手の名前が、宙に浮かないように)。
//
// 通し番号は戻さない (台帳の nextSerial は、そのまま)。同じコードが、別の人に配られないように。

import { DAY_MS } from '@league/league';
import { userIdOf } from '@league/invite';
import type { LeagueService } from './core.js';
import type { ServerLedger } from './server-ledger.js';

/**
 * 失効してから、試合の記録の期限 + この日数が過ぎた人を、完全に消す。
 * 失効の直前に始まって、あとから結果が届いた試合の記録が、まだ残っているかもしれないので、1 日の余裕をみる
 */
export const PURGE_MARGIN_DAYS = 1;

/** 消した人の数を返す。台帳から消すのは、リーグ側を消せた人だけ (消せなかった人は、次の機会に、もう一度) */
export function purgeRevoked(ledger: ServerLedger, service: LeagueService, now: number): number {
  const wait = (service.league.config.retentionDays + PURGE_MARGIN_DAYS) * DAY_MS;
  let purged = 0;
  for (const e of ledger.revokedEntries()) {
    if (now - e.revokedAt! < wait) break; // 失効が古い順なので、ここから先は、まだ早い
    if (!service.purgeUser(userIdOf(e.serial))) continue;
    if (ledger.purge(e.serial)) purged += 1;
  }
  if (purged > 0) console.log(`[league] 失効してから ${service.league.config.retentionDays + PURGE_MARGIN_DAYS} 日たった ${purged} 人を、完全に消しました`);
  return purged;
}

/** 1 時間に 1 回の掃除 (app.ts): 失効した人の完全な削除 → 古い版の Entry の整理。どちらも、増え続けるデータを減らす */
export function tidyUp(ledger: ServerLedger, service: LeagueService, now: number): void {
  purgeRevoked(ledger, service, now);
  service.pruneOldVersions();
}
