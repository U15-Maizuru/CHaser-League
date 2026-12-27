// 画面のいちばん上に出す、いまの状態 (試合をしているか・PC を切ってもよいか)。Electron に依存しない (テストできる)。
//
// 「切ってもかまいません」は、必要な試合が終わって、バックアップも取れたときだけ出す。わからないときは出さない。

import type { WatchState } from '../../../watcher/src/state.js';
import type { ServiceStatus } from './ipc.js';

export interface Summary {
  tone: 'work' | 'done' | 'wait' | 'none';
  title: string;
  detail: string;
}

const clock = (ms: number): string => new Date(ms).toLocaleTimeString('ja-JP', { hour: '2-digit', minute: '2-digit' });

/** 試合も確認も終わって、PC を切ってもよい状態か */
export function isFinished(w: WatchState | null): w is WatchState {
  const state = w?.matches?.state;
  return !!w && (state === 'done' || state === 'capped') && !w.busy && w.backedUp && w.error === null;
}

/** watch: 保守プログラムから届いた、最後の状態。まだなければ null */
export function summarize(watch: WatchState | null, watcher: ServiceStatus, runner: ServiceStatus): Summary {
  if (watcher.state === 'stopped') return { tone: 'none', title: '状態はわかりません', detail: '保守プログラムを動かすと、残りの試合と、PC を切ってもよいかが出ます。' };
  if (!watch) return { tone: 'none', title: '状態を確かめています…', detail: watcher.message };
  const m = watch.matches;
  if (!m) return { tone: 'none', title: '状態はわかりません', detail: 'サーバーを新しくすると、残りの試合が出ます。' };
  if (watch.paused) return { tone: 'wait', title: '試合を一時停止しています', detail: '管理アプリの「サーバー」→「試合」で再開できます。' };
  if (m.state === 'ranking' || m.state === 'candidates') {
    const left = m.state === 'ranking' ? (m.waiting > 0 ? `新しいプログラム: あと ${m.waiting} 件` : '組み込みの AI の試合です') : `順位の試合は終わりました。残りは控えの試合です (あと ${m.candidates} 件)`;
    if (runner.state !== 'running') return { tone: 'wait', title: '試合が残っています', detail: `${left}。実行プログラムが動いていません: ${runner.message}` };
    return { tone: 'work', title: '試合をしています', detail: `${left}。途中で PC を切っても、次に動かしたときに続きから始めます。` };
  }
  const title = m.state === 'done' ? '必要な試合は終わりました' : '今日の分の試合は終わりました';
  const rest = m.state === 'capped' ? `残り (${m.waiting + m.candidates} 件) は、明日以降に行います。` : '';
  if (watch.error !== null) return { tone: 'wait', title, detail: `${rest}バックアップを取れませんでした: ${watch.error}` };
  if (!isFinished(watch)) return { tone: 'wait', title, detail: `${rest}バックアップを取っています…` };
  return { tone: 'done', title, detail: `${rest}バックアップ済み${watch.backupAt === null ? '' : ` (${clock(watch.backupAt)})`}。PC を切ってもかまいません。つけておくと、新しいプログラムが来たときに試合を始めます。` };
}

/**
 * 終わったことを、起動ごとに 1 回だけ知らせる。起動してから試合が残っているのを見たときだけ
 * (試合がなかった日に、起動するたびに知らせないように)
 */
export class FinishNotice {
  private worked = false;
  private told = false;

  /** 知らせるべきなら true (1 回だけ) */
  update(w: WatchState | null): boolean {
    if (!w) return false;
    if (w.busy || w.matches?.state === 'ranking' || w.matches?.state === 'candidates') this.worked = true;
    if (this.told || !this.worked || !isFinished(w)) return false;
    this.told = true;
    return true;
  }
}
