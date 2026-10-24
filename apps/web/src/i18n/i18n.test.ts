import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { KANA } from './kana';

// t('…') / tf('…') に渡している日本語の文を、ソースから集める
const SRC = join(__dirname, '..');
function files(dir: string, out: string[] = []): string[] {
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) files(p, out);
    else if (/\.tsx?$/.test(name) && !/\.test\.tsx?$/.test(name)) out.push(p);
  }
  return out;
}

const CALL = /\bt[f]?\(\s*("(?:[^"\\]|\\.)*"|'(?:[^'\\]|\\.)*')/g;
const FORMAT_CALL = /\bf\('([^']+)'/g;
const FAIL_BLOCK = /FAIL_TEXT[^{]*\{([\s\S]*?)\n\};/;
const FAIL_LINE = /:\s*'([^']+)'/g;

function literal(lit: string): string {
  return JSON.parse(lit.startsWith("'") ? `"${lit.slice(1, -1).replace(/"/g, '\\"').replace(/\\'/g, "'")}"` : lit);
}

function usedKeys(): Map<string, string> {
  const keys = new Map<string, string>();
  for (const file of files(SRC)) {
    for (const m of readFileSync(file, 'utf8').matchAll(CALL)) keys.set(literal(m[1]!), file.replace(SRC, ''));
  }
  // 画面の外の package に置いた文 (クリア条件の説明と、失敗の理由)
  const pkg = join(SRC, '../../../packages/tutorial/src');
  for (const m of readFileSync(join(pkg, 'stage.ts'), 'utf8').matchAll(FORMAT_CALL)) keys.set(m[1]!, 'tutorial/stage.ts');
  const fail = readFileSync(join(pkg, 'game.ts'), 'utf8').match(FAIL_BLOCK)?.[1] ?? '';
  for (const m of fail.matchAll(FAIL_LINE)) keys.set(m[1]!, 'tutorial/game.ts');
  // エンジンが返す「マップのチェック」の文
  const tools = readFileSync(join(SRC, '../../../packages/engine/src/editor-tools.ts'), 'utf8');
  for (const m of tools.matchAll(/message: '([^']+)'/g)) keys.set(m[1]!, 'engine/editor-tools.ts');
  // ステージの説明 (data/tutorial_stage_data)
  const dataDir = join(SRC, '../../../data/tutorial_stage_data');
  for (const f of readdirSync(dataDir).filter((x) => x.endsWith('.json'))) {
    const info = (JSON.parse(readFileSync(join(dataDir, f), 'utf8')) as { info?: string }).info;
    if (info) keys.set(info, 'data/' + f);
  }
  // 対戦の結果の理由 (通信の約束として日本語の文のまま流れるので、表示のときに訳す)
  const wire = [join(SRC, '../../../packages/engine/src/types.ts'), join(SRC, '../../../apps/server/src/room.ts'), join(SRC, '../../../apps/server/src/gameServer.ts')];
  for (const file of wire) for (const m of readFileSync(file, 'utf8').matchAll(/'([^']*より)'/g)) keys.set(m[1]!, file.replace(SRC, ''));
  return keys;
}

const KANJI = /[一-龥]/;

describe('言語データ', () => {
  const keys = usedKeys();

  it('画面で使う t() の文が見つかる (走査が空振りしていない)', () => {
    expect(keys.size).toBeGreaterThan(100);
  });

  it('漢字を含む文には、にほんご版がある', () => {
    const missing = [...keys].filter(([ja]) => KANJI.test(ja) && !(ja in KANA)).map(([ja, file]) => `${file}: ${ja}`);
    expect(missing).toEqual([]);
  });

  it('にほんご版に漢字が残っていない', () => {
    const bad = Object.entries(KANA).filter(([, ka]) => KANJI.test(ka));
    expect(bad).toEqual([]);
  });

  it('表のキーは、どこかで使われている (使わなくなった文が残らない)', () => {
    const unused = Object.keys(KANA).filter((ja) => !keys.has(ja));
    expect(unused).toEqual([]);
  });

  it('{n} などの穴が、日本語とにほんごで同じ', () => {
    const holes = (s: string): string => (s.match(/\{\w+\}/g) ?? []).sort().join(',');
    const bad = Object.entries(KANA).filter(([ja, ka]) => holes(ja) !== holes(ka));
    expect(bad).toEqual([]);
  });
});
