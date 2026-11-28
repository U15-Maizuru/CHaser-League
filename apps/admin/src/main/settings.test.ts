import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { SettingsStore, clampPollMinutes, normalizeServerUrl, type TokenCrypto } from './settings.js';

let dir: string;
let file: string;
beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'admin-settings-'));
  file = path.join(dir, 'sub', 'settings.json'); // 置き場のフォルダがなくても保存できる
});
afterEach(() => fs.rmSync(dir, { recursive: true, force: true }));

/** 本物の暗号ではないが、平文のままでは読めず、鍵が違うと復号できない、ふりをする */
function fakeCrypto(available = true, key = 'k1'): TokenCrypto {
  return {
    available: () => available,
    encrypt: (plain) => Buffer.from(`${key}:${Buffer.from(plain).toString('hex')}`),
    decrypt: (data) => {
      const [k, hex] = data.toString().split(':');
      if (k !== key) throw new Error('復号できません');
      return Buffer.from(hex ?? '', 'hex').toString();
    },
  };
}

const input = { serverUrl: 'https://league.example', token: 'secret-token-123', pollMinutes: 5, notify: true };

describe('normalizeServerUrl', () => {
  it('https の URL は通す。末尾の / は除く。パスは残す', () => {
    expect(normalizeServerUrl('https://league.example')).toBe('https://league.example');
    expect(normalizeServerUrl('  https://league.example/  ')).toBe('https://league.example');
    expect(normalizeServerUrl('https://league.example:8443///')).toBe('https://league.example:8443');
    expect(normalizeServerUrl('https://example.com/prefix/')).toBe('https://example.com/prefix');
  });

  it('http は、手元の確認 (localhost) だけ許す。合言葉が、そのまま流れないように', () => {
    expect(normalizeServerUrl('http://localhost:3000')).toBe('http://localhost:3000');
    expect(normalizeServerUrl('http://127.0.0.1:3000/')).toBe('http://127.0.0.1:3000');
    expect(() => normalizeServerUrl('http://league.example')).toThrow('https://');
    expect(() => normalizeServerUrl('http://192.168.0.5:3000')).toThrow('https://');
  });

  it('URL でないもの・ほかの種類 (file: など)・ユーザー名つきは断る', () => {
    expect(() => normalizeServerUrl('')).toThrow('形が正しくありません');
    expect(() => normalizeServerUrl('league.example')).toThrow('形が正しくありません');
    expect(() => normalizeServerUrl('file:///etc/passwd')).toThrow('https://');
    expect(() => normalizeServerUrl('javascript:alert(1)')).toThrow();
    expect(() => normalizeServerUrl('https://user:pass@league.example')).toThrow('ユーザー名');
    expect(() => normalizeServerUrl(undefined)).toThrow('URL');
    expect(() => normalizeServerUrl(42)).toThrow('URL');
  });
});

describe('clampPollMinutes', () => {
  it('1〜60 に収める。数でないときは既定 (1)', () => {
    expect(clampPollMinutes(5)).toBe(5);
    expect(clampPollMinutes(0)).toBe(1);
    expect(clampPollMinutes(-3)).toBe(1);
    expect(clampPollMinutes(999)).toBe(60);
    expect(clampPollMinutes(2.6)).toBe(3);
    expect(clampPollMinutes(Number.NaN)).toBe(1);
    expect(clampPollMinutes('5')).toBe(1);
  });
});

describe('SettingsStore', () => {
  it('最初は空。設定がそろっていない', () => {
    const s = new SettingsStore({ file, crypto: fakeCrypto() });
    s.load();
    expect(s.configured).toBe(false);
    expect(s.view()).toEqual({ serverUrl: '', hasToken: false, tokenPersisted: true, pollMinutes: 1, notify: true });
  });

  it('保存して、読み直せる。合言葉はファイルに平文で残らない。画面用の view に、合言葉は入らない', () => {
    const a = new SettingsStore({ file, crypto: fakeCrypto() });
    a.update(input);
    expect(a.configured).toBe(true);
    const text = fs.readFileSync(file, 'utf8');
    expect(text).not.toContain('secret-token-123');
    expect(text).toContain('league.example');
    expect(JSON.stringify(a.view())).not.toContain('secret-token-123');

    const b = new SettingsStore({ file, crypto: fakeCrypto() });
    b.load();
    expect(b.secret).toBe('secret-token-123');
    expect(b.url).toBe('https://league.example');
    expect(b.poll).toEqual({ minutes: 5, notify: true });
  });

  it('合言葉を省略して保存すると、保存済みのものをそのまま使う。最初は合言葉が要る', () => {
    const s = new SettingsStore({ file, crypto: fakeCrypto() });
    expect(() => s.update({ ...input, token: undefined })).toThrow('合言葉');
    expect(() => s.update({ ...input, token: '   ' })).toThrow('合言葉');
    expect(s.configured).toBe(false);
    s.update(input);
    s.update({ serverUrl: 'https://other.example', pollMinutes: 10, notify: false });
    expect(s.secret).toBe('secret-token-123');
    expect(s.url).toBe('https://other.example');
    s.update({ ...input, token: ' new-token ' });
    expect(s.secret).toBe('new-token'); // 前後の空白は除く
  });

  it('不正な入力のときは、何も変えず、ファイルも書かない', () => {
    const s = new SettingsStore({ file, crypto: fakeCrypto() });
    s.update(input);
    const before = fs.readFileSync(file, 'utf8');
    expect(() => s.update({ ...input, serverUrl: 'http://evil.example' })).toThrow();
    expect(s.url).toBe('https://league.example');
    expect(fs.readFileSync(file, 'utf8')).toBe(before);
  });

  it('間隔は 1〜60 に収める。通知の有無を覚える', () => {
    const s = new SettingsStore({ file, crypto: fakeCrypto() });
    s.update({ ...input, pollMinutes: 9999, notify: false });
    expect(s.poll).toEqual({ minutes: 60, notify: false });
    const t = new SettingsStore({ file, crypto: fakeCrypto() });
    t.load();
    expect(t.poll).toEqual({ minutes: 60, notify: false });
  });

  it('暗号化できない PC では、合言葉をディスクに書かない (アプリを閉じると忘れる)', () => {
    const s = new SettingsStore({ file, crypto: fakeCrypto(false) });
    s.update(input);
    expect(s.configured).toBe(true); // 起動中は使える
    expect(s.view().tokenPersisted).toBe(false);
    const text = fs.readFileSync(file, 'utf8');
    expect(text).not.toContain('secret-token-123');
    expect(text).not.toContain('tokenEnc');
    const t = new SettingsStore({ file, crypto: fakeCrypto(false) });
    t.load();
    expect(t.url).toBe('https://league.example');
    expect(t.secret).toBeNull();
  });

  it('復号できない合言葉 (別のユーザー・別の PC のファイル) は、空に戻す。URL などは残す', () => {
    new SettingsStore({ file, crypto: fakeCrypto(true, 'k1') }).update(input);
    const s = new SettingsStore({ file, crypto: fakeCrypto(true, 'k2') });
    s.load();
    expect(s.secret).toBeNull();
    expect(s.url).toBe('https://league.example');
    expect(s.configured).toBe(false);
  });

  it('壊れたファイルでも、起動できる (空の設定になる)', () => {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, '{ これは JSON ではない');
    const s = new SettingsStore({ file, crypto: fakeCrypto() });
    expect(() => s.load()).not.toThrow();
    expect(s.configured).toBe(false);
  });
});
