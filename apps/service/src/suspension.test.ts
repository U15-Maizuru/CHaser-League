// 参加者に見せる、お休みの文
import { describe, expect, it } from 'vitest';
import { EXCLUDED_REASON, MISSING_REASON, PARTICIPANT_TEXT, participantReason } from './suspension.js';

describe('participantReason', () => {
  it('自分で直せることは何が起きたかを、運営の人が決めたことは理由を言わずに見せる', () => {
    expect(participantReason('時間切れ・異常終了・反則で 6 試合連続して負けたため', null)).toBe(PARTICIPANT_TEXT.failures);
    expect(participantReason(MISSING_REASON, null)).toBe(PARTICIPANT_TEXT.missing);
    expect(participantReason(EXCLUDED_REASON, null)).toBe(PARTICIPANT_TEXT.excluded);
    expect(participantReason(EXCLUDED_REASON, '名前を変えたら戻すね')).toBe('名前を変えたら戻すね');
    // 手で外したときでなければ、本人に見せる文は使わない
    expect(participantReason(MISSING_REASON, '名前を変えたら戻すね')).toBe(PARTICIPANT_TEXT.missing);
    expect(participantReason('ほかの理由', null)).toBe(PARTICIPANT_TEXT.other);
  });
});
