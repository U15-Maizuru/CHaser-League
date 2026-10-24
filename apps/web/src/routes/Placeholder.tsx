export function Placeholder({ title, note }: { title: string; note?: string }) {
  return (
    <div className="page">
      <header className="page__head">
        <h1 className="page-title">{title}</h1>
      </header>
      <p className="card">{note ? `${note} — 準備中です。` : '準備中です。'}</p>
    </div>
  );
}
