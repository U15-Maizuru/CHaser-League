// 管理の画面 (PC の管理アプリと、スマホの管理画面) に見せる、状況と設定の形。両方の API で同じものを返す。

import type { AdminStatus, LeagueSettings } from '@league/invite';
import type { AgentState } from './agent-state.js';
import type { ApplyService } from './apply.js';
import type { CodeAdmin } from './codes.js';
import type { LeagueService } from './core.js';
import type { TimedState } from './runtime-settings.js';

/** 時間を決めて有効にしているものの期限 (ms)。環境変数で常時、または有効でなければ null */
function expiry(state: TimedState): number | null {
  return state.active && !state.always ? state.until : null;
}

export interface StatusDeps {
  service: LeagueService;
  apply: ApplyService;
  codes: CodeAdmin;
  /** 保守プログラムからの報告 (メモリ) */
  agent: AgentState;
}

/** サーバーの状況。管理アプリのホームと、確認待ちの件数・実行プログラムの定期確認に使う */
export function buildStatus({ service, apply, codes, agent }: StatusDeps): AdminStatus {
  const st = service.status();
  return {
    now: st.now,
    diskBytes: st.diskBytes,
    pendingCount: apply.pendingCount(),
    nameRequestCount: codes.nameRequestCount(),
    issuedCount: codes.issuedCount(),
    applyOpen: apply.open,
    runner: { lastSeenAt: st.runner?.at ?? null, runnerId: st.runner?.runnerId ?? null, busy: st.inFlight !== null },
    agent: { lastSeenAt: agent.lastSeenAt(), agentId: agent.agentId() },
    load: st.load,
    languages: st.languages,
    paused: st.paused,
    empty: codes.issuedCount() === 0 && apply.list('all').length === 0 && service.league.allEntries().every((e) => e.fixed),
    expires: { publicRanking: expiry(service.publicRanking.state()), apply: expiry(apply.openState()) },
  };
}

/** リーグの設定 (対戦から外すまでの日数・一時停止・お知らせ・ランキングの公開・公開申請の受付) */
export function buildLeagueSettings(service: LeagueService, apply: ApplyService): LeagueSettings {
  return {
    activeWithinDays: service.league.config.activeWithinDays,
    defaultActiveWithinDays: service.defaultActiveWithinDays,
    paused: service.operations.isPaused(),
    notice: service.operations.noticeNow(),
    anchors: service.anchorsState(),
    publicRanking: service.publicRanking.state(),
    apply: apply.openState(),
  };
}
