import { useState, type FormEvent } from 'react';
import { ActionMessages } from '../../components/ActionMessages';
import { Card } from '../../components/Card';
import { bridge, unwrap } from '../../bridge';
import { useAction } from '../../hooks';
import type { SectionProps } from './types';

/**
 * 連絡先: リーグの「保護者・先生の方へ」のページに出す、運営者の名前と連絡先。
 * リポジトリには書かないので、ここで決めて、サーバー (settings.json) に置く。全部空にすると、ページから連絡先の欄ごと消える
 */
export function ContactSection({ settings, onChange }: SectionProps) {
  const { error, message, run } = useAction();
  const [operator, setOperator] = useState(settings.contact?.operator ?? '');
  const [email, setEmail] = useState(settings.contact?.email ?? '');
  const [formUrl, setFormUrl] = useState(settings.contact?.formUrl ?? '');
  const empty = operator.trim() === '' && email.trim() === '' && formUrl.trim() === '';

  const save = (e: FormEvent) => {
    e.preventDefault();
    void run(async () => {
      const next = await unwrap(bridge.setContact({ operator, email, formUrl }));
      onChange(next);
      // サーバーで整えた値 (前後の空白を落としたもの) に合わせる
      setOperator(next.contact?.operator ?? '');
      setEmail(next.contact?.email ?? '');
      setFormUrl(next.contact?.formUrl ?? '');
      return next.contact ? '連絡先を保存しました' : '連絡先を消しました';
    });
  };

  return (
    <>
      <ActionMessages error={error} message={message} />
      <Card
        title="連絡先"
        description="リーグの「保護者・先生の方へ」のページに出します（ログインしていない人にも見えます）。データを消してほしいときの窓口にもなります。子ども向けの「あそびかた」には出しません。"
      >
        <p>
          <span className={settings.contact ? 'status status--active' : 'status'}>{settings.contact ? '表示中' : 'なし'}</span>
        </p>
        <form onSubmit={save}>
          <label className="field">
            <span>運営者の名前</span>
            <input className="input" value={operator} onChange={(e) => setOperator(e.target.value)} maxLength={60} placeholder="例: 〇〇プログラミング教室" autoComplete="off" />
          </label>
          <label className="field">
            <span>メールアドレス</span>
            <input className="input" type="email" value={email} onChange={(e) => setEmail(e.target.value)} maxLength={254} spellCheck={false} autoComplete="off" />
          </label>
          <label className="field">
            <span>問い合わせフォームの URL</span>
            <input className="input" type="url" value={formUrl} onChange={(e) => setFormUrl(e.target.value)} maxLength={500} placeholder="https://" spellCheck={false} autoComplete="off" />
            <span className="muted small">https:// で始まるものだけ使えます。</span>
          </label>
          <p className="muted small">どれも省けます。メールアドレスとフォームは、両方出すこともできます。全部空にして保存すると、ページから連絡先の欄が消えます。</p>
          <button type="submit" className={empty ? 'btn btn--warn' : 'btn btn--primary'} disabled={empty && !settings.contact}>
            {empty ? '消す' : '保存する'}
          </button>
        </form>
      </Card>
    </>
  );
}
