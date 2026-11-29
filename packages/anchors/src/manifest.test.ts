import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { describe, expect, it } from 'vitest';
import { checkBotSource, playMatch } from '@league/driver';
import { generateLeagueMap } from '@league/referee';
import { ANCHORS, anchorEntryId, anchorSource } from './index.js';

const BOTS = path.resolve(import.meta.dirname, '../bots');
const python = process.platform === 'win32' ? 'python' : 'python3';
const hasPython = !spawnSync(python, ['--version']).error;

describe('基準 Bot の一覧', () => {
  it('bots/ のファイルと、一覧が過不足なく対応する。ID は重ならない', () => {
    const files = fs.readdirSync(BOTS).filter((f) => f.endsWith('.py')).map((f) => f.slice(0, -3)).sort();
    expect(ANCHORS.map((a) => a.id).sort()).toEqual(files);
    expect(new Set(ANCHORS.map((a) => anchorEntryId(a.id))).size).toBe(ANCHORS.length);
  });

  it('段階が 1 から順に並び、強い段階ほどレーティングが高い (間隔は 40 以上)', () => {
    expect(ANCHORS.map((a) => a.level)).toEqual(ANCHORS.map((_, i) => i + 1));
    for (let i = 1; i < ANCHORS.length; i++) expect(ANCHORS[i]!.rating - ANCHORS[i - 1]!.rating).toBeGreaterThanOrEqual(40);
  });

  it('提出の検査 (サイズ・NUL) を通り、名前・説明が入っている', () => {
    for (const a of ANCHORS) {
      expect(checkBotSource({ language: 'python', source: anchorSource(a.id) }), a.id).toBeNull();
      expect(a.name.length, a.id).toBeGreaterThan(0);
      expect(a.style.length, a.id).toBeGreaterThan(0);
      expect(a.summary.length, a.id).toBeGreaterThan(0);
    }
    expect(() => anchorSource('nothing')).toThrow();
  });

  it.skipIf(!hasPython)('どの基準 Bot も、リーグの審判とドライバで、最後まで反則・時間切れなしに動く', async () => {
    const map = generateLeagueMap(4242);
    const spec = (id: string) => ({ language: 'python' as const, source: anchorSource(id), name: id });
    for (const a of ANCHORS) {
      const r = await playMatch({ map, cool: spec(a.id), hot: spec('wallhug'), sandbox: 'none' });
      expect(['violation', 'timeout', 'crash'], `${a.id}: ${r.result.detail ?? ''} ${r.logs.cool.slice(-300)}`).not.toContain(r.result.reason);
    }
  }, 120_000);
});
