import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { normalizeServerUrl, SettingsStore, type TokenCrypto } from './settings.js';

// 本物の暗号化の代わりに、見分けがつく変換 (平文がファイルにそのまま残らないことを確かめるため)
const fake = (available = true): TokenCrypto => ({
  available: () => available,
  encrypt: (p) => Buffer.from(`enc:${p.split('').reverse().join('')}`),
  decrypt: (d) => d.toString().replace(/^enc:/, '').split('').reverse().join(''),
});

let dir: string;
let file: string;
beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'station-settings-'));
  file = path.join(dir, 'settings.json');
});
afterEach(() => fs.rmSync(dir, { recursive: true, force: true }));

const input = { serverUrl: 'https://x.example.com/', watcherEnabled: true, runnerEnabled: true, autoStart: true, adminToken: 'admin-secret', runnerToken: 'runner-secret' };

describe('normalizeServerUrl', () => {
  it('末尾の / を除く', () => expect(normalizeServerUrl(' https://a.example.com/ ')).toBe('https://a.example.com'));
  it('http は、localhost だけ', () => {
    expect(normalizeServerUrl('http://localhost:3000')).toBe('http://localhost:3000');
    expect(() => normalizeServerUrl('http://a.example.com')).toThrow('https');
  });
  it('ユーザー名つきは断る', () => expect(() => normalizeServerUrl('https://u:p@a.example.com')).toThrow());
  it('URL でないものは断る', () => expect(() => normalizeServerUrl('abc')).toThrow());
});

describe('SettingsStore', () => {
  it('はじめは空で、両方を動かす設定', () => {
    const v = new SettingsStore(file, fake()).view();
    expect(v).toMatchObject({ serverUrl: '', watcherEnabled: true, runnerEnabled: true, autoStart: true, hasAdminToken: false, hasRunnerToken: false });
  });

  it('保存して、読み直せる。合言葉は、平文でファイルに残らない', () => {
    const s = new SettingsStore(file, fake());
    s.save(input);
    const text = fs.readFileSync(file, 'utf8');
    expect(text).not.toContain('admin-secret');
    expect(text).not.toContain('runner-secret');
    const again = new SettingsStore(file, fake());
    expect(again.view()).toMatchObject({ serverUrl: 'https://x.example.com', hasAdminToken: true, hasRunnerToken: true });
    expect(again.adminToken()).toBe('admin-secret');
    expect(again.runnerToken()).toBe('runner-secret');
  });

  it('view には、合言葉そのものを入れない', () => {
    const s = new SettingsStore(file, fake());
    s.save(input);
    expect(JSON.stringify(s.view())).not.toContain('secret');
  });

  it('合言葉を空にして保存すると、いまの合言葉を残す', () => {
    const s = new SettingsStore(file, fake());
    s.save(input);
    s.save({ ...input, adminToken: '', runnerToken: undefined, autoStart: false });
    expect(s.adminToken()).toBe('admin-secret');
    expect(s.runnerToken()).toBe('runner-secret');
    expect(s.view().autoStart).toBe(false);
  });

  it('動かすのに合言葉がなければ断る (何も保存しない)', () => {
    const s = new SettingsStore(file, fake());
    expect(() => s.save({ ...input, adminToken: '' })).toThrow('管理 API の合言葉');
    expect(() => s.save({ ...input, runnerToken: '' })).toThrow('実行プログラムの合言葉');
    expect(fs.existsSync(file)).toBe(false);
  });

  it('動かさないほうの合言葉は、なくてよい', () => {
    const s = new SettingsStore(file, fake());
    s.save({ ...input, runnerEnabled: false, runnerToken: '' });
    expect(s.view()).toMatchObject({ runnerEnabled: false, hasRunnerToken: false });
  });

  it('2 つの合言葉が同じなら断る', () => {
    const s = new SettingsStore(file, fake());
    expect(() => s.save({ ...input, runnerToken: 'admin-secret' })).toThrow('別の値');
  });

  it('暗号化が使えないときは、合言葉を保存しない', () => {
    const s = new SettingsStore(file, fake(false));
    expect(() => s.save(input)).toThrow('暗号化');
    expect(s.view().canStoreTokens).toBe(false);
  });

  it('復号できない合言葉 (別の PC に写された、など) は、「ない」ことにする', () => {
    new SettingsStore(file, fake()).save(input);
    const broken: TokenCrypto = { ...fake(), decrypt: () => { throw new Error('bad'); } };
    const s = new SettingsStore(file, broken);
    expect(s.adminToken()).toBe('');
    expect(s.view().hasAdminToken).toBe(false);
  });

  it('壊れたファイルは、既定に戻る', () => {
    fs.writeFileSync(file, '{ not json');
    expect(new SettingsStore(file, fake()).view().serverUrl).toBe('');
  });

  it('イメージを作った版を覚える', () => {
    const s = new SettingsStore(file, fake());
    s.setImagesVersion('1.2.3');
    expect(new SettingsStore(file, fake()).imagesVersion()).toBe('1.2.3');
  });
});
