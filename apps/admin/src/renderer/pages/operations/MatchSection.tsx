import { useState } from 'react';
import { ActionMessages } from '../../components/ActionMessages';
import { Card } from '../../components/Card';
import { bridge, unwrap } from '../../bridge';
import { useAction } from '../../hooks';
import type { SectionProps } from './types';
import { useConfirm } from '../../components/ConfirmProvider';

const MATCH_PC = [
  { value: 'always', label: 'いつも動かす' },
  { value: 'whenever', label: '動かせるときだけ' },
] as const;

/** 試合: 一時停止と再開・試合をする PC の動かし方・対戦から外すまでの日数 */
export function MatchSection({ settings, onChange }: SectionProps) {
  const confirm = useConfirm();
  const { error, message, run } = useAction();
  const [days, setDays] = useState(String(settings.activeWithinDays));

  return (
    <>
      <ActionMessages error={error} message={message} />
      <Card
        title="試合の一時停止"
        description="大会の最中やメンテナンスのときに、新しい試合を始めないようにします。進行中の試合は、最後まで続きます。"
      >
        <p>
          <span className={settings.paused ? 'status status--revoked' : 'status status--active'}>{settings.paused ? '一時停止中' : '試合を進めています'}</span>
        </p>
        <button
          type="button"
          className={settings.paused ? 'btn btn--primary' : 'btn btn--warn'}
          onClick={() =>
            void run(async () => {
              if (!settings.paused && !(await confirm({ title: '試合を一時停止しますか？', message: '新しい試合を始めないようにします (進行中の試合は、最後まで続きます)。あとで、再開できます。', confirmLabel: '一時停止する', level: 'warn' }))) return;
              onChange(await unwrap(bridge.setPaused(!settings.paused)));
              return settings.paused ? '試合を再開しました' : '試合を一時停止しました';
            })
          }
        >
          {settings.paused ? '再開する' : '一時停止する'}
        </button>
      </Card>

      {/* 前の版のサーバーは matchPc を返さない。そのときは、変えられないので出さない */}
      {settings.matchPc ? (
        <Card
          title="試合をする PC"
          description="「動かせるときだけ」にすると、PC を止めていても警告を出さず、代わりに、試合を待っている人がいることを 1 日 1 回まで知らせます。参加者の画面には、試合をまとめて行うことを出します。試合の進め方は、どちらも同じです。"
        >
          <div className="seg" role="radiogroup" aria-label="試合をする PC の動かし方">
            {MATCH_PC.map((o) => (
              <button
                key={o.value}
                type="button"
                role="radio"
                aria-checked={settings.matchPc === o.value}
                className={settings.matchPc === o.value ? 'seg__item seg__item--on' : 'seg__item'}
                onClick={() =>
                  void run(async () => {
                    if (settings.matchPc === o.value) return;
                    onChange(await unwrap(bridge.setMatchPc(o.value)));
                    return `「${o.label}」にしました`;
                  })
                }
              >
                {o.label}
              </button>
            ))}
          </div>
        </Card>
      ) : null}

      <Card
        title="対戦から外すまでの日数"
        description={`ログインもエントリーもない人を、この日数で対戦から外します。登録は消えず、ログインか再エントリーで戻ります。(環境変数 LEAGUE_ACTIVE_DAYS: ${settings.defaultActiveWithinDays} 日。ここの値が優先されます)`}
      >
        <div className="inline">
          <label>
            日数 <input className="input input--short" type="number" min={1} max={3650} value={days} onChange={(e) => setDays(e.target.value)} />
          </label>
          <button
            type="button"
            className="btn"
            disabled={days === String(settings.activeWithinDays)}
            onClick={() =>
              void run(async () => {
                const s = await unwrap(bridge.saveLeagueSettings(Number(days)));
                onChange(s);
                setDays(String(s.activeWithinDays));
                return '保存しました。すぐに反映されます';
              })
            }
          >
            保存
          </button>
        </div>
      </Card>
    </>
  );
}
