export function Placeholder({ title, note }: { title: string; note?: string }) {
  return (
    <>
      <h1 className="page-title">{title}</h1>
      <p className="card">{note ? `${note} — 準備中です。` : '準備中です。'}</p>
    </>
  );
}
