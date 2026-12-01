import { useCallback, useEffect, useLayoutEffect, useRef, useState, type CSSProperties, type ReactNode } from 'react';

/**
 * 押すと開く、操作のメニュー。ふだんは 1 つのボタンだけが見え、入力欄や、あまり使わない操作は、開いた中にある。
 * 外を押すか Esc で閉じる (Esc では、押したボタンに戻る)。開いたら、中の最初の入力かボタンに移る。
 * 中は、画面を基準に置く (表や帯の枠で切れない)。下に入りきらないときは、上に開く。画面が動いたら、閉じる。
 *
 * children は、閉じる関数を受け取る。操作を実行する前に呼ぶと、メニューが閉じてから、確認の画面などが出る。
 * 中身は、2 通り。
 * - 操作の一覧: <MenuItem> を並べる (危険な操作は tone="danger"、MenuSeparator で区切る)
 * - 入力のある操作: className="menu__form" の div に、入力と実行のボタンを入れる
 */
export function ActionMenu({
  label,
  children,
  placement = 'down',
  align = 'start',
  disabled = false,
  title,
  className,
}: {
  label: ReactNode;
  children: (close: () => void) => ReactNode;
  /** 開く向き。画面の下に固定した帯の中では、'up' */
  placement?: 'down' | 'up';
  /** 右端をそろえるなら 'end' */
  align?: 'start' | 'end';
  disabled?: boolean;
  title?: string;
  /** 開く前のボタンの見た目 (ふつうは btn) */
  className?: string;
}) {
  const [open, setOpen] = useState(false);
  const root = useRef<HTMLDivElement>(null);
  const toggle = useRef<HTMLButtonElement>(null);
  const panel = useRef<HTMLDivElement>(null);

  const [style, setStyle] = useState<CSSProperties>({ position: 'fixed', top: 0, left: 0, visibility: 'hidden' }); // 測るあいだも、帯の中の並びを動かさない

  const close = useCallback(() => setOpen(false), []);

  // 開いたら、押したボタンの位置から、中の置き場所を決める (描画の前に決めて、ちらつかせない)
  useLayoutEffect(() => {
    if (!open || !toggle.current) return;
    const r = toggle.current.getBoundingClientRect();
    const height = panel.current?.offsetHeight ?? 0;
    const below = window.innerHeight - r.bottom;
    const up = placement === 'up' ? r.top >= height + 12 || r.top > below : below < height + 12 && r.top > below;
    setStyle({
      position: 'fixed',
      ...(up ? { bottom: window.innerHeight - r.top + 6 } : { top: r.bottom + 6 }),
      ...(align === 'end' ? { right: Math.max(8, window.innerWidth - r.right) } : { left: Math.max(8, r.left) }),
    });
  }, [open, placement, align]);

  useEffect(() => {
    if (!open) return;
    // 開いたら、中の最初の入力かボタンへ
    panel.current?.querySelector<HTMLElement>('input:not(:disabled), select:not(:disabled), button:not(:disabled)')?.focus();
    const onDown = (e: MouseEvent) => {
      if (root.current && !root.current.contains(e.target as Node)) setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      e.stopPropagation();
      setOpen(false);
      toggle.current?.focus();
    };
    // 画面が動いたら (スクロール・大きさの変更)、置き場所がずれるので閉じる。中のスクロールは、除く
    const onMove = (e: Event) => {
      if (e.target instanceof Node && panel.current?.contains(e.target)) return;
      setOpen(false);
    };
    document.addEventListener('mousedown', onDown);
    document.addEventListener('keydown', onKey);
    document.addEventListener('scroll', onMove, true);
    window.addEventListener('resize', onMove);
    return () => {
      document.removeEventListener('mousedown', onDown);
      document.removeEventListener('keydown', onKey);
      document.removeEventListener('scroll', onMove, true);
      window.removeEventListener('resize', onMove);
    };
  }, [open]);

  // 使えなくなったら、閉じる
  useEffect(() => {
    if (disabled) setOpen(false);
  }, [disabled]);

  return (
    <div ref={root} className="menu">
      <button ref={toggle} type="button" className={className ?? 'btn'} aria-haspopup="true" aria-expanded={open} disabled={disabled} title={title} onClick={() => setOpen((o) => !o)}>
        {label} <span aria-hidden="true">▾</span>
      </button>
      {open ? (
        <div ref={panel} className="menu__panel" style={style}>
          {children(close)}
        </div>
      ) : null}
    </div>
  );
}

/** メニューの中の、1 つの操作 (tone="danger": 元に戻せない・データが消える操作。赤) */
export function MenuItem({ children, onClick, tone, disabled, title }: { children: ReactNode; onClick: () => void; tone?: 'danger'; disabled?: boolean; title?: string }) {
  return (
    <button type="button" className={tone === 'danger' ? 'menu__item menu__item--danger' : 'menu__item'} disabled={disabled} title={title} onClick={onClick}>
      {children}
    </button>
  );
}

export function MenuSeparator() {
  return <hr className="menu__sep" />;
}
