/**
 * 1 つのメニューの中を、いくつかに分ける切り替え (見出しの下に出す)。
 * 下線のタブにする (画面の中の「どちらにするか」の切り替え .seg と、見た目で区別する)
 */
export function SubTabs<T extends string>({ tabs, value, onChange }: { tabs: readonly { id: T; label: string }[]; value: T; onChange: (id: T) => void }) {
  return (
    <div className="tabs no-print" role="tablist">
      {tabs.map((t) => (
        <button key={t.id} type="button" role="tab" aria-selected={t.id === value} className={t.id === value ? 'tabs__item tabs__item--on' : 'tabs__item'} onClick={() => onChange(t.id)}>
          {t.label}
        </button>
      ))}
    </div>
  );
}
