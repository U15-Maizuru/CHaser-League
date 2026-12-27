import { useState } from 'react';
import { Card } from './Card';
import { dateTime } from '../format';
import type { TimedState } from '../../shared/ipc';

/** 時間を決めて始める操作の、時間の選択肢 (時間)。長くしすぎない。720 は 30 日 (期限の 1 日前に、通知が出る) */
export const HOURS_CHOICES: readonly number[] = [1, 3, 6, 12, 24, 72, 168, 720];

export const hoursLabel = (h: number): string => (h >= 24 ? `${h / 24} 日` : `${h} 時間`);

/**
 * 「時間を決めて、有効にする」スイッチ。ランキングの公開と、一般参加の受付で使う。
 * つけっぱなしを防ぐため、期限なしでは有効にできない。始めるときは、確認を出す (confirm が false を返したら、始めない)。
 */
export function TimedSwitch(props: {
  title: string;
  description: string;
  state: TimedState;
  /** 時間の選択肢 (時間)。省略すると HOURS_CHOICES */
  choices?: readonly number[];
  /** 環境変数で常に有効なときの説明 (環境変数で常に有効にできないものは、省く) */
  alwaysText?: string;
  labels: { on: string; off: string; start: string; extend: string; stop: string };
  /** 始める・延ばす前の確認。false なら、始めない */
  confirm: (hours: number) => Promise<boolean> | boolean;
  /** 始める・延ばす (hours > 0)、止める (hours = 0)。失敗したら、例外 */
  onChange: (hours: number) => Promise<void>;
}) {
  const [hours, setHours] = useState('24');
  const [busy, setBusy] = useState(false);
  const { state, labels } = props;

  const run = async (h: number) => {
    if (h > 0 && !(await props.confirm(h))) return;
    setBusy(true);
    try {
      await props.onChange(h);
    } finally {
      setBusy(false);
    }
  };

  return (
    <Card title={props.title} description={props.description}>
      {state.always ? (
        <p className="notice">{props.alwaysText}</p>
      ) : (
        <div className="sum">
          <p>
            <span className={state.active ? 'status status--active' : 'status'}>{state.active ? labels.on : labels.off}</span>
            {state.active && state.until !== null ? <span className="muted"> {dateTime(state.until)} まで</span> : null}
          </p>
          <div className="inline">
            <label>
              時間{' '}
              <select className="input" value={hours} onChange={(e) => setHours(e.target.value)} disabled={busy}>
                {(props.choices ?? HOURS_CHOICES).map((h) => (
                  <option key={h} value={h}>
                    {hoursLabel(h)}
                  </option>
                ))}
              </select>
            </label>
            <button type="button" className="btn" disabled={busy} onClick={() => void run(Number(hours))}>
              {state.active ? labels.extend : labels.start}
            </button>
            {state.active ? (
              <button type="button" className="btn btn--warn" disabled={busy} onClick={() => void run(0)}>
                {labels.stop}
              </button>
            ) : null}
          </div>
        </div>
      )}
    </Card>
  );
}
