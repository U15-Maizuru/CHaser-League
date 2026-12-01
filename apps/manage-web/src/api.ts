// Web サービスのスマホ用の API (apps/service/src/routes-mobile.ts)。登録したスマホのクッキーで通る (合言葉は持たない)。

import type { AdminStatus, ApplicationState, ApplicationView, NameRequestBulkResult, NameRequestView, ParticipantView, RankingView } from '@league/invite/client';

export type { AdminStatus, ApplicationState, ApplicationView, NameRequestBulkResult, NameRequestView, ParticipantView, RankingView };

export class ApiError extends Error {
  constructor(
    message: string,
    readonly status: number,
  ) {
    super(message);
  }
}

export interface Notice {
  text: string;
  until: number | null;
}

export interface StatusBody {
  status: AdminStatus;
  notice: Notice | null;
}

export interface Me {
  device: { id: string; name: string };
  pushEnabled: boolean;
  vapidPublicKey: string;
  now: number;
}

async function call<T>(method: 'GET' | 'POST', path: string, body?: unknown): Promise<T> {
  let res: Response;
  try {
    res = await fetch(`/api/mobile${path}`, {
      method,
      credentials: 'same-origin',
      headers: body !== undefined ? { 'Content-Type': 'application/json' } : {},
      ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
    });
  } catch {
    throw new ApiError('サーバーにつながりません。電波の状態を確かめてください', 0);
  }
  const json = await res.json().then(
    (v: unknown) => v as { ok?: boolean; error?: string } | null,
    () => null,
  );
  if (!res.ok || json?.ok === false) {
    throw new ApiError(json?.error ?? (res.status === 401 ? 'このスマホは登録されていません' : `うまくいきませんでした (${res.status})`), res.status);
  }
  return json as T;
}

export const api = {
  pair: (code: string, name: string) => call<{ device: { id: string; name: string } }>('POST', '/pair', { code, name }),
  me: () => call<Me>('GET', '/me'),
  logout: () => call<unknown>('POST', '/logout', {}),
  status: () => call<StatusBody>('GET', '/status'),
  setPaused: (paused: boolean) => call<StatusBody>('POST', '/pause', { paused }),
  setNotice: (text: string, hours?: number) => call<StatusBody>('POST', '/notice', { text, ...(hours !== undefined ? { hours } : {}) }),
  applications: (state: ApplicationState | 'all') => call<{ applications: ApplicationView[] }>('GET', `/applications?state=${state}`),
  approve: (id: string) => call<{ application: ApplicationView }>('POST', `/applications/${encodeURIComponent(id)}/approve`, {}),
  reject: (id: string, reason: string) => call<{ application: ApplicationView }>('POST', `/applications/${encodeURIComponent(id)}/reject`, { reason }),
  nameRequests: () => call<{ requests: NameRequestView[] }>('GET', '/name-requests'),
  approveName: (serial: number) => call<{ requests: NameRequestView[] }>('POST', `/name-requests/${serial}/approve`, {}),
  rejectName: (serial: number, reason: string) => call<{ requests: NameRequestView[] }>('POST', `/name-requests/${serial}/reject`, { reason }),
  /** 警告のない申請を、まとめて承認する (serials を渡すと、その中のもの) */
  approveAllNames: (serials?: number[]) => call<NameRequestBulkResult>('POST', '/name-requests/approve-all', serials ? { serials } : {}),
  participants: () => call<{ participants: ParticipantView[] }>('GET', '/participants'),
  setExcluded: (userId: string, excluded: boolean) =>
    call<{ participants: ParticipantView[] }>('POST', `/participants/${encodeURIComponent(userId)}/excluded`, { excluded }),
  ranking: () => call<RankingView>('GET', '/ranking'),
  pushSubscribe: (subscription: unknown) => call<unknown>('POST', '/push/subscribe', { subscription }),
  pushUnsubscribe: () => call<unknown>('POST', '/push/unsubscribe', {}),
  pushTest: () => call<{ ok: boolean; result: string }>('POST', '/push/test', {}),
};
