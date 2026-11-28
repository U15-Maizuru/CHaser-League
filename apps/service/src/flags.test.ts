// 印 (エラー・警告) の決め方。ソースの確かめと、試合の跡
import { describe, expect, it } from 'vitest';
import { scanGame, scanSource } from './flags.js';

const kinds = (fs: { kind: string; hold: boolean }[]) => fs.map((f) => `${f.kind}${f.hold ? '!' : ''}`);

describe('ソースの確かめ (エントリーのとき)', () => {
  it('ふつうの Python (lib.pyCHaser・sys・time・random) には、印を付けない', () => {
    const src = 'import sys\nimport time\nimport random\nfrom lib.pyCHaser import *\n\ndef main():\n    print("hi", file=sys.stderr)\n';
    expect(scanSource('python', src)).toEqual([]);
  });

  it('外との通信・別のプログラムを動かす部品は、強い警告 (試合を止める)', () => {
    for (const src of ['import socket', 'from subprocess import run', 'import urllib.request', 'os.system("ls")', 'import __league_channel__ as ch']) {
      const f = scanSource('python', src);
      expect(
        f.some((x) => x.hold),
        src,
      ).toBe(true);
    }
    expect(scanSource('python', 'import socket')[0]!.detail).toContain('socket');
  });

  it('os・open・eval は、印だけ (Python の入門でも出てくる)', () => {
    expect(kinds(scanSource('python', 'import os\nf = open("a.txt", "w")\n'))).toEqual(['source', 'source']);
    expect(scanSource('python', 'x = eval("1+1")').every((f) => !f.hold)).toBe(true);
  });

  it('コメントの中の言葉には、印を付けない', () => {
    expect(scanSource('python', '# import socket はつかえない\nfrom lib.pyCHaser import *')).toEqual([]);
    expect(scanSource('javascript', '// require はない\n/* process */\nmap_info = get_ready();')).toEqual([]);
  });

  it('JavaScript: require や constructor で外に出ようとするのは強い警告。eval は印だけ', () => {
    expect(scanSource('javascript', "var fs = require('fs');")[0]).toMatchObject({ hold: true });
    expect(scanSource('javascript', "[].constructor.constructor('return process')()").some((f) => f.hold)).toBe(true);
    expect(scanSource('javascript', 'eval("1")')).toMatchObject([{ hold: false }]);
    expect(scanSource('javascript', 'map_info = get_ready();\nwalk_up();')).toEqual([]);
  });
});

describe('試合の跡', () => {
  const base = { lostBy: null, detail: undefined, log: '', flooded: false };

  it('何もなければ、印を付けない', () => {
    expect(scanGame(base)).toEqual([]);
  });

  it('時間切れ・異常終了・反則で負けたら、エラー', () => {
    expect(scanGame({ ...base, lostBy: 'timeout', detail: 'no command within 10000ms' })).toMatchObject([{ level: 'error', kind: 'timeout', hold: false }]);
    expect(scanGame({ ...base, lostBy: 'violation' })).toMatchObject([{ level: 'error', kind: 'violation' }]);
  });

  it('強制終了 (137) と MemoryError は、メモリを使い切ったエラー (警告ではない)', () => {
    expect(kinds(scanGame({ ...base, lostBy: 'crash', detail: 'process exited (code 137)' }))).toEqual(['memory']);
    expect(scanGame({ ...base, lostBy: 'crash', log: 'Traceback ...\nMemoryError' })).toMatchObject([{ level: 'error', kind: 'memory' }]);
  });

  it('命令の送りすぎは、エラー', () => {
    expect(kinds(scanGame({ ...base, lostBy: 'violation', flooded: true }))).toEqual(['flood']);
  });

  it('外とつながろうとした跡・プロセスを増やそうとした跡は、強い警告。ファイルを書こうとした跡は、印だけ', () => {
    expect(kinds(scanGame({ ...base, log: 'OSError: [Errno 101] Network is unreachable' }))).toEqual(['network!']);
    expect(kinds(scanGame({ ...base, log: 'BlockingIOError: [Errno 11] Resource temporarily unavailable' }))).toEqual(['spawn!']);
    expect(kinds(scanGame({ ...base, log: "OSError: [Errno 30] Read-only file system: '/bot/x'" }))).toEqual(['file-write']);
  });
});
