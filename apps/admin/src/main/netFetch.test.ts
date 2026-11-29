import { describe, expect, it } from 'vitest';
import { proxyAwareFetch, type NetFetch } from './netFetch';

describe('proxyAwareFetch', () => {
  it('文字列の URL は、そのまま net.fetch に渡す。init (メソッド・本文・signal) も渡す', async () => {
    const calls: { input: unknown; init: RequestInit | undefined }[] = [];
    const net: NetFetch = async (input, init) => {
      calls.push({ input, init });
      return new Response('{}');
    };
    const signal = new AbortController().signal;
    const f = proxyAwareFetch(net);
    await f('https://league.example/api/admin/status', { method: 'POST', body: '{}', signal });
    expect(calls).toHaveLength(1);
    expect(calls[0]!.input).toBe('https://league.example/api/admin/status');
    expect(calls[0]!.init).toMatchObject({ method: 'POST', body: '{}', signal });
  });

  it('URL オブジェクトは、文字列にして渡す (net.fetch は URL を受け取らない)', async () => {
    let seen: unknown;
    const f = proxyAwareFetch(async (input) => {
      seen = input;
      return new Response('{}');
    });
    await f(new URL('https://league.example/a?b=1'));
    expect(seen).toBe('https://league.example/a?b=1');
  });

  it('応答は、net.fetch のものをそのまま返す。失敗も、そのまま投げる', async () => {
    const res = new Response('ok', { status: 201 });
    expect(await proxyAwareFetch(async () => res)('https://x.example/')).toBe(res);
    await expect(
      proxyAwareFetch(async () => {
        throw new Error('ERR_PROXY_CONNECTION_FAILED');
      })('https://x.example/'),
    ).rejects.toThrow('ERR_PROXY_CONNECTION_FAILED');
  });
});
