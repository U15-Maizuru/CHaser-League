import { ActionMessages } from '../components/ActionMessages';
import { Banner, Card } from '../components/Card';
import { bridge, unwrap } from '../bridge';
import { useAction, useLeagueSettings } from '../hooks';
import { useConfirm } from '../components/ConfirmProvider';

/** 組み込みの AI (組み込みの対戦相手): 使う・使わないの切り替えと、定義・成績 */
export function AnchorsPage() {
  const confirm = useConfirm();
  const { value: settings, setValue, error } = useLeagueSettings();
  const { error: actionError, message, run } = useAction();
  const a = settings?.anchors;

  return (
    <>
      {error ? <Banner tone="error">{error}</Banner> : null}
      <ActionMessages error={actionError} message={message} />
      {a ? (
        <>
          <Card
            title="組み込みの AI を使う"
            description={`対戦相手として使う AI です。ランキングには別枠で並び、参加者と同じく、試合でレーティングが動きます。参加者がいないときは、AI どうしで対戦します。使わなくしても、成績は残ります。(環境変数 LEAGUE_ANCHORS の既定: ${a.defaultEnabled ? '使う' : '使わない'})`}
          >
            <p>
              <span className={a.enabled ? 'status status--active' : 'status'}>{a.enabled ? '使っています' : '使っていません'}</span>
            </p>
            <button
              type="button"
              className={a.enabled ? 'btn btn--warn' : 'btn btn--primary'}
              onClick={() =>
                void run(async () => {
                  if (a.enabled && !(await confirm({ title: '組み込みの AI を使わなくしますか？', message: '参加者が少ないときは、試合ができなくなります。', confirmLabel: '使わない', level: 'warn' }))) return;
                  setValue(await unwrap(bridge.setAnchorsEnabled(!a.enabled)));
                  return a.enabled ? '組み込みの AI を使わないようにしました' : '組み込みの AI を使うようにしました';
                })
              }
            >
              {a.enabled ? '使わない' : '使う'}
            </button>
          </Card>

          <div className="table-wrap">
            <table className="table">
              <thead>
                <tr>
                  <th>段階</th>
                  <th>名前</th>
                  <th>戦い方</th>
                  <th>レーティング</th>
                  <th>試合</th>
                  <th>勝ち / 引き分け / 負け</th>
                </tr>
              </thead>
              <tbody>
                {a.list.map((x) => (
                  <tr key={x.id} className={a.enabled ? undefined : 'row--dim'}>
                    <td>Lv.{x.level}</td>
                    <td>{x.name}</td>
                    <td>
                      {x.style}
                      <div className="muted small">{x.summary}</div>
                    </td>
                    <td>
                      {x.rating}
                      <div className="muted small">最初 {x.initialRating}</div>
                    </td>
                    <td>{x.games}</td>
                    <td>
                      {x.wins} / {x.draws} / {x.losses}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </>
      ) : null}
    </>
  );
}
