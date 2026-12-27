// ホームのカードと帯で共通に使う、PC の状態。

import type { AdminStatus } from '../../../shared/ipc';
import { elapsedText, pcState, type PcState } from '@league/invite/client';

/** 試合をする PC (実行プログラム) の状態 */
export const runnerState = (s: AdminStatus): PcState => pcState(s.runner.lastSeenAt, s.now, s.matchPc);
/** 常設の PC (保守プログラム) の状態 */
export const agentState = (s: AdminStatus): PcState => pcState(s.agent.lastSeenAt, s.now, s.matchPc);
/** 最後に通信した時刻 (「3 分前」)。通信がまだなければ空 */
export const sinceText = (at: number | null, now: number): string => (at === null ? '' : elapsedText(now - at));
