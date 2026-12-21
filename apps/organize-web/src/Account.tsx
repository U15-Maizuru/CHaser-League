// ほかの端末で入るための一時コード・パスキー (消す)・スマホへの通知。
// パスキーは端末ごとに作る (その端末で、一時コードから)。ここでは足さない。

import { useState, type ReactNode } from 'react';
import { api, withStepUp, type OrganizerMeView } from './api';
import { jstDate } from './logic';
import { disablePush, enablePush, pushSupport } from './push';
import { Confirm, ErrorBox, useAction } from './ui';

/** 時刻 (日本時間の 時:分) */
function jstTime(ms: number): string {
  return new Date(ms).toLocaleTimeString('ja-JP', { timeZone: 'Asia/Tokyo', hour: '2-digit', minute: '2-digit' });
}

export function Account({ me, onChanged, onBack }: { me: OrganizerMeView; onChanged: () => Promise<void>; onBack: () => void }): ReactNode {
  const [removing, setRemoving] = useState<{ id: string; name: string } | null>(null);
  const [deviceCode, setDeviceCode] = useState<{ code: string; expiresAt: number } | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const { busy, error, run } = useAction();
  const support = pushSupport();
  return (
    <>
      <button type="button" className="btn link" onClick={onBack}>
        ← 講座の一覧
      </button>
      <h2 className="page-title">端末と通知</h2>
      <section className="card">
        <h2>ほかの端末で入る (一時コード)</h2>
        <p className="small">ほかの端末で主催者の画面を開いて「一時コードで入る」を押し、ここで出した一時コードを入れます。</p>
        <ul className="small">
          <li>
            <strong>自分の端末</strong> (家のパソコン・スマホなど): 「この端末にパスキーを作って入る」。次からは、その端末だけで入れます。
          </li>
          <li>
            <strong>会場などの共用の端末</strong>: 「パスキーを作らずに、この場だけ入る」。その端末には何も残りません。
          </li>
        </ul>
        {deviceCode && deviceCode.expiresAt > Date.now() ? (
          <div className="device-code">
            <p className="big mono">{deviceCode.code}</p>
            <p className="muted small">
              {jstTime(deviceCode.expiresAt)} まで (10 分)・1 回きり。新しく出すと、このコードは使えなくなります。ほかの人に見せないでください。
            </p>
          </div>
        ) : null}
        <button
          type="button"
          className="btn primary"
          disabled={busy}
          onClick={() =>
            void run(async () => {
              setMessage(null);
              setDeviceCode(await withStepUp(() => api.deviceCode()));
            })
          }
        >
          {deviceCode ? '一時コードを出し直す' : '一時コードを出す'}
        </button>
      </section>

      <section className="card">
        <h2>パスキー ({me.passkeys.length} / 5)</h2>
        <p className="muted small">この主催者で入れる端末です。なくした端末のパスキーは、ここで消してください。すべてなくしたときは、管理者に主催者コードの出し直しを依頼してください。</p>
        <ul className="list">
          {me.passkeys.map((p) => (
            <li key={p.id} className="item">
              <span className="grow">
                <span className="name">{p.name}</span>
                <span className="muted small">
                  {' '}
                  {p.kind && p.kind !== p.name ? `${p.kind} ・ ` : ''}作成 {jstDate(p.createdAt)} ・ 最後に使った日 {jstDate(p.lastUsedAt)}
                </span>
              </span>
              {me.passkeys.length > 1 ? (
                <button type="button" className="btn small" onClick={() => setRemoving({ id: p.id, name: p.name })}>
                  消す
                </button>
              ) : null}
            </li>
          ))}
        </ul>
        {me.passkeys.length >= 5 ? <p className="warn">パスキーは 5 つまでです。ほかの端末に作るときは、使っていないものを消してください。</p> : null}
      </section>

      <section className="card">
        <h2>スマホへの通知</h2>
        <p className="muted small">名前の申請 (1 時間に 1 回まで)・講座の承認・発行の上限に近づいたこと・資格の期限が近いこと を知らせます。通知には、名前は入りません (件数だけ)。</p>
        <p className="small">この主催者で通知を受け取る端末: {me.pushCount} 台</p>
        {support === 'ios-needs-install' ? <p className="warn">iPhone・iPad では、Safari の共有ボタンから「ホーム画面に追加」して、ホーム画面から開くと、通知を使えます。</p> : null}
        {support === 'unsupported' ? <p className="warn">このブラウザでは、通知を使えません。</p> : null}
        {support === 'ok' ? (
          <div className="row">
            <button type="button" className="btn primary" disabled={busy} onClick={() => void run(async () => (await enablePush(me.vapidPublicKey), setMessage('この端末で通知を受け取ります'), await onChanged()))}>
              この端末で通知をオンにする
            </button>
            <button type="button" className="btn" disabled={busy} onClick={() => void run(async () => (await disablePush(), setMessage('この端末の通知をオフにしました'), await onChanged()))}>
              オフにする
            </button>
          </div>
        ) : null}
      </section>
      {message ? <p className="ok">{message}</p> : null}
      <ErrorBox message={removing ? null : error} />
      {removing ? (
        <Confirm
          title={`「${removing.name}」のパスキーを消しますか`}
          message="消すと、その端末では、この主催者でログインできなくなります (なくした端末のときに)。"
          okLabel="消す"
          danger
          busy={busy}
          error={error}
          onClose={() => setRemoving(null)}
          onOk={() =>
            void run(async () => {
              await withStepUp(() => api.deletePasskey(removing.id));
              setRemoving(null);
              setMessage('パスキーを消しました');
              await onChanged();
            })
          }
        />
      ) : null}
    </>
  );
}
