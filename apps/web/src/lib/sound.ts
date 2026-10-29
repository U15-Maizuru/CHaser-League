// BGM と効果音。旧版は Howler を使っていたが、再生・停止・音量・ループだけなので <audio> で足りる。
// 音は設定 (sound / volume / gameBgm / resultBgm) に従う。再生は、押したボタンなどの操作の後に始まる (ブラウザの自動再生の制限に合わせる)。

import { loadSettings, type Settings } from './settings';

/** 画面に同梱した音 (apps/web/public/sound) */
const BUILTIN = { game: '/sound/01.mp3', result: '/sound/02.mp3', clear: '/sound/tutorial_result.mp3' } as const;

export type TrackKind = keyof typeof BUILTIN;

/** 設定の曲名 ('' は既定) を、再生する URL にする。サーバーの曲 (data/bgm_data) は /bgm/ から */
export function trackUrl(kind: 'game' | 'result', s: Pick<Settings, 'gameBgm' | 'resultBgm'>): string {
  const name = kind === 'game' ? s.gameBgm : s.resultBgm;
  if (!name) return BUILTIN[kind];
  // 同梱の曲と同じ名前なら、同梱のものを使う (サーバーなしでも鳴る)
  if (name === '01.mp3') return BUILTIN.game;
  if (name === '02.mp3') return BUILTIN.result;
  return `/bgm/${encodeURIComponent(name)}`;
}

function make(url: string, volume: number, loop: boolean): HTMLAudioElement | null {
  try {
    const a = new Audio(url);
    a.loop = loop;
    a.volume = Math.min(1, Math.max(0, volume / 100));
    return a;
  } catch {
    return null; // Audio が使えない環境 (テスト等)
  }
}

function play(a: HTMLAudioElement | null): void {
  // 自動再生が許されない場合などは、音が鳴らないだけで済ませる
  void a?.play().catch(() => undefined);
}

/** バトル中の BGM と、終わったときの結果の音 */
class BattleSound {
  private bgm: HTMLAudioElement | null = null;
  private result: HTMLAudioElement | null = null;

  /** 盤面が動き始めたら呼ぶ (何度呼んでも、鳴り始めるのは一度だけ) */
  ensure(): void {
    // 次の対戦が始まったら、前の結果の音は止める
    this.result?.pause();
    this.result = null;
    if (this.bgm) return;
    const s = loadSettings();
    if (!s.sound) return;
    this.bgm = make(trackUrl('game', s), s.volume, true);
    play(this.bgm);
  }

  /** 勝敗が決まったら呼ぶ: BGM を止めて、結果の音を鳴らす */
  finish(): void {
    const s = loadSettings();
    this.quiet();
    if (!s.sound) return;
    this.result = make(trackUrl('result', s), s.volume, false);
    play(this.result);
  }

  /** 画面を離れる・やり直すとき */
  stop(): void {
    this.quiet();
    this.result?.pause();
    this.result = null;
  }

  quiet(): void {
    this.bgm?.pause();
    this.bgm = null;
  }
}

export const battleSound = new BattleSound();

/** ステージクリアの音 */
export function playClear(): void {
  const s = loadSettings();
  if (s.sound) play(make(BUILTIN.clear, s.volume, false));
}

let preview: HTMLAudioElement | null = null;

/** 設定画面で、曲を試し聴きする (もう一度押すと止まる) */
export function togglePreview(kind: 'game' | 'result', s: Settings): boolean {
  if (preview) {
    preview.pause();
    preview = null;
    return false;
  }
  preview = make(trackUrl(kind, s), s.volume, false);
  if (!preview) return false;
  const mine = preview;
  mine.addEventListener('ended', () => {
    if (preview === mine) preview = null;
  });
  play(mine);
  return true;
}

export function stopPreview(): void {
  preview?.pause();
  preview = null;
}
