// 管理の画面 (PC の管理アプリと、スマホの管理画面) に見せる、状況と設定の形。両方の API で同じものを返す。

import { needsAdminLook, type AdminStatus, type LeagueSettings } from '@league/invite';
import type { AgentState } from './agent-state.js';
import type { CodeAdmin } from './codes.js';
import type { LeagueService } from './core.js';
import type { JoinService } from './join.js';
import type { NameRequests } from './name-requests.js';
import type { TimedState } from './runtime-settings.js';
import type { ServerLedger } from './server-ledger.js';

/** 時間を決めて有効にしているものの期限 (ms)。環境変数で常時、または有効でなければ null */
function expiry(state: TimedState): number | null {
  return state.active && !state.always ? state.until : null;
}

export interface StatusDeps {
  service: LeagueService;
  join: JoinService;
  ledger: ServerLedger;
  codes: CodeAdmin;
  /** 保守プログラムからの報告 (メモリ) */
  agent: AgentState;
  /** 本人が出したニックネームの申請 (主催者にまかせているものは数えない) */
  nameRequests: NameRequests;
  /** 主催者が作って、承認を待っているグループの数 */
  pendingGroupCount: () => number;
  /** 最後に資格を取り上げた時刻 (スマホ・主催者) */
  accessRevokedAt: () => number | null;
}

/** サーバーの状況。管理アプリのホームと、確認待ちの件数・実行プログラムの定期確認に使う */
export function buildStatus({ service, join, ledger, codes, agent, nameRequests, pendingGroupCount, accessRevokedAt }: StatusDeps): AdminStatus {
  const st = service.status();
  return {
    now: st.now,
    diskBytes: st.diskBytes,
    // 管理者が見る必要のある人だけ (強い警告で止めた人・管理者が許可を取り消した人)。一般参加で入って、自動の許可を待っている人は数えない
    reviewCount: ledger.reviewEntries().filter((e) => needsAdminLook(e.review!.cause)).length,
    joinWaitingCount: ledger.reviewEntries().filter((e) => !needsAdminLook(e.review!.cause)).length,
    nameRequestCount: nameRequests.pendingCount(),
    pendingGroupCount: pendingGroupCount(),
    issuedCount: codes.issuedCount(),
    joinOpen: join.open,
    joinPausedUntil: join.pausedUntilNow(),
    runner: { lastSeenAt: st.runner?.at ?? null, runnerId: st.runner?.runnerId ?? null, busy: st.inFlight !== null },
    agent: { lastSeenAt: agent.lastSeenAt(), agentId: agent.agentId() },
    load: st.load,
    languages: st.languages,
    paused: st.paused,
    matches: st.matches,
    matchPc: st.matchPc,
    lastBackupAt: st.lastBackupAt,
    empty: codes.issuedCount() === 0 && service.league.allEntries().every((e) => e.fixed),
    expires: { publicRanking: expiry(service.publicRanking.state()), join: expiry(join.openState()) },
    accessRevokedAt: accessRevokedAt(),
  };
}

/** リーグの設定 (対戦から外すまでの日数・一時停止・お知らせ・ランキングの公開・参加の受付) */
export function buildLeagueSettings(service: LeagueService, join: JoinService): LeagueSettings {
  return {
    activeWithinDays: service.league.config.activeWithinDays,
    defaultActiveWithinDays: service.defaultActiveWithinDays,
    paused: service.operations.isPaused(),
    matchPc: service.operations.matchPc(),
    notice: service.operations.noticeNow(),
    contact: service.operations.contact(),
    anchors: service.anchors.state(),
    publicRanking: service.publicRanking.state(),
    join: join.openState(),
    joinPausedUntil: join.pausedUntilNow(),
  };
}
