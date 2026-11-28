// 保存データの互換: 旧版が作った形式 (.blch / .json / .xml / localStorage の文字列) を読み込めること。
import * as Blockly from 'blockly/core';
import { describe, expect, it } from 'vitest';
import { unzipSync } from 'fflate';
import { BLCH_API_VERSION, exportBlch, importProgramFile, LoadError, loadProgramText } from './files';
import { initBlockly } from './setup';

// 旧版が保存する形式のプログラム (type 名とフィールド名は旧版と同じ)
const LEGACY_JSON = {
  blocks: {
    languageVersion: 0,
    blocks: [
      {
        type: 'move_player',
        x: 20,
        y: 20,
        fields: { move: '"top"' },
        next: { block: { type: 'move_player', fields: { move: '"top"' } } },
      },
    ],
  },
};

const LEGACY_XML = `<xml xmlns="https://developers.google.com/blockly/xml">
  <block type="get_ready" x="10" y="10">
    <next><block type="move_player"><field name="move">"right"</field></block></next>
  </block>
</xml>`;

function workspace(): Blockly.Workspace {
  initBlockly('ja');
  return new Blockly.Workspace();
}

const types = (ws: Blockly.Workspace): string[] => ws.getAllBlocks(true).map((b) => b.type);

describe('保存データの互換 (プログラム)', () => {
  it('.json (Blockly の JSON 状態) を読み込める', async () => {
    const ws = workspace();
    await importProgramFile(new File([JSON.stringify(LEGACY_JSON)], 'a.json'), ws);
    expect(types(ws)).toEqual(['move_player', 'move_player']);
    expect(ws.getAllBlocks(true)[0]!.getFieldValue('move')).toBe('"top"');
  });

  it('.blch (ZIP: program.json + info.json) を書き出して、読み込み直せる', async () => {
    const a = workspace();
    Blockly.serialization.workspaces.load(LEGACY_JSON, a);
    const zip = await exportBlch(a);

    const b = workspace();
    await importProgramFile(new File([zip as BlobPart], 'p.blch'), b);
    expect(Blockly.serialization.workspaces.save(b)).toEqual(Blockly.serialization.workspaces.save(a));
  });

  it('保存した .blch には、実行用の program.js・見る用の program.py・実行 API の版が入る (docs/blch-format.md)', async () => {
    const a = workspace();
    Blockly.serialization.workspaces.load(LEGACY_JSON, a);
    const files = unzipSync(await exportBlch(a, 'たろう'));
    const text = (name: string): string => new TextDecoder().decode(files[name]);
    expect(Object.keys(files).sort()).toEqual(['info.json', 'program.js', 'program.json', 'program.py']);
    expect(text('program.js')).toContain('move_player("top")');
    expect(text('program.js')).not.toContain('highlightBlock');
    expect(text('program.py')).toContain('player.walk(Up)');
    expect(JSON.parse(text('info.json'))).toMatchObject({ apiVersion: BLCH_API_VERSION, name: 'たろう' });
  });

  it('.xml (旧い Blockly の XML) を読み込める', async () => {
    const ws = workspace();
    await importProgramFile(new File([LEGACY_XML], 'old.xml'), ws);
    expect(types(ws)).toEqual(['get_ready', 'move_player']);
  });

  it('localStorage の文字列 (旧版の LastRun やステージの保存) は、XML でも JSON でも読み込める', () => {
    const a = workspace();
    loadProgramText(LEGACY_XML, a);
    expect(types(a)).toEqual(['get_ready', 'move_player']);
    const b = workspace();
    loadProgramText(JSON.stringify(LEGACY_JSON), b);
    expect(types(b)).toEqual(['move_player', 'move_player']);
  });

  it('壊れたファイルは、わかる言葉のエラーになる', async () => {
    const ws = workspace();
    await expect(importProgramFile(new File(['{ここは JSON ではない'], 'bad.json'), ws)).rejects.toBeInstanceOf(LoadError);
    await expect(importProgramFile(new File(['zip ではない'], 'bad.blch'), ws)).rejects.toBeInstanceOf(LoadError);
  });

  it('知らないブロックを含むファイルでも、読み込める分は読み込む (エラーにしない)', async () => {
    const ws = workspace();
    const json = { blocks: { languageVersion: 0, blocks: [{ type: 'move_player', fields: { move: '"left"' } }] } };
    await importProgramFile(new File([JSON.stringify(json)], 'ok.json'), ws);
    expect(types(ws)).toEqual(['move_player']);
  });
});
