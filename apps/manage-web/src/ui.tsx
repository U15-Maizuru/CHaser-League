// 画面の共通の部品: 読み込み (自動更新つき)・下から出る確認の板・エラー表示。

import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import { ApiError } from './api';

/** 「このスマホは登録されていません」(401) のとき、App が登録の画面に戻すための合図 */
export const UnauthorizedContext: { notify: (() => void) | null } = { notify: null };

export function errorText(e: unknown): string {
  return e instanceof Error ? e.message : String(e);
}

export interface Loaded<T> {
  data: T | null;
  error: string | null;
  loading: boolean;
  reload: () => Promise<void>;
  /** 手元の値を、操作の結果で置き換える (もう一度読み込まなくて済む) */
  set: (value: T) => void;
}

/**
 * 読み込んで、一定の間隔と、画面に戻ったときに、読み直す。
 * 読み直しの失敗は、すでにある値を消さずに、エラーだけ出す (電波が切れても、画面が空にならない)。
 */
export function useLoad<T>(fn: () => Promise<T>, intervalMs = 0): Loaded<T> {
  const [data, setData] = useState<T | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const fnRef = useRef(fn);
  fnRef.current = fn;
  const alive = useRef(true);

  const reload = useCallback(async () => {
    try {
      const v = await fnRef.current();
      if (!alive.current) return;
      setData(v);
      setError(null);
    } catch (e) {
      if (!alive.current) return;
      if (e instanceof ApiError && e.status === 401) UnauthorizedContext.notify?.();
      setError(errorText(e));
    } finally {
      if (alive.current) setLoading(false);
    }
  }, []);

  useEffect(() => {
    alive.current = true;
    void reload();
    const onVisible = (): void => {
      if (document.visibilityState === 'visible') void reload();
    };
    document.addEventListener('visibilitychange', onVisible);
    const timer = intervalMs > 0 ? setInterval(() => document.visibilityState === 'visible' && void reload(), intervalMs) : null;
    return () => {
      alive.current = false;
      document.removeEventListener('visibilitychange', onVisible);
      if (timer) clearInterval(timer);
    };
  }, [reload, intervalMs]);

  return { data, error, loading, reload, set: setData };
}

/** 操作を実行する。実行中の表示と、エラーの表示を持つ */
export function useAction(): { busy: boolean; error: string | null; run: <T>(fn: () => Promise<T>) => Promise<T | undefined>; clear: () => void } {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const run = useCallback(async <T,>(fn: () => Promise<T>): Promise<T | undefined> => {
    setBusy(true);
    setError(null);
    try {
      return await fn();
    } catch (e) {
      if (e instanceof ApiError && e.status === 401) UnauthorizedContext.notify?.();
      setError(errorText(e));
      return undefined;
    } finally {
      setBusy(false);
    }
  }, []);
  return { busy, error, run, clear: () => setError(null) };
}

export function ErrorBox({ message }: { message: string | null }): ReactNode {
  return message ? (
    <p className="error" role="alert">
      {message}
    </p>
  ) : null;
}

/** 下から出る板 (確認・入力)。外を押すと閉じる */
export function Sheet({ title, onClose, children }: { title: string; onClose: () => void; children: ReactNode }): ReactNode {
  useEffect(() => {
    const onKey = (e: KeyboardEvent): void => {
      if (e.key === 'Escape') onClose();
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [onClose]);
  return (
    <div className="sheet-backdrop" onClick={onClose}>
      <div className="sheet" role="dialog" aria-modal="true" aria-label={title} onClick={(e) => e.stopPropagation()}>
        <h2>{title}</h2>
        {children}
      </div>
    </div>
  );
}

/** 「はい／やめる」の確認の板。危険な操作 (danger) は、ボタンを赤くする */
export function Confirm(props: {
  title: string;
  message: ReactNode;
  okLabel: string;
  danger?: boolean;
  busy?: boolean;
  error?: string | null;
  onOk: () => void;
  onClose: () => void;
}): ReactNode {
  return (
    <Sheet title={props.title} onClose={props.onClose}>
      <div className="sheet-body">{props.message}</div>
      <ErrorBox message={props.error ?? null} />
      <div className="row">
        <button type="button" className="btn" onClick={props.onClose} disabled={props.busy}>
          やめる
        </button>
        <button type="button" className={`btn ${props.danger ? 'danger' : 'primary'}`} onClick={props.onOk} disabled={props.busy}>
          {props.busy ? '実行中…' : props.okLabel}
        </button>
      </div>
    </Sheet>
  );
}

export function Loading(): ReactNode {
  return <p className="muted center">読み込み中…</p>;
}
