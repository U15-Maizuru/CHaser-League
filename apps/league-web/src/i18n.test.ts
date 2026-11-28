// 言語データ: Blockly CHaser の i18n.test.ts と同じ決まりを、リーグの画面の文にも当てる。

import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { KANA } from './kana';

const CALL = /\bt[f]?\(\s*("(?:[^"\\]|\\.)*"|'(?:[^'\\]|\\.)*')/g;

function files(dir: string, out: string[] = []): string[] {
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) files(p, out);
    else if (/\.tsx?$/.test(name) && !/\.test\.tsx?$/.test(name)) out.push(p);
  }
  return out;
}

function usedKeys(): Set<string> {
  const keys = new Set<string>();
  for (const f of files(__dirname)) for (const m of readFileSync(f, 'utf8').matchAll(CALL)) keys.add(m[1]!.slice(1, -1));
  return keys;
}

const KANJI = /[一-龥]/;

describe('リーグの画面の言語データ', () => {
  const keys = usedKeys();

  it('t() の文が見つかる (走査が空振りしていない)', () => {
    expect(keys.size).toBeGreaterThan(40);
  });

  it('漢字を含む文には、にほんご版がある', () => {
    expect([...keys].filter((ja) => KANJI.test(ja) && !(ja in KANA))).toEqual([]);
  });

  it('にほんご版に漢字が残っていない', () => {
    expect(Object.entries(KANA).filter(([, ka]) => KANJI.test(ka))).toEqual([]);
  });

  it('表のキーは、どこかで使われている', () => {
    expect(Object.keys(KANA).filter((ja) => !keys.has(ja))).toEqual([]);
  });

  it('{n} などの穴が、日本語とにほんごで同じ', () => {
    const holes = (s: string): string => (s.match(/\{\w+\}/g) ?? []).sort().join(',');
    expect(Object.entries(KANA).filter(([ja, ka]) => holes(ja) !== holes(ka))).toEqual([]);
  });
});
