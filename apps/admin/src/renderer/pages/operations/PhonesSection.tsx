import { useEffect, useState } from 'react';
import QRCode from 'qrcode';
import type { DeviceAuditEntry, DeviceView, PairCodeView } from '../../../shared/ipc';
import { ActionMessages } from '../../components/ActionMessages';
import { Banner, Card } from '../../components/Card';
import { useConfirm } from '../../components/ConfirmProvider';
import { bridge, unwrap } from '../../bridge';
import { dateTime } from '../../format';
import { useAction, useRemote } from '../../hooks';

/** スマホでできる操作の記録の、見出し */
const AUDIT_TEXT: Record<string, string> = {
  pause: '試合を一時停止',
  resume: '試合を再開',
  'notice-set': 'お知らせを出した',
  'notice-clear': 'お知らせを消した',
  'review-ok': '対戦を許可',
  'review-hold': '対戦の許可を取り消す',
  'name-approve': 'ニックネームの申請を承認',
  'name-reject': 'ニックネームの申請を却下',
  'name-approve-all': 'ニックネームの申請をまとめて承認',
  'participant-exclude': '参加者を対戦から外した',
  'participant-restore': '参加者を対戦に戻した',
};

/** 登録コードの QR と、残り時間 */
function PairCode({ pair, onExpired }: { pair: PairCodeView; onExpired: () => void }) {
  const [qr, setQr] = useState<string | null>(null);
  const [left, setLeft] = useState(() => Math.max(0, pair.expiresAt - Date.now()));

  useEffect(() => {
    let alive = true;
    void QRCode.toDataURL(pair.url, { margin: 1, width: 240, errorCorrectionLevel: 'M' }).then((url) => alive && setQr(url));
    return () => {
      alive = false;
    };
  }, [pair.url]);

  useEffect(() => {
    const timer = setInterval(() => {
      const ms = Math.max(0, pair.expiresAt - Date.now());
      setLeft(ms);
      if (ms === 0) onExpired();
    }, 1000);
    return () => clearInterval(timer);
  }, [pair.expiresAt, onExpired]);

  const min = Math.floor(left / 60_000);
  const sec = Math.floor((left % 60_000) / 1000);
  return (
    <div className="phone-pair">
      {qr ? <img src={qr} width={240} height={240} alt="スマホで読み取る登録用の QR コード" /> : <p className="muted">QR を作っています…</p>}
      <p>
        スマホのカメラで読み取って、開いたページで「登録する」を押してください。
        <br />
        <strong>
          あと {min}:{String(sec).padStart(2, '0')}
        </strong>
        で切れます。1 回しか使えません。
      </p>
      <p className="muted small">QR を人に見せたり、画面を共有したりしないでください (読み取った人が、登録できてしまいます)。</p>
    </div>
  );
}

function deviceName(devices: DeviceView[], audit: DeviceAuditEntry): string {
  return devices.find((d) => d.id === audit.device)?.name ?? audit.name;
}

