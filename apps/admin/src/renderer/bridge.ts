import type { Result } from '../shared/ipc';

export const bridge = window.adminBridge;

/** 成功なら値を返し、失敗なら Error を投げる (画面は try/catch でメッセージを出す) */
export async function unwrap<T>(promise: Promise<Result<T>>): Promise<T> {
  const r = await promise;
  if (!r.ok) throw new Error(r.error);
  return r.value;
}

export function errorText(e: unknown): string {
  return e instanceof Error ? e.message : String(e);
}
