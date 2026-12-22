import { describe, expect, it } from 'vitest';
import { DEFAULT_SETTINGS, legacySettings, sanitizeSettings } from './settings';
import { trackUrl } from './sound';

describe('設定', () => {
  it('旧版の個別キーから引き継ぐ', () => {
    const store: Record<string, string> = { SOUND_STATUS: 'off', SOUND_VOLUME: '30', GAME_BGM: '03.mp3', LOWSPEED_MODE: 'on', AUTO_SAVE: 'off' };
    expect(legacySettings((k) => store[k] ?? null, 'ja-k')).toEqual({ lang: 'ja-k', sound: false, volume: 30, gameBgm: '03.mp3', slowMode: true, autoSave: false });
  });

  it('旧版のキーがなければ null (既定値のまま)', () => {
    expect(legacySettings(() => null, null)).toBeNull();
  });

  it('壊れた保存の値は、型の合うものだけ使う', () => {
    expect(sanitizeSettings({ lang: 'en', sound: 'yes', volume: 500, gameBgm: 3, autoSave: false })).toEqual({ autoSave: false });
    expect(sanitizeSettings(null)).toEqual({});
    expect({ ...DEFAULT_SETTINGS, ...sanitizeSettings({ volume: 80.4 }) }.volume).toBe(80);
  });
  it('画面の明るさは、3 つのどれかだけ。既定は端末に合わせる', () => {
    expect(DEFAULT_SETTINGS.theme).toBe('system');
    expect(sanitizeSettings({ theme: 'dark' })).toEqual({ theme: 'dark' });
    expect(sanitizeSettings({ theme: 'blue' })).toEqual({});
  });

  it('画面の明るさは、3 つのどれかだけ。既定は端末に合わせる', () => {
    expect(DEFAULT_SETTINGS.theme).toBe('system');
    expect(sanitizeSettings({ theme: 'dark' })).toEqual({ theme: 'dark' });
    expect(sanitizeSettings({ theme: 'blue' })).toEqual({});
  });

  it('ブロックの見た目は、Scratch風かクラシック。保存がなければ (これまで使っていた人も) Scratch風', () => {
    expect(DEFAULT_SETTINGS.blockLook).toBe('scratch');
    expect(sanitizeSettings({ blockLook: 'classic' })).toEqual({ blockLook: 'classic' });
    expect(sanitizeSettings({ blockLook: 'zelos' })).toEqual({});
    expect({ ...DEFAULT_SETTINGS, ...sanitizeSettings({ theme: 'dark' }) }.blockLook).toBe('scratch');
  });
});

describe('曲の場所', () => {
  it('既定は同梱の曲、同梱と同じ名前も同梱を使い、それ以外はサーバーの曲', () => {
    expect(trackUrl('game', { gameBgm: '', resultBgm: '' })).toBe('/sound/01.mp3');
    expect(trackUrl('result', { gameBgm: '', resultBgm: '' })).toBe('/sound/02.mp3');
    expect(trackUrl('game', { gameBgm: '02.mp3', resultBgm: '' })).toBe('/sound/02.mp3');
    expect(trackUrl('game', { gameBgm: 'my song.mp3', resultBgm: '' })).toBe('/bgm/my%20song.mp3');
  });
});
