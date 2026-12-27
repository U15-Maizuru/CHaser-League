import { describe, expect, it } from 'vitest';
import { agoText, deviceNameGuess, isIos, jstShort, leftText, matchBadge } from './format';
import { hashOf, pairCodeFrom, tabFrom } from './route';

describe('試合の状態の印', () => {
  it('PC の応答がなければ「応答なし」。動かせるときだけの設定なら「PC は停止中」。一時停止は、どちらより先に出す', () => {
    expect(matchBadge(false, 'ok', false)).toEqual({ text: '動いています', cls: 'ok' });
    expect(matchBadge(false, 'stale', false)).toEqual({ text: '応答なし', cls: 'bad' });
    expect(matchBadge(false, 'none', false)).toEqual({ text: '未接続', cls: '' });
    expect(matchBadge(false, 'stopped', true)).toEqual({ text: 'PC は停止中', cls: '' });
    expect(matchBadge(false, 'none', true)).toEqual({ text: 'PC は停止中', cls: '' });
    expect(matchBadge(true, 'stale', false)).toEqual({ text: '一時停止中', cls: 'bad' });
  });
});

describe('ペアリングのコード', () => {
  it('# の後ろから取り出す。形が正しくないものは受け取らない', () => {
    expect(pairCodeFrom('#pair=abcDEF1234_-xyz')).toBe('abcDEF1234_-xyz');
    expect(pairCodeFrom('#pair=short')).toBeNull();
    expect(pairCodeFrom('#pair=' + 'a'.repeat(65))).toBeNull();
    expect(pairCodeFrom('#pair=abc def ghi jkl')).toBeNull();
    expect(pairCodeFrom('#pair=%E0%A4%A')).toBeNull(); // 壊れた % の並び
    expect(pairCodeFrom('#/applications')).toBeNull();
    expect(pairCodeFrom('')).toBeNull();
  });
});

describe('タブ', () => {
  it('# から開くタブを決める。わからなければ、ホーム', () => {
    expect(tabFrom('#/reviews')).toBe('reviews');
    expect(tabFrom('#/applications')).toBe('reviews'); // 前のアドレス (通知に残っているもの)
    expect(tabFrom('#ranking')).toBe('ranking');
    expect(tabFrom('#/')).toBe('home');
    expect(tabFrom('')).toBe('home');
    expect(tabFrom('#/unknown')).toBe('home');
  });
  it('タブから # を作って、読み戻せる', () => {
    for (const t of ['home', 'reviews', 'people', 'ranking', 'settings'] as const) expect(tabFrom(hashOf(t))).toBe(t);
  });
});

describe('時間の表示', () => {
  it('経過時間', () => {
    expect(agoText(null, 1000)).toBe('なし');
    expect(agoText(0, 30_000)).toBe('30 秒前');
    expect(agoText(0, 5 * 60_000)).toBe('5 分前');
    expect(agoText(0, 3 * 3_600_000)).toBe('3 時間前');
    expect(agoText(0, 3 * 86_400_000)).toBe('3 日前');
    expect(agoText(10_000, 0)).toBe('0 秒前'); // 時計のずれで、未来になっても崩れない
  });
  it('期限までの残り', () => {
    expect(leftText(1000, 1000)).toBe('終了');
    expect(leftText(3_600_001, 0)).toBe('あと 2 時間');
    expect(leftText(3 * 86_400_000, 0)).toBe('あと 3 日');
  });
  it('日本時間', () => {
    expect(jstShort(Date.UTC(2026, 10, 30, 15, 5))).toBe('12/1 00:05');
  });
});

describe('端末', () => {
  it('名前の推測と iPhone の判定', () => {
    expect(deviceNameGuess('Mozilla/5.0 (iPhone; CPU iPhone OS 17_0)')).toBe('iPhone');
    expect(deviceNameGuess('Mozilla/5.0 (Linux; Android 14; Pixel 8)')).toBe('Android のスマホ');
    expect(deviceNameGuess('Mozilla/5.0 (Windows NT 10.0)')).toBe('スマホ');
    expect(isIos('Mozilla/5.0 (iPad; CPU OS 17_0)')).toBe(true);
    expect(isIos('Mozilla/5.0 (Linux; Android 14)')).toBe(false);
  });
});
