import { t, tf } from '../i18n';
export function Placeholder({ title, note }: { title: string; note?: string }) {
  return (
    <div className="page">
      <header className="page__head">
        <h1 className="page-title">{title}</h1>
      </header>
      <p className="card">{note ? tf('{note} — 準備中です。', { note }) : t("準備中です。")}</p>
    </div>
  );
}
