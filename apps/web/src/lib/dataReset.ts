// 保存データのリセット (設定画面から)。旧版と同じく「オプション / チュートリアル / プログラミング」に分け、マイマップも別に消せる。
// 旧版のキーも一緒に消す (消したつもりで旧版の記録が残らないように)。Storage を受け取るので、ブラウザ以外でも試せる。

export type ResetKind = 'options' | 'tutorial' | 'programs' | 'maps';

const OPTION_KEYS = ['blockly-chaser.settings.v1', 'GAME_BGM', 'RESULT_BGM', 'SOUND_STATUS', 'SOUND_VOLUME', 'DEBUG_MODE', 'LOWSPEED_MODE', 'LOOP_STATUS', 'AUTO_SAVE'];
const PROGRAM_KEYS = ['LastRun', 'blockly-chaser.python.code'];

function keysOf(storage: Storage): string[] {
  const out: string[] = [];
  for (let i = 0; i < storage.length; i++) {
    const k = storage.key(i);
    if (k !== null) out.push(k);
  }
  return out;
}

/** 消すキーの一覧 (実際には消さない)。tutorialIds は旧版が「ステージID → プログラム」で保存していたキーの元 */
export function keysToReset(kind: ResetKind, storage: Storage, tutorialIds: string[]): string[] {
  const all = keysOf(storage);
  switch (kind) {
    case 'options':
      return all.filter((k) => OPTION_KEYS.includes(k));
    case 'tutorial': {
      const legacy = new Set(tutorialIds.flatMap((id) => [id, `py_${id}`]));
      return all.filter((k) => k === 'blockly-chaser.progress.v1' || k === 'TUTORIAL_MODE' || legacy.has(k) || k.startsWith('blockly-chaser.python.stage.'));
    }
    case 'programs':
      return all.filter((k) => PROGRAM_KEYS.includes(k));
    case 'maps':
      return all.filter((k) => k === 'blockly-chaser.maps.v1' || k.startsWith('blockly-chaser.maps.'));
  }
}

export function resetData(kind: ResetKind, storage: Storage, tutorialIds: string[]): number {
  const keys = keysToReset(kind, storage, tutorialIds);
  for (const k of keys) storage.removeItem(k);
  return keys.length;
}
