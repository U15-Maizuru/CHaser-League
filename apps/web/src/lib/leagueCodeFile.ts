// 参加コードを、テキストのファイルに保存する。「作る」のエントリーの画面と、リーグの画面のログアウトの確かめで使う。
// (なくすと、別の端末で続けられない。とくに一般参加の人は、運営の人に聞くこともできない)
// Blockly に依存しない (リーグの画面からも読み込むため)

import { t, tf } from '../i18n';

/** 保存するファイルの中身。name: リーグでの名前 (呼び名かニックネーム)。わからなければ省く */
export function leagueCodeText(code: string, name?: string): string {
  const lines = [t('CHaser リーグの参加コード'), '', code, ...(name ? ['', tf('名前: {name}', { name })] : []), '', t('ほかの人には教えないでね。')];
  return lines.join('\r\n') + '\r\n';
}

/** 参加コードのファイルを、ダウンロードとして保存する */
export function saveLeagueCode(code: string, name?: string): void {
  const url = URL.createObjectURL(new Blob([leagueCodeText(code, name)], { type: 'text/plain;charset=utf-8' }));
  const a = document.createElement('a');
  a.href = url;
  a.download = 'chaser-league-code.txt';
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
