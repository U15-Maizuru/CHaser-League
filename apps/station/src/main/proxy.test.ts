import { describe, expect, it } from 'vitest';
import { parseProxyList, proxyEnvFor } from './proxy.js';

describe('parseProxyList', () => {
  it('DIRECT は、プロキシなし', () => expect(parseProxyList('DIRECT').url).toBeNull());
  it('PROXY host:port は、http のプロキシ', () => expect(parseProxyList('PROXY proxy.example.jp:8080').url).toBe('http://proxy.example.jp:8080'));
  it('HTTPS host:port は、https のプロキシ', () => expect(parseProxyList('HTTPS p.example.jp:443').url).toBe('https://p.example.jp:443'));
  it('上から順に、最初に使えるものを選ぶ (PAC の答えの形)', () => {
    expect(parseProxyList('PROXY a.example.jp:8080; PROXY b.example.jp:8080; DIRECT').url).toBe('http://a.example.jp:8080');
  });
  it('SOCKS は使えないので飛ばして、次を見る', () => {
    const r = parseProxyList('SOCKS5 s.example.jp:1080; PROXY p.example.jp:3128');
    expect(r.url).toBe('http://p.example.jp:3128');
  });
  it('SOCKS しかなければ、直接つなぐ (理由を出す)', () => {
    const r = parseProxyList('SOCKS5 s.example.jp:1080');
    expect(r.url).toBeNull();
    expect(r.note).toContain('SOCKS5');
  });
  it('DIRECT の前に使えないものがあれば、記録に残す', () => {
    expect(parseProxyList('SOCKS s:1; DIRECT').note).toContain('非対応');
  });
  it('空・壊れた答えは、直接つなぐ', () => {
    expect(parseProxyList('').url).toBeNull();
    expect(parseProxyList('PROXY').url).toBeNull();
    expect(parseProxyList('PROXY bad host:80').url).toBeNull();
  });
  it('ユーザー名つきの形は、使わない (認証つきは非対応)', () => {
    expect(parseProxyList('PROXY user:pw@p.example.jp:8080').url).toBeNull();
  });
  it('記録には、ホストとポートだけを出す', () => {
    expect(parseProxyList('PROXY proxy.example.jp:8080').note).toBe('プロキシ proxy.example.jp:8080 を通します');
  });
});

describe('proxyEnvFor', () => {
  const resolve = (answer: string) => async () => answer;

  it('プロキシがあれば、HTTPS_PROXY と HTTP_PROXY を渡す', async () => {
    const r = await proxyEnvFor('https://x.example.com', resolve('PROXY p.example.jp:8080'));
    expect(r.env).toEqual({ HTTPS_PROXY: 'http://p.example.jp:8080', HTTP_PROXY: 'http://p.example.jp:8080' });
  });
  it('サーバーの URL で解決する', async () => {
    let asked = '';
    await proxyEnvFor('https://x.example.com', async (u) => ((asked = u), 'DIRECT'));
    expect(asked).toBe('https://x.example.com');
  });
  it('DIRECT なら、何も足さない', async () => {
    expect((await proxyEnvFor('https://x.example.com', resolve('DIRECT'))).env).toEqual({});
  });
  it('環境変数 HTTPS_PROXY が決めてあれば、それに従う (Windows の設定は聞かない)', async () => {
    let called = false;
    const r = await proxyEnvFor('https://x.example.com', async () => ((called = true), 'PROXY a:1'), { HTTPS_PROXY: 'http://env.example.jp:8080' });
    expect(called).toBe(false);
    expect(r.env).toEqual({});
  });
  it('解決に失敗しても、動かせなくはしない (直接つなぐ)', async () => {
    const r = await proxyEnvFor('https://x.example.com', async () => {
      throw new Error('boom');
    });
    expect(r.env).toEqual({});
    expect(r.note).toContain('boom');
  });
});
