import { useEffect, useRef, type ReactNode } from 'react';
import { t } from '../i18n';
import './Modal.css';

interface Props {
  title: string;
  onClose(): void;
  children: ReactNode;
  /** 下に並べるボタン */
  actions?: ReactNode;
}

/** 画面の上に重ねて出す枠。Esc と、外側を押すと閉じる。開いたら枠にフォーカスを移す */
export function Modal({ title, onClose, children, actions }: Props) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    ref.current?.focus();
    const onKey = (e: KeyboardEvent): void => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);
  return (
    <div className="modal" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className="modal__card" role="dialog" aria-modal="true" aria-label={title} tabIndex={-1} ref={ref}>
        <header className="modal__head">
          <h2>{title}</h2>
          <button className="btn" onClick={onClose} aria-label={t('閉じる')}>
            ✕
          </button>
        </header>
        <div className="modal__body">{children}</div>
        {actions && <footer className="modal__actions">{actions}</footer>}
      </div>
    </div>
  );
}
