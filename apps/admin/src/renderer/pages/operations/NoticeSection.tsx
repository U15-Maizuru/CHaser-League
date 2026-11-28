import { useState } from 'react';
import { ActionMessages } from '../../components/ActionMessages';
import { Card } from '../../components/Card';
import { hoursLabel } from '../../components/TimedSwitch';
import { bridge, unwrap } from '../../bridge';
import { dateTime } from '../../format';
import { useAction } from '../../hooks';
import type { SectionProps } from './types';

const NOTICE_MAX = 200;
/** 出す時間の選択肢。'' は、期限なし (消すまで出す) */
const NOTICE_HOURS = [1, 6, 24, 72, 168, 720] as const;

/** お知らせ: リーグの画面の上に出す一言 (「メンテナンス中」「大会は 10 時から」など) */
export function NoticeSection({ settings, onChange }: SectionProps) {
  const { error, message, run } = useAction();
  const [text, setText] = useState(settings.notice?.text ?? '');
  const [hours, setHours] = useState('24');

  return (
    <>
      <ActionMessages error={error} message={message} />
      <Card title="お知らせ" description="リーグの画面の上に、帯で出します（ログインしていない人にも見えます）。文字として出すので、書式は使えません。">
        {/* 状態は、「公開と受付」と同じ形 (丸枠と期限)。本文は、下の入力欄にだけ出す (2 回出さない) */}
        <p>
          <span className={settings.notice ? 'status status--active' : 'status'}>{settings.notice ? '表示中' : 'なし'}</span>
          {settings.notice ? <span className="muted"> {settings.notice.until === null ? '期限なし' : `${dateTime(settings.notice.until)} まで`}</span> : null}
        </p>
        <textarea className="textarea input" rows={3} maxLength={NOTICE_MAX} value={text} onChange={(e) => setText(e.target.value)} placeholder="例: 今日の 15 時から、メンテナンスをします。" aria-label="お知らせの本文" />
        <p className="muted small">{[...text].length} / {NOTICE_MAX} 文字</p>
        <div className="inline">
          <label>
            出す時間{' '}
            <select className="input" value={hours} onChange={(e) => setHours(e.target.value)}>
              {NOTICE_HOURS.map((h) => (
                <option key={h} value={h}>
                  {hoursLabel(h)}
                </option>
              ))}
              <option value="">期限なし</option>
            </select>
          </label>
          <button
            type="button"
            className="btn btn--primary"
            disabled={text.trim() === ''}
            onClick={() =>
              void run(async () => {
                onChange(await unwrap(bridge.setNotice(text, hours === '' ? undefined : Number(hours))));
                return settings.notice ? 'お知らせを出し直しました' : 'お知らせを出しました';
              })
            }
          >
            {settings.notice ? '出し直す' : '出す'}
          </button>
          {settings.notice ? (
            <button
              type="button"
              className="btn btn--warn"
              onClick={() =>
                void run(async () => {
                  onChange(await unwrap(bridge.setNotice('')));
                  setText('');
                  return 'お知らせを消しました';
                })
              }
            >
              消す
            </button>
          ) : null}
        </div>
      </Card>
    </>
  );
}
