import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { ConfigError, hostFolder, loadConfig } from './config.js';

const ok = { LEAGUE_SERVICE_URL: 'https://x.onrender.com/', LEAGUE_ADMIN_TOKEN: 'secret' };

describe('loadConfig', () => {
  it('URL の末尾の / を除き、サーバーごとのフォルダに置く', () => {
    const c = loadConfig(ok, '/base');
    expect(c.serviceUrl).toBe('https://x.onrender.com');
    expect(c.dataDir).toBe(path.join('/base', 'data', 'x.onrender.com'));
    expect(c.intervalMs).toBe(60_000);
    expect(c.agentId).toBeNull();
  });

  it('必須の設定がなければ、ConfigError', () => {
    expect(() => loadConfig({}, '/b')).toThrow(ConfigError);
    expect(() => loadConfig({ LEAGUE_SERVICE_URL: 'https://x' }, '/b')).toThrow(ConfigError);
  });

  it('合言葉を送るので、https だけ (localhost を除く)', () => {
    expect(() => loadConfig({ ...ok, LEAGUE_SERVICE_URL: 'http://example.com' }, '/b')).toThrow('https');
    expect(loadConfig({ ...ok, LEAGUE_SERVICE_URL: 'http://localhost:3000' }, '/b').serviceUrl).toBe('http://localhost:3000');
  });

  it('確認の間隔は 10〜3600 秒', () => {
    expect(() => loadConfig({ ...ok, WATCHER_INTERVAL_SECONDS: '5' }, '/b')).toThrow(ConfigError);
    expect(loadConfig({ ...ok, WATCHER_INTERVAL_SECONDS: '120' }, '/b').intervalMs).toBe(120_000);
  });

  it('hostFolder: フォルダにできない文字は置き換える', () => {
    expect(hostFolder('http://localhost:3000')).toBe('localhost_3000');
  });
});
