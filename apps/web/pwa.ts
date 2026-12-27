// PWA (オフライン) 用のビルドの仕組み。dist に sw.js (保存するファイルの一覧つき) を出す。

import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type { Plugin } from 'vite';

/** 大きいので、先に保存せず、使ったときに保存するもの (Python の実行環境・漢字の読みの辞書)。
 *  worker.js は、このアプリのコードで小さいので、画面のファイルと同じ扱いにする (直しても、大きいファイルを取り直さないように) */
const HEAVY = /^\/(pyodide\/(?!worker\.js$)|kuromoji\/)/;
/** 最初には保存しないもの: フォント。日本語は文字の範囲ごとに数百のファイルに分かれていて (合わせて数 MB)、
 *  画面が使うのはその一部だけ。使ったものは、開いたときに Service Worker が保存する。保存していない文字は端末のフォントで出る */
const LAZY = /\.woff2?$/;

const mark = (data: string | Uint8Array): string => createHash('sha256').update(data).digest('hex').slice(0, 12);

function walk(dir: string, base = ''): string[] {
  if (!fs.existsSync(dir)) return [];
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((d) => (d.isDirectory() ? walk(path.join(dir, d.name), `${base}/${d.name}`) : [`${base}/${d.name}`]));
}

export function pwa(publicDir: string, template: string): Plugin {
  return {
    name: 'blockly-chaser-pwa',
    apply: 'build',
    // index.html は、vite が generateBundle の途中で足す。中身の印を付けるため、そのあとで動かす
    enforce: 'post',
    generateBundle(_options, bundle) {
      const core: Record<string, string> = {};
      const heavy: Record<string, number> = {};
      const heavyMarks: string[] = [];
      const skip = (f: string): boolean => f === '/sw.js' || f.endsWith('.map') || LAZY.test(f);
      for (const [name, item] of Object.entries(bundle)) {
        const f = `/${name}`;
        if (!skip(f)) core[f] = mark(item.type === 'chunk' ? item.code : item.source);
      }
      for (const f of walk(publicDir)) {
        if (skip(f)) continue;
        const data = fs.readFileSync(path.join(publicDir, f));
        if (HEAVY.test(f)) {
          heavy[f] = data.length;
          heavyMarks.push(`${f} ${mark(data)}`);
        } else core[f] = mark(data);
      }
      const index = core['/index.html'];
      if (index === undefined) throw new Error('index.html が、保存するファイルの一覧にありません');
      core['/'] = index;
      // 版: 保存するファイルの中身から決める。中身が変われば、版も変わる
      const source = fs
        .readFileSync(template, 'utf8')
        .replaceAll('__VERSION__', mark(JSON.stringify(core)))
        .replaceAll('__PRECACHE__', JSON.stringify({ core, heavyVersion: mark(heavyMarks.sort().join('\n')), heavy }));
      this.emitFile({ type: 'asset', fileName: 'sw.js', source });
    },
  };
}
