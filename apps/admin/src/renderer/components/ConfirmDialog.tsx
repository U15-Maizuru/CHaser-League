import { useEffect, useRef, type ReactNode } from 'react';

/** 操作の重さ。normal: ふつう / warn: 影響はあるが、あとで戻せる / danger: 元に戻せない・データが消える */
export type ConfirmLevel = 'normal' | 'warn' | 'danger';

const BUTTON_CLASS: Record<ConfirmLevel, string> = {
  normal: 'btn btn--primary',
  warn: 'btn btn--warn btn--solid-warn',
  danger: 'btn btn--danger btn--solid',
};

/**
 * 確認の画面 (標準の confirm の代わり)。ボタンに、何をするかを書ける。
 * 最初に選ばれているのは「やめる」 (Enter を押しただけでは、実行されない)。Esc でも、やめる。
 * level: 実行のボタンの色 (ふつう / 注意 / 危険)
 */
export function ConfirmDialog(props: {
  title: string;
  children: ReactNode;
  confirmLabel: string;
  cancelLabel?: string;
  level?: ConfirmLevel;
  busy?: boolean;
  /** 実行のボタンを押せなくする (入力が足りないとき) */
  confirmDisabled?: boolean;
  onConfirm: () => void;
  onCancel: () => void;
}) {
  const cancelRef = useRef<HTMLButtonElement>(null);
  const { onCancel } = props;

  useEffect(() => {
    cancelRef.current?.focus();
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onCancel();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onCancel]);

  return (
    <div className="dialog-backdrop no-print" onMouseDown={(e) => e.target === e.currentTarget && !props.busy && onCancel()}>
      <div className="dialog" role="alertdialog" aria-modal="true" aria-labelledby="dialog-title">
        <h3 id="dialog-title">{props.title}</h3>
        <div className="dialog__body">{props.children}</div>
        <div className="inline dialog__buttons">
          <button type="button" className="btn" ref={cancelRef} disabled={props.busy} onClick={props.onCancel}>
            {props.cancelLabel ?? 'やめる'}
          </button>
          <button type="button" className={BUTTON_CLASS[props.level ?? 'normal']} disabled={props.busy || props.confirmDisabled} onClick={props.onConfirm}>
            {props.busy ? '実行しています…' : props.confirmLabel}
          </button>
        </div>
      </div>
    </div>
  );
}
