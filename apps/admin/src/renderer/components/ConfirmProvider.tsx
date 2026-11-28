import { createContext, useCallback, useContext, useState, type ReactNode } from 'react';
import { ConfirmDialog, type ConfirmLevel } from './ConfirmDialog';

export interface ConfirmOptions {
  /** 見出し (何をするかを、問いの形で) */
  title: string;
  /** 本文 (起きること。改行はそのまま出る) */
  message: string;
  /** 実行のボタンの文言 (何をするか) */
  confirmLabel?: string;
  level?: ConfirmLevel;
}

type Confirm = (options: ConfirmOptions) => Promise<boolean>;

const ConfirmContext = createContext<Confirm>(async (o) => window.confirm(`${o.title}\n\n${o.message}`));

/**
 * 画面のどこからでも、確認を出せる (標準の window.confirm の代わり)。
 *   const confirm = useConfirm();
 *   if (!(await confirm({ title: '…しますか？', message: '…', confirmLabel: '…する', level: 'warn' }))) return;
 * 操作の重さ (level) で、実行のボタンの色が変わる: normal (ふつう) / warn (あとで戻せる) / danger (元に戻せない)
 */
export function useConfirm(): Confirm {
  return useContext(ConfirmContext);
}

export function ConfirmProvider({ children }: { children: ReactNode }) {
  const [pending, setPending] = useState<{ options: ConfirmOptions; resolve: (ok: boolean) => void } | null>(null);

  const confirm = useCallback<Confirm>((options) => new Promise<boolean>((resolve) => setPending({ options, resolve })), []);
  const answer = (ok: boolean) => {
    pending?.resolve(ok);
    setPending(null);
  };

  return (
    <ConfirmContext.Provider value={confirm}>
      {children}
      {pending ? (
        <ConfirmDialog
          title={pending.options.title}
          confirmLabel={pending.options.confirmLabel ?? 'OK'}
          level={pending.options.level ?? 'normal'}
          onConfirm={() => answer(true)}
          onCancel={() => answer(false)}
        >
          <p className="dialog__message">{pending.options.message}</p>
        </ConfirmDialog>
      ) : null}
    </ConfirmContext.Provider>
  );
}