/** スマホ: 管理に使うスマホの登録 (QR)・一覧・解除と、スマホからの操作の記録 */
export function PhonesSection() {
  const { value, setValue, error: loadError, reload } = useRemote(() => bridge.devices(), [], 30_000);
  const { error, message, run } = useAction();
  const confirm = useConfirm();
  const [pair, setPair] = useState<PairCodeView | null>(null);

  const devices = value?.devices ?? [];
  const full = value !== null && devices.length >= value.max;

  return (
    <>
      <ActionMessages error={error ?? loadError} message={message} />
      <Card title="スマホで管理する" description="登録したスマホで、申請の承認・状況の確認・試合の一時停止・参加者の対応・ランキングの確認ができ、新しい申請などの通知も届きます。管理の合言葉は、スマホには送りません。">
        {pair ? (
          <>
            <PairCode
              pair={pair}
              onExpired={() => {
                setPair(null);
              }}
            />
            <div className="inline">
              <button type="button" className="btn" onClick={() => setPair(null)}>
                閉じる
              </button>
            </div>
          </>
        ) : (
          <div className="inline">
            <button
              type="button"
              className="btn btn--primary"
              disabled={full}
              onClick={() =>
                void run(async () => {
                  setPair(await unwrap(bridge.pairCode()));
                })
              }
            >
              登録コードを出す
            </button>
            {full ? <span className="muted">登録できるのは {value?.max} 台までです。使っていないスマホを解除してください</span> : null}
          </div>
        )}
        <p className="muted small">スマホに、リーグの管理用ページ (/manage) を開く QR が出ます。通知を使うときは、スマホの設定で通知を許可してください。iPhone は、ホーム画面に追加してから使います。</p>
      </Card>

      <Card title={`登録したスマホ (${devices.length}${value ? ` / ${value.max}` : ''} 台)`}>
        {devices.some((d) => d.held) ? (
          <Banner tone="warn">
            サーバーのデータを古いバックアップから戻したので、戻したスマホを停止しています。バックアップのあとで解除したスマホ (なくしたスマホ) が混ざっていないか確かめて、残してよいものは「再開」、そうでないものは「解除」してください。
          </Banner>
        ) : null}
        {value === null ? (
          <p className="muted">読み込み中…</p>
        ) : devices.length === 0 ? (
          <p className="muted">登録したスマホはありません</p>
        ) : (
          <div className="table-wrap">
            <table className="table">
              <thead>
                <tr>
                  <th>名前</th>
                  <th>登録した日</th>
                  <th>最後に使った</th>
                  <th>通知</th>
                  <th />
                </tr>
              </thead>
              <tbody>
                {devices.map((d) => (
                  <tr key={d.id}>
                    <td>
                      {d.name}
                      {d.held ? (
                        <span className="warn" title="バックアップから戻したので停止しています。残してよいスマホなら再開、なくしたスマホなら解除してください">
                          <br />
                          停止中 (データを戻したため)
                        </span>
                      ) : null}
                    </td>
                    <td>{dateTime(d.createdAt)}</td>
                    <td>{dateTime(d.lastSeenAt)}</td>
                    <td>{d.pushEnabled ? 'オン' : 'オフ'}</td>
                    <td className="inline">
                      {d.held ? (
                        <button
                          type="button"
                          className="btn"
                          onClick={() =>
                            void run(async () => {
                              const rest = await unwrap(bridge.resumeDevice(d.id));
                              setValue(value === null ? null : { ...value, devices: rest });
                              return `「${d.name}」を再開しました`;
                            })
                          }
                        >
                          再開
                        </button>
                      ) : null}
                      <button
                        type="button"
                        className="btn btn--warn"
                        onClick={() =>
                          void (async () => {
                            const ok = await confirm({
                              title: `「${d.name}」の登録を解除しますか`,
                              message: '解除すると、そのスマホは、すぐに使えなくなります (なくしたときや、手放すときに)。もう一度使うには、新しい登録コードが要ります。',
                              confirmLabel: '解除する',
                              level: 'warn',
                            });
                            if (!ok) return;
                            void run(async () => {
                              const rest = await unwrap(bridge.deleteDevice(d.id));
                              setValue(value === null ? null : { ...value, devices: rest });
                              void reload();
                              return `「${d.name}」の登録を解除しました`;
                            });
                          })()
                        }
                      >
                        解除
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>

      <Card title="スマホからの操作の記録" description="どのスマホが、いつ、何をしたか (新しい順に 50 件)。ニックネームや却下の理由は、記録に残りません。">
        {value === null ? null : value.audit.length === 0 ? (
          <p className="muted">操作の記録はありません</p>
        ) : (
          <div className="table-wrap">
            <table className="table">
              <thead>
                <tr>
                  <th>日時</th>
                  <th>スマホ</th>
                  <th>操作</th>
                </tr>
              </thead>
              <tbody>
                {value.audit.map((a, i) => (
                  <tr key={`${a.at}-${i}`}>
                    <td>{dateTime(a.at)}</td>
                    <td>{deviceName(devices, a)}</td>
                    <td>{AUDIT_TEXT[a.action] ?? a.action}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>
      <Banner tone="info">登録コードは、読み取ってすぐに使うものです。スマホをなくしたときは、ここで解除してください。</Banner>
    </>
  );
}
