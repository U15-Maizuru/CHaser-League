import type { Me } from '../api';
import { t, tf } from '../i18n';

/** 「〇〇 でログイン中」。見出しの右に出す (どの画面でも、ログインしていることが見える。共用のパソコンで、前の人のままにしないため) */
export function LoginBadge({ me }: { me: Me }) {
  return (
    <p className="league-who" role="status">
      <span aria-hidden="true">👤</span> {tf('{name} でログイン中', { name: me.nickname })}
      {me.provisional ? <span className="login-badge__sub"> {t('(ニックネームは、まだ決まっていません)')}</span> : null}
    </p>
  );
}
