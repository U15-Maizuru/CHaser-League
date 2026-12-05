// 対戦のお休み (停止) の理由。リーグ (League) に残す理由は、管理アプリで見るためのもの。
// 参加者の画面には、べつの文を見せる: 自分で直せること (プログラムが止まる) は、何が起きたかを。
// 運営の人が決めたこと (手で外した) は、理由を言わず、いまどうなっているかだけ (本人に見せる文を決めていれば、それ)。

/** 管理者が対戦から外した参加者の、停止の理由 (戻すとき、この理由のものだけ戻す。保存された記録と合わせるので、変えない) */
export const EXCLUDED_REASON = '管理者が、対戦から外しました';
/** 実行プログラムが、提出を見つけられなかったとき */
export const MISSING_REASON = 'プログラムが見つかりません';
/** 時間切れ・異常終了・反則で、続けて負けたとき (packages/league の trackFailures が付ける理由の始まり) */
const FAILURES_PREFIX = '時間切れ・異常終了・反則で';

export const PARTICIPANT_TEXT = {
  failures: 'プログラムが何度も止まったり、時間内に動かなかったりしたので、対戦をお休みしています。直してエントリーし直すと、また対戦します',
  missing: 'プログラムが読めなかったので、対戦をお休みしています。エントリーし直すと、また対戦します',
  excluded: '運営の人が、対戦をお休みにしています',
  other: '対戦をお休みしています',
} as const;

/** 参加者に見せる、お休みの文。message: 運営の人が決めた、本人に見せる文 (手で外したときだけ使う) */
export function participantReason(reason: string, message: string | null): string {
  if (reason === EXCLUDED_REASON) return message ?? PARTICIPANT_TEXT.excluded;
  if (reason === MISSING_REASON) return PARTICIPANT_TEXT.missing;
  if (reason.startsWith(FAILURES_PREFIX)) return PARTICIPANT_TEXT.failures;
  return PARTICIPANT_TEXT.other;
}
