// PWA (オフライン) 用のビルドの仕組み。dist に sw.js (保存するファイルの一覧つき) を出す。

import fs from 'node:fs';
import path from 'node:path';
import type { Plugin } from 'vite';

/** 大きくて、保存に失敗してもよいもの (Python の実行環境) */
const OPTIONAL = /^\/(pyodide|kuromoji)\//;
/** 最初には保存しないもの: フォント。日本語は文字の範囲ごとに数百のファイルに分かれていて (合わせて数 MB)、
 *  画面が使うのはその一部だけ。使ったものは、開いたときに Service Worker が保存する。保存していない文字は端末のフォントで出る */
const LAZY = /\.woff2?$/;

function walk(dir: string, base = ''): string[] {
  if (!fs.existsSync(dir)) return [];
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((d) => (d.isDirectory() ? walk(path.join(dir, d.name), `${base}/${d.name}`) : [`${base}/${d.name}`]));
}

export function pwa(publicDir: string, template: string): Plugin {
  return {
    name: 'blockly-chaser-pwa',
    apply: 'build',
    generateBundle(_options, bundle) {
      const files = [...Object.keys(bundle).map((f) => `/${f}`), ...walk(publicDir)];
      const unique = [...new Set(files)].filter((f) => f !== '/sw.js' && !f.endsWith('.map') && !LAZY.test(f));
      const core = ['/', '/index.html', ...unique.filter((f) => !OPTIONAL.test(f))];
      const optional = unique.filter((f) => OPTIONAL.test(f));
      // 版: 保存するファイル名 (ハッシュつき) と大きさから決める。中身が変わればファイル名が変わるので、版も変わる
      const key = [...core, ...optional].join('\n') + unique.map((f) => (fs.existsSync(path.join(publicDir, f)) ? fs.statSync(path.join(publicDir, f)).size : 0)).join(',');
      let hash = 0;
      for (let i = 0; i < key.length; i++) hash = (hash * 31 + key.charCodeAt(i)) | 0;
      const source = fs
        .readFileSync(template, 'utf8')
        .replaceAll('__VERSION__', (hash >>> 0).toString(36))
        .replaceAll('__PRECACHE__', JSON.stringify({ core, optional }));
      this.emitFile({ type: 'asset', fileName: 'sw.js', source });
    },
  };
}
