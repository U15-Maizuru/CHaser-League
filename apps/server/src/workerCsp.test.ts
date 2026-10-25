// 出典: 旧版 blockly-chaser-maizuru-legacy の tool/worker_csp.test.js。リクエストからの組み立ては、本物の express で確かめる。
import type { AddressInfo } from 'node:net';
import express from 'express';
import { describe, expect, it } from 'vitest';
import { PYODIDE_PATH, workerCspHeader, workerCspHeaderForRequest } from './workerCsp.js';

describe('workerCspHeader', () => {
  it('オリジンと Pyodide のパスだけを許可する', () => {
    expect(workerCspHeader('http', '127.0.0.1:3000')).toBe('connect-src http://127.0.0.1:3000/pyodide/');
    expect(workerCspHeader('https', 'example.onrender.com')).toBe('connect-src https://example.onrender.com' + PYODIDE_PATH);
  });

  it('IPv6 のホストも扱える', () => {
    expect(workerCspHeader('http', '[::1]:3000')).toBe('connect-src http://[::1]:3000' + PYODIDE_PATH);
  });

  it('許可するのは1つのパスだけで、同一オリジン全体は許可しない', () => {
    const value = workerCspHeader('http', 'localhost:3000');
    expect(value).not.toContain("'self'");
    expect(value.endsWith(PYODIDE_PATH)).toBe(true);
  });

  it('想定外の Host やプロトコルは、同一オリジンの値に戻す', () => {
    const fallback = "connect-src 'self'";
    for (const host of [undefined, '', 'a b', 'a;b', "a'b", 'a,b', 'a/b', 'a\r\nb', 'host:99999x']) {
      expect(workerCspHeader('http', host), JSON.stringify(host)).toBe(fallback);
    }
    expect(workerCspHeader('ftp', 'localhost')).toBe(fallback);
  });
});

/** trust proxy の設定を変えた express で、ヘッダの値を受け取る */
async function headerFrom(trustProxy: number | false, headers: Record<string, string> = {}): Promise<{ value: string; port: number }> {
  const app = express();
  app.set('trust proxy', trustProxy);
  app.get('/', (req, res) => {
    res.send(workerCspHeaderForRequest(req));
  });
  const server = app.listen(0);
  await new Promise<void>((resolve) => server.once('listening', () => resolve()));
  const port = (server.address() as AddressInfo).port;
  try {
    const value = await (await fetch(`http://127.0.0.1:${port}/`, { headers })).text();
    return { value, port };
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
}

describe('workerCspHeaderForRequest', () => {
  it('転送ホストがない場合は Host を使う', async () => {
    const { value, port } = await headerFrom(1);
    expect(value).toBe(`connect-src http://127.0.0.1:${port}${PYODIDE_PATH}`);
  });

  it('プロキシ背後では、転送された公開ホスト名とプロトコルを使う', async () => {
    const { value } = await headerFrom(1, { 'x-forwarded-host': 'game.example.com', 'x-forwarded-proto': 'https' });
    expect(value).toBe('connect-src https://game.example.com' + PYODIDE_PATH);
  });

  it('転送ホストが複数あるときは先頭を使う', async () => {
    const { value } = await headerFrom(1, { 'x-forwarded-host': 'a.example.com, b.example.com', 'x-forwarded-proto': 'https' });
    expect(value).toBe('connect-src https://a.example.com' + PYODIDE_PATH);
  });

  it('プロキシを信頼しない設定のときは、転送ホストを無視する', async () => {
    const { value, port } = await headerFrom(false, { 'x-forwarded-host': 'evil.example.com' });
    expect(value).toBe(`connect-src http://127.0.0.1:${port}${PYODIDE_PATH}`);
  });
});
