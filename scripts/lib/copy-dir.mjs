// フォルダを、中身ごと写す (ビルドとパッケージ作りで共通)。
// fs.cpSync は、Node 22.23 (Windows) で、フォルダの再帰コピーが異常終了することがあるので、自前で写す
import fs from 'node:fs';
import path from 'node:path';

/**
 * skip: 写さない名前 (ファイルにもフォルダにも効く)。
 * lf:   文字のファイルの改行を LF にそろえる (Dockerfile や起動役は、CRLF だと Linux のコンテナの中で動かない)。画像はそのまま写す
 */
export function copyDir(from, to, { skip = () => false, lf = false } = {}) {
  fs.mkdirSync(to, { recursive: true });
  for (const e of fs.readdirSync(from, { withFileTypes: true })) {
    if (skip(e.name)) continue;
    const src = path.join(from, e.name);
    const dst = path.join(to, e.name);
    if (e.isDirectory()) copyDir(src, dst, { skip, lf });
    else if (!lf || /\.(png|ico)$/.test(e.name)) fs.copyFileSync(src, dst);
    else fs.writeFileSync(dst, fs.readFileSync(src, 'utf8').replace(/\r\n/g, '\n'));
  }
}
