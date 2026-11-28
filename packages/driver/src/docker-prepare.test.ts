// Docker で動かす準備 (Docker は使わない): コンテナの中のユーザー (別の uid) が、Bot のソースを読めるか。
// Linux の Docker では、作業ディレクトリが作った人だけ (0700) だと、`Permission denied: /bot/bot.py` で起動できない。

import fs from 'node:fs/promises';
import { afterEach, describe, expect, it } from 'vitest';
import { prepareDocker } from './docker.js';

const dirs: string[] = [];
afterEach(async () => {
  for (const d of dirs.splice(0)) await fs.rm(d, { recursive: true, force: true });
});

// Windows には、Linux の権限の考え方がない (fs.chmod は読み取り専用の印だけ)
describe.skipIf(process.platform === 'win32')('Docker の準備: コンテナの中のユーザーが、Bot のソースを読める', () => {
  for (const [language, source, file] of [
    ['python', 'print(1)\n', 'bot.py'],
    ['javascript', 'console.log(1);\n', 'bot.js'],
  ] as const) {
    it(`${language}: 作業ディレクトリは、ほかのユーザーも入れて読める。ソースは、ほかのユーザーが読めるが、書けない`, async () => {
      const prepared = await prepareDocker({ language, source, name: 't' });
      dirs.push(prepared.dir);
      const dir = await fs.stat(prepared.dir);
      expect(dir.mode & 0o005).toBe(0o005); // ほかのユーザーが、中に入って (x) 一覧できる (r)
      const f = await fs.stat(`${prepared.dir}/${file}`);
      expect(f.mode & 0o004).toBe(0o004); // 読める
      expect(f.mode & 0o022).toBe(0); // グループ・ほかのユーザーは、書き換えられない
      expect(await fs.readFile(`${prepared.dir}/${file}`, 'utf8')).toBe(source);
    });
  }
});
