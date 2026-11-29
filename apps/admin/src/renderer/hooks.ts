import { useCallback, useEffect, useRef, useState } from 'react';
import type { AdminStatus, LeagueSettings, Result } from '../shared/ipc';
import { bridge, errorText, unwrap } from './bridge';

/**
 * サーバーから読んだ値を、画面に出す。読み込み中・失敗・読み直しをまとめる。
 * intervalMs を渡すと、画面が見えている間、ときどき読み直す。
 */
export function useRemote<T>(load: () => Promise<Result<T>>, deps: readonly unknown[] = [], intervalMs?: number) {
  const [value, setValue] = useState<T | null>(null);
  const [error, setError] = useState<string | null>(null);
  // 1 回でも読み終えたか (value の null は、「まだ読んでいない」と「サーバーの答えが null」の両方がある)
  const [loaded, setLoaded] = useState(false);
  const loadRef = useRef(load);
  loadRef.current = load;

  const reload = useCallback(async () => {
    try {
      setValue(await unwrap(loadRef.current()));
      setError(null);
    } catch (e) {
      setError(errorText(e));
    } finally {
      setLoaded(true);
    }
  }, []);

  useEffect(() => {
    void reload();
    if (intervalMs === undefined) return;
    const timer = setInterval(() => {
      if (document.visibilityState !== 'hidden') void reload();
    }, intervalMs);
    return () => clearInterval(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [reload, intervalMs, ...deps]);

  return { value, setValue, error, setError, reload, loaded };
}

/** サーバーの、リーグの設定 (ランキングの公開・公開申請の受付) */
export function useLeagueSettings(intervalMs?: number) {
  return useRemote<LeagueSettings>(() => bridge.leagueSettings(), [], intervalMs);
}

/** サーバーの状態 (件数・実行プログラム・負荷・ディスク) */
export function useServerStatus(refreshKey = 0, intervalMs?: number) {
  return useRemote<AdminStatus>(() => bridge.status(), [refreshKey], intervalMs);
}

/** 操作の結果 (成功のメッセージ・失敗) を持つ。run に、操作を渡す。操作が文字列を返すと、それを成功のメッセージにする */
export function useAction() {
  const [error, setError] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const run = useCallback(async (fn: () => Promise<string | void>) => {
    setError(null);
    setMessage(null);
    try {
      const m = await fn();
      if (typeof m === 'string') setMessage(m);
    } catch (e) {
      setError(errorText(e));
    }
  }, []);
  return { error, message, run };
}
