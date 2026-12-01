// 設定: このスマホの名前・通知・登録の解除。

import { useState, type ReactNode } from 'react';
import { api, type Me } from './api';
import { disablePush, enablePush, pushSupport } from './push';
import { Confirm, ErrorBox, useAction } from './ui';

export function Settings({ me, onChanged, onSignedOut }: { me: Me; onChanged: () => void; onSignedOut: () => void }): ReactNode {
  const support = pushSupport();
  const act = useAction();
  const [message, setMessage] = useState<string | null>(null);
  const [confirmLeave, setConfirmLeave] = useState(false);
  const leave = useAction();

  const toggle = async (): Promise<void> => {
    setMessage(null);
    const ok = await act.run(async () => {
      if (me.pushEnabled) await disablePush();
      else await enablePush(me.vapidPublicKey);
      return true;
    });
    if (ok) onChanged();
  };

  const test = async (): Promise<void> => {
    setMessage(null);
    const r = await act.run(() => api.pushTest());
    if (r) setMessage(r.ok ? 'テストの通知を送りました。まもなく届きます' : r.result === 'not-subscribed' ? '通知が登録されていません' : '送れませんでした。通知を、もう一度オンにしてみてください');
  };

  return (
    <>
      <section className="card">
        <h2>このスマホ</h2>
        <p style={{ margin: 0, fontWeight: 600 }}>{me.device.name}</p>
        <p className="muted small" style={{ marginBottom: 0 }}>
          名前の変更や、ほかのスマホの確認は、PC の管理アプリで行います。
        </p>
      </section>

      <section className="card">
        <h2>通知</h2>
        {support === 'ios-needs-install' ? (
          <p className="warn">iPhone では、先に「共有」→「ホーム画面に追加」で、このページをホーム画面に置き、そこから開き直してください。そのあとで、通知をオンにできます。</p>
        ) : support === 'unsupported' ? (
          <p className="warn">このブラウザでは、通知が使えません。</p>
        ) : null}
        <p style={{ margin: '0 0 4px' }}>
          <span className={`badge ${me.pushEnabled ? 'ok' : ''}`}>{me.pushEnabled ? 'オン' : 'オフ'}</span>
        </p>
        <p className="muted small" style={{ margin: '4px 0' }}>
          新しい申請・実行プログラムの停止と復帰・公開や受付の期限の 1 日前に、知らせます。通知には、ニックネームなどの個人の情報は入りません。
        </p>
        <ErrorBox message={act.error} />
        {message ? <p className="small">{message}</p> : null}
        <div className="row">
          <button type="button" className={`btn ${me.pushEnabled ? '' : 'primary'}`} onClick={() => void toggle()} disabled={act.busy || support !== 'ok'}>
            {me.pushEnabled ? '通知をオフにする' : '通知をオンにする'}
          </button>
          {me.pushEnabled ? (
            <button type="button" className="btn" onClick={() => void test()} disabled={act.busy}>
              テスト
            </button>
          ) : null}
        </div>
      </section>

      <section className="card">
        <h2>登録の解除</h2>
        <p className="muted small" style={{ marginTop: 0 }}>
          このスマホを使えなくします。機種変更や、手放すときに押してください。なくしたときは、PC の管理アプリから解除できます。
        </p>
        <div className="row">
          <button type="button" className="btn danger" onClick={() => setConfirmLeave(true)}>
            このスマホの登録を解除する
          </button>
        </div>
      </section>

      {confirmLeave ? (
        <Confirm
          title="登録を解除しますか"
          message="解除すると、このスマホでは、管理の操作ができなくなり、通知も届かなくなります。もう一度使うには、PC の管理アプリで、新しい登録コードを出す必要があります。"
          okLabel="解除する"
          danger
          busy={leave.busy}
          error={leave.error}
          onOk={() => void leave.run(async () => (await disablePush().catch(() => undefined), await api.logout())).then((r) => r !== undefined && onSignedOut())}
          onClose={() => {
            setConfirmLeave(false);
            leave.clear();
          }}
        />
      ) : null}
    </>
  );
}
